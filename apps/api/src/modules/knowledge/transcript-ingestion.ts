import { Router } from 'express';
import { enforceRateLimit } from '../access/rate-limit.js';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { FileStorage } from '../file/file.storage.js';
import { writeFileObject, verifyObjectIntegrity } from '../file/file.storage.js';
import { AppError } from '../../middleware/app-error.js';
import { parseEnvironment } from '../../config/env.js';
import { id, object } from '../meeting/agenda.routes.js';
import { knowledgeUnavailable, withKnowledge } from './knowledge.service.js';
import { digest, processingConfig } from './knowledge-validation.js';

export function transcriptProducerConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(
    env.TRANSCRIPT_PRODUCER_KEY &&
      Buffer.byteLength(env.TRANSCRIPT_PRODUCER_KEY) >= 32 &&
      env.TRANSCRIPT_GRANT_SECRET &&
      Buffer.byteLength(env.TRANSCRIPT_GRANT_SECRET) >= 32 &&
      env.TRANSCRIPT_PRODUCER_KEY !== env.TRANSCRIPT_GRANT_SECRET,
  );
}
export function transcriptGrantKey() {
  if (!transcriptProducerConfigured())
    throw new AppError(503, 'TRANSCRIPT_UNAVAILABLE', 'Transcript producer is not configured.');
  return new TextEncoder().encode(process.env.TRANSCRIPT_GRANT_SECRET!);
}
export function authenticateTranscriptProducer(supplied: string | undefined) {
  if (!transcriptProducerConfigured())
    throw new AppError(503, 'TRANSCRIPT_UNAVAILABLE', 'Transcript producer is not configured.');
  const expected = Buffer.from(process.env.TRANSCRIPT_PRODUCER_KEY!),
    provided = Buffer.from(supplied ?? '');
  if (provided.length !== expected.length || !timingSafeEqual(expected, provided))
    throw new AppError(403, 'FORBIDDEN', 'Transcript producer authentication is required.');
}
export interface TranscriptGrant {
  principal: AuthPrincipal;
  workspaceId: string;
  meetingId: string;
  sessionId: string;
  revision: number;
}
export async function issueTranscriptGrant(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  meetingId: string,
  sessionId: string,
) {
  const key = transcriptGrantKey();
  const gate = await withKnowledge(db, p, w, async (tx) => {
    const [role] = await tx.$queryRaw<
      { role: string | null }[]
    >`SELECT vaartiva_meeting_role(${meetingId}::uuid) AS role`;
    if (!['HOST', 'CO_HOST'].includes(role?.role ?? '')) throw knowledgeUnavailable();
    const [row] = await tx.$queryRaw<
      { gate: { eligible: boolean; revision: number } }[]
    >`SELECT vaartiva_transcript_gate(${w}::uuid,${meetingId}::uuid,${sessionId}::uuid) AS gate`;
    if (!row?.gate.eligible)
      throw new AppError(
        409,
        'CONSENT_REQUIRED',
        'All contributors must separately consent before transcript ingestion.',
      );
    return row.gate;
  });
  const token = await new SignJWT({
    workspaceId: w,
    meetingId,
    sessionId,
    userSessionId: p.sessionId,
    revision: gate.revision,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('vaartiva-api')
    .setAudience('vaartiva-transcript-ingestion')
    .setSubject(p.userId)
    .setIssuedAt()
    .setExpirationTime('90s')
    .sign(key);
  return { token, expiresInSeconds: 90, sessionId, indexingRevision: gate.revision };
}
export async function verifyTranscriptGrant(token: string | undefined): Promise<TranscriptGrant> {
  if (!token || token.length > 2048)
    throw new AppError(401, 'UNAUTHENTICATED', 'Transcript grant is required.');
  try {
    const { payload } = await jwtVerify(token, transcriptGrantKey(), {
      algorithms: ['HS256'],
      issuer: 'vaartiva-api',
      audience: 'vaartiva-transcript-ingestion',
      maxTokenAge: '90s',
    });
    const userId = id(payload.sub, 'user ID'),
      userSessionId = id(
        typeof payload.userSessionId === 'string' ? payload.userSessionId : undefined,
        'user session ID',
      );
    if (
      typeof payload.revision !== 'number' ||
      !Number.isSafeInteger(payload.revision) ||
      payload.revision < 1
    )
      throw Error('Invalid revision');
    return {
      principal: { kind: 'registered', userId, sessionId: userSessionId },
      workspaceId: id(
        typeof payload.workspaceId === 'string' ? payload.workspaceId : undefined,
        'workspace ID',
      ),
      meetingId: id(
        typeof payload.meetingId === 'string' ? payload.meetingId : undefined,
        'meeting ID',
      ),
      sessionId: id(
        typeof payload.sessionId === 'string' ? payload.sessionId : undefined,
        'session ID',
      ),
      revision: payload.revision,
    };
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'Transcript grant is expired or invalid.');
  }
}
export interface FinalTranscriptSegment {
  segmentKey: string;
  revision: number;
  speakerMembershipId: string;
  startedAt: string;
  endedAt: string;
  text: string;
  final: true;
}
export function finalizedTranscriptBatch(value: unknown): FinalTranscriptSegment[] {
  const data = object(value, ['segments']);
  if (!Array.isArray(data.segments) || data.segments.length < 1 || data.segments.length > 16)
    throw new AppError(400, 'BAD_REQUEST', 'Provide one to sixteen finalized transcript segments.');
  let bytes = 0;
  const segments = data.segments.map((value) => {
    const s = object(value, [
      'segmentKey',
      'revision',
      'speakerMembershipId',
      'startedAt',
      'endedAt',
      'text',
      'final',
    ]);
    const timestamp = (v: unknown) => {
      if (
        typeof v !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) ||
        !Number.isFinite(Date.parse(v)) ||
        new Date(v).toISOString() !== v
      )
        throw new AppError(400, 'BAD_REQUEST', 'Use exact UTC segment timestamps.');
      return v;
    };
    if (
      s.final !== true ||
      typeof s.revision !== 'number' ||
      !Number.isSafeInteger(s.revision) ||
      s.revision < 1 ||
      s.revision > 100 ||
      typeof s.text !== 'string' ||
      !s.text.trim() ||
      Buffer.byteLength(s.text) > 8000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s.text)
    )
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Only bounded finalized attributed text is supported.',
      );
    const startedAt = timestamp(s.startedAt),
      endedAt = timestamp(s.endedAt);
    if (startedAt >= endedAt || Date.parse(endedAt) - Date.parse(startedAt) > 1800000)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid segment time range.');
    bytes += Buffer.byteLength(s.text);
    return {
      segmentKey: id(typeof s.segmentKey === 'string' ? s.segmentKey : undefined, 'segment key'),
      speakerMembershipId: id(
        typeof s.speakerMembershipId === 'string' ? s.speakerMembershipId : undefined,
        'speaker membership ID',
      ),
      revision: s.revision,
      text: s.text,
      startedAt,
      endedAt,
      final: true as const,
    };
  });
  if (
    bytes > 32000 ||
    new Set(segments.map((s) => `${s.segmentKey}:${s.revision}`)).size !== segments.length
  )
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Transcript batch exceeds limits or repeats a revision.',
    );
  return segments;
}
/** Trusted finalized text enters the same private snapshot, scanner, normalization,
 * chunking and durable job pipeline as uploads. Service identity alone is never
 * enough: the grant's effective active host session is checked on every DB call. */
export async function ingestFinalTranscripts(
  db: PrismaClient,
  grant: TranscriptGrant,
  segments: FinalTranscriptSegment[],
  storage: FileStorage,
) {
  const { principal: p, workspaceId: w, meetingId, sessionId, revision } = grant;
  const results = [];
  for (const segment of segments) {
    const bytes = Buffer.from(segment.text),
      sha256 = createHash('sha256').update(bytes).digest('hex');
    const prepared = await withKnowledge(db, p, w, async (tx) => {
      await tx.$queryRaw`SELECT set_config('vaartiva.transcript_quota',${String(parseEnvironment().workspaceFiles.quotaBytes)},true)`;
      const [row] = await tx.$queryRaw<
        { source: { documentId: string; versionId: string; segmentId: string } }[]
      >`SELECT vaartiva_prepare_transcript(${w}::uuid,${meetingId}::uuid,${sessionId}::uuid,${revision}::integer,${segment.segmentKey}::uuid,${segment.revision}::integer,${segment.speakerMembershipId}::uuid,${new Date(segment.startedAt)}::timestamptz,${new Date(segment.endedAt)}::timestamptz,${sha256},${bytes.length}::integer,${digest(JSON.stringify(segment))}) AS source`;
      return row!.source;
    });
    await writeFileObject(
      storage,
      {
        objectKey: `knowledge/verified/${prepared.versionId}`,
        sizeBytes: bytes.length,
        sha256,
        contentType: 'text/plain',
      },
      bytes,
      8000,
      verifyObjectIntegrity,
    );
    const { config, configHash } = processingConfig();
    await withKnowledge(db, p, w, async (tx) => {
      await tx.$queryRaw`SELECT vaartiva_complete_transcript(${prepared.versionId}::uuid,${JSON.stringify(config)}::jsonb,${configHash})`;
    });
    results.push({ ...prepared, revision: segment.revision, status: 'QUARANTINED' as const });
  }
  return { segments: results };
}

export function createTranscriptIngressRouter(db: PrismaClient, storage: () => FileStorage) {
  const router = Router();
  router.post('/segments', async (req, res) => {
    authenticateTranscriptProducer(req.get('x-transcript-service-key'));
    const grant = await verifyTranscriptGrant(
      /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1],
    );
    await enforceRateLimit(db, `transcript-ingress:${grant.sessionId}`, 60000, 30);
    res
      .set('Cache-Control', 'private, no-store')
      .status(202)
      .json(await ingestFinalTranscripts(db, grant, finalizedTranscriptBatch(req.body), storage()));
  });
  return router;
}
