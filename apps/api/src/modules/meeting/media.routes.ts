import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { endMediaSession, issueMediaToken, startMediaSession } from './media.service.js';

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
  meeting.post('/:meetingId/media-session/start', async (request, response) => {
    empty(request.body);
    response.json(
      await startMediaSession(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
      ),
    );
  });
  meeting.post('/:meetingId/media-session/end', async (request, response) => {
    empty(request.body);
    response.json(
      await endMediaSession(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
      ),
    );
  });
  meeting.post('/:meetingId/media-token', async (request, response) => {
    empty(request.body);
    response.json(
      await issueMediaToken(
        dependencies.database,
        request.principal!,
        id(request.params.meetingId),
      ),
    );
  });
  const guest = Router();
  guest.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  guest.use(requireSameOrigin(dependencies.publicOrigin));
  guest.post(
    '/meetings/:meetingId/media-token',
    requireGuestSession(dependencies.database),
    async (request, response) => {
      empty(request.body);
      response.json(
        await issueMediaToken(
          dependencies.database,
          request.guestPrincipal!,
          id(request.params.meetingId),
        ),
      );
    },
  );
  return { meeting, guest };
}
