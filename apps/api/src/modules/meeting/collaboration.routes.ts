import express, { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import {
  authorizeDocumentGrant,
  loadCollaborativeSnapshot,
  storeCollaborativeSnapshot,
} from './agenda.service.js';
import { commitNotesCommand } from './notes-history.service.js';
import { parseNotesCommand } from './notes-history.routes.js';
import { verifyCollaborationGrant } from './collaboration-grant.js';
import { commitMediaSessionEnd } from './media.service.js';
import { object } from './agenda.routes.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCollaborationRouter(database: PrismaClient) {
  const router = Router();
  router.use(express.raw({ type: 'application/octet-stream', limit: '5mb' }));
  router.use((req, _res, next) => {
    const expected = Buffer.from(process.env.COLLABORATION_GRANT_SECRET ?? '');
    const provided = Buffer.from(req.get('x-collaboration-service-key') ?? '');
    if (
      expected.length < 32 ||
      expected.length !== provided.length ||
      !timingSafeEqual(expected, provided)
    ) {
      next(new AppError(403, 'FORBIDDEN', 'Collaboration service authentication is required.'));
      return;
    }
    next();
  });
  router.use(express.json({ limit: '16kb' }));
  router.post('/documents/:documentId/command', async (req, res) => {
    const grant = checkedGrant(bearer(req.get('authorization')));
    if (grant.documentId !== req.params.documentId)
      throw new AppError(403, 'FORBIDDEN', 'Document grant does not match.');
    const body = object(req.body, [
      'type',
      'versionId',
      'expectedGeneration',
      'requestId',
      'label',
    ]);
    if (body.type === 'complete') {
      object(body, ['type']);
      res.set('Cache-Control', 'no-store').json(await commitMediaSessionEnd(database, grant));
    } else {
      res
        .set('Cache-Control', 'no-store')
        .json(await commitNotesCommand(database, grant, parseNotesCommand(body)));
    }
  });
  router.get('/documents/:documentId/access', async (req, res) => {
    if (!uuid.test(req.params.documentId))
      throw new AppError(404, 'NOT_FOUND', 'Document unavailable.');
    if (
      Object.keys(req.query).some((key) => key !== 'write') ||
      (req.query.write !== undefined && req.query.write !== '1')
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid document access query.');
    const grant = checkedGrant(bearer(req.get('authorization')));
    if (grant.documentId !== req.params.documentId)
      throw new AppError(403, 'FORBIDDEN', 'Document grant does not match.');
    await authorizeDocumentGrant(
      database,
      grant,
      req.query.write === '1' ? 'document.connect' : 'document.read',
      async () => undefined,
    );
    res.set('Cache-Control', 'no-store').status(204).end();
  });
  router.get('/documents/:documentId/snapshot', async (req, res) => {
    if (!uuid.test(req.params.documentId))
      throw new AppError(404, 'NOT_FOUND', 'Document unavailable.');
    const grant = checkedGrant(bearer(req.get('authorization')));
    if (grant.documentId !== req.params.documentId)
      throw new AppError(403, 'FORBIDDEN', 'Document grant does not match.');
    const state = await loadCollaborativeSnapshot(database, grant);
    res
      .set('Cache-Control', 'no-store')
      .set('X-Document-Type', state.documentType)
      .set('X-Document-Revision', String(state.revision))
      .set('X-Participant-Id', state.participant.id)
      .set('X-Participant-Name', encodeURIComponent(state.participant.displayName));
    res.type('application/octet-stream').send(state.snapshot);
  });
  router.put('/documents/:documentId/snapshot', async (req, res) => {
    if (!uuid.test(req.params.documentId))
      throw new AppError(404, 'NOT_FOUND', 'Document unavailable.');
    const grant = checkedGrant(bearer(req.get('authorization')));
    if (grant.documentId !== req.params.documentId)
      throw new AppError(403, 'FORBIDDEN', 'Document grant does not match.');
    if (req.get('content-type') !== 'application/octet-stream' || !Buffer.isBuffer(req.body))
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected a binary Yjs snapshot.');
    const revisionValue = req.get('if-match');
    if (!revisionValue || !/^\d+$/.test(revisionValue))
      throw new AppError(400, 'BAD_REQUEST', 'If-Match document revision is required.');
    res.json(
      await storeCollaborativeSnapshot(
        database,
        grant,
        new Uint8Array(req.body),
        Number(revisionValue),
      ),
    );
  });
  return router;
}

function bearer(value: string | undefined): string | undefined {
  const match = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(value ?? '');
  return match?.[1];
}

function checkedGrant(token: string | undefined) {
  try {
    return verifyCollaborationGrant(token);
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'The document grant is expired or invalid.');
  }
}
