import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { getMeetingNotesDocument, getGuestMeetingNotesDocument } from './agenda.service.js';
import { id, object, occurrence } from './agenda.routes.js';

export function createWhiteboardRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
}) {
  const meeting = Router(),
    guest = Router();
  meeting.get(
    '/:meetingId/whiteboard',
    requireAuth(dependencies.auth, dependencies.database),
    async (req, res) => {
      object(req.query, ['occurrenceId']);
      res.set('Cache-Control', 'private, no-store').json(
        await getMeetingNotesDocument(
          dependencies.database,
          req.principal!,
          {
            meetingId: id(req.params.meetingId, 'meeting ID'),
            occurrenceId: occurrence(req.query.occurrenceId),
          },
          'WHITEBOARD',
        ),
      );
    },
  );
  guest.get('/whiteboard', requireGuestSession(dependencies.database), async (req, res) => {
    object(req.query, []);
    res
      .set('Cache-Control', 'private, no-store')
      .json(
        await getGuestMeetingNotesDocument(
          dependencies.database,
          req.guestPrincipal!,
          'WHITEBOARD',
        ),
      );
  });
  return { meeting, guest };
}
