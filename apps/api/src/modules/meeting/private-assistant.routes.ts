import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import type { PrismaClient } from '../../database/client.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object, occurrence } from './agenda.routes.js';
import { question } from './assistant.service.js';
import {
  listPrivateConversations,
  createPrivateConversation,
  privateConversationSnapshot,
  sendPrivateMessage,
  cancelPrivateMessage,
  deletePrivateConversation,
} from './private-assistant.service.js';

export function createPrivateAssistantRouter(d: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const r = Router();
  r.use(requireAuth(d.auth, d.database), requireSameOrigin(d.publicOrigin));
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const base = '/:workspaceId/private-assistant';
  r.get(base, async (req, res) => {
    await enforceRateLimit(d.database, `private-list:${req.principal!.userId}`, 60000, 60);
    if (Object.keys(req.query).some((k) => !['meetingId', 'occurrenceId'].includes(k)))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid conversation query.');
    res.json(
      await listPrivateConversations(d.database, req.principal!, {
        workspaceId: id(req.params.workspaceId, 'workspace ID'),
        meetingId: id(req.query.meetingId as string, 'meeting ID'),
        occurrenceId: occurrence(req.query.occurrenceId) ?? null,
      }),
    );
  });
  r.post(base, async (req, res) => {
    const b = object(req.body, ['requestId', 'meetingId', 'occurrenceId']);
    const w = id(req.params.workspaceId, 'workspace ID');
    await enforceRateLimit(d.database, `private-create:${req.principal!.userId}:${w}`, 60000, 10);
    res.status(201).json(
      await createPrivateConversation(
        d.database,
        req.principal!,
        {
          workspaceId: w,
          meetingId: id(b.meetingId as string, 'meeting ID'),
          occurrenceId: occurrence(b.occurrenceId) ?? null,
        },
        id(b.requestId as string, 'request ID'),
      ),
    );
  });
  r.get(`${base}/:conversationId`, async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      c = id(req.params.conversationId, 'conversation ID');
    await enforceRateLimit(d.database, `private-read:${req.principal!.userId}:${w}`, 60000, 90);
    res.json(await privateConversationSnapshot(d.database, req.principal!, w, c));
  });
  r.get(`${base}/:conversationId/events`, async (req, res) => {
    const w = id(req.params.workspaceId, 'workspace ID'),
      c = id(req.params.conversationId, 'conversation ID'),
      p = req.principal!;
    await enforceRateLimit(d.database, `private-stream:${p.userId}:${w}`, 60000, 10);
    let snapshot = await privateConversationSnapshot(d.database, p, w, c);
    if (res.destroyed || res.writableEnded || res.socket?.destroyed) return;
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'Content-Encoding': 'identity',
    });
    res.flushHeaders();
    let active = true,
      timer: ReturnType<typeof setTimeout>,
      version = 0;
    const deadline = Date.now() + 55000;
    const send = async () => {
      if (!active) return;
      if (res.writableNeedDrain) {
        // A slow reader missed a refresh. Reconnect to a fresh authorized snapshot.
        res.end();
        return;
      }
      try {
        if (version) snapshot = await privateConversationSnapshot(d.database, p, w, c);
        if (!active) return;
        res.write(`id: ${++version}\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
        if (Date.now() >= deadline) {
          res.end();
          return;
        }
        timer = setTimeout(
          () => void send(),
          snapshot.messages.some((m) => ['QUEUED', 'PROCESSING'].includes(m.status)) ? 2000 : 5000,
        );
        timer.unref();
      } catch {
        if (active) {
          res.write('event: unavailable\ndata: {}\n\n');
          res.end();
        }
      }
    };
    res.once('close', () => {
      active = false;
      clearTimeout(timer);
    });
    await send();
  });
  r.post(`${base}/:conversationId/messages`, async (req, res) => {
    const b = object(req.body, ['requestId', 'question', 'agentId', 'destination', 'delegationId']),
      w = id(req.params.workspaceId, 'workspace ID');
    if (
      b.destination !== undefined &&
      !['PRIVATE_ASSISTANT_TEXT', 'PRIVATE_WHISPER_TEXT'].includes(b.destination as string)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Choose a supported private text destination.');
    const delegationId =
      b.delegationId === undefined ? undefined : id(b.delegationId as string, 'delegation ID');
    const agent = b.agentId ?? 'knowledge-specialist';
    if (agent !== 'knowledge-specialist' && agent !== 'decision-analyst')
      throw new AppError(400, 'BAD_REQUEST', 'Choose a supported private assistant.');
    await enforceRateLimit(
      d.database,
      `private-inference:${req.principal!.userId}:${w}`,
      86400000,
      20,
    );
    res.status(202).json(
      await sendPrivateMessage(
        d.database,
        req.principal!,
        w,
        id(req.params.conversationId, 'conversation ID'),
        id(b.requestId as string, 'request ID'),
        question(b.question),
        agent,
        undefined,
        {
          destination: b.destination as
            | 'PRIVATE_ASSISTANT_TEXT'
            | 'PRIVATE_WHISPER_TEXT'
            | undefined,
          delegationId,
        },
      ),
    );
  });
  r.post(`${base}/:conversationId/messages/:messageId/cancel`, async (req, res) => {
    object(req.body, []);
    await enforceRateLimit(d.database, `private-cancel:${req.principal!.userId}`, 60000, 30);
    res.json(
      await cancelPrivateMessage(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.conversationId, 'conversation ID'),
        id(req.params.messageId, 'message ID'),
      ),
    );
  });
  r.delete(`${base}/:conversationId`, async (req, res) => {
    await enforceRateLimit(d.database, `private-delete:${req.principal!.userId}`, 60000, 20);
    res.json(
      await deletePrivateConversation(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.conversationId, 'conversation ID'),
      ),
    );
  });
  return r;
}
