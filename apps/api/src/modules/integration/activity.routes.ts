import type { FileStorage } from '../file/file.storage.js';
import { externalCapabilityStatus, zoomProviderGate } from './external-meetings.js';
import { externalMeetingDiscovery, proposeExternalImport } from './external-meeting.service.js';
import { Router, type ErrorRequestHandler } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import type { PrismaClient } from '../../database/client.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import { id, object } from '../meeting/agenda.routes.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { AppError } from '../../middleware/app-error.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { recordConnectorDenial } from '../access/security-event.js';
import {
  activityFilter,
  actionHistory,
  actionHistoryDetail,
  integrationHealth,
  integrationAudit,
} from './activity.service.js';
import {
  syncScopes,
  createSyncScope,
  requestSync,
  processSync,
  processInbox,
} from './sync.service.js';
import { providerRuntime, type ProviderRuntime } from './provider-runtime.js';
import { ActionFailure } from './execution-policy.js';
export function createIntegrationActivityRouter(d: {
  database: PrismaClient;
  auth: AuthInstance;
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
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  r.get('/:workspaceId/integration-activity/health', async (req, res) =>
    res.json(
      await integrationHealth(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
      ),
    ),
  );
  r.get('/:workspaceId/integration-activity/history', async (req, res) =>
    res.json(
      await actionHistory(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        activityFilter(req.query as Record<string, unknown>),
      ),
    ),
  );
  r.get('/:workspaceId/integration-activity/history/:proposalId', async (req, res) =>
    res.json(
      await actionHistoryDetail(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.proposalId, 'proposal ID'),
      ),
    ),
  );
  r.get('/:workspaceId/integration-activity/audit', async (req, res) => {
    if (
      Object.values(req.query).some((v) => typeof v !== 'string' || v.length > 1000) ||
      Object.keys(req.query).some((k) => !['security', 'limit', 'cursor'].includes(k)) ||
      (req.query.security !== undefined && !['true', 'false'].includes(String(req.query.security)))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid audit filters.');
    res.json(
      await integrationAudit(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        req.query.security === 'true',
        req.query.limit === undefined ? 20 : Number(req.query.limit),
        typeof req.query.cursor === 'string' ? req.query.cursor : undefined,
      ),
    );
  });
  r.get('/:workspaceId/integration-activity/sync-scopes', async (req, res) =>
    res.json({
      scopes: await syncScopes(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
      ),
    }),
  );
  r.post('/:workspaceId/integration-activity/sync-scopes', async (req, res) => {
    const b = object(req.body, ['connectionId', 'resourceId']),
      w = id(req.params.workspaceId, 'workspace ID');
    if (typeof b.resourceId !== 'string' || !b.resourceId || b.resourceId.length > 256)
      throw new AppError(400, 'BAD_REQUEST', 'Choose an explicit provider resource.');
    await enforceRateLimit(d.database, `sync-configure:${req.principal!.userId}`, 60000, 10);
    res.status(201).json({
      id: await createSyncScope(
        d.database,
        req.principal!,
        w,
        id(b.connectionId as string, 'connection ID'),
        b.resourceId,
        await runtime(w),
      ),
    });
  });
  r.post('/:workspaceId/integration-activity/sync-scopes/:scopeId/request', async (req, res) => {
    const b = object(req.body, ['resynchronize']);
    if (b.resynchronize !== undefined && typeof b.resynchronize !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Invalid synchronization mode.');
    await enforceRateLimit(d.database, `sync-request:${req.principal!.userId}`, 60000, 10);
    res
      .status(202)
      .json(
        await requestSync(
          d.database,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.scopeId, 'scope ID'),
          b.resynchronize === true,
        ),
      );
  });
  r.post('/:workspaceId/integration-activity/sync-scopes/:scopeId/process', async (req, res) => {
    object(req.body, []);
    const w = id(req.params.workspaceId, 'workspace ID');
    await enforceRateLimit(d.database, `sync-process:${req.principal!.userId}`, 60000, 30);
    res.json({
      outcome: await processSync(
        d.database,
        req.principal!,
        w,
        id(req.params.scopeId, 'scope ID'),
        await runtime(w),
      ),
    });
  });
  r.post('/:workspaceId/integration-activity/inbox/:eventId/process', async (req, res) => {
    object(req.body, []);
    await enforceRateLimit(d.database, `inbox-process:${req.principal!.userId}`, 60000, 30);
    res.json({
      outcome: await processInbox(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.eventId, 'event ID'),
      ),
    });
  });
  r.get('/:workspaceId/integration-activity/external-capabilities', async (req, res) => {
    await integrationHealth(d.database, req.principal!, id(req.params.workspaceId, 'workspace ID'));
    res.json({
      adapters: [externalCapabilityStatus('google-meet'), externalCapabilityStatus('zoom-rtms')],
      zoomGate: zoomProviderGate(),
    });
  });
  r.get('/:workspaceId/integration-activity/external-meetings/:connectionId', async (req, res) => {
    const q = object(req.query, ['spaceId', 'occurrenceId', 'pageToken']);
    if (
      typeof q.spaceId !== 'string' ||
      !q.spaceId ||
      q.spaceId.length > 200 ||
      (q.occurrenceId !== undefined &&
        (typeof q.occurrenceId !== 'string' || q.occurrenceId.length > 200)) ||
      (q.pageToken !== undefined && (typeof q.pageToken !== 'string' || q.pageToken.length > 1000))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Select an explicit external space and bounded page.');
    await enforceRateLimit(d.database, `external-discovery:${req.principal!.userId}`, 60000, 20);
    const w = id(req.params.workspaceId, 'workspace ID');
    res.json(
      await externalMeetingDiscovery(
        d.database,
        req.principal!,
        w,
        id(req.params.connectionId, 'connection ID'),
        q.spaceId,
        q.occurrenceId as string | undefined,
        q.pageToken as string | undefined,
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integration-activity/external-imports', async (req, res) => {
    const b = object(req.body, [
      'connectionId',
      'requestId',
      'spaceId',
      'occurrenceId',
      'artifactId',
      'scopeId',
    ]);
    if (
      ['spaceId', 'occurrenceId', 'artifactId'].some(
        (k) => typeof b[k] !== 'string' || !b[k] || (b[k] as string).length > 200,
      )
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid external artifact selection.');
    const w = id(req.params.workspaceId, 'workspace ID');
    await enforceRateLimit(d.database, `external-import:${req.principal!.userId}`, 60000, 10);
    res.status(201).json(
      await proposeExternalImport(
        d.database,
        req.principal!,
        w,
        {
          connectionId: id(b.connectionId as string, 'connection ID'),
          requestId: id(b.requestId as string, 'request ID'),
          scopeId: id(b.scopeId as string, 'scope ID'),
          spaceId: b.spaceId as string,
          occurrenceId: b.occurrenceId as string,
          artifactId: b.artifactId as string,
        },
        await runtime(w),
      ),
    );
  });
  r.post('/:workspaceId/integration-activity/zoom-rtms/activate', async (req) => {
    object(req.body, []);
    await integrationHealth(d.database, req.principal!, id(req.params.workspaceId, 'workspace ID'));
    throw new AppError(
      409,
      'PROVIDER_APPROVAL_REQUIRED',
      'Zoom RTMS is disabled. Provider, operator, region, consent, purpose, retention and budget approvals plus an implemented transport are required.',
    );
  });
  const failures: ErrorRequestHandler = async (error, req, _res, next) => {
    if (error instanceof ActionFailure)
      error = new AppError(
        error.kind === 'AUTHORIZATION'
          ? 403
          : error.kind === 'RATE_LIMITED'
            ? 429
            : error.kind === 'VALIDATION'
              ? 400
              : 503,
        'PROVIDER_UNAVAILABLE',
        'Provider resource unavailable.',
      );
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
  r.use(failures);
  return r;
}
