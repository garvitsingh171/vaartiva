import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object } from '../meeting/agenda.routes.js';
import { fileName } from '../file/file-validation.js';
import { pageOffset, scopeFields } from '../file/file.routes.js';
import type { FileStorage } from '../file/file.storage.js';
import { knowledgeUploadFields } from './knowledge-validation.js';
import {
  listKnowledgeScopes,
  createKnowledgeScope,
  knowledgeGrants,
  setKnowledgeGrant,
  listKnowledgeDocuments,
  createKnowledgeDocument,
  getKnowledgeDocument,
  initiateKnowledgeUpload,
  completeKnowledgeUpload,
  knowledgeStatus,
  downloadKnowledge,
  extractedKnowledge,
  resolveKnowledgeCitation,
  retryKnowledge,
  deleteKnowledge,
  ingestWorkspaceFile,
} from './knowledge.service.js';

export function createKnowledgeRouter(deps: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  storage: () => FileStorage;
}) {
  const router = Router();
  router.use(requireAuth(deps.auth, deps.database));
  router.use(requireSameOrigin(deps.publicOrigin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const base = '/:workspaceId/knowledge';
  const db = deps.database;
  router.use(`${base}`, async (req, _res, next) => {
    await enforceRateLimit(db, `knowledge:${req.principal!.userId}`, 60000, 120);
    next();
  });
  router.get(`${base}/scopes`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await listKnowledgeScopes(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.post(`${base}/scopes`, async (req, res) => {
    const data = object(req.body, ['visibility', 'meetingId']);
    if (!['PRIVATE', 'ORGANIZATION', 'MEETING'].includes(String(data.visibility)))
      throw new AppError(400, 'BAD_REQUEST', 'Choose a supported knowledge visibility.');
    const visibility = data.visibility as 'PRIVATE' | 'ORGANIZATION' | 'MEETING';
    const meetingId =
      data.meetingId === undefined
        ? null
        : id(typeof data.meetingId === 'string' ? data.meetingId : undefined, 'meeting ID');
    if ((visibility === 'MEETING') !== (meetingId !== null))
      throw new AppError(400, 'BAD_REQUEST', 'Only meeting scopes require a meeting ID.');
    res
      .status(201)
      .json(
        await createKnowledgeScope(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          visibility,
          meetingId,
        ),
      );
  });
  router.get(`${base}/scopes/:scopeId/grants`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await knowledgeGrants(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.scopeId, 'scope ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.put(`${base}/scopes/:scopeId/grants/:membershipId`, async (req, res) => {
    const data = object(req.body, ['permission']);
    if (data.permission !== 'READ' && data.permission !== 'WRITE')
      throw new AppError(400, 'BAD_REQUEST', 'Choose READ or WRITE.');
    res.json(
      await setKnowledgeGrant(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.scopeId, 'scope ID'),
        id(req.params.membershipId, 'membership ID'),
        data.permission,
      ),
    );
  });
  router.delete(`${base}/scopes/:scopeId/grants/:membershipId`, async (req, res) => {
    object(req.query, []);
    res.json(
      await setKnowledgeGrant(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.scopeId, 'scope ID'),
        id(req.params.membershipId, 'membership ID'),
        null,
      ),
    );
  });
  router.get(`${base}/scopes/:scopeId/documents`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await listKnowledgeDocuments(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.scopeId, 'scope ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.post(`${base}/scopes/:scopeId/documents`, async (req, res) => {
    const data = object(req.body, ['title']);
    res
      .status(201)
      .json(
        await createKnowledgeDocument(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.scopeId, 'scope ID'),
          fileName(data.title),
        ),
      );
  });
  router.get(`${base}/documents/:documentId`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await getKnowledgeDocument(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.delete(`${base}/documents/:documentId`, async (req, res) => {
    object(req.query, []);
    res
      .status(202)
      .json(
        await deleteKnowledge(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
        ),
      );
  });
  const version = `${base}/documents/:documentId/versions`;
  router.post(`${version}/from-file`, async (req, res) => {
    const data = object(req.body, ['fileId', 'meetingId', 'occurrenceId', 'requestId']);
    await enforceRateLimit(db, `knowledge-upload:${req.principal!.userId}`, 60000, 20);
    res
      .status(202)
      .json(
        await ingestWorkspaceFile(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          scopeFields(req.params.workspaceId, data),
          id(typeof data.fileId === 'string' ? data.fileId : undefined, 'file ID'),
          id(typeof data.requestId === 'string' ? data.requestId : undefined, 'request ID'),
          deps.storage(),
        ),
      );
  });
  router.post(`${version}/uploads`, async (req, res) => {
    await enforceRateLimit(db, `knowledge-upload:${req.principal!.userId}`, 60000, 20);
    res
      .status(201)
      .json(
        await initiateKnowledgeUpload(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          knowledgeUploadFields(req.body),
          deps.storage(),
        ),
      );
  });
  router.post(`${version}/:versionId/complete`, async (req, res) => {
    object(req.body ?? {}, []);
    res
      .status(202)
      .json(
        await completeKnowledgeUpload(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          id(req.params.versionId, 'version ID'),
          deps.storage(),
        ),
      );
  });
  router.get(`${version}/:versionId`, async (req, res) => {
    object(req.query, []);
    res.json(
      await knowledgeStatus(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        id(req.params.versionId, 'version ID'),
      ),
    );
  });
  router.get(`${version}/:versionId/download`, async (req, res) => {
    object(req.query, []);
    res.json(
      await downloadKnowledge(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        id(req.params.versionId, 'version ID'),
        deps.storage(),
      ),
    );
  });
  router.get(`${version}/:versionId/content`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await extractedKnowledge(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        id(req.params.versionId, 'version ID'),
        pageOffset(req.query.offset, 10000),
      ),
    );
  });
  router.post(`${version}/:versionId/retry`, async (req, res) => {
    object(req.body ?? {}, []);
    await enforceRateLimit(db, `knowledge-retry:${req.principal!.userId}`, 60000, 5);
    res
      .status(202)
      .json(
        await retryKnowledge(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          id(req.params.versionId, 'version ID'),
        ),
      );
  });
  router.post(`${base}/documents/:documentId/citations/resolve`, async (req, res) => {
    const data = object(req.body, ['versionId', 'runId', 'block', 'start', 'end']);
    if (
      ![data.block, data.start, data.end].every(
        (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0,
      )
    )
      throw new AppError(400, 'BAD_REQUEST', 'Citation coordinates must be nonnegative integers.');
    res.json(
      await resolveKnowledgeCitation(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        {
          versionId: id(
            typeof data.versionId === 'string' ? data.versionId : undefined,
            'version ID',
          ),
          runId: id(typeof data.runId === 'string' ? data.runId : undefined, 'run ID'),
          block: Number(data.block),
          start: Number(data.start),
          end: Number(data.end),
        },
      ),
    );
  });
  return router;
}
