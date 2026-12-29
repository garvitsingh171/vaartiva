import { isReactionInput } from '@vaartiva/contracts/reactions';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  listChat,
  listEngagementParticipants,
  listHands,
  removeEngagementParticipant,
  sendReaction,
  sendChat,
  setHand,
} from './engagement.service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identity = /^(?:a_|g_|r_)[0-9a-f-]{36}$/i;
function meetingId(value: string | string[]) {
  if (typeof value !== 'string' || !uuid.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting ID.');
  return value;
}
function connectionId(value: string | undefined) {
  if (!value || !uuid.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'A meeting connection ID is required.');
  return value;
}
function handInput(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid hand request.');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !['raised', 'target'].includes(key)) ||
    typeof input.raised !== 'boolean' ||
    (input.target !== undefined &&
      (typeof input.target !== 'string' || !identity.test(input.target)))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid hand request.');
  return { raised: input.raised, target: (input.target as string | undefined) ?? null };
}
function chatInput(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid message.');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).some((key) => !['requestId', 'body'].includes(key)) ||
    typeof input.requestId !== 'string' ||
    !uuid.test(input.requestId) ||
    typeof input.body !== 'string' ||
    input.body.trim().length < 1 ||
    input.body.length > 2000
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid message.');
  return { requestId: input.requestId, body: input.body };
}

export function createEngagementRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const meeting = Router();
  const guest = Router();
  for (const router of [meeting, guest])
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
  meeting.use(requireAuth(dependencies.auth, dependencies.database));
  guest.use(requireGuestSession(dependencies.database));
  const register = (router: Router, guestRoute: boolean) => {
    const path = guestRoute ? '/meetings/:meetingId' : '/:meetingId';
    router.get(`${path}/engagement-participants`, async (request, response) => {
      response.json({
        participants: await listEngagementParticipants(
          dependencies.database,
          guestRoute ? request.guestPrincipal! : request.principal!,
          meetingId(request.params.meetingId),
        ),
      });
    });
    router.post(
      `${path}/reactions`,
      requireSameOrigin(dependencies.publicOrigin),
      async (request, response) => {
        const id = meetingId(request.params.meetingId);
        const connection = connectionId(request.header('X-Meeting-Connection'));
        const principal = guestRoute ? request.guestPrincipal! : request.principal!;
        const input: unknown = request.body;
        if (!isReactionInput(input)) throw new AppError(400, 'BAD_REQUEST', 'Invalid reaction.');
        await enforceRateLimit(
          dependencies.database,
          `meeting-reaction:${id.toLowerCase()}:${principal.kind === 'guest' ? principal.guestId : principal.userId}`,
          5000,
          5,
        );
        await sendReaction(dependencies.database, principal, id, connection, input);
        response.status(204).end();
      },
    );
    router.get(`${path}/hands`, async (request, response) => {
      response.json({
        hands: await listHands(
          dependencies.database,
          guestRoute ? request.guestPrincipal! : request.principal!,
          meetingId(request.params.meetingId),
        ),
      });
    });
    router.post(
      `${path}/hands`,
      requireSameOrigin(dependencies.publicOrigin),
      async (request, response) => {
        const input = handInput(request.body);
        await enforceRateLimit(
          dependencies.database,
          `meeting-hand:${meetingId(request.params.meetingId)}:${guestRoute ? request.guestPrincipal!.guestId : request.principal!.userId}`,
          60_000,
          20,
        );
        response.json(
          await setHand(
            dependencies.database,
            guestRoute ? request.guestPrincipal! : request.principal!,
            meetingId(request.params.meetingId),
            input.raised,
            input.target,
            connectionId(request.header('X-Meeting-Connection')),
          ),
        );
      },
    );
    router.get(`${path}/chat`, async (request, response) => {
      const before = request.query.before;
      const after = request.query.after;
      if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,18}$/.test(before)))
        throw new AppError(400, 'BAD_REQUEST', 'Invalid cursor.');
      if (after !== undefined && (typeof after !== 'string' || !/^[1-9]\d{0,18}$/.test(after)))
        throw new AppError(400, 'BAD_REQUEST', 'Invalid cursor.');
      if (before !== undefined && after !== undefined)
        throw new AppError(400, 'BAD_REQUEST', 'Choose one cursor.');
      response.json({
        messages: await listChat(
          dependencies.database,
          guestRoute ? request.guestPrincipal! : request.principal!,
          meetingId(request.params.meetingId),
          before ? BigInt(before) : null,
          after ? BigInt(after) : null,
        ),
      });
    });
    router.post(
      `${path}/chat`,
      requireSameOrigin(dependencies.publicOrigin),
      async (request, response) => {
        const input = chatInput(request.body);
        await enforceRateLimit(
          dependencies.database,
          `meeting-chat:${meetingId(request.params.meetingId)}:${guestRoute ? request.guestPrincipal!.guestId : request.principal!.userId}`,
          10_000,
          20,
        );
        response
          .status(201)
          .json(
            await sendChat(
              dependencies.database,
              guestRoute ? request.guestPrincipal! : request.principal!,
              meetingId(request.params.meetingId),
              input.requestId,
              input.body,
              connectionId(request.header('X-Meeting-Connection')),
            ),
          );
      },
    );
  };
  register(meeting, false);
  register(guest, true);
  meeting.post(
    '/:meetingId/participants/:identity/remove',
    requireSameOrigin(dependencies.publicOrigin),
    async (request, response) => {
      if (
        !request.body ||
        typeof request.body !== 'object' ||
        Array.isArray(request.body) ||
        Object.keys(request.body).length
      )
        throw new AppError(400, 'BAD_REQUEST', 'No request fields are accepted.');
      const target = request.params.identity;
      if (typeof target !== 'string' || !identity.test(target))
        throw new AppError(400, 'BAD_REQUEST', 'Invalid participant.');
      await enforceRateLimit(
        dependencies.database,
        `meeting-remove:${meetingId(request.params.meetingId)}:${request.principal!.userId}`,
        60_000,
        10,
      );
      response.json(
        await removeEngagementParticipant(
          dependencies.database,
          request.principal!,
          meetingId(request.params.meetingId),
          target,
          connectionId(request.header('X-Meeting-Connection')),
        ),
      );
    },
  );
  return { meeting, guest };
}
