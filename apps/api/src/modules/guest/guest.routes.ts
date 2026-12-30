import { fromNodeHeaders } from 'better-auth/node';
import type { WaitingState } from '../meeting/admission.service.js';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { authorize } from '../../authorization/policy.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  changeGuestAdmission,
  inspectGuestInvitation,
  issueGuestInvitation,
  listGuestInvitations,
  listMeetingGuests,
  redeemGuestInvitation,
  revokeGuestInvitation,
  signOutGuest,
} from './guest.service.js';
import {
  clearGuestCookie,
  requireAdmittedGuest,
  requireGuestSession,
  setGuestCookie,
} from './guest.session.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { streamAdmissionEvents } from '../meeting/admission.routes.js';
import { getGuestAgenda, getGuestMeetingNotesDocument } from '../meeting/agenda.service.js';
import { agendaEventKey } from '../meeting/agenda.events.js';
import { streamAgendaEvents } from '../meeting/agenda.routes.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value: string) {
  if (!uuid.test(value)) throw new AppError(400, 'BAD_REQUEST', 'Invalid identifier.');
  return value;
}
function body(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be an object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !keys.includes(key)) || keys.some((key) => !(key in input)))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid request fields.');
  return input;
}
function token(value: unknown) {
  if (typeof value !== 'string' || !/^gi_[A-Za-z0-9_-]{43}$/.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid guest invitation.');
  return value;
}
function page(query: Record<string, unknown>) {
  if (Object.keys(query).some((key) => key !== 'cursor' && key !== 'limit'))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination.');
  const cursor = query.cursor === undefined ? null : query.cursor;
  if (cursor !== null && (typeof cursor !== 'string' || !uuid.test(cursor)))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination cursor.');
  if (
    query.limit !== undefined &&
    (typeof query.limit !== 'string' || !/^[1-9]\d*$/.test(query.limit))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  return { cursor: cursor as string | null, limit };
}
function snapshot(request: {
  guestPrincipal?: { guestId: string; meetingId: string; displayName: string; status: string };
}) {
  const principal = request.guestPrincipal;
  if (!principal) throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session required.');
  return {
    guestId: principal.guestId,
    meetingId: principal.meetingId,
    displayName: principal.displayName,
    status: principal.status,
  };
}

export function createGuestRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  production: boolean;
}) {
  const host = Router();
  const guest = Router();
  for (const router of [host, guest]) {
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
    router.use(requireSameOrigin(dependencies.publicOrigin));
  }
  host.use(requireAuth(dependencies.auth, dependencies.database));
  host.post('/:meetingId/guest-invitations', async (request, response) => {
    if (request.body !== undefined && Object.keys(body(request.body, [])).length)
      throw new AppError(400, 'BAD_REQUEST', 'No fields are accepted.');
    response
      .status(201)
      .json(
        await issueGuestInvitation(
          dependencies.database,
          id(request.params.meetingId),
          request.principal!,
          dependencies.publicOrigin,
        ),
      );
  });
  host.get('/:meetingId/guest-invitations', async (request, response) => {
    const pagination = page(request.query);
    response.json(
      await listGuestInvitations(
        dependencies.database,
        id(request.params.meetingId),
        request.principal!,
        pagination.cursor,
        pagination.limit,
      ),
    );
  });
  host.delete('/:meetingId/guest-invitations/:invitationId', async (request, response) => {
    response.json(
      await revokeGuestInvitation(
        dependencies.database,
        id(request.params.meetingId),
        request.principal!,
        id(request.params.invitationId),
      ),
    );
  });
  host.get('/:meetingId/guests', async (request, response) => {
    const pagination = page(request.query);
    response.json(
      await listMeetingGuests(
        dependencies.database,
        id(request.params.meetingId),
        request.principal!,
        pagination.cursor,
        pagination.limit,
      ),
    );
  });
  for (const action of ['admit', 'deny', 'revoke'] as const) {
    host.post(`/:meetingId/guests/:guestId/${action}`, async (request, response) => {
      if (request.body !== undefined && Object.keys(body(request.body, [])).length)
        throw new AppError(400, 'BAD_REQUEST', 'No fields are accepted.');
      response.json(
        await changeGuestAdmission(
          dependencies.database,
          id(request.params.meetingId),
          request.principal!,
          id(request.params.guestId),
          action,
        ),
      );
    });
  }
  guest.post('/invitations/inspect', async (request, response) => {
    await enforceRateLimit(
      dependencies.database,
      `guest-inspect:${request.socket.remoteAddress ?? 'unknown'}`,
      60_000,
      30,
    );
    const input = body(request.body, ['token']);
    response.json(await inspectGuestInvitation(dependencies.database, token(input.token)));
  });
  guest.post('/invitations/redeem', async (request, response) => {
    await enforceRateLimit(
      dependencies.database,
      `guest-redeem:${request.socket.remoteAddress ?? 'unknown'}`,
      60_000,
      15,
    );
    if (await dependencies.auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))
      throw new AppError(
        409,
        'CONFLICT',
        'Signed in. Reopen the invitation to join with your account.',
      );
    const input = body(request.body, ['token', 'displayName']);
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
    if (!displayName || Array.from(displayName).length > 100 || /[\p{Cc}]/u.test(displayName)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Guest name must be 1 to 100 characters without control characters.',
      );
    }
    const result = await redeemGuestInvitation(
      dependencies.database,
      token(input.token),
      displayName,
    );
    setGuestCookie(response, result.token, result.expiresAt, dependencies.production);
    response.status(201).json(result.guest);
  });
  guest.get('/session', requireGuestSession(dependencies.database), (request, response) => {
    const principal = request.guestPrincipal!;
    authorize({
      action: 'guest.session.read',
      principal,
      guestId: principal.guestId,
      sessionId: principal.sessionId,
      workspaceId: principal.workspaceId,
      meetingId: principal.meetingId,
    });
    response.json(snapshot(request));
  });
  guest.get('/admission', requireGuestSession(dependencies.database), async (request, response) => {
    const principal = request.guestPrincipal!;
    authorize({
      action: 'guest.admission.read',
      principal,
      guestId: principal.guestId,
      sessionId: principal.sessionId,
      workspaceId: principal.workspaceId,
      meetingId: principal.meetingId,
    });
    const [state] = await withAuthorizationContext(
      dependencies.database,
      { kind: 'guest', principal },
      (tx) =>
        tx.$queryRaw<
          { room: WaitingState | null }[]
        >`SELECT vaartiva_waiting_room_state(${principal.meetingId}::uuid) AS room`,
    );
    response.json({ ...snapshot(request), room: state?.room });
  });
  guest.get(
    '/agenda',
    requireGuestSession(dependencies.database),
    requireAdmittedGuest,
    async (request, response) => {
      response.json(await getGuestAgenda(dependencies.database, request.guestPrincipal!));
    },
  );
  guest.get(
    '/agenda/events',
    requireGuestSession(dependencies.database),
    requireAdmittedGuest,
    async (request, response) => {
      const principal = request.guestPrincipal!;
      const verify = () => getGuestAgenda(dependencies.database, principal);
      await verify();
      streamAgendaEvents(
        response,
        agendaEventKey(principal.meetingId, principal.occurrenceId),
        verify,
      );
    },
  );
  guest.get(
    '/notes',
    requireGuestSession(dependencies.database),
    requireAdmittedGuest,
    async (request, response) => {
      response.json(
        await getGuestMeetingNotesDocument(dependencies.database, request.guestPrincipal!),
      );
    },
  );
  guest.get(
    '/admission/events',
    requireGuestSession(dependencies.database),
    async (request, response) => {
      const principal = request.guestPrincipal!;
      const verify = async () => {
        const session = await withAuthorizationContext(
          dependencies.database,
          { kind: 'guest', principal },
          (tx) =>
            tx.guestSession.findFirst({
              where: {
                id: principal.sessionId,
                guestId: principal.guestId,
                revokedAt: null,
                expiresAt: { gt: new Date() },
              },
              select: { id: true },
            }),
        );
        if (!session) throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session expired.');
      };
      await verify();
      streamAdmissionEvents(response, `guest:${principal.guestId}`, verify);
    },
  );
  guest.post('/sign-out', requireGuestSession(dependencies.database), async (request, response) => {
    const principal = request.guestPrincipal;
    if (!principal) throw new AppError(401, 'GUEST_UNAUTHENTICATED', 'Guest session required.');
    await signOutGuest(dependencies.database, principal);
    clearGuestCookie(response, dependencies.production);
    response.json({ signedOut: true });
  });
  return { host, guest };
}
