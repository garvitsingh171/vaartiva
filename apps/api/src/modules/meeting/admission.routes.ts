import { meetingLinks } from './meeting-links.js';
import { Router } from 'express';
import type { Response } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { subscribeAdmission, type AdmissionEvent } from './admission.events.js';
import {
  cancelAdmission,
  decideAdmission,
  getAdmission,
  listHostAdmissions,
  requestAdmission,
  resolveMeetingInvitation,
} from './admission.service.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^(?:mi|gi)_[A-Za-z0-9_-]{43}$/;
function id(value: string): string {
  if (!uuid.test(value)) throw new AppError(400, 'BAD_REQUEST', 'Invalid identifier.');
  return value;
}
function credentials(value: unknown): { token: string; passcode: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation request.');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !['token', 'passcode'].includes(key)) ||
    typeof input.token !== 'string' ||
    !tokenPattern.test(input.token) ||
    (input.passcode !== undefined &&
      (typeof input.passcode !== 'string' || !/^\d{6}$/.test(input.passcode)))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation request.');
  return { token: input.token, passcode: (input.passcode as string | undefined) ?? null };
}
function empty(value: unknown): void {
  if (
    value !== undefined &&
    (typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length)
  )
    throw new AppError(400, 'BAD_REQUEST', 'No request fields are accepted.');
}

export function streamAdmissionEvents(
  response: Response,
  key: string,
  verify: () => Promise<unknown>,
) {
  // Authorization may outlive the client. A past close event will never fire again.
  if (response.destroyed || response.writableEnded || response.socket?.destroyed) return;
  response.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'private, no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  response.write('retry: 3000\n\n');
  let active = true;
  const send = (event: AdmissionEvent) => {
    void verify()
      .then(() => {
        if (active && !response.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`))
          response.end();
      })
      .catch(() => response.end());
  };
  const unsubscribe = subscribeAdmission(key, send);
  const heartbeat = setInterval(() => {
    void verify()
      .then(() => {
        if (active && !response.write(': heartbeat\n\n')) response.end();
      })
      .catch(() => response.end());
  }, 15_000);
  const renew = setTimeout(() => response.end(), 60_000);
  heartbeat.unref();
  renew.unref();
  response.once('close', () => {
    active = false;
    unsubscribe();
    clearInterval(heartbeat);
    clearTimeout(renew);
  });
}

export function createAdmissionRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  sendMeetingInvitation?: (to: string, url: string) => Promise<void>;
}) {
  const invitation = Router();
  const meeting = Router();
  for (const router of [invitation, meeting]) {
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
    router.use(requireAuth(dependencies.auth, dependencies.database));
    router.use(requireSameOrigin(dependencies.publicOrigin));
  }
  const limit = (userId: string) =>
    enforceRateLimit(dependencies.database, `meeting-admission:${userId}`, 60_000, 10);
  const linksPath = '/:meetingId/access-links';
  meeting.get(linksPath, async (req, res) => {
    res.json({
      links: await meetingLinks(
        dependencies.database,
        req.principal!,
        id(req.params.meetingId),
      ).list(),
    });
  });
  meeting.post(linksPath, async (req, res) => {
    const input: unknown = req.body;
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((k) => !['email', 'replaceId'].includes(k))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting invitation.');
    const recipient =
      'email' in input
        ? typeof input.email === 'string'
          ? input.email.toLowerCase().trim()
          : ''
        : null;
    if (
      recipient !== null &&
      (recipient.length > 254 ||
        !/^[^\s@,;<>:"\\]+@[^\s@,;<>:"\\]+\.[^\s@,;<>:"\\]+$/.test(recipient) ||
        /[\p{Cc}]/u.test(recipient))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Enter a single email address.');
    const replaceId =
      'replaceId' in input
        ? id(typeof input.replaceId === 'string' && recipient ? input.replaceId : '')
        : undefined;
    const send = dependencies.sendMeetingInvitation;
    if (!send) throw new AppError(503, 'UNAVAILABLE', 'Meeting invitations are unavailable.');
    await enforceRateLimit(
      dependencies.database,
      'meeting-link:' + req.principal!.userId,
      3600000,
      40,
    );
    res
      .status(201)
      .json(
        await meetingLinks(dependencies.database, req.principal!, id(req.params.meetingId)).issue(
          recipient,
          dependencies.publicOrigin,
          send,
          replaceId,
        ),
      );
  });
  meeting.delete('/:meetingId/access-links/:linkId', async (req, res) => {
    await meetingLinks(dependencies.database, req.principal!, id(req.params.meetingId)).revoke(
      id(req.params.linkId),
    );
    res.json({ revoked: true });
  });
  invitation.post('/resolve', async (request, response) => {
    const input = credentials(request.body);
    await limit(request.principal!.userId);
    response.json(
      await resolveMeetingInvitation(
        dependencies.database,
        request.principal!,
        input.token,
        input.passcode,
      ),
    );
  });
  invitation.post('/admissions', async (request, response) => {
    const input = credentials(request.body);
    await limit(request.principal!.userId);
    const result = await requestAdmission(
      dependencies.database,
      request.principal!,
      input.token,
      input.passcode,
    );
    response.status(202).json(result);
  });
  meeting.get('/:meetingId/admissions/events', async (request, response) => {
    const meetingId = id(request.params.meetingId);
    const principal = request.principal!;
    await listHostAdmissions(dependencies.database, principal, meetingId);
    streamAdmissionEvents(response, `host:${meetingId}`, () =>
      listHostAdmissions(dependencies.database, principal, meetingId),
    );
  });
  meeting.get('/:meetingId/admissions/:admissionId/events', async (request, response) => {
    const meetingId = id(request.params.meetingId);
    const admissionId = id(request.params.admissionId);
    const principal: AuthPrincipal = request.principal!;
    await getAdmission(dependencies.database, principal, meetingId, admissionId);
    streamAdmissionEvents(response, `user:${principal.userId}:${admissionId}`, () =>
      getAdmission(dependencies.database, principal, meetingId, admissionId),
    );
  });
  meeting.get('/:meetingId/admissions', async (request, response) => {
    if (Object.keys(request.query).length)
      throw new AppError(400, 'BAD_REQUEST', 'Unsupported query.');
    response.json(
      await listHostAdmissions(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
      ),
    );
  });
  meeting.get('/:meetingId/admissions/:admissionId', async (request, response) => {
    response.json(
      await getAdmission(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        id(request.params.admissionId),
      ),
    );
  });
  meeting.post('/:meetingId/admissions/:admissionId/cancel', async (request, response) => {
    empty(request.body);
    response.json(
      await cancelAdmission(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        id(request.params.admissionId),
      ),
    );
  });
  for (const action of ['admit', 'deny'] as const) {
    meeting.post(`/:meetingId/admissions/:admissionId/${action}`, async (request, response) => {
      empty(request.body);
      response.json(
        await decideAdmission(
          dependencies.database,
          request.principal!,
          id(request.params.meetingId),
          id(request.params.admissionId),
          action,
        ),
      );
    });
  }
  return { invitation, meeting };
}
