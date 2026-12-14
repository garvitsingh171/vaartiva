import { createHash } from 'node:crypto';
import { Temporal } from '@js-temporal/polyfill';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { knowledgeDatabaseCode, withKnowledge } from '../knowledge/knowledge.service.js';
import { id, object } from './agenda.routes.js';
import type { components } from '@vaartiva/contracts/business-api';

export const gapReasons = [
  'CONSENT_REVOKED',
  'CONSENT_NOT_GRANTED',
  'TRACK_UNAVAILABLE',
  'STT_PROVIDER_FAILURE',
  'WORKER_INTERRUPTED',
  'STREAM_RESTART',
  'BACKPRESSURE',
  'AUDIO_BUFFER_DROPPED',
  'CAPACITY_LIMIT',
  'MEETING_ENDED',
] as const;
export type GapReason = (typeof gapReasons)[number];
export type CaptureEvent = components['schemas']['CaptureEvent'];
export function transcriptCursorTimestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid transcript cursor timestamp.');
  try {
    Temporal.Instant.from(value);
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid transcript cursor timestamp.');
  }
  return value;
}
export function utcTimestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new AppError(400, 'BAD_REQUEST', 'Use exact millisecond UTC timestamps.');
  return value;
}
export function captureEvent(value: unknown): CaptureEvent {
  const data = object(value, [
    'eventId',
    'kind',
    'final',
    'startedAt',
    'endedAt',
    'text',
    'language',
    'confidence',
    'reason',
  ]);
  const eventId = id(typeof data.eventId === 'string' ? data.eventId : undefined, 'event ID');
  const startedAt = data.startedAt === null ? null : utcTimestamp(data.startedAt);
  const endedAt = data.endedAt === null ? null : utcTimestamp(data.endedAt);
  if (
    (startedAt === null) !== (endedAt === null) ||
    (startedAt &&
      endedAt &&
      (startedAt >= endedAt || Date.parse(endedAt) - Date.parse(startedAt) > 1800000))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid transcript interval.');
  if (data.kind === 'FINAL') {
    if (
      data.final !== true ||
      !startedAt ||
      !endedAt ||
      data.reason !== undefined ||
      typeof data.text !== 'string' ||
      !data.text.trim() ||
      Buffer.byteLength(data.text) > 8000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(data.text) ||
      (data.language !== null &&
        (typeof data.language !== 'string' ||
          data.language.length > 35 ||
          !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(data.language))) ||
      (data.confidence !== undefined &&
        data.confidence !== null &&
        (typeof data.confidence !== 'number' ||
          !Number.isFinite(data.confidence) ||
          data.confidence < 0 ||
          data.confidence > 1))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Only finalized bounded transcript text is accepted.');
    return {
      eventId,
      kind: 'FINAL',
      final: true,
      startedAt,
      endedAt,
      text: data.text,
      language: data.language as string | null,
      ...(data.confidence !== undefined ? { confidence: data.confidence as number | null } : {}),
    };
  }
  if (
    data.kind !== 'GAP' ||
    data.text !== undefined ||
    data.language !== undefined ||
    data.final !== undefined ||
    data.confidence !== undefined ||
    !gapReasons.includes(data.reason as GapReason)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid transcript gap.');
  return { eventId, kind: 'GAP', startedAt, endedAt, reason: data.reason as GapReason };
}
export function persistCaptureEvent(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  trackId: string,
  streamId: string | null,
  leaseToken: string | null,
  event: CaptureEvent,
  expectedRequestRevision: number,
) {
  const digest = createHash('sha256').update(JSON.stringify(event)).digest('hex');
  return withKnowledge(db, principal, workspaceId, async (tx) => {
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT vaartiva_store_transcript_event(${trackId}::uuid,${streamId}::uuid,${leaseToken}::uuid,${event.eventId}::uuid,${event.kind},${event.startedAt ? new Date(event.startedAt) : null}::timestamptz,${event.endedAt ? new Date(event.endedAt) : null}::timestamptz,${event.kind === 'FINAL' ? event.text : null},${event.kind === 'FINAL' ? event.language : null},${event.kind === 'GAP' ? event.reason : null},${digest},${expectedRequestRevision}::integer,${event.kind === 'FINAL' ? (event.confidence ?? null) : null}::double precision) AS id`;
    return { eventId: row!.id };
  }).catch((error: unknown) => {
    if (knowledgeDatabaseCode(error) === '54000')
      throw new AppError(429, 'CAPACITY_LIMIT', 'Transcription capacity reached.');
    if (['22023', '23514'].includes(knowledgeDatabaseCode(error) ?? ''))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid transcript event or interval.');
    throw error;
  });
}
