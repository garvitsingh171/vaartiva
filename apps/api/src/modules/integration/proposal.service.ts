import {
  validateProductivitySource,
  sourceContent,
  type ActionSource,
} from './productivity-sources.js';
import { enqueueApprovedTx } from './execution-queue.js';
import { randomUUID } from 'node:crypto';
import type { ProposalEnvelope, ProposalView, Json } from '@vaartiva/contracts/connectors';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type {
  Prisma,
  AgentExecution,
  ConnectorActionProposal,
} from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { revalidateAgentSources } from '../meeting/agent-context.js';
import { requireAgentAuthority } from '../meeting/meeting-agents.service.js';
import {
  connectorRegistry,
  referenceLifecycle,
  providerOperation,
  type ConnectorCredential,
  type ConnectorLifecycleAdapter,
} from './reference.js';
import { authorizeConnectorAgent } from './registry.js';
import { credentialStore, type SealedCredential } from './credentials.js';
import { canonicalJson, proposalDigest } from './integrity.js';
import {
  withIntegration,
  context,
  audit,
  json,
  missing,
  conflict,
  connection,
} from './integration-context.js';
function proposalView(r: ConnectorActionProposal): ProposalView {
  return {
    id: r.id,
    envelope: r.envelope as unknown as ProposalEnvelope,
    digest: r.digest,
    status: r.status as ProposalView['status'],
    executed: false,
  };
}
export async function createProposal(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: {
    connectionId: string;
    executionId: string;
    requestId: string;
    capabilityId: string;
    payload: Json;
  },
  lifetimeMs = 600000,
) {
  if (!Number.isInteger(lifetimeMs) || lifetimeMs < 1 || lifetimeMs > 600000)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid proposal deadline.');
  // Reuse current source, meeting, instance and delegation eligibility; never trust agent identity from the browser.
  const execution = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    tx.agentExecution.findFirst({
      where: {
        id: input.executionId,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        audience: 'private',
        delegationId: null,
      },
    }),
  );
  if (!execution) throw missing();
  await revalidateProposalExecution(db, p, w, execution);
  return withIntegration(db, p, w, 'connector.propose', async (tx) => {
    await requireAgentAuthority(tx, execution.agentInstanceId, execution.delegationId);
    const c = await connection(tx, p, w, input.connectionId),
      registry = connectorRegistry();
    const capability = registry.capability(c.connectorId, c.connectorVersion, input.capabilityId);
    registry.validate(c.connectorId, capability.id, 'input', input.payload);
    authorizeConnectorAgent(execution.agentId, execution.version, execution.purpose, capability);
    if (
      capability.approval !== 'owner' ||
      !['proposal-only', 'approval-gated'].includes(capability.execution) ||
      !capability.requiredScopes.every((s) => c.scopes.includes(s))
    )
      throw conflict();
    const old = await tx.connectorActionProposal.findUnique({
      where: {
        workspaceId_ownerId_requestId: {
          workspaceId: w,
          ownerId: p.userId,
          requestId: input.requestId,
        },
      },
    });
    if (old) {
      const e = old.envelope as unknown as ProposalEnvelope;
      if (
        e.connectionId !== c.id ||
        e.executionId !== execution.id ||
        e.capabilityId !== capability.id ||
        canonicalJson(e.payload) !== canonicalJson(input.payload)
      )
        throw conflict();
      return proposalView(old);
    }
    const [eligible] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT vaartiva_connector_execution_current(${execution.id}::uuid) AS ok`;
    if (!eligible?.ok) throw conflict();
    if (
      (await tx.connectorActionProposal.count({
        where: { workspaceId: w, ownerId: p.userId, status: 'PENDING' },
      })) >= 100
    )
      throw new AppError(429, 'RATE_LIMITED', 'Review pending proposals before creating more.');
    const now = new Date(),
      id = randomUUID(),
      expiresAt = new Date(now.getTime() + lifetimeMs);
    const envelope: ProposalEnvelope = {
      schemaVersion: 1,
      id,
      workspaceId: w,
      requesterId: p.userId,
      connectionId: c.id,
      providerAccount: c.providerAccount,
      authorizationRevision: c.authorizationRevision,
      connectorId: c.connectorId,
      connectorVersion: c.connectorVersion,
      capabilityId: capability.id,
      capabilityVersion: capability.version,
      agentId: execution.agentId,
      agentVersion: execution.version,
      executionId: execution.id,
      purpose: execution.purpose,
      approval: 'owner',
      sideEffect: capability.sideEffect,
      risk: capability.risk,
      requiredScopes: [...capability.requiredScopes],
      audience: 'private',
      payload: input.payload,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    const row = await tx.connectorActionProposal.create({
      data: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        connectionId: c.id,
        requestId: input.requestId,
        executionId: execution.id,
        envelope: json(envelope),
        digest: proposalDigest(envelope),
        expiresAt,
      },
    });
    await audit(tx, p, w, 'connector.proposal.created', id);
    return proposalView(row);
  });
}
async function revalidateProposalExecution(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  execution: AgentExecution,
) {
  if (
    execution.workspaceId !== w ||
    execution.requesterId !== p.userId ||
    execution.status !== 'COMPLETED' ||
    execution.audience !== 'private' ||
    execution.delegationId
  )
    throw missing();
  await withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const [current] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT vaartiva_connector_execution_current(${execution.id}::uuid) AS ok`;
    if (!current?.ok) throw missing();
  });
  await revalidateAgentSources(db, p, execution);
}
export async function expireProposals(tx: Prisma.TransactionClient, p: AuthPrincipal, w: string) {
  const expired = await tx.connectorActionProposal.updateManyAndReturn({
    where: {
      workspaceId: w,
      ownerId: p.userId,
      status: 'PENDING',
      expiresAt: { lte: new Date() },
    },
    data: { status: 'EXPIRED', decidedAt: new Date() },
    select: { id: true },
  });
  for (const row of expired) await audit(tx, p, w, 'connector.proposal.expired', row.id);
}
export async function listProposals(db: PrismaClient, p: AuthPrincipal, w: string) {
  const rows = await withIntegration(db, p, w, 'connector.approve', async (tx) => {
    await expireProposals(tx, p, w);
    return tx.connectorActionProposal.findMany({
      where: { workspaceId: w, ownerId: p.userId },
      take: 100,
      orderBy: { expiresAt: 'desc' },
    });
  });
  const proposals: ProposalView[] = [];
  for (const row of rows) {
    const e = row.envelope as unknown as ProposalEnvelope;
    if (e.source) {
      try {
        await withIntegration(db, p, w, 'connector.approve', (tx) =>
          validateProductivitySource(tx, p, w, e),
        );
        if (proposalDigest(e) === row.digest) proposals.push(proposalView(row));
      } catch (error) {
        if (!(error instanceof AppError && [403, 404, 409].includes(error.status))) throw error;
      }
      continue;
    }
    const execution = await withIntegration(db, p, w, 'connector.approve', (tx) =>
      tx.agentExecution.findFirst({
        where: { id: e.executionId!, workspaceId: w, requesterId: p.userId },
      }),
    );
    if (!execution) continue;
    try {
      await revalidateProposalExecution(db, p, w, execution);
    } catch (error) {
      if (error instanceof AppError && [403, 404].includes(error.status)) continue;
      throw error;
    }
    if (proposalDigest(e) !== row.digest) {
      await withIntegration(db, p, w, 'connector.approve', (tx) =>
        audit(tx, p, w, 'connector.proposal.integrity_failed', row.id),
      );
      continue;
    }
    proposals.push(proposalView(row));
  }
  return { proposals };
}
export async function decideProposal(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  digest: string,
  decision: 'APPROVED' | 'REJECTED',
) {
  await withIntegration(db, p, w, 'connector.approve', (tx) =>
    audit(tx, p, w, 'connector.approval.attempted', id),
  );
  const candidate = await withIntegration(db, p, w, 'connector.approve', (tx) =>
    tx.connectorActionProposal.findFirst({ where: { id, workspaceId: w, ownerId: p.userId } }),
  );
  if (!candidate) throw missing();
  const e = candidate.envelope as unknown as ProposalEnvelope;
  const execution = e.source
    ? null
    : await withIntegration(db, p, w, 'connector.approve', (tx) =>
        tx.agentExecution.findFirst({
          where: {
            id: e.executionId!,
            workspaceId: w,
            requesterId: p.userId,
            status: 'COMPLETED',
            delegationId: null,
          },
        }),
      );
  if (e.source)
    await withIntegration(db, p, w, 'connector.approve', (tx) =>
      validateProductivitySource(tx, p, w, e),
    );
  else {
    if (!execution) throw conflict();
    await revalidateProposalExecution(db, p, w, execution);
  }
  const result = await withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const row = await tx.connectorActionProposal.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId, status: 'PENDING' },
    });
    if (!row) throw conflict();
    const c = await connection(tx, p, w, row.connectionId),
      registry = connectorRegistry();
    const cap = registry.capability(
      e.connectorId,
      e.connectorVersion,
      e.capabilityId,
      e.capabilityVersion,
    );
    if (e.source) await validateProductivitySource(tx, p, w, e);
    else {
      await requireAgentAuthority(tx, execution!.agentInstanceId, execution!.delegationId);
      authorizeConnectorAgent(execution!.agentId, execution!.version, execution!.purpose, cap);
    }
    registry.validate(c.connectorId, cap.id, 'input', e.payload);
    const invalid =
      e.approval !== 'owner' ||
      e.sideEffect !== cap.sideEffect ||
      e.risk !== cap.risk ||
      canonicalJson(e.requiredScopes) !== canonicalJson(cap.requiredScopes) ||
      e.requesterId !== p.userId ||
      e.workspaceId !== w ||
      e.connectionId !== c.id ||
      e.providerAccount !== c.providerAccount ||
      e.authorizationRevision !== c.authorizationRevision ||
      !cap.requiredScopes.every((s) => c.scopes.includes(s)) ||
      proposalDigest(e) !== row.digest;
    if (invalid) {
      await tx.connectorActionProposal.update({
        where: { id },
        data: { status: 'INVALIDATED', decidedAt: new Date() },
      });
      await audit(tx, p, w, 'connector.proposal.invalidated', id);
      return null;
    }
    if (digest !== row.digest) {
      await audit(tx, p, w, 'connector.approval.digest_mismatch', id);
      return null;
    }
    const changed = await tx.$queryRaw<{ id: string }[]>`
      UPDATE connector_action_proposals SET status=${decision},decided_at=clock_timestamp()
      WHERE id=${id}::uuid AND status='PENDING' AND expires_at>clock_timestamp()
      AND vaartiva_connector_proposal_current(${id}::uuid)
      AND EXISTS(SELECT 1 FROM integration_connections c WHERE c.id=connector_action_proposals.connection_id AND c.status='CONNECTED'
        AND c.authorization_revision=${e.authorizationRevision}) RETURNING id`;
    if (changed.length !== 1) throw conflict();
    await audit(
      tx,
      p,
      w,
      decision === 'APPROVED' ? 'connector.proposal.approved' : 'connector.proposal.rejected',
      id,
    );
    if (
      decision === 'APPROVED' &&
      cap.execution === 'approval-gated' &&
      process.env.ACTION_EXECUTION_ENABLED === 'true'
    ) {
      const definition = registry.resolve(e.connectorId, e.connectorVersion);
      await enqueueApprovedTx(tx, p, w, { ...row, status: decision }, definition.simulation);
    }
    return proposalView({ ...row, status: decision });
  });
  if (!result) throw conflict();
  return result;
}

/** Only a trusted, completed, non-delegated execution can request a read.
 * Credentials remain within this API operation and are never returned. */
export async function readReferenceNote(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId: string,
  executionId: string,
  adapter: ConnectorLifecycleAdapter = referenceLifecycle,
) {
  const execution = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    tx.agentExecution.findFirst({
      where: {
        id: executionId,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        delegationId: null,
        audience: 'private',
      },
    }),
  );
  if (!execution) throw missing();
  await revalidateProposalExecution(db, p, w, execution);
  const authorized = await withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const c = await connection(tx, p, w, connectionId),
      registry = connectorRegistry();
    const cap = registry.capability(c.connectorId, c.connectorVersion, 'notes.read');
    await requireAgentAuthority(tx, execution.agentInstanceId, execution.delegationId);
    authorizeConnectorAgent(execution.agentId, execution.version, execution.purpose, cap);
    if (
      cap.sideEffect !== 'read' ||
      cap.execution !== 'read-only' ||
      !cap.requiredScopes.every((s) => c.scopes.includes(s)) ||
      !c.credential ||
      !adapter.read
    )
      throw conflict();
    registry.validate(c.connectorId, cap.id, 'input', {});
    const credential = credentialStore().open(
      c.credential as unknown as SealedCredential,
      context(w, p, c.id, c.credentialVersion),
    ) as ConnectorCredential;
    return { connection: c, credential };
  });
  const result = await providerOperation((signal) =>
    adapter.read!(authorized.credential, signal),
  ).catch(() => {
    throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'The integration provider is unavailable.');
  });
  await revalidateProposalExecution(db, p, w, execution);
  return withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const c = await connection(tx, p, w, connectionId),
      registry = connectorRegistry();
    const cap = registry.capability(c.connectorId, c.connectorVersion, 'notes.read');
    authorizeConnectorAgent(execution.agentId, execution.version, execution.purpose, cap);
    if (
      c.authorizationRevision !== authorized.connection.authorizationRevision ||
      c.credentialVersion !== authorized.connection.credentialVersion ||
      !cap.requiredScopes.every((s) => c.scopes.includes(s))
    )
      throw conflict();
    registry.validate(c.connectorId, cap.id, 'output', result);
    await audit(tx, p, w, 'connector.read', c.id);
    return result;
  });
}

/** Build only registered connector input from an already validated advisory result.
 * The caller selects a candidate; it cannot supply model identity or approval policy. */
export async function proposeAgentCandidate(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: { connectionId: string; executionId: string; requestId: string; candidateIndex: number },
) {
  if (
    !Number.isInteger(input.candidateIndex) ||
    input.candidateIndex < 0 ||
    input.candidateIndex > 7
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid candidate index.');
  const execution = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    tx.agentExecution.findFirst({
      where: {
        id: input.executionId,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        delegationId: null,
      },
    }),
  );
  if (!execution) throw missing();
  await revalidateProposalExecution(db, p, w, execution);
  const target = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    connection(tx, p, w, input.connectionId),
  );
  const action = connectorRegistry().buildProposal(
    target.connectorId,
    target.connectorVersion,
    execution.output,
    input.candidateIndex,
  );
  return createProposal(db, p, w, { ...input, ...action });
}

/** Readiness check for a future executor. Approval is never a reusable execution grant. */
export async function validateApprovedProposal(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  digest: string,
  allowExpiredForReconciliation = false,
) {
  const row = await withIntegration(db, p, w, 'connector.approve', (tx) =>
    tx.connectorActionProposal.findFirst({
      where: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        status: 'APPROVED',
        ...(!allowExpiredForReconciliation ? { expiresAt: { gt: new Date() } } : {}),
      },
    }),
  );
  if (!row || row.digest !== digest) throw conflict();
  const e = row.envelope as unknown as ProposalEnvelope;
  const execution = e.source
    ? null
    : await withIntegration(db, p, w, 'connector.approve', (tx) =>
        tx.agentExecution.findFirst({
          where: { id: row.executionId!, workspaceId: w, requesterId: p.userId },
        }),
      );
  if (e.source)
    await withIntegration(db, p, w, 'connector.approve', (tx) =>
      validateProductivitySource(tx, p, w, e),
    );
  else {
    if (!execution) throw conflict();
    await revalidateProposalExecution(db, p, w, execution);
  }
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const c = await connection(tx, p, w, row.connectionId),
      registry = connectorRegistry();
    const cap = registry.capability(
      c.connectorId,
      c.connectorVersion,
      e.capabilityId,
      e.capabilityVersion,
    );
    if (e.source) await validateProductivitySource(tx, p, w, e);
    else authorizeConnectorAgent(execution!.agentId, execution!.version, execution!.purpose, cap);
    registry.validate(c.connectorId, cap.id, 'input', e.payload);
    if (
      e.authorizationRevision !== c.authorizationRevision ||
      e.providerAccount !== c.providerAccount ||
      proposalDigest(e) !== digest ||
      !cap.requiredScopes.every((s) => c.scopes.includes(s))
    )
      throw conflict();
    const evidence = await tx.accessAudit.findFirst({
      where: {
        workspaceId: w,
        actorUserId: p.userId,
        action: 'connector.proposal.approved',
        targetId: id,
      },
    });
    if (!evidence) throw conflict();
    const [current] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT vaartiva_connector_proposal_current(${id}::uuid) AS ok`;
    if (!current?.ok) throw conflict();
    return { proposal: proposalView(row), readyForExecution: true as const };
  });
}

/** Human-selected domain sources use the same immutable proposal/approval/queue lifecycle. */
export async function createSourceProposal(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: {
    connectionId: string;
    requestId: string;
    capabilityId: string;
    source: ActionSource;
    payload: Json;
  },
) {
  return withIntegration(db, p, w, 'connector.propose', async (tx) => {
    const c = await connection(tx, p, w, input.connectionId),
      registry = connectorRegistry();
    const cap = registry.capability(c.connectorId, c.connectorVersion, input.capabilityId);
    if (
      cap.approval !== 'owner' ||
      cap.execution !== 'approval-gated' ||
      !cap.requiredScopes.every((s) => c.scopes.includes(s))
    )
      throw conflict();
    registry.validate(c.connectorId, cap.id, 'input', input.payload);
    const content = await sourceContent(tx, p, w, input.source);
    if (content.revision !== input.source.revision) throw conflict();
    const now = new Date(),
      expiresAt = new Date(now.getTime() + 600000),
      id = randomUUID();
    const envelope: ProposalEnvelope = {
      schemaVersion: 1,
      id,
      workspaceId: w,
      requesterId: p.userId,
      connectionId: c.id,
      providerAccount: c.providerAccount,
      authorizationRevision: c.authorizationRevision,
      connectorId: c.connectorId,
      connectorVersion: c.connectorVersion,
      capabilityId: cap.id,
      capabilityVersion: cap.version,
      agentId: 'human',
      agentVersion: '1.0.0',
      executionId: null,
      source: input.source,
      purpose: cap.purpose,
      approval: 'owner',
      sideEffect: cap.sideEffect,
      risk: cap.risk,
      requiredScopes: [...cap.requiredScopes],
      audience: 'private',
      payload: input.payload,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    await validateProductivitySource(tx, p, w, envelope);
    const old = await tx.connectorActionProposal.findUnique({
      where: {
        workspaceId_ownerId_requestId: {
          workspaceId: w,
          ownerId: p.userId,
          requestId: input.requestId,
        },
      },
    });
    if (old) {
      const e = old.envelope as unknown as ProposalEnvelope;
      if (
        e.connectionId !== c.id ||
        e.capabilityId !== cap.id ||
        canonicalJson(e.source) !== canonicalJson(input.source) ||
        canonicalJson(e.payload) !== canonicalJson(input.payload)
      )
        throw conflict();
      return proposalView(old);
    }
    if (
      (await tx.connectorActionProposal.count({
        where: { workspaceId: w, ownerId: p.userId, status: 'PENDING' },
      })) >= 100
    )
      throw new AppError(429, 'RATE_LIMITED', 'Review pending proposals first.');
    const row = await tx.connectorActionProposal.create({
      data: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        connectionId: c.id,
        requestId: input.requestId,
        executionId: null,
        envelope: json(envelope),
        digest: proposalDigest(envelope),
        expiresAt,
      },
    });
    await audit(tx, p, w, 'connector.proposal.created', id);
    return proposalView(row);
  });
}
