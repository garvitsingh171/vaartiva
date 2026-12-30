import { validateProductivitySource } from './productivity-sources.js';
import { authorizeActionSources } from './action-proposals.js';
import { randomUUID } from 'node:crypto';
import type { Json, ProposalEnvelope } from '@vaartiva/contracts/connectors';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { Prisma, ConnectorActionExecution } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { withIntegration, audit, missing, conflict, json } from './integration-context.js';
import { validateApprovedProposal } from './proposal.service.js';
import { enqueueApprovedTx } from './execution-queue.js';
import { executionConfiguration, ActionFailure, failureState } from './execution-policy.js';

export type { ActionResult } from '@vaartiva/contracts/connectors';
import type { ActionResult } from '@vaartiva/contracts/connectors';
export interface ActionHandler {
  readonly simulation: boolean;
  atomicExecute?: (
    tx: Prisma.TransactionClient,
    envelope: ProposalEnvelope,
    operationId: string,
  ) => Promise<ActionResult>;
  afterCommit?: () => void;
  /** Preflight is read-only, including resource authorization and credential refresh. */
  prepare(envelope: ProposalEnvelope, signal: AbortSignal): Promise<void>;
  execute(
    envelope: ProposalEnvelope,
    operationKey: string,
    signal: AbortSignal,
  ): Promise<ActionResult>;
  reconcile(
    envelope: ProposalEnvelope,
    operationKey: string,
    signal: AbortSignal,
  ): Promise<ActionResult | null>;
}
export type HandlerResolver = (envelope: ProposalEnvelope) => ActionHandler;
export function executionView(row: ConnectorActionExecution, revealResult = true) {
  return {
    id: row.id,
    proposalId: row.proposalId,
    status: row.status,
    attempts: row.attempts,
    generation: row.generation,
    dispatched: row.dispatchedAt !== null,
    result: revealResult ? row.result : null,
    errorCode: row.errorCode,
    reconciliationRequired: row.status === 'RECONCILIATION_REQUIRED',
    simulation: row.simulation,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    deadline: row.deadline.toISOString(),
  };
}
export async function queueExecution(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  digest: string,
) {
  executionConfiguration();
  const approved = await validateApprovedProposal(db, p, w, id, digest);
  // Registered capabilities opt into execution explicitly. Legacy notes remain proposal-only.
  const { connectorRegistry } = await import('./reference.js');
  const definition = connectorRegistry().resolve(
    approved.proposal.envelope.connectorId,
    approved.proposal.envelope.connectorVersion,
  );
  const cap = definition.capabilities.find((c) => c.id === approved.proposal.envelope.capabilityId);
  if (cap?.execution !== 'approval-gated')
    throw new AppError(409, 'UNSUPPORTED_ACTION', 'Capability is proposal-only.');
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const row = await tx.connectorActionProposal.findFirst({
      where: { id, ownerId: p.userId, workspaceId: w, status: 'APPROVED', digest },
    });
    if (!row) throw missing();
    return executionView(await enqueueApprovedTx(tx, p, w, row, definition.simulation));
  });
}
export async function listExecutions(db: PrismaClient, p: AuthPrincipal, w: string) {
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const rows = await tx.connectorActionExecution.findMany({
      where: { workspaceId: w, ownerId: p.userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const result = [];
    for (const row of rows) {
      const proposal = row.proposalId
        ? await tx.connectorActionProposal.findUnique({
            where: { id: row.proposalId },
            select: { id: true },
          })
        : null;
      const [allowed] = proposal
        ? await tx.$queryRaw<
            { ok: boolean }[]
          >`SELECT vaartiva_connector_proposal_current(${proposal.id}::uuid) AS ok`
        : [];
      result.push(executionView(row, allowed?.ok === true));
    }
    return { executions: result };
  });
}
export async function cancelExecution(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const row = await tx.connectorActionExecution.findFirst({
      where: { id, ownerId: p.userId, workspaceId: w },
    });
    if (!row) throw missing();
    if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(row.status)) return executionView(row, false);
    const changed = await tx.connectorActionExecution.update({
      where: { id },
      data: {
        status: row.dispatchedAt ? 'RECONCILIATION_REQUIRED' : 'CANCELLED',
        generation: { increment: 1 },
        leaseToken: null,
        leaseUntil: null,
        errorCode: row.dispatchedAt ? 'CANCEL_AFTER_DISPATCH' : null,
        updatedAt: new Date(),
      },
    });
    await audit(tx, p, w, 'action.cancel_requested', id);
    return executionView(changed, false);
  });
}
export async function processExecution(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  resolve: HandlerResolver,
  reconcileOnly = false,
) {
  executionConfiguration();
  const lease = randomUUID();
  const row = await withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const current = await tx.connectorActionExecution.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId },
    });
    if (current && current.sessionId !== p.sessionId) throw conflict();
    if (
      !current ||
      ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(current.status) ||
      (current.status === 'RUNNING' &&
        current.leaseUntil &&
        current.leaseUntil.getTime() > Date.now()) ||
      (current.nextAttemptAt && current.nextAttemptAt.getTime() > Date.now()) ||
      (current.status === 'RECONCILIATION_REQUIRED' && !reconcileOnly)
    )
      return null;
    if (
      !current.proposalId ||
      (current.deadline.getTime() <= Date.now() && !(current.dispatchedAt && reconcileOnly)) ||
      current.attempts >= 3
    ) {
      await tx.connectorActionExecution.update({
        where: { id },
        data: {
          status: current.dispatchedAt ? 'RECONCILIATION_REQUIRED' : 'FAILED',
          errorCode: 'DEADLINE_OR_BUDGET',
          leaseToken: null,
          leaseUntil: null,
          updatedAt: new Date(),
        },
      });
      return null;
    }
    return tx.connectorActionExecution.update({
      where: { id },
      data: {
        status: 'RUNNING',
        attempts: { increment: 1 },
        generation: { increment: 1 },
        leaseToken: lease,
        leaseUntil: new Date(Date.now() + 30000),
        updatedAt: new Date(),
      },
    });
  });
  if (!row) return 'idle';
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 20000);
  let dispatched = row.dispatchedAt !== null;
  try {
    const approved = await validateApprovedProposal(
        db,
        p,
        w,
        row.proposalId!,
        row.digest,
        dispatched,
      ),
      envelope = approved.proposal.envelope;
    const { connectorRegistry } = await import('./reference.js');
    if (
      connectorRegistry().capability(
        envelope.connectorId,
        envelope.connectorVersion,
        envelope.capabilityId,
        envelope.capabilityVersion,
      ).execution !== 'approval-gated'
    )
      throw new ActionFailure('AUTHORIZATION');
    const handler = resolve(envelope);
    if (handler.simulation !== row.simulation) throw new ActionFailure('AUTHORIZATION');
    await handler.prepare(envelope, controller.signal);
    // Authorization is checked again after potentially slow provider preflight.
    await validateApprovedProposal(db, p, w, row.proposalId!, row.digest, dispatched);
    executionConfiguration();
    if (handler.atomicExecute) {
      await withIntegration(db, p, w, 'connector.approve', async (tx) => {
        const current = await tx.connectorActionExecution.findFirst({
          where: {
            id,
            status: 'RUNNING',
            leaseToken: lease,
            generation: row.generation,
            leaseUntil: { gt: new Date() },
            deadline: { gt: new Date() },
          },
        });
        const source = await tx.connectorActionProposal.findFirst({
          where: { id: row.proposalId!, status: 'APPROVED', digest: row.digest },
        });
        if (!current || !source) throw conflict();
        const account = await tx.integrationConnection.findFirst({
          where: {
            id: envelope.connectionId,
            workspaceId: w,
            ownerId: p.userId,
            status: 'CONNECTED',
            authorizationRevision: envelope.authorizationRevision,
          },
        });
        if (!account) throw conflict();
        if (envelope.source) await validateProductivitySource(tx, p, w, envelope);
        else await authorizeActionSources(tx, p, w, envelope.executionId!);
        const [valid] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT vaartiva_connector_proposal_current(${source.id}::uuid) AS ok`;
        if (!valid?.ok) throw conflict();
        const result = await handler.atomicExecute!(tx, envelope, row.id);
        await tx.connectorActionExecution.update({
          where: { id },
          data: {
            status: 'SUCCEEDED',
            dispatchedAt: new Date(),
            result: json(result),
            completedAt: new Date(),
            leaseToken: null,
            leaseUntil: null,
            updatedAt: new Date(),
          },
        });
        await audit(tx, p, w, 'action.succeeded', id);
      });
      handler.afterCommit?.();
      return 'succeeded';
    }
    let result: ActionResult | null;
    if (dispatched) result = await handler.reconcile(envelope, row.operationKey, controller.signal);
    else {
      await withIntegration(db, p, w, 'connector.approve', async (tx) => {
        const source = await tx.connectorActionProposal.findFirst({
          where: {
            id: row.proposalId!,
            status: 'APPROVED',
            digest: row.digest,
            expiresAt: { gt: new Date() },
          },
        });
        const account = await tx.integrationConnection.findFirst({
          where: {
            id: envelope.connectionId,
            workspaceId: w,
            ownerId: p.userId,
            status: 'CONNECTED',
            authorizationRevision: envelope.authorizationRevision,
          },
        });
        if (!source || !account) throw conflict();
        const [eligible] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT vaartiva_connector_proposal_current(${source.id}::uuid) AS ok`;
        if (!eligible?.ok) throw conflict();
        if (envelope.source) await validateProductivitySource(tx, p, w, envelope);
        else await authorizeActionSources(tx, p, w, envelope.executionId!);
        const changed = await tx.connectorActionExecution.updateMany({
          where: {
            id,
            status: 'RUNNING',
            generation: row.generation,
            leaseToken: lease,
            leaseUntil: { gt: new Date() },
            deadline: { gt: new Date() },
            dispatchedAt: null,
          },
          data: { dispatchedAt: new Date(), updatedAt: new Date() },
        });
        if (changed.count !== 1) throw conflict();
        await audit(tx, p, w, 'action.dispatched', id);
      });
      dispatched = true;
      result = await handler.execute(envelope, row.operationKey, controller.signal);
    }
    if (!result) throw new ActionFailure('OUTCOME_UNKNOWN');
    if (
      result.simulation !== row.simulation ||
      !result.resourceId ||
      result.resourceId.length > 200 ||
      result.summary.length > 500
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    await withIntegration(db, p, w, 'connector.approve', async (tx) => {
      const changed = await tx.connectorActionExecution.updateMany({
        where: {
          id,
          status: 'RUNNING',
          generation: row.generation,
          leaseToken: lease,
          leaseUntil: { gt: new Date() },
        },
        data: {
          status: 'SUCCEEDED',
          result: json(result),
          completedAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
          errorCode: null,
          updatedAt: new Date(),
        },
      });
      if (changed.count !== 1) throw conflict();
      await audit(tx, p, w, 'action.succeeded', id);
    });
    return 'succeeded';
  } catch (error) {
    const kind =
      error instanceof ActionFailure
        ? error.kind
        : error instanceof AppError && error.status === 400
          ? 'VALIDATION'
          : error instanceof AppError &&
              ([401, 403, 404, 409].includes(error.status) || error.code === 'CONNECTOR_DISABLED')
            ? 'AUTHORIZATION'
            : 'TRANSIENT';
    const retryDelay = Math.max(
      1000 * 2 ** row.attempts + Math.floor(Math.random() * 1000),
      error instanceof ActionFailure ? error.retryAfterSeconds * 1000 : 0,
    );
    const classified = failureState(kind, dispatched, row.attempts, row.deadline);
    const state =
      classified === 'RETRY_SCHEDULED' && Date.now() + retryDelay >= row.deadline.getTime()
        ? 'FAILED'
        : classified;
    await withIntegration(db, p, w, 'connector.approve', async (tx) => {
      const changed = await tx.connectorActionExecution.updateMany({
        where: { id, status: 'RUNNING', generation: row.generation, leaseToken: lease },
        data: {
          status: state,
          errorCode: kind,
          nextAttemptAt: state === 'RETRY_SCHEDULED' ? new Date(Date.now() + retryDelay) : null,
          leaseToken: null,
          leaseUntil: null,
          updatedAt: new Date(),
        },
      });
      if (changed.count) await audit(tx, p, w, `action.${state.toLowerCase()}`, id);
    });
    return state.toLowerCase();
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
export type ActionPayload = { [key: string]: Json };
