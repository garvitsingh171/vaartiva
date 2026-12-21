import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import type { PrismaClient } from '../../database/client.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object, occurrence } from './agenda.routes.js';
import { aiState, withAssistant } from './assistant.service.js';
import {
  meetingAgentRoster,
  registerMeetingAgent,
  setMeetingAgent,
  createDelegation,
  listDelegations,
  revokeDelegation,
  requestAgentSpeech,
} from './meeting-agents.service.js';
import { authorizeAgent } from './agent-context.js';
export function createMeetingAgentsRouter(d: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const r = Router();
  r.use(requireAuth(d.auth, d.database), requireSameOrigin(d.publicOrigin));
  r.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    void enforceRateLimit(d.database, `meeting-agents:${req.principal!.userId}`, 60000, 90).then(
      () => next(),
      next,
    );
  });
  const base = '/:meetingId/agents';
  async function scope(req: import('express').Request, mid: string, occ: unknown) {
    const data = { principal: req.principal! };
    return withAssistant(d.database, data.principal, mid, async (tx) => {
      const c = await tx.meeting.findUnique({ where: { id: mid }, select: { workspaceId: true } });
      if (!c) throw new AppError(404, 'NOT_FOUND', 'Meeting unavailable.');
      return { workspaceId: c.workspaceId, meetingId: mid, occurrenceId: occurrence(occ) ?? null };
    });
  }
  r.get(base, async (req, res) => {
    if (Object.keys(req.query).some((k) => k !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid roster query.');
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), req.query.occurrenceId);
    res.json(await meetingAgentRoster(d.database, req.principal!, s));
  });
  r.post(base, async (req, res) => {
    const b = object(req.body, ['definitionId', 'version', 'visibility', 'occurrenceId']);
    if (
      typeof b.definitionId !== 'string' ||
      b.version !== '1.0.0' ||
      !['PUBLIC', 'PRIVATE', 'BACKGROUND'].includes(b.visibility as string)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Select a supported agent definition and visibility.');
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), b.occurrenceId);
    res
      .status(201)
      .json(
        await registerMeetingAgent(
          d.database,
          req.principal!,
          s,
          b.definitionId,
          b.visibility as 'PUBLIC' | 'PRIVATE' | 'BACKGROUND',
        ),
      );
  });
  r.put(`${base}/instances/:instanceId`, async (req, res) => {
    const b = object(req.body, ['occurrenceId', 'expectedRevision', 'enabled']);
    if (
      typeof b.enabled !== 'boolean' ||
      !Number.isSafeInteger(b.expectedRevision) ||
      Number(b.expectedRevision) < 1 ||
      Number(b.expectedRevision) > 2147483646
    )
      throw new AppError(400, 'BAD_REQUEST', 'Current revision and enabled state required.');
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), b.occurrenceId);
    res.json(
      await setMeetingAgent(
        d.database,
        req.principal!,
        s,
        id(req.params.instanceId, 'agent ID'),
        Number(b.expectedRevision),
        b.enabled,
      ),
    );
  });
  r.get(`${base}/delegations`, async (req, res) => {
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), req.query.occurrenceId);
    res.json(await listDelegations(d.database, req.principal!, s));
  });
  r.post(`${base}/delegations`, async (req, res) => {
    const b = object(req.body, [
      'requestId',
      'occurrenceId',
      'agentInstanceId',
      'capability',
      'expiresAt',
    ]);
    if (typeof b.capability !== 'string' || typeof b.expiresAt !== 'string')
      throw new AppError(400, 'BAD_REQUEST', 'Capability and expiration required.');
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), b.occurrenceId);
    res
      .status(201)
      .json(
        await createDelegation(
          d.database,
          req.principal!,
          s,
          id(b.requestId as string, 'request ID'),
          id(b.agentInstanceId as string, 'agent ID'),
          b.capability,
          new Date(b.expiresAt),
        ),
      );
  });
  r.delete(`${base}/delegations/:delegationId`, async (req, res) => {
    const b = object(req.body, ['occurrenceId']);
    const s = await scope(req, id(req.params.meetingId, 'meeting ID'), b.occurrenceId);
    res.json(
      await revokeDelegation(
        d.database,
        req.principal!,
        s,
        id(req.params.delegationId, 'delegation ID'),
      ),
    );
  });
  r.post(`${base}/instances/:instanceId/speech`, async (req, res) => {
    const b = object(req.body, ['sessionId', 'suggestionId', 'requestId']);
    res
      .status(202)
      .json(
        await requestAgentSpeech(
          d.database,
          req.principal!,
          id(req.params.meetingId, 'meeting ID'),
          id(b.sessionId as string, 'session ID'),
          id(req.params.instanceId, 'agent ID'),
          id(b.suggestionId as string, 'suggestion ID'),
          id(b.requestId as string, 'request ID'),
        ),
      );
  });
  r.get(`${base}/floor`, async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      sid = id(req.query.sessionId as string, 'session ID'),
      s = await scope(req, mid, req.query.occurrenceId);
    await authorizeAgent(d.database, req.principal!, s);
    const actual = await aiState(d.database, req.principal!, mid, sid);
    if ((actual.occurrenceId ?? null) !== s.occurrenceId)
      throw new AppError(404, 'NOT_FOUND', 'Floor unavailable.');
    res.json(
      await withAssistant(d.database, req.principal!, mid, async (tx) => {
        const [row] = await tx.$queryRaw<
          { state: unknown }[]
        >`SELECT vaartiva_agent_floor_state(${sid}::uuid) AS state`;
        return row!.state;
      }),
    );
  });
  return r;
}
