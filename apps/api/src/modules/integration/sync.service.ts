import { randomUUID } from 'node:crypto';
import type { SyncScopeView } from '@vaartiva/contracts/integration-lifecycle';
import type { PrismaClient } from '../../database/client.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { Prisma as Db } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import {
  withIntegration,
  connection,
  context,
  audit,
  json,
  missing,
  conflict,
} from './integration-context.js';
import { credentialStore, type SealedCredential } from './credentials.js';
import { providerCredential } from './provider-connections.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { GitHubSecret } from './github.js';
import type { CalendarSecret } from './calendar.js';
import type { ProductivitySecret } from './productivity-contracts.js';
import { syncPage, CursorInvalid, type SyncCursor } from './sync-providers.js';
import { ActionFailure } from './execution-policy.js';
export function syncConfiguration() {
  if (process.env.CONNECTOR_SYNC_ENABLED !== 'true' || process.env.NODE_ENV === 'production')
    throw new AppError(503, 'PROCESSING_DISABLED', 'Connector synchronization is disabled.');
}
async function scope(tx: Prisma.TransactionClient, p: AuthPrincipal, w: string, id: string) {
  const s = await tx.connectorSyncScope.findFirst({
    where: { id, workspaceId: w, ownerId: p.userId },
  });
  if (!s) throw missing();
  const c = await connection(tx, p, w, s.connectionId, true);
  if (c.authorizationRevision !== s.authorizationRevision || c.connectorId !== s.connectorId)
    throw conflict();
  return s;
}
export async function createSyncScope(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId: string,
  resourceId: string,
  runtime: ProviderRuntime,
) {
  syncConfiguration();
  const { connection: c, secret } = await providerCredential(db, p, w, connectionId, runtime),
    signal = AbortSignal.timeout(15000);
  let resourceType: string, configuration: object;
  if (c.connectorId === 'github') {
    const repository = await runtime.github.target(
      secret as unknown as GitHubSecret,
      Number(resourceId),
      signal,
    );
    resourceId = String(repository.id);
    resourceType = 'issues';
    configuration = { installationId: (secret as unknown as GitHubSecret).installationId };
  } else if (c.connectorId === 'google-calendar') {
    await runtime.calendar.target(secret as unknown as CalendarSecret, resourceId, signal);
    resourceType = 'events';
    configuration = { mode: 'owned-calendar-metadata' };
  } else if (c.connectorId === 'slack') {
    const auth = secret as unknown as ProductivitySecret;
    if (resourceId === 'account') resourceId = auth.accountId;
    if (resourceId !== auth.accountId) throw conflict();
    resourceType = 'lifecycle';
    configuration = { teamId: auth.accountId };
  } else
    throw new AppError(400, 'BAD_REQUEST', 'Synchronization is unavailable for this connector.');
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const current = await connection(tx, p, w, c.id, true);
    if (current.authorizationRevision !== c.authorizationRevision) throw conflict();
    const existing = await tx.connectorSyncScope.findUnique({
      where: { connectionId_resourceType_resourceId: { connectionId, resourceType, resourceId } },
    });
    if (existing) return existing.id;
    if ((await tx.connectorSyncScope.count({ where: { connectionId } })) >= 10)
      throw new AppError(429, 'RATE_LIMITED', 'Resource-scope capacity reached.');
    const s = await tx.connectorSyncScope.create({
      data: {
        id: randomUUID(),
        workspaceId: w,
        ownerId: p.userId,
        connectionId,
        connectorId: c.connectorId,
        resourceType,
        resourceId,
        authorizationRevision: c.authorizationRevision,
        configuration: json(configuration),
        cycleId: randomUUID(),
      },
    });
    await audit(tx, p, w, 'connector.sync.scope.created', s.id);
    return s.id;
  });
}
export async function syncScopes(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId?: string,
): Promise<SyncScopeView[]> {
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const rows = await tx.connectorSyncScope.findMany({
      where: { workspaceId: w, ownerId: p.userId, ...(connectionId ? { connectionId } : {}) },
      take: 100,
      orderBy: { createdAt: 'desc' },
      include: {
        connection: {
          select: { status: true, providerMetadata: true, authorizationRevision: true },
        },
        _count: {
          select: {
            records: true,
            inbox: { where: { status: { in: ['QUEUED', 'RUNNING', 'RETRY_SCHEDULED'] } } },
          },
        },
      },
    });
    return rows.map((s) => ({
      id: s.id,
      connectionId: s.connectionId,
      connectorId: s.connectorId,
      resourceType: s.resourceType as SyncScopeView['resourceType'],
      resourceId: s.resourceId,
      status: s.status as SyncScopeView['status'],
      generation: s.generation,
      attempts: s.attempts,
      pages: s.pages,
      lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
      errorCode: s.errorCode,
      recordCount: s._count.records,
      pendingEvents: s._count.inbox,
      simulation: (s.connection.providerMetadata as { simulation?: boolean }).simulation === true,
      canSynchronize:
        s.resourceType !== 'lifecycle' &&
        s.connection.status === 'CONNECTED' &&
        s.connection.authorizationRevision === s.authorizationRevision &&
        process.env.CONNECTOR_SYNC_ENABLED === 'true' &&
        process.env.NODE_ENV !== 'production',
    }));
  });
}
export async function requestSync(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  resynchronize = false,
) {
  syncConfiguration();
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const s = await scope(tx, p, w, id);
    if (s.resourceType === 'lifecycle') throw conflict();
    if (
      s.status === 'CANCELLED' ||
      (['INVALIDATED', 'FAILED'].includes(s.status) && !resynchronize)
    )
      throw conflict();
    if (resynchronize && s.status === 'RUNNING') throw conflict();
    await tx.connectorSyncScope.update({
      where: { id },
      data: {
        requestedRevision: { increment: 1 },
        ...(resynchronize || !['RUNNING', 'QUEUED', 'RETRY_SCHEDULED'].includes(s.status)
          ? {
              status: 'QUEUED',
              attempts: 0,
              pages: 0,
              retryAt: null,
              errorCode: null,
              cycleId: randomUUID(),
              ...(resynchronize ? { cursor: Db.DbNull } : {}),
            }
          : {}),
      },
    });
    await audit(
      tx,
      p,
      w,
      resynchronize ? 'connector.sync.resync.authorized' : 'connector.sync.requested',
      id,
    );
    return { queued: true };
  });
}
export async function processSync(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
) {
  syncConfiguration();
  const token = randomUUID(),
    now = new Date();
  const claimed = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const s = await scope(tx, p, w, id);
    if (
      !(['QUEUED', 'RETRY_SCHEDULED'].includes(s.status) && (!s.retryAt || s.retryAt <= now)) &&
      !(s.status === 'RUNNING' && s.leaseUntil && s.leaseUntil <= now)
    )
      return null;
    if (s.attempts >= 30 || s.resourceType === 'lifecycle') {
      await tx.connectorSyncScope.update({
        where: { id },
        data: { status: 'FAILED', errorCode: 'RETRY_EXHAUSTED' },
      });
      return null;
    }
    return tx.connectorSyncScope.update({
      where: { id },
      data: {
        status: 'RUNNING',
        generation: { increment: 1 },
        attempts: { increment: 1 },
        claimedRevision: s.pages === 0 ? s.requestedRevision : s.claimedRevision,
        leaseToken: token,
        leaseUntil: new Date(Date.now() + 30000),
      },
    });
  });
  if (!claimed) return 'idle';
  try {
    const { connection: c, secret } = await providerCredential(
      db,
      p,
      w,
      claimed.connectionId,
      runtime,
    );
    if (c.authorizationRevision !== claimed.authorizationRevision)
      throw new ActionFailure('AUTHORIZATION');
    const cursor: SyncCursor = claimed.cursor
      ? (credentialStore().open(
          claimed.cursor as unknown as SealedCredential,
          context(w, p, id, claimed.authorizationRevision, 'sync', claimed.connectorId),
        ) as SyncCursor)
      : {};
    const page = await syncPage(
      runtime,
      claimed.connectorId,
      claimed.resourceId,
      secret,
      cursor,
      AbortSignal.timeout(15000),
    );
    return await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const current = await scope(tx, p, w, id);
      if (
        current.status !== 'RUNNING' ||
        current.generation !== claimed.generation ||
        current.leaseToken !== token ||
        !current.leaseUntil ||
        current.leaseUntil < new Date()
      )
        return 'stale';
      if (current.pages >= 10 || (page.more && current.pages >= 9))
        throw new ActionFailure('VALIDATION');
      const count = await tx.connectorSyncRecord.count({ where: { scopeId: id } }),
        known = await tx.connectorSyncRecord.findMany({
          where: { scopeId: id, externalId: { in: page.records.map((r) => r.id) } },
        });
      if (
        count + page.records.filter((r) => !known.some((k) => k.externalId === r.id)).length >
        1000
      )
        throw new ActionFailure('VALIDATION');
      for (const r of page.records) {
        const prior = known.find((k) => k.externalId === r.id);
        if (prior?.locallyErased) continue;
        if (
          prior &&
          prior.modifiedAt > r.modifiedAt &&
          !(r.deleted && r.modifiedAt.getTime() === 0)
        ) {
          await tx.connectorSyncRecord.update({
            where: { id: prior.id },
            data: { seenCycle: current.cycleId },
          });
          continue;
        }
        await tx.connectorSyncRecord.upsert({
          where: { scopeId_externalId: { scopeId: id, externalId: r.id } },
          create: {
            id: randomUUID(),
            workspaceId: w,
            ownerId: p.userId,
            scopeId: id,
            externalId: r.id,
            revision: r.revision,
            modifiedAt: r.modifiedAt,
            deleted: r.deleted,
            seenCycle: current.cycleId,
          },
          update: {
            revision: r.revision,
            modifiedAt: r.modifiedAt,
            deleted: r.deleted,
            seenCycle: current.cycleId,
          },
        });
      }
      if (!page.more && page.full)
        await tx.connectorSyncRecord.updateMany({
          where: { scopeId: id, seenCycle: { not: current.cycleId } },
          data: { deleted: true },
        });
      const again = !page.more && current.requestedRevision > claimed.claimedRevision;
      await tx.connectorSyncScope.update({
        where: { id },
        data: {
          cursor: json(
            credentialStore().seal(
              page.cursor,
              context(w, p, id, current.authorizationRevision, 'sync', current.connectorId),
            ),
          ),
          status: page.more || again ? 'QUEUED' : 'IDLE',
          pages: again ? 0 : { increment: 1 },
          ...(again ? { attempts: 0, cycleId: randomUUID() } : {}),
          leaseToken: null,
          leaseUntil: null,
          retryAt: null,
          errorCode: null,
          ...(!page.more ? { lastSuccessAt: new Date() } : {}),
        },
      });
      await audit(
        tx,
        p,
        w,
        page.more ? 'connector.sync.page.committed' : 'connector.sync.completed',
        id,
      );
      return page.more || again ? 'queued' : 'processed';
    });
  } catch (error) {
    const kind = error instanceof ActionFailure ? error.kind : 'TRANSIENT',
      invalid = error instanceof CursorInvalid;
    const status = invalid
      ? 'INVALIDATED'
      : ['TRANSIENT', 'RATE_LIMITED'].includes(kind) && claimed.attempts < 30
        ? 'RETRY_SCHEDULED'
        : 'FAILED';
    const recorded = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const current = await tx.connectorSyncScope.findUnique({ where: { id } });
      if (!current || current.generation !== claimed.generation || current.leaseToken !== token)
        return false;
      await tx.connectorSyncScope.update({
        where: { id },
        data: {
          status,
          errorCode: invalid ? 'CURSOR_INVALID' : kind,
          leaseToken: null,
          leaseUntil: null,
          retryAt:
            status === 'RETRY_SCHEDULED'
              ? new Date(
                  Date.now() +
                    Math.min(
                      3600000,
                      Math.max(
                        5000 * 2 ** Math.min(claimed.attempts, 6) +
                          Math.floor(Math.random() * 5000),
                        error instanceof ActionFailure ? error.retryAfterSeconds * 1000 : 0,
                      ),
                    ),
                )
              : null,
        },
      });
      await audit(
        tx,
        p,
        w,
        invalid ? 'connector.sync.cursor.invalidated' : 'connector.sync.failed',
        id,
      );
      return true;
    });
    return recorded ? status.toLowerCase() : 'stale';
  }
}
export async function processInbox(db: PrismaClient, p: AuthPrincipal, w: string, id: string) {
  syncConfiguration();
  const token = randomUUID();
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const e = await tx.connectorWebhookInbox.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId },
    });
    if (!e) throw missing();
    if (
      !(
        ['QUEUED', 'RETRY_SCHEDULED'].includes(e.status) &&
        (!e.retryAt || e.retryAt <= new Date())
      ) &&
      !(e.status === 'RUNNING' && e.leaseUntil && e.leaseUntil <= new Date())
    )
      return 'idle';
    if (!e.verified || e.attempts >= 3 || e.expiresAt <= new Date()) {
      await tx.connectorWebhookInbox.update({
        where: { id },
        data: { status: 'FAILED', errorCode: 'EXPIRED_OR_EXHAUSTED' },
      });
      return 'failed';
    }
    const s = await tx.connectorSyncScope.findUnique({ where: { id: e.scopeId } });
    if (!s) throw missing();
    const c = await tx.integrationConnection.findUnique({ where: { id: s.connectionId } });
    if (!c || c.status !== 'CONNECTED' || c.authorizationRevision !== s.authorizationRevision) {
      await tx.connectorWebhookInbox.update({
        where: { id },
        data: { status: 'IGNORED', processedAt: new Date(), errorCode: 'CONNECTION_CHANGED' },
      });
      return 'ignored';
    }
    await tx.connectorWebhookInbox.update({
      where: { id },
      data: {
        status: 'RUNNING',
        leaseToken: token,
        generation: { increment: 1 },
        attempts: { increment: 1 },
      },
    });
    if (e.eventType === 'github.installation.revoked' || e.eventType === 'slack.app_uninstalled') {
      await tx.integrationConnection.update({
        where: { id: c.id },
        data: { status: 'REVOKED', credential: Db.DbNull, authorizationRevision: { increment: 1 } },
      });
      await audit(tx, p, w, 'connector.connection.revoked.by-provider', c.id);
    } else if (e.eventType === 'github.issues') {
      await tx.connectorSyncScope.update({
        where: { id: s.id },
        data: {
          requestedRevision: { increment: 1 },
          ...(['RUNNING', 'QUEUED', 'RETRY_SCHEDULED', 'INVALIDATED', 'FAILED'].includes(s.status)
            ? {}
            : {
                status: 'QUEUED',
                attempts: 0,
                pages: 0,
                errorCode: null,
                retryAt: null,
                cycleId: randomUUID(),
              }),
        },
      });
    } else throw conflict();
    await tx.connectorWebhookInbox.update({
      where: { id },
      data: { status: 'PROCESSED', processedAt: new Date(), leaseToken: null, leaseUntil: null },
    });
    await audit(tx, p, w, 'connector.webhook.processed', id);
    return 'processed';
  });
}
