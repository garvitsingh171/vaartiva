import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object } from '../meeting/agenda.routes.js';

export function activityCursor(value: unknown): { createdAt: Date; id: string } | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length > 200) throw badCursor();
  try {
    const [date, key, extra] = Buffer.from(value, 'base64url').toString().split('|');
    if (extra !== undefined || !date || !key) throw badCursor();
    const createdAt = new Date(date);
    if (createdAt.toISOString() !== date) throw badCursor();
    return { createdAt, id: id(key, 'cursor') };
  } catch {
    throw badCursor();
  }
}
const badCursor = () => new AppError(400, 'BAD_REQUEST', 'Invalid activity cursor.');
const cursorFor = (row: { createdAt: Date; id: string }) =>
  Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64url');
const before = (cursor: ReturnType<typeof activityCursor>) =>
  cursor
    ? {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }
    : {};
const selection = {
  id: true,
  eventType: true,
  workspaceId: true,
  meetingId: true,
  occurrenceId: true,
  resourceType: true,
  resourceId: true,
  actorUserId: true,
  createdAt: true,
} as const;

export function createActivityRouter(deps: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(deps.auth, deps.database), requireSameOrigin(deps.publicOrigin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/me/notifications', async (req, res) => {
    object(req.query, ['cursor', 'unread']);
    if (req.query.unread !== undefined && req.query.unread !== 'true')
      throw new AppError(400, 'BAD_REQUEST', 'Invalid unread filter.');
    const cursor = activityCursor(req.query.cursor);
    const result = await withAuthorizationContext(
      deps.database,
      { kind: 'registered', principal: req.principal! },
      async (tx) => {
        const rows = await tx.userNotification.findMany({
          where: {
            recipientUserId: req.principal!.userId,
            ...before(cursor),
            ...(req.query.unread ? { readAt: null } : {}),
          },
          select: { id: true, createdAt: true, readAt: true, activity: { select: selection } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 21,
        });
        const unreadCount = await tx.userNotification.count({
          where: { recipientUserId: req.principal!.userId, readAt: null },
        });
        return {
          notifications: rows.slice(0, 20),
          unreadCount,
          nextCursor: rows.length > 20 ? cursorFor(rows[19]!) : null,
        };
      },
    );
    res.json(result);
  });
  router.post('/me/notifications/read', async (req, res) => {
    const data = object(req.body, ['ids', 'all']);
    if (
      (data.all === true) === Array.isArray(data.ids) ||
      (data.all !== undefined && data.all !== true)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Choose notification IDs or all.');
    let ids: string[] | undefined;
    if (Array.isArray(data.ids)) {
      if (!data.ids.length || data.ids.length > 100)
        throw new AppError(400, 'BAD_REQUEST', 'Choose 1 to 100 notifications.');
      ids = data.ids.map((value) =>
        id(typeof value === 'string' ? value : undefined, 'notification ID'),
      );
    }
    await enforceRateLimit(deps.database, `notification-read:${req.principal!.userId}`, 60000, 60);
    const count = await withAuthorizationContext(
      deps.database,
      { kind: 'registered', principal: req.principal! },
      async (tx) => {
        return tx.userNotification.updateMany({
          where: {
            recipientUserId: req.principal!.userId,
            readAt: null,
            ...(ids ? { id: { in: ids } } : {}),
          },
          data: { readAt: new Date() },
        });
      },
    );
    res.json({ updated: count.count });
  });
  router.get('/workspaces/:workspaceId/activity', async (req, res) => {
    object(req.query, ['cursor', 'meetingId']);
    const workspaceId = id(req.params.workspaceId, 'workspace ID');
    const meetingId =
      req.query.meetingId === undefined
        ? null
        : id(
            typeof req.query.meetingId === 'string' ? req.query.meetingId : undefined,
            'meeting ID',
          );
    const cursor = activityCursor(req.query.cursor);
    const rows = await withAuthorizationContext(
      deps.database,
      { kind: 'registered', principal: req.principal!, workspaceId },
      (tx) =>
        tx.collaborationActivity.findMany({
          where: { workspaceId, meetingId, ...before(cursor) },
          select: selection,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 21,
        }),
    );
    res.json({
      activities: rows.slice(0, 20),
      nextCursor: rows.length > 20 ? cursorFor(rows[19]!) : null,
    });
  });
  // Reconciliation stream carries no private payload. Durable inbox remains authority.
  router.get('/me/notifications/events', async (req, res) => {
    object(req.query, []);
    if (res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    res
      .status(200)
      .set({
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      .flushHeaders();
    let busy = false;
    const tick = async () => {
      if (busy || res.destroyed) return;
      busy = true;
      try {
        const active = await withAuthorizationContext(
          deps.database,
          { kind: 'registered', principal: req.principal! },
          async (tx) =>
            tx.$queryRaw<
              { active: boolean }[]
            >`SELECT vaartiva_registered_user_id() IS NOT NULL AS active`,
        );
        if (res.destroyed || res.writableEnded) return;
        if (!active[0]?.active) {
          res.end();
          return;
        }
        if (!res.write('event: agenda.reconcile\ndata: {}\n\n')) res.end();
      } catch {
        res.end();
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void tick(), 15000);
    timer.unref();
    res.once('close', () => clearInterval(timer));
    await tick();
  });
  return router;
}
