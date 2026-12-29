import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  confirmMediaHandoff,
  currentMediaSession,
  endMediaSession,
  heartbeatMediaConnection,
  issueMediaToken,
  releaseMediaConnection,
  startMediaSession,
} from './media.service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value: string | string[]) {
  if (typeof value !== 'string' || !uuid.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid meeting ID.');
  return value;
}
function empty(value: unknown) {
  if (
    value !== undefined &&
    (typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length)
  )
    throw new AppError(400, 'BAD_REQUEST', 'No request fields are accepted.');
}
function connectionId(value: string | undefined) {
  if (!value || !uuid.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'A meeting connection ID is required.');
  return value;
}
function revision(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid handoff request.');
  const input = value as Record<string, unknown>;
  if (
    Object.keys(input).length !== 1 ||
    typeof input.expectedRevision !== 'string' ||
    !/^[1-9]\d{0,18}$/.test(input.expectedRevision)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid handoff request.');
  return BigInt(input.expectedRevision);
}

export function createMediaRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const meeting = Router();
  meeting.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  meeting.use(requireAuth(dependencies.auth, dependencies.database));
  meeting.use(requireSameOrigin(dependencies.publicOrigin));
  meeting.get('/:meetingId/media-session/current', async (request, response) => {
    response.json(
      await currentMediaSession(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
      ),
    );
  });
  meeting.post('/:meetingId/media-session/start', async (request, response) => {
    const occurrence = request.body?.expectedOccurrenceId;
    if (occurrence === undefined) empty(request.body);
    else if (
      typeof occurrence !== 'string' ||
      !uuid.test(occurrence) ||
      Object.keys(request.body).length !== 1
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid occurrence reference.');
    response.json(
      await startMediaSession(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        occurrence?.toLowerCase(),
      ),
    );
  });
  meeting.post('/:meetingId/media-session/end', async (request, response) => {
    const target = request.body?.expectedSessionId;
    if (target === undefined) empty(request.body);
    else if (
      typeof target !== 'string' ||
      !uuid.test(target) ||
      Object.keys(request.body).length !== 1
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid session reference.');
    response.json(
      await endMediaSession(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        target?.toLowerCase(),
      ),
    );
  });
  meeting.post('/:meetingId/media-token', async (request, response) => {
    empty(request.body);
    await enforceRateLimit(
      dependencies.database,
      `media-token:${id(request.params.meetingId)}:${request.principal!.userId}`,
      60_000,
      30,
    );
    const result = await issueMediaToken(
      dependencies.database,
      request.principal!,
      id(request.params.meetingId),
      connectionId(request.header('X-Meeting-Connection')),
    );
    response.status('handoffRequired' in result ? 409 : 200).json(result);
  });
  meeting.post('/:meetingId/media-connection/new', async (request, response) => {
    empty(request.body);
    await enforceRateLimit(
      dependencies.database,
      `media-connection:${id(request.params.meetingId)}:${request.principal!.userId}`,
      60_000,
      30,
    );
    response.json({ connectionId: randomUUID() });
  });
  meeting.post('/:meetingId/media-handoff', async (request, response) => {
    await enforceRateLimit(
      dependencies.database,
      `media-handoff:${id(request.params.meetingId)}:${request.principal!.userId}`,
      60_000,
      5,
    );
    response.json(
      await confirmMediaHandoff(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        connectionId(request.header('X-Meeting-Connection')),
        revision(request.body),
      ),
    );
  });
  meeting.post('/:meetingId/media-connection/heartbeat', async (request, response) => {
    empty(request.body);
    response.json(
      await heartbeatMediaConnection(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        connectionId(request.header('X-Meeting-Connection')),
        request.query.clock === '1',
      ),
    );
  });
  meeting.post('/:meetingId/media-connection/release', async (request, response) => {
    empty(request.body);
    response.json(
      await releaseMediaConnection(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
        connectionId(request.header('X-Meeting-Connection')),
      ),
    );
  });
  const guest = Router();
  guest.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  guest.use(requireSameOrigin(dependencies.publicOrigin));
  guest.get(
    '/meetings/:meetingId/media-session/current',
    requireGuestSession(dependencies.database),
    async (request, response) => {
      response.json(
        await currentMediaSession(
          dependencies.database,
          request.guestPrincipal!,
          id(request.params.meetingId),
        ),
      );
    },
  );
  guest.post(
    '/meetings/:meetingId/media-token',
    requireGuestSession(dependencies.database),
    async (request, response) => {
      empty(request.body);
      await enforceRateLimit(
        dependencies.database,
        `media-token:${id(request.params.meetingId)}:guest:${request.guestPrincipal!.guestId}`,
        60_000,
        30,
      );
      const result = await issueMediaToken(
        dependencies.database,
        request.guestPrincipal!,
        id(request.params.meetingId),
        connectionId(request.header('X-Meeting-Connection')),
      );
      response.status('handoffRequired' in result ? 409 : 200).json(result);
    },
  );
  guest.post(
    '/meetings/:meetingId/media-connection/new',
    requireGuestSession(dependencies.database),
    async (request, response) => {
      empty(request.body);
      await enforceRateLimit(
        dependencies.database,
        `media-connection:${id(request.params.meetingId)}:guest:${request.guestPrincipal!.guestId}`,
        60_000,
        30,
      );
      response.json({ connectionId: randomUUID() });
    },
  );
  for (const [suffix, operation] of [
    ['media-handoff', 'handoff'],
    ['media-connection/heartbeat', 'heartbeat'],
    ['media-connection/release', 'release'],
  ] as const)
    guest.post(
      `/meetings/:meetingId/${suffix}`,
      requireGuestSession(dependencies.database),
      async (request, response) => {
        const meetingId = id(request.params.meetingId);
        const connection = connectionId(request.header('X-Meeting-Connection'));
        const principal = request.guestPrincipal!;
        if (operation === 'handoff') {
          await enforceRateLimit(
            dependencies.database,
            `media-handoff:${meetingId}:guest:${principal.guestId}`,
            60_000,
            5,
          );
          response.json(
            await confirmMediaHandoff(
              dependencies.database,
              principal,
              meetingId,
              connection,
              revision(request.body),
            ),
          );
        } else {
          empty(request.body);
          response.json(
            operation === 'heartbeat'
              ? await heartbeatMediaConnection(
                  dependencies.database,
                  principal,
                  meetingId,
                  connection,
                  request.query.clock === '1',
                )
              : await releaseMediaConnection(
                  dependencies.database,
                  principal,
                  meetingId,
                  connection,
                ),
          );
        }
      },
    );
  return { meeting, guest };
}
