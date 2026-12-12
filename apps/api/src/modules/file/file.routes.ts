import { Router, type Request } from 'express';
import multer from 'multer';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { parseEnvironment } from '../../config/env.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  id,
  object,
  occurrence,
  description,
  revision,
  streamAgendaEvents,
} from '../meeting/agenda.routes.js';
import { agendaEventKey } from '../meeting/agenda.events.js';
import { fileName, fileType } from './file-validation.js';
import {
  createComment,
  listComments,
  updateComment,
  mentionableMembers,
  listMentions,
  readMention,
} from './comment.service.js';
import {
  beginFileUpload,
  deleteFile,
  downloadFile,
  finalizeFile,
  getFile,
  initializeFile,
  listFiles,
  renameFile,
  type FileScope,
  type FileRow,
} from './file.service.js';
import type { FileStorage } from './file.storage.js';
export function scopeFields(
  workspaceId: string | string[] | undefined,
  data: Record<string, unknown>,
): FileScope {
  const meetingId =
    data.meetingId === undefined
      ? undefined
      : id(typeof data.meetingId === 'string' ? data.meetingId : undefined, 'meeting ID');
  const occurrenceId = occurrence(data.occurrenceId);
  if (occurrenceId && !meetingId)
    throw new AppError(400, 'BAD_REQUEST', 'Occurrence requires a meeting.');
  return {
    workspaceId: id(workspaceId, 'workspace ID'),
    ...(meetingId ? { meetingId } : {}),
    ...(occurrenceId ? { occurrenceId } : {}),
  };
}
export function pageOffset(value: unknown, max = 1000) {
  if (value === undefined) return 0;
  const n = typeof value === 'string' && /^\d{1,4}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n > max)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination offset.');
  return n;
}
function search(value: unknown, min = 0) {
  if (value === undefined && min === 0) return '';
  if (
    typeof value !== 'string' ||
    value.trim().length < min ||
    value.length > 100 ||
    /[\p{Cc}]/u.test(value)
  )
    throw new AppError(400, 'BAD_REQUEST', `Search requires ${min} to 100 characters.`);
  return value.trim();
}
export function commentFields(value: unknown) {
  const data = object(value, ['body', 'mentionMembershipIds']);
  const body = description(data.body)?.trim();
  if (!body) throw new AppError(400, 'BAD_REQUEST', 'Comment text is required.');
  if (!Array.isArray(data.mentionMembershipIds) || data.mentionMembershipIds.length > 10)
    throw new AppError(400, 'BAD_REQUEST', 'Choose at most 10 mentions.');
  const ids = data.mentionMembershipIds.map((value) =>
    id(typeof value === 'string' ? value : undefined, 'mentioned membership ID'),
  );
  if (new Set(ids).size !== ids.length)
    throw new AppError(400, 'BAD_REQUEST', 'Duplicate mentions are not allowed.');
  return { body, mentionMembershipIds: ids };
}
export function uploadFields(value: unknown) {
  const data = object(value, [
    'displayName',
    'contentType',
    'sizeBytes',
    'sha256',
    'requestId',
    'meetingId',
    'occurrenceId',
  ]);
  if (
    typeof data.sizeBytes !== 'number' ||
    !Number.isSafeInteger(data.sizeBytes) ||
    data.sizeBytes < 1 ||
    data.sizeBytes > 20971520
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid file size.');
  if (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256))
    throw new AppError(400, 'BAD_REQUEST', 'A SHA-256 file digest is required.');
  return {
    data,
    fields: {
      displayName: fileName(data.displayName),
      contentType: fileType(data.contentType),
      sizeBytes: data.sizeBytes,
      sha256: data.sha256,
      requestId: id(typeof data.requestId === 'string' ? data.requestId : undefined, 'request ID'),
    },
  };
}
export function createFileRouter(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  storage: () => FileStorage;
}) {
  const router = Router();
  router.use(requireAuth(dependencies.auth, dependencies.database));
  router.use(requireSameOrigin(dependencies.publicOrigin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const scopeQuery = (
    workspaceId: string | string[] | undefined,
    query: Record<string, unknown>,
    extras: string[] = [],
  ) => {
    object(query, ['meetingId', 'occurrenceId', ...extras]);
    return scopeFields(workspaceId, query);
  };
  const leases = new WeakMap<Request, FileRow>();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: parseEnvironment().workspaceFiles.maxBytes, files: 1, fields: 0 },
  }).single('file');
  router.get('/:workspaceId/files', async (req, res) => {
    const scope = scopeQuery(req.params.workspaceId, req.query, ['q', 'offset']);
    res.json(
      await listFiles(dependencies.database, req.principal!, scope, {
        q: search(req.query.q),
        offset: pageOffset(req.query.offset),
      }),
    );
  });
  router.get('/:workspaceId/files/events', async (req, res) => {
    const scope = scopeQuery(req.params.workspaceId, req.query);
    const verify = () => listFiles(dependencies.database, req.principal!, scope, { offset: 0 });
    await verify();
    streamAgendaEvents(
      res,
      agendaEventKey(scope.meetingId ?? scope.workspaceId, scope.occurrenceId),
      verify,
      true,
    );
  });
  router.get('/:workspaceId/mentions', async (req, res) => {
    const scope = scopeQuery(req.params.workspaceId, req.query, ['offset']);
    res.json(
      await listMentions(
        dependencies.database,
        req.principal!,
        scope,
        pageOffset(req.query.offset),
      ),
    );
  });
  router.post('/:workspaceId/files/uploads', async (req, res) => {
    const { data, fields } = uploadFields(req.body);
    const scope = scopeFields(req.params.workspaceId, data);
    dependencies.storage();
    await enforceRateLimit(dependencies.database, `file:${req.principal!.userId}`, 60000, 30);
    res
      .status(201)
      .json(await initializeFile(dependencies.database, req.principal!, scope, fields));
  });
  router.put(
    '/:workspaceId/files/:fileId/content',
    async (req, _res, next) => {
      const scope = scopeQuery(req.params.workspaceId, req.query);
      await enforceRateLimit(
        dependencies.database,
        `file-bytes:${req.principal!.userId}`,
        60000,
        30,
      );
      leases.set(
        req,
        await beginFileUpload(
          dependencies.database,
          req.principal!,
          scope,
          id(req.params.fileId, 'file ID'),
        ),
      );
      next();
    },
    (req, res, next) =>
      upload(req, res, (error) => {
        if (error instanceof multer.MulterError)
          next(
            new AppError(
              error.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
              error.code === 'LIMIT_FILE_SIZE' ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
              error.code === 'LIMIT_FILE_SIZE'
                ? 'File exceeds the configured size limit.'
                : 'Send one file without extra multipart fields.',
            ),
          );
        else next(error);
      }),
    async (req, res) => {
      if (!req.file) throw new AppError(400, 'BAD_REQUEST', 'One file is required.');
      res.json(
        await uploadFileBytes(
          dependencies.database,
          req.principal!,
          scopeFields(req.params.workspaceId, req.query),
          id(req.params.fileId, 'file ID'),
          dependencies.storage(),
          req.file.buffer,
          leases.get(req),
        ),
      );
      leases.delete(req);
    },
  );
  router.get('/:workspaceId/files/:fileId', async (req, res) =>
    res.json(
      await getFile(
        dependencies.database,
        req.principal!,
        scopeQuery(req.params.workspaceId, req.query),
        id(req.params.fileId, 'file ID'),
      ),
    ),
  );
  router.post('/:workspaceId/files/:fileId/finalize', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId']);
    await enforceRateLimit(
      dependencies.database,
      `file-finalize:${req.principal!.userId}`,
      60000,
      60,
    );
    res.json(
      await finalizeFile(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        dependencies.storage(),
      ),
    );
  });
  router.patch('/:workspaceId/files/:fileId', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId', 'displayName', 'expectedRevision']);
    await enforceRateLimit(dependencies.database, `file:${req.principal!.userId}`, 60000, 30);
    res.json(
      await renameFile(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        fileName(data.displayName),
        revision(data.expectedRevision),
      ),
    );
  });
  router.delete('/:workspaceId/files/:fileId', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId', 'expectedRevision']);
    await enforceRateLimit(dependencies.database, `file:${req.principal!.userId}`, 60000, 30);
    const result = await deleteFile(
      dependencies.database,
      req.principal!,
      scopeFields(req.params.workspaceId, data),
      id(req.params.fileId, 'file ID'),
      revision(data.expectedRevision),
      dependencies.storage(),
    );
    res.status(result.status === 'DELETING' ? 202 : 200).json(result);
  });
  router.get('/:workspaceId/files/:fileId/download', async (req, res) => {
    const result = await downloadFile(
      dependencies.database,
      req.principal!,
      scopeQuery(req.params.workspaceId, req.query),
      id(req.params.fileId, 'file ID'),
      dependencies.storage(),
    );
    res
      .attachment(result.displayName)
      .set('X-Content-Type-Options', 'nosniff')
      .type('application/octet-stream')
      .send(result.bytes);
  });
  router.get('/:workspaceId/files/:fileId/comments', async (req, res) =>
    res.json(
      await listComments(
        dependencies.database,
        req.principal!,
        scopeQuery(req.params.workspaceId, req.query, ['offset']),
        id(req.params.fileId, 'file ID'),
        pageOffset(req.query.offset, 500),
      ),
    ),
  );
  router.post('/:workspaceId/files/:fileId/comments', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId', 'fields', 'requestId']);
    await enforceRateLimit(dependencies.database, `comment:${req.principal!.userId}`, 60000, 60);
    res.status(201).json(
      await createComment(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        {
          ...commentFields(data.fields),
          requestId: id(
            typeof data.requestId === 'string' ? data.requestId : undefined,
            'request ID',
          ),
        },
      ),
    );
  });
  router.patch('/:workspaceId/files/:fileId/comments/:commentId', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId', 'fields', 'expectedRevision']);
    await enforceRateLimit(dependencies.database, `comment:${req.principal!.userId}`, 60000, 60);
    res.json(
      await updateComment(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        id(req.params.commentId, 'comment ID'),
        { ...commentFields(data.fields), expectedRevision: revision(data.expectedRevision) },
      ),
    );
  });
  router.delete('/:workspaceId/files/:fileId/comments/:commentId', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId', 'expectedRevision']);
    await enforceRateLimit(dependencies.database, `comment:${req.principal!.userId}`, 60000, 60);
    res.json(
      await updateComment(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        id(req.params.commentId, 'comment ID'),
        { expectedRevision: revision(data.expectedRevision), remove: true },
      ),
    );
  });
  router.get('/:workspaceId/files/:fileId/mentionable-members', async (req, res) =>
    res.json(
      await mentionableMembers(
        dependencies.database,
        req.principal!,
        scopeQuery(req.params.workspaceId, req.query, ['q', 'offset']),
        id(req.params.fileId, 'file ID'),
        search(req.query.q, 2),
        pageOffset(req.query.offset),
      ),
    ),
  );
  router.post('/:workspaceId/files/:fileId/comments/:commentId/mentions/read', async (req, res) => {
    const data = object(req.body, ['meetingId', 'occurrenceId']);
    res.json(
      await readMention(
        dependencies.database,
        req.principal!,
        scopeFields(req.params.workspaceId, data),
        id(req.params.fileId, 'file ID'),
        id(req.params.commentId, 'comment ID'),
      ),
    );
  });
  return router;
}
import { uploadFileBytes } from './file.service.js';
