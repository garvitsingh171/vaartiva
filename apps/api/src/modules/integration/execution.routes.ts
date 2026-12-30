import { ActionFailure } from './execution-policy.js';
import { sourceOptions, proposeProductivity } from './productivity.service.js';
import type { ActionSource } from './productivity-sources.js';
import type { Json } from '@vaartiva/contracts/connectors';
import type { FileStorage } from '../file/file.storage.js';
import type { ErrorRequestHandler } from 'express';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { recordConnectorDenial } from '../access/security-event.js';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import type { PrismaClient } from '../../database/client.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import { id, object } from '../meeting/agenda.routes.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { AppError } from '../../middleware/app-error.js';
import {
  queueExecution,
  listExecutions,
  cancelExecution,
  processExecution,
} from './execution.service.js';
import { createActionProposal } from './action-proposals.js';
import {
  connectInternalTasks,
  initiateProvider,
  grantProviderCode,
  completeProvider,
  discoverProvider,
  readProviderCapability,
  refreshProvider,
  revokeProvider,
} from './provider-connections.js';
import { providerRuntime, type ProviderRuntime } from './provider-runtime.js';
import { actionHandlers } from './action-handlers.js';
export function createExecutionRouter(d: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  runtime?: (w: string) => Promise<ProviderRuntime>;
  storage?: FileStorage;
}) {
  const r = Router(),
    runtimes = new Map<string, Promise<ProviderRuntime>>();
  const runtime = (w: string) => {
    if (d.runtime) return d.runtime(w);
    if (!runtimes.has(w)) {
      if (runtimes.size >= 100) runtimes.delete(runtimes.keys().next().value!);
      runtimes.set(w, providerRuntime(d.publicOrigin, w));
    }
    return runtimes.get(w)!;
  };
  r.use(requireAuth(d.auth, d.database), requireSameOrigin(d.publicOrigin));
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store').set('Referrer-Policy', 'no-referrer');
    next();
  });
  r.get('/:workspaceId/integrations/source-options', async (req, res) => {
    const q = object(req.query, ['kind']);
    if (typeof q.kind !== 'string' || !['notes', 'task', 'summary'].includes(q.kind))
      throw new AppError(400, 'BAD_REQUEST', 'Choose a supported source kind.');
    res.json(
      await sourceOptions(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        q.kind,
      ),
    );
  });
  r.post('/:workspaceId/integrations/:connectionId/source-proposal', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, ['requestId', 'capabilityId', 'source', 'parameters']);
    const source = object(b.source, ['kind', 'id', 'revision', 'scopeId']),
      parameters = object(b.parameters, [
        'destinationId',
        'issueTypeId',
        'priority',
        'labels',
        'to',
        'cc',
        'bcc',
      ]);
    if (
      !['notes', 'task', 'summary', 'drive'].includes(String(source.kind)) ||
      typeof source.id !== 'string' ||
      source.id.length > 200 ||
      typeof source.revision !== 'string' ||
      !source.revision ||
      source.revision.length > 100 ||
      typeof b.capabilityId !== 'string'
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid source selection.');
    if (source.kind !== 'drive') id(source.id, 'source ID');
    if (source.kind === 'drive') id(source.scopeId as string, 'private scope ID');
    await enforceRateLimit(d.database, `productivity-propose:${req.principal!.userId}`, 60000, 20);
    res.status(201).json(
      await proposeProductivity(
        d.database,
        req.principal!,
        w,
        {
          connectionId: id(req.params.connectionId, 'connection ID'),
          requestId: id(b.requestId as string, 'request ID'),
          capabilityId: b.capabilityId,
          source: source as unknown as ActionSource,
          parameters: parameters as Record<string, Json>,
        },
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integrations/internal-tasks', async (req, res) => {
    object(req.body, []);
    res
      .status(201)
      .json(
        await connectInternalTasks(
          d.database,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
        ),
      );
  });
  r.post('/:workspaceId/integrations/providers/:connectorId/authorize', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, ['installationId', 'repositoryIds']);
    await enforceRateLimit(d.database, `provider-connect:${req.principal!.userId}`, 60000, 10);
    const selection =
      b.installationId === undefined
        ? undefined
        : {
            installationId: Number(b.installationId),
            repositoryIds: Array.isArray(b.repositoryIds) ? (b.repositoryIds as number[]) : [],
          };
    res
      .status(201)
      .json(
        await initiateProvider(
          d.database,
          req.principal!,
          w,
          String(req.params.connectorId),
          await runtime(w),
          selection,
        ),
      );
  });
  r.post('/:workspaceId/integrations/providers/:connectorId/grant', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, ['attemptId', 'state']);
    if (typeof b.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(b.state))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid state.');
    res.json(
      await grantProviderCode(
        d.database,
        req.principal!,
        w,
        id(b.attemptId as string, 'attempt ID'),
        b.state,
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integrations/providers/:connectorId/callback', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, ['state', 'code', 'denied']);
    if (
      typeof b.state !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(b.state) ||
      (b.denied !== undefined && b.denied !== true) ||
      (b.denied === true && b.code !== undefined) ||
      (b.denied !== true && (typeof b.code !== 'string' || !b.code || b.code.length > 2000))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid callback.');
    res.json(
      await completeProvider(
        d.database,
        req.principal!,
        w,
        String(req.params.connectorId),
        b.state,
        b.code as string | undefined,
        await runtime(w),
        b.denied === true,
      ),
    );
  });
  r.get('/:workspaceId/integrations/providers/:connectorId/callback', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.query, [
        'state',
        'code',
        'error',
        'error_description',
        'scope',
        'authuser',
        'prompt',
      ]);
    if (
      typeof b.state !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(b.state) ||
      (b.error !== undefined &&
        (typeof b.error !== 'string' || !b.error || b.code !== undefined)) ||
      (b.error === undefined && (typeof b.code !== 'string' || !b.code || b.code.length > 2000))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid callback.');
    await completeProvider(
      d.database,
      req.principal!,
      w,
      String(req.params.connectorId),
      b.state,
      b.code as string | undefined,
      await runtime(w),
      b.error !== undefined,
    );
    res.redirect(303, `${d.publicOrigin}/workspaces/${w}/settings?view=integrations`);
  });
  r.get('/:workspaceId/integrations/:connectionId/resources', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      q = object(req.query, [
        'repositoryId',
        'page',
        'pageToken',
        'cursor',
        'siteId',
        'projectId',
        'issueTypeId',
      ]);
    res.json(
      await discoverProvider(
        d.database,
        req.principal!,
        w,
        id(req.params.connectionId, 'connection ID'),
        await runtime(w),
        {
          ...(q.repositoryId ? { repositoryId: Number(q.repositoryId) } : {}),
          ...(q.page ? { page: Number(q.page) } : {}),
          ...(q.pageToken ? { pageToken: String(q.pageToken) } : {}),
          ...(q.cursor ? { cursor: String(q.cursor) } : {}),
          ...(q.siteId ? { siteId: String(q.siteId) } : {}),
          ...(q.projectId ? { projectId: String(q.projectId) } : {}),
          ...(q.issueTypeId ? { issueTypeId: String(q.issueTypeId) } : {}),
        },
      ),
    );
  });
  r.post('/:workspaceId/integrations/:connectionId/read', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, ['executionId', 'capabilityId', 'input']);
    if (typeof b.capabilityId !== 'string')
      throw new AppError(400, 'BAD_REQUEST', 'Invalid capability.');
    const input = object(b.input, [
      'page',
      'repositoryId',
      'pageToken',
      'cursor',
      'siteId',
      'projectId',
      'issueTypeId',
      'fileId',
      'issueId',
      'spaceId',
      'occurrenceId',
    ]);
    await enforceRateLimit(d.database, `provider-read:${req.principal!.userId}`, 60000, 20);
    res.json(
      await readProviderCapability(
        d.database,
        req.principal!,
        w,
        id(req.params.connectionId, 'connection ID'),
        id(b.executionId as string, 'execution ID'),
        b.capabilityId,
        input,
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integrations/:connectionId/provider-revoke', async (req, res) => {
    object(req.body, []);
    const w = id(req.params.workspaceId, 'workspace ID');
    res.json(
      await revokeProvider(
        d.database,
        req.principal!,
        w,
        id(req.params.connectionId, 'connection ID'),
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integrations/:connectionId/provider-refresh', async (req, res) => {
    object(req.body, []);
    const w = id(req.params.workspaceId, 'workspace ID');
    res.json(
      await refreshProvider(
        d.database,
        req.principal!,
        w,
        id(req.params.connectionId, 'connection ID'),
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/action-proposals/from-candidate', async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      b = object(req.body, [
        'connectionId',
        'executionId',
        'requestId',
        'candidateIndex',
        'capabilityId',
        'parameters',
      ]);
    if (typeof b.capabilityId !== 'string' || !Number.isInteger(b.candidateIndex))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid action selection.');
    const parameters = object(b.parameters, [
      'priority',
      'dueAt',
      'assigneeMembershipId',
      'meetingId',
      'occurrenceId',
      'repositoryId',
      'calendarId',
      'start',
      'end',
      'timezone',
      'attendees',
      'location',
      'sendUpdates',
    ]);
    await enforceRateLimit(d.database, `action-propose:${req.principal!.userId}`, 60000, 20);
    res.status(201).json(
      await createActionProposal(
        d.database,
        req.principal!,
        w,
        {
          connectionId: id(b.connectionId as string, 'connection ID'),
          executionId: id(b.executionId as string, 'execution ID'),
          requestId: id(b.requestId as string, 'request ID'),
          candidateIndex: b.candidateIndex as number,
          capabilityId: b.capabilityId,
          parameters,
        },
        await runtime(w),
      ),
    );
  });
  r.get('/:workspaceId/action-executions', async (req, res) =>
    res.json(
      await listExecutions(d.database, req.principal!, id(req.params.workspaceId, 'workspace ID')),
    ),
  );
  r.post('/:workspaceId/action-executions', async (req, res) => {
    const b = object(req.body, ['proposalId', 'digest']);
    if (typeof b.digest !== 'string' || !/^sha256:v1:[a-f0-9]{64}$/.test(b.digest))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid digest.');
    res
      .status(202)
      .json(
        await queueExecution(
          d.database,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(b.proposalId as string, 'proposal ID'),
          b.digest,
        ),
      );
  });
  for (const operation of ['cancel', 'process', 'reconcile'] as const)
    r.post(`/:workspaceId/action-executions/:executionId/${operation}`, async (req, res) => {
      object(req.body, []);
      const w = id(req.params.workspaceId, 'workspace ID'),
        job = id(req.params.executionId, 'execution ID');
      await enforceRateLimit(d.database, `action-run:${req.principal!.userId}`, 60000, 20);
      if (operation === 'cancel')
        return res.json(await cancelExecution(d.database, req.principal!, w, job));
      const outcome = await processExecution(
        d.database,
        req.principal!,
        w,
        job,
        actionHandlers(d.database, req.principal!, w, await runtime(w), d.storage),
        operation === 'reconcile',
      );
      res.json({ outcome, ...(await listExecutions(d.database, req.principal!, w)) });
    });
  const auditDenial: ErrorRequestHandler = async (error, req, _res, next) => {
    if (error instanceof ActionFailure) {
      const status =
        error.kind === 'AUTHORIZATION'
          ? 403
          : error.kind === 'VALIDATION'
            ? 400
            : error.kind === 'RATE_LIMITED'
              ? 429
              : error.kind === 'OUTCOME_UNKNOWN'
                ? 409
                : 503;
      error = new AppError(
        status,
        error.kind === 'AUTHORIZATION'
          ? 'PROVIDER_ACCESS_DENIED'
          : error.kind === 'VALIDATION'
            ? 'INVALID_PROVIDER_INPUT'
            : error.kind === 'RATE_LIMITED'
              ? 'RATE_LIMITED'
              : error.kind === 'OUTCOME_UNKNOWN'
                ? 'RECONCILIATION_REQUIRED'
                : 'PROVIDER_UNAVAILABLE',
        'Provider operation is unavailable or no longer authorized. Refresh and review the selected resource.',
      );
    }
    try {
      if (req.principal && error instanceof AppError && [400, 403, 404, 409].includes(error.status))
        await withAuthorizationContext(
          d.database,
          { kind: 'registered', principal: req.principal },
          (tx) => recordConnectorDenial(tx, req.principal!.userId),
        );
      next(error);
    } catch (auditError) {
      next(auditError);
    }
  };
  r.use(auditDenial);
  return r;
}
