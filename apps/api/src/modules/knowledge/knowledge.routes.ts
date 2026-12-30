import { Router } from 'express';
import { listTranscriptSegments } from './transcript-view.js';
import { issueTranscriptGrant } from './transcript-ingestion.js';
import {
  deleteMemory,
  deletionStatus,
  retryDeletion,
  listDeletionOperations,
} from './knowledge-deletion.js';
import {
  getMemory,
  listMemories,
  memoryInput,
  memoryPolicy,
  saveMemory,
  setMemoryPreference,
} from './agent-memory.js';
import { meetingSearchInput, searchMeetingKnowledge } from './meeting-search.js';
import { evidenceReference, resolveEvidence } from './evidence.js';
import {
  consentRevision,
  recordTranscriptConsent,
  setTranscriptIndexing,
  transcriptIndexingStatus,
} from './transcript-indexing.js';
import { libraryFilter, listKnowledgeLibrary } from './knowledge-library.js';
import {
  createPublication,
  getPublication,
  listPublications,
  transitionPublication,
} from './knowledge-publication.js';
import { searchInput, searchKnowledge } from './knowledge-search.js';
import {
  setDocumentProcessingApproval,
  setQueryProcessingApproval,
  embeddingUsage,
  embeddingProcessingNotice,
  embeddingVersionStatus,
} from './embedding.service.js';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object, title } from '../meeting/agenda.routes.js';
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
  router.post(`${base}/evidence/resolve`, async (req, res) => {
    const data = object(req.body, ['references']);
    if (
      !Array.isArray(data.references) ||
      data.references.length < 1 ||
      data.references.length > 10
    )
      throw new AppError(400, 'BAD_REQUEST', 'Resolve between 1 and 10 evidence references.');
    const references = data.references.map(evidenceReference);
    const results = [];
    for (const reference of references)
      results.push(
        await resolveEvidence(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          reference,
        ),
      );
    res.json({ results });
  });
  router.get(`${base}/meetings/:meetingId/transcripts`, async (req, res) => {
    object(req.query, ['sessionId', 'offset', 'segmentId']);
    res.json(
      await listTranscriptSegments(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.meetingId, 'meeting ID'),
        id(typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined, 'session ID'),
        pageOffset(req.query.offset, 1000),
        req.query.segmentId === undefined
          ? undefined
          : id(
              typeof req.query.segmentId === 'string' ? req.query.segmentId : undefined,
              'segment ID',
            ),
      ),
    );
  });
  router.post(`${base}/meetings/:meetingId/indexing/grant`, async (req, res) => {
    const data = object(req.body, ['sessionId']);
    res.json(
      await issueTranscriptGrant(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.meetingId, 'meeting ID'),
        id(typeof data.sessionId === 'string' ? data.sessionId : undefined, 'session ID'),
      ),
    );
  });
  router.get(`${base}/meetings/:meetingId/indexing`, async (req, res) => {
    object(req.query, []);
    res.json(
      await transcriptIndexingStatus(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.meetingId, 'meeting ID'),
      ),
    );
  });
  router.put(`${base}/meetings/:meetingId/indexing`, async (req, res) => {
    const data = object(req.body, ['sessionId', 'expectedRevision', 'requested']);
    if (
      typeof data.requested !== 'boolean' ||
      typeof data.expectedRevision !== 'number' ||
      !Number.isSafeInteger(data.expectedRevision) ||
      data.expectedRevision < 0
    )
      throw new AppError(400, 'BAD_REQUEST', 'Choose an indexing setting and current revision.');
    res.json(
      await setTranscriptIndexing(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.meetingId, 'meeting ID'),
        id(typeof data.sessionId === 'string' ? data.sessionId : undefined, 'session ID'),
        data.expectedRevision,
        data.requested,
      ),
    );
  });
  router.post(`${base}/meetings/:meetingId/consent`, async (req, res) => {
    const data = object(req.body, [
      'sessionId',
      'purpose',
      'decision',
      'policyVersion',
      'requestId',
      'expectedRevision',
    ]);
    res.status(201).json(
      await recordTranscriptConsent(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.meetingId, 'meeting ID'),
        {
          sessionId: id(
            typeof data.sessionId === 'string' ? data.sessionId : undefined,
            'session ID',
          ),
          requestId: id(
            typeof data.requestId === 'string' ? data.requestId : undefined,
            'request ID',
          ),
          purpose: String(data.purpose),
          decision: String(data.decision),
          policyVersion: String(data.policyVersion),
          expectedRevision: consentRevision(data.expectedRevision),
        },
      ),
    );
  });
  router.get(`${base}/library`, async (req, res) => {
    res.json(
      await listKnowledgeLibrary(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        libraryFilter(req.query),
      ),
    );
  });
  router.get(`${base}/memory-policy`, async (req, res) => {
    object(req.query, []);
    res.json(await memoryPolicy(db, req.principal!, id(req.params.workspaceId, 'workspace ID')));
  });
  router.delete(`${base}/memories/:memoryId`, async (req, res) => {
    object(req.query, []);
    res
      .status(202)
      .json(
        await deleteMemory(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.memoryId, 'memory ID'),
        ),
      );
  });
  router.get(`${base}/deletions`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await listDeletionOperations(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.get(`${base}/deletions/:operationId`, async (req, res) => {
    object(req.query, []);
    res.json(
      await deletionStatus(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.operationId, 'operation ID'),
      ),
    );
  });
  router.post(`${base}/deletions/:operationId/retry`, async (req, res) => {
    object(req.body ?? {}, []);
    await enforceRateLimit(db, `knowledge-deletion-retry:${req.principal!.userId}`, 60000, 5);
    res
      .status(202)
      .json(
        await retryDeletion(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.operationId, 'operation ID'),
        ),
      );
  });
  router.put(`${base}/memory-preference`, async (req, res) => {
    const data = object(req.body, ['enabled', 'policyVersion', 'expectedRevision']);
    if (
      typeof data.enabled !== 'boolean' ||
      typeof data.policyVersion !== 'string' ||
      !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(data.policyVersion) ||
      typeof data.expectedRevision !== 'number' ||
      !Number.isSafeInteger(data.expectedRevision) ||
      data.expectedRevision < 0
    )
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Choose a memory policy decision and current revision.',
      );
    res.json(
      await setMemoryPreference(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        data.policyVersion,
        data.expectedRevision,
        data.enabled,
      ),
    );
  });
  router.get(`${base}/scopes/:scopeId/memories`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await listMemories(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.scopeId, 'scope ID'),
        pageOffset(req.query.offset),
      ),
    );
  });
  router.get(`${base}/memories/:memoryId`, async (req, res) => {
    object(req.query, []);
    res.json(
      await getMemory(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.memoryId, 'memory ID'),
      ),
    );
  });
  const saveMemoryRoute =
    (update: boolean) =>
    async (req: import('express').Request, res: import('express').Response) => {
      const data = object(req.body, [
        'requestId',
        'expectedRevision',
        'content',
        'category',
        'purpose',
        'policyVersion',
        'expiresAt',
        'sources',
      ]);
      const { requestId, expectedRevision, ...fields } = data;
      if (
        update
          ? requestId !== undefined ||
            typeof expectedRevision !== 'number' ||
            !Number.isSafeInteger(expectedRevision) ||
            expectedRevision < 1
          : expectedRevision !== undefined
      )
        throw new AppError(
          400,
          'BAD_REQUEST',
          'Provide the current memory revision or a new request ID.',
        );
      res
        .status(update ? 200 : 201)
        .json(
          await saveMemory(
            db,
            req.principal!,
            id(req.params.workspaceId, 'workspace ID'),
            id(req.params.scopeId, 'scope ID'),
            update
              ? id(req.params.memoryId, 'memory ID')
              : id(typeof requestId === 'string' ? requestId : undefined, 'request ID'),
            update ? Number(expectedRevision) : 0,
            memoryInput(fields),
          ),
        );
    };
  router.post(`${base}/scopes/:scopeId/memories`, saveMemoryRoute(false));
  router.patch(`${base}/scopes/:scopeId/memories/:memoryId`, saveMemoryRoute(true));
  router.post(`${base}/meeting-search`, async (req, res) => {
    await enforceRateLimit(db, `knowledge-search:${req.principal!.userId}`, 60000, 30);
    res.json(
      await searchMeetingKnowledge(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        meetingSearchInput(
          object(req.body, [
            'query',
            'limit',
            'offset',
            'scopeId',
            'meetingId',
            'minSimilarity',
            'semantic',
            'meetingIds',
            'dateFrom',
            'dateTo',
            'resourceTypes',
          ]),
        ),
      ),
    );
  });
  router.post(`${base}/search`, async (req, res) => {
    await enforceRateLimit(db, `knowledge-search:${req.principal!.userId}`, 60000, 30);
    res.json(
      await searchKnowledge(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        searchInput(
          object(req.body, [
            'query',
            'limit',
            'offset',
            'scopeId',
            'meetingId',
            'minSimilarity',
            'semantic',
          ]),
        ),
      ),
    );
  });
  router.post(`${base}/documents/:documentId/publications`, async (req, res) => {
    const data = object(req.body, [
      'versionId',
      'runId',
      'destinationScopeId',
      'title',
      'requestId',
      'redactions',
    ]);
    const fieldId = (key: string) => id(typeof data[key] === 'string' ? data[key] : undefined, key);
    res.status(201).json(
      await createPublication(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        {
          versionId: fieldId('versionId'),
          runId: fieldId('runId'),
          destinationScopeId: fieldId('destinationScopeId'),
          requestId: fieldId('requestId'),
          title: title(data.title),
          redactions: data.redactions,
        },
      ),
    );
  });
  router.get(`${base}/documents/:documentId/publications`, async (req, res) => {
    object(req.query, ['offset']);
    res.json(
      await listPublications(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.documentId, 'document ID'),
        pageOffset(req.query.offset, 100),
      ),
    );
  });
  router.get(`${base}/publications/:publicationId`, async (req, res) => {
    object(req.query, []);
    res.json(
      await getPublication(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.publicationId, 'publication ID'),
      ),
    );
  });
  router.post(`${base}/publications/:publicationId/review`, async (req, res) => {
    const data = object(req.body, ['fingerprint', 'decision']);
    if (
      typeof data.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.fingerprint) ||
      !['IN_REVIEW', 'APPROVED', 'REJECTED', 'WITHDRAWN'].includes(String(data.decision))
    )
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Choose a supported publication decision and exact preview fingerprint.',
      );
    res.json(
      await transitionPublication(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.publicationId, 'publication ID'),
        data.fingerprint,
        data.decision as 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN',
      ),
    );
  });
  const processingChoice = (value: unknown) => {
    const data = object(value, ['policyVersion', 'approve']);
    if (
      typeof data.approve !== 'boolean' ||
      typeof data.policyVersion !== 'string' ||
      !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(data.policyVersion)
    )
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Choose a processing decision and approved policy version.',
      );
    return { approve: data.approve, policyVersion: data.policyVersion };
  };
  router.get(
    `${base}/documents/:documentId/versions/:versionId/external-processing`,
    async (req, res) => {
      object(req.query, []);
      res.json(
        await embeddingVersionStatus(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          id(req.params.versionId, 'version ID'),
        ),
      );
    },
  );
  router.put(
    `${base}/documents/:documentId/versions/:versionId/external-processing`,
    async (req, res) => {
      const data = processingChoice(req.body);
      res.json(
        await setDocumentProcessingApproval(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.documentId, 'document ID'),
          id(req.params.versionId, 'version ID'),
          data.policyVersion,
          data.approve,
        ),
      );
    },
  );
  router.put(`${base}/query-processing`, async (req, res) => {
    const data = processingChoice(req.body);
    res.json(
      await setQueryProcessingApproval(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        data.policyVersion,
        data.approve,
      ),
    );
  });
  router.get(`${base}/processing-policy`, async (req, res) => {
    object(req.query, []);
    res.json(
      await embeddingProcessingNotice(
        db,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
      ),
    );
  });
  router.get(`${base}/embedding-usage`, async (req, res) => {
    object(req.query, []);
    res.json(await embeddingUsage(db, req.principal!, id(req.params.workspaceId, 'workspace ID')));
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
    const data = object(req.body, ['visibility', 'meetingId', 'name']);
    if (
      data.name !== undefined &&
      (typeof data.name !== 'string' ||
        !data.name.trim() ||
        Array.from(data.name.trim()).length > 100 ||
        /[\p{Cc}]/u.test(data.name))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Enter a destination name of 1 to 100 characters.');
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
          typeof data.name === 'string' ? data.name.trim() : null,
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
  router.post(`${base}/scopes/:scopeId/uploads`, async (req, res) => {
    await enforceRateLimit(db, `knowledge-upload:${req.principal!.userId}`, 60000, 20);
    const { title: documentTitle, ...input } = object(req.body, [
      'title',
      'displayName',
      'contentType',
      'sizeBytes',
      'sha256',
      'requestId',
    ]);
    res
      .status(201)
      .json(
        await initiateKnowledgeUpload(
          db,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          { scopeId: id(req.params.scopeId, 'scope ID'), title: fileName(documentTitle) },
          knowledgeUploadFields(input),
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
