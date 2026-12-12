import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object, occurrence, revision } from './agenda.routes.js';
import { listNotesVersions, notesCommand, previewNotesVersion } from './notes-history.service.js';

export function parseNotesCommand(value: unknown) {
  const body = object(value, ['type', 'versionId', 'expectedGeneration', 'requestId', 'label']);
  if (body.type === 'checkpoint') {
    if (Object.keys(body).some((k) => !['type', 'label'].includes(k)))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid checkpoint.');
    if (
      body.label !== null &&
      body.label !== undefined &&
      (typeof body.label !== 'string' || body.label.length > 120 || /[\p{Cc}]/u.test(body.label))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Label must be at most 120 characters.');
    return {
      type: 'checkpoint' as const,
      label: (body.label as string | null | undefined) ?? null,
    };
  }
  if (body.type !== 'restore' || Object.hasOwn(body, 'label'))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid notes command.');
  return {
    type: 'restore' as const,
    versionId: id(body.versionId as string, 'version ID'),
    expectedGeneration: revision(body.expectedGeneration),
    requestId: id(body.requestId as string, 'request ID'),
  };
}

export function createNotesHistoryRouter(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(dependencies.auth, dependencies.database));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/:meetingId/notes/versions', async (req, res) => {
    if (Object.keys(req.query).some((key) => !['occurrenceId', 'before'].includes(key)))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid history query.');
    const before = req.query.before === undefined ? undefined : revision(Number(req.query.before));
    res.json(
      await listNotesVersions(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        before,
      ),
    );
  });
  router.get('/:meetingId/notes/versions/:versionId', async (req, res) => {
    if (Object.keys(req.query).some((key) => key !== 'occurrenceId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid history query.');
    res.json(
      await previewNotesVersion(
        dependencies.database,
        req.principal!,
        {
          meetingId: id(req.params.meetingId, 'meeting ID'),
          occurrenceId: occurrence(req.query.occurrenceId),
        },
        id(req.params.versionId, 'version ID'),
      ),
    );
  });
  router.post(
    '/:meetingId/notes/versions',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const body = object(req.body, ['label', 'occurrenceId']);
      await enforceRateLimit(
        dependencies.database,
        `notes-history:${req.principal!.userId}`,
        60000,
        10,
      );
      res.status(201).json(
        await notesCommand(
          dependencies.database,
          req.principal!,
          {
            meetingId: id(req.params.meetingId, 'meeting ID'),
            occurrenceId: occurrence(body.occurrenceId),
          },
          parseNotesCommand({ type: 'checkpoint', label: body.label }),
        ),
      );
    },
  );
  router.post(
    '/:meetingId/notes/versions/:versionId/restore',
    requireSameOrigin(dependencies.publicOrigin),
    async (req, res) => {
      const body = object(req.body, ['expectedGeneration', 'requestId', 'occurrenceId']);
      await enforceRateLimit(
        dependencies.database,
        `notes-restore:${req.principal!.userId}`,
        60000,
        5,
      );
      res.json(
        await notesCommand(
          dependencies.database,
          req.principal!,
          {
            meetingId: id(req.params.meetingId, 'meeting ID'),
            occurrenceId: occurrence(body.occurrenceId),
          },
          parseNotesCommand({
            type: 'restore',
            versionId: req.params.versionId,
            expectedGeneration: body.expectedGeneration,
            requestId: body.requestId,
          }),
        ),
      );
    },
  );
  return router;
}
