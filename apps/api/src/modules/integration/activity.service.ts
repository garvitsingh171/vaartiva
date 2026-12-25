import { expireProposals } from './proposal.service.js';
import { createHash } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type {
  Prisma,
  ConnectorActionProposal,
  ConnectorActionExecution,
} from '../../database/generated/prisma/client.js';
import type {
  ProposalEnvelope,
  ActionExecutionStatus,
  ActionResult,
} from '@vaartiva/contracts/connectors';
import type {
  ActionHistoryItem,
  ActionHistoryDetail,
  HistoryPage,
  IntegrationHealth,
  IntegrationAuditItem,
} from '@vaartiva/contracts/integration-lifecycle';
import { AppError } from '../../middleware/app-error.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { withIntegration, missing } from './integration-context.js';
import { syncScopes } from './sync.service.js';
import { connectorRegistry } from './reference.js';
import { proposalDigest } from './integrity.js';
import { validateProductivitySource } from './productivity-sources.js';
import { authorizeActionSources } from './action-proposals.js';
export interface ActivityFilter {
  limit: number;
  cursor?: string;
  connectorId?: string;
  approvalStatus?: string;
  executionStatus?: string;
  from?: string;
  to?: string;
}
const invalid = () => new AppError(400, 'BAD_REQUEST', 'Invalid integration activity filters.');
export function activityFilter(query: Record<string, unknown>): ActivityFilter {
  const keys = [
    'limit',
    'cursor',
    'connectorId',
    'approvalStatus',
    'executionStatus',
    'from',
    'to',
  ];
  if (
    Object.keys(query).some((k) => !keys.includes(k)) ||
    Object.values(query).some((v) => typeof v !== 'string')
  )
    throw invalid();
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw invalid();
  const result = { ...query, limit } as ActivityFilter;
  if (result.cursor && !/^[A-Za-z0-9_-]{1,1000}$/.test(result.cursor)) throw invalid();
  if (
    result.connectorId &&
    !connectorRegistry()
      .list()
      .some((d) => d.id === result.connectorId)
  )
    throw invalid();
  if (
    result.approvalStatus &&
    !['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'INVALIDATED'].includes(result.approvalStatus)
  )
    throw invalid();
  if (
    result.executionStatus &&
    ![
      'QUEUED',
      'RUNNING',
      'SUCCEEDED',
      'FAILED',
      'CANCELLED',
      'RETRY_SCHEDULED',
      'RECONCILIATION_REQUIRED',
    ].includes(result.executionStatus)
  )
    throw invalid();
  for (const field of ['from', 'to'] as const)
    if (
      result[field] &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(result[field]) ||
        !Number.isFinite(Date.parse(result[field])))
    )
      throw invalid();
  if (result.from && result.to && Date.parse(result.from) > Date.parse(result.to)) throw invalid();
  return result;
}
function fingerprint(w: string, p: AuthPrincipal, f: ActivityFilter) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        w,
        p.userId,
        f.connectorId ?? null,
        f.approvalStatus ?? null,
        f.executionStatus ?? null,
        f.from ?? null,
        f.to ?? null,
        f.limit,
      ]),
    )
    .digest('hex');
}
function pagination(w: string, p: AuthPrincipal, f: ActivityFilter) {
  if (!f.cursor) return undefined;
  try {
    const value = JSON.parse(Buffer.from(f.cursor, 'base64url').toString('utf8')) as {
      date: string;
      id: string;
      filter: string;
    };
    if (
      value.filter !== fingerprint(w, p, f) ||
      !/^[a-f0-9-]{36}$/.test(value.id) ||
      !Number.isFinite(Date.parse(value.date))
    )
      throw invalid();
    return { createdAt: new Date(value.date), id: value.id };
  } catch {
    throw invalid();
  }
}
type Row = ConnectorActionProposal & { actionExecution: ConnectorActionExecution | null };
async function historyItem(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  row: Row,
): Promise<{ item: ActionHistoryItem; envelope: ProposalEnvelope | null; digest: string | null }> {
  const e = row.envelope as unknown as ProposalEnvelope;
  const [current] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT vaartiva_connector_proposal_current(${row.id}::uuid) AS ok`;
  let allowed = current?.ok === true && proposalDigest(e) === row.digest;
  if (allowed)
    try {
      if (e.source) await validateProductivitySource(tx, p, w, e);
      else await authorizeActionSources(tx, p, w, e.executionId!);
    } catch (error) {
      if (error instanceof AppError && [400, 403, 404, 409].includes(error.status)) allowed = false;
      else throw error;
    }
  const x = row.actionExecution,
    payload = e.payload as { title?: unknown; name?: unknown };
  const status =
    !allowed && ['PENDING', 'APPROVED'].includes(row.status)
      ? 'INVALIDATED'
      : row.status === 'PENDING' && row.expiresAt <= new Date()
        ? 'EXPIRED'
        : row.status;
  return {
    item: {
      proposalId: row.id,
      title: allowed
        ? String(payload.title ?? payload.name ?? e.capabilityId).slice(0, 200)
        : 'Source unavailable',
      connectorId: e.connectorId,
      origin: e.agentId === 'human' ? 'Human owner' : e.agentId,
      approvalStatus: status as ActionHistoryItem['approvalStatus'],
      executionStatus: (x?.status as ActionExecutionStatus) ?? null,
      executionId: x?.id ?? null,
      createdAt: row.createdAt.toISOString(),
      completedAt: x?.completedAt?.toISOString() ?? null,
      errorCode: x?.errorCode ?? null,
      result: allowed ? ((x?.result as unknown as ActionResult) ?? null) : null,
      sourceAvailable: allowed,
    },
    envelope: allowed ? e : null,
    digest: allowed ? row.digest : null,
  };
}
export async function actionHistory(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  f: ActivityFilter,
): Promise<HistoryPage> {
  const after = pagination(w, p, f);
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    await expireProposals(tx, p, w);
    const where: Prisma.ConnectorActionProposalWhereInput = {
      workspaceId: w,
      ownerId: p.userId,
      ...(f.connectorId ? { connection: { connectorId: f.connectorId } } : {}),
      ...(f.approvalStatus ? { status: f.approvalStatus } : {}),
      ...(f.executionStatus ? { actionExecution: { status: f.executionStatus } } : {}),
      ...(f.from || f.to
        ? {
            createdAt: {
              ...(f.from ? { gte: new Date(f.from) } : {}),
              ...(f.to ? { lte: new Date(f.to) } : {}),
            },
          }
        : {}),
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } },
            ],
          }
        : {}),
    };
    const rows = await tx.connectorActionProposal.findMany({
        where,
        include: { actionExecution: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: f.limit + 1,
      }),
      page = rows.slice(0, f.limit),
      items = [];
    for (const row of page) items.push((await historyItem(tx, p, w, row)).item);
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > f.limit && last
          ? Buffer.from(
              JSON.stringify({
                date: last.createdAt.toISOString(),
                id: last.id,
                filter: fingerprint(w, p, f),
              }),
            ).toString('base64url')
          : null,
    };
  });
}
export function actionHistoryDetail(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
): Promise<ActionHistoryDetail> {
  return withIntegration(db, p, w, 'connector.approve', async (tx) => {
    const row = await tx.connectorActionProposal.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId },
      include: { actionExecution: true },
    });
    if (!row) throw missing();
    return historyItem(tx, p, w, row);
  });
}
export async function integrationHealth(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
): Promise<{ connections: IntegrationHealth[] }> {
  const scopes = await syncScopes(db, p, w);
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const connections = await tx.integrationConnection.findMany({
        where: { workspaceId: w, ownerId: p.userId },
        take: 100,
      }),
      definitions = connectorRegistry().list();
    return {
      connections: connections.map((c) => {
        const def = definitions.find(
            (d) => d.id === c.connectorId && d.version === c.connectorVersion,
          ),
          live = (c.providerMetadata as { simulation?: boolean }).simulation === false;
        const configKey =
          c.connectorId === 'github'
            ? 'GITHUB_APP'
            : c.connectorId.replaceAll('-', '_').toUpperCase();
        const availability =
          c.status === 'REVOKED'
            ? 'REVOKED'
            : c.status === 'REAUTHORIZATION_REQUIRED' || (c.expiresAt && c.expiresAt <= new Date())
              ? 'REAUTHORIZATION_REQUIRED'
              : !def?.enabled
                ? 'CAPABILITY_DISABLED'
                : live && !process.env[`${configKey}_CLIENT_ID`]
                  ? 'CONFIGURATION_REQUIRED'
                  : 'ACTIVE';
        return {
          connectionId: c.id,
          availability,
          realExecution: live ? 'OPERATOR_APPROVAL_REQUIRED' : 'DISABLED',
          synchronization: ['github', 'google-calendar', 'slack'].includes(c.connectorId)
            ? 'SUPPORTED'
            : 'UNAVAILABLE',
          scopes: scopes.filter((s) => s.connectionId === c.id),
        } as IntegrationHealth;
      }),
    };
  });
}
export function integrationAudit(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  security: boolean,
  limit = 20,
  before?: string,
): Promise<{ items: IntegrationAuditItem[]; nextCursor: string | null }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw invalid();
  let cursor: { time: string; id: string } | undefined;
  if (before)
    try {
      cursor = JSON.parse(Buffer.from(before, 'base64url').toString('utf8')) as typeof cursor;
      if (
        !cursor ||
        !/^[a-f0-9-]{36}$/.test(cursor.id) ||
        !Number.isFinite(Date.parse(cursor.time))
      )
        throw invalid();
    } catch {
      throw invalid();
    }
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (security && !['OWNER', 'ADMIN'].includes(member?.role ?? ''))
      throw new AppError(
        403,
        'FORBIDDEN',
        'Security audit access requires an owner or administrator role.',
      );
    if (cursor) {
      const anchor = await tx.accessAudit.findFirst({
        where: {
          id: cursor.id,
          workspaceId: w,
          actorUserId: p.userId,
          targetType: 'connector',
          action: { startsWith: 'connector.' },
        },
        select: { id: true },
      });
      if (!anchor) throw invalid();
    }
    // Compare database timestamps directly: JS Date would truncate PostgreSQL microseconds.
    const rows = await tx.$queryRaw<
      { id: string; action: string; targetId: string; occurredAt: Date }[]
    >`
      SELECT id,action,target_id AS "targetId",occurred_at AS "occurredAt" FROM access_audits
      WHERE workspace_id=${w}::uuid AND actor_user_id=${p.userId}::uuid AND target_type='connector' AND action LIKE 'connector.%'
      AND (${cursor?.id ?? null}::uuid IS NULL OR (occurred_at,id)<(SELECT occurred_at,id FROM access_audits WHERE id=${cursor?.id ?? null}::uuid AND workspace_id=${w}::uuid AND actor_user_id=${p.userId}::uuid))
      ORDER BY occurred_at DESC,id DESC LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit),
      last = page.at(-1);
    return {
      items: page.map((r) => ({
        id: r.id,
        action: r.action,
        targetId: security ? r.targetId : null,
        occurredAt: r.occurredAt.toISOString(),
        category: security ? ('SECURITY' as const) : ('OWN_ACTIVITY' as const),
      })),
      nextCursor:
        rows.length > limit && last
          ? Buffer.from(
              JSON.stringify({ time: last.occurredAt.toISOString(), id: last.id }),
            ).toString('base64url')
          : null,
    };
  });
}
