import { randomUUID } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { aiState, withAssistant, type AiAuthority } from './assistant.service.js';
import { facilitatorSnapshot } from './facilitator.service.js';
import { openAiApproval } from './assistant-worker.js';
export type FacilitationPurpose = 'PROACTIVE_FACILITATION' | 'KEYWORD_ACTIVATION';
export interface FacilitationStatus {
  keywordPhrases: string[];
  sessionId: string;
  meetingId: string;
  workspaceId: string;
  policyVersion: string;
  notice: string;
  revision: number;
  proactiveEnabled: boolean;
  keywordEnabled: boolean;
  proactiveAllowed: boolean;
  keywordAllowed: boolean;
  canManage: boolean;
  ended: boolean;
  consents: Record<FacilitationPurpose, { decision: string; revision: string }>;
}
export function facilitationRuntimeEnabled() {
  return (
    process.env.FACILITATION_ENABLED === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    process.env.ASSISTANT_PROVIDER === 'mock'
  );
}
export function requireLocalFacilitation() {
  if (!facilitationRuntimeEnabled())
    throw new AppError(
      503,
      'PROCESSING_DISABLED',
      'Facilitation is available only in explicitly enabled synthetic local mode.',
    );
}
export async function proactiveSpeechApproved(
  db: PrismaClient,
  scope: Pick<AiAuthority, 'principal' | 'meetingId' | 'sessionId'>,
  deployment?: string,
) {
  if (process.env.FACILITATION_ENABLED !== 'true') return false;
  const approval = await openAiApproval(db, scope, deployment);
  return approval?.proactive === true && Boolean(approval.speechModel);
}
export async function facilitationStatus(
  db: PrismaClient,
  p: AuthPrincipal,
  mid: string,
  sid: string,
) {
  const state = await aiState(db, p, mid, sid);
  const status = await withAssistant(
    db,
    p,
    mid,
    async (tx) =>
      (
        await tx.$queryRaw<
          { s: FacilitationStatus }[]
        >`SELECT vaartiva_facilitation_status(${sid}::uuid) AS s`
      )[0]!.s,
  );
  const local = state.providerId !== 'openai' && facilitationRuntimeEnabled();
  const approved = await proactiveSpeechApproved(db, {
    principal: p,
    meetingId: mid,
    sessionId: sid,
  });
  return {
    ...status,
    localOnly: !approved,
    available: local || approved,
    keywordAllowed: local && status.keywordAllowed,
    proactiveAllowed: (local || approved) && status.proactiveAllowed,
  };
}
export async function setFacilitation(
  db: PrismaClient,
  p: AuthPrincipal,
  mid: string,
  sid: string,
  rev: number,
  proactive: boolean,
  keyword: boolean,
) {
  if (
    keyword ||
    (proactive &&
      !(await proactiveSpeechApproved(db, { principal: p, meetingId: mid, sessionId: sid })))
  )
    requireLocalFacilitation();
  await aiState(db, p, mid, sid);
  await withAssistant(
    db,
    p,
    mid,
    async (tx) =>
      (
        await tx.$queryRaw<
          { s: FacilitationStatus }[]
        >`SELECT vaartiva_set_facilitation(${sid}::uuid,${rev}::integer,${proactive},${keyword}) AS s`
      )[0]!.s,
  );
  return facilitationStatus(db, p, mid, sid);
}
export async function decideFacilitation(
  db: PrismaClient,
  p: AuthPrincipal,
  mid: string,
  sid: string,
  purpose: FacilitationPurpose,
  decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN',
  version: string,
  requestId: string,
  revision: string,
) {
  if (
    decision === 'GRANTED' &&
    (purpose === 'KEYWORD_ACTIVATION' ||
      !(await proactiveSpeechApproved(db, { principal: p, meetingId: mid, sessionId: sid })))
  )
    requireLocalFacilitation();
  await aiState(db, p, mid, sid);
  await withAssistant(
    db,
    p,
    mid,
    (tx) =>
      tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,${purpose},${decision},${version},${requestId}::uuid,${BigInt(revision)})`,
  );
  return facilitationStatus(db, p, mid, sid);
}
export async function queueProactiveSuggestion(db: PrismaClient, g: AiAuthority) {
  const available = g.openAiDeploymentId
    ? await proactiveSpeechApproved(db, g, g.openAiDeploymentId)
    : facilitationRuntimeEnabled();
  if (!available) return false;
  const reserved = await withAssistant(
    db,
    g.principal,
    g.meetingId,
    async (tx) =>
      (
        await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT vaartiva_reserve_facilitation_check(${g.sessionId}::uuid) AS ok`
      )[0]?.ok,
  );
  if (!reserved) return false;
  const state = await aiState(db, g.principal, g.meetingId, g.sessionId);
  const status = await facilitationStatus(db, g.principal, g.meetingId, g.sessionId);
  if (!status.proactiveEnabled || !status.proactiveAllowed) return false;
  const snapshot = await facilitatorSnapshot(
    db,
    g.principal,
    g.meetingId,
    state.occurrenceId ?? null,
  );
  const candidate = snapshot.suggestions[0];
  if (!candidate) return false;
  const result = await withAssistant(
    db,
    g.principal,
    g.meetingId,
    async (tx) =>
      (
        await tx.$queryRaw<
          { id: string | null }[]
        >`SELECT vaartiva_enqueue_proactive(${g.sessionId}::uuid,${randomUUID()}::uuid,${candidate.id}::uuid) AS id`
      )[0]?.id,
  );
  return Boolean(result);
}
/** Approved synthetic phrase fixtures only. Never receives a microphone stream. */
export const syntheticActivationPhrases = Object.freeze([
  'hey vaartiva',
  'हे वार्तिवा',
  'हे वार्टीवा',
]);
export function matchActivationPhrase(
  text: string,
  phrases: readonly string[] = syntheticActivationPhrases,
): string | null {
  if (
    !phrases.length ||
    phrases.length > 3 ||
    phrases.some((p) => !syntheticActivationPhrases.includes(p))
  )
    return null;
  const normalized = text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (Array.from(normalized).length > 2000) return null;
  const lower = normalized.toLocaleLowerCase('en');
  for (const phrase of phrases) {
    if (!lower.startsWith(phrase) || !/[\s,!:\u0964]/u.test(normalized.charAt(phrase.length)))
      continue;
    const result = normalized
      .slice(phrase.length)
      .replace(/^[\s,!:\u0964]+/u, '')
      .trim();
    if (result && Array.from(result).length <= 1800) return result;
  }
  return null;
}
