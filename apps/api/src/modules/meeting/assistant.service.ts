import type { components } from '@vaartiva/contracts/business-api';
import type { EvidenceReference } from '@vaartiva/contracts/knowledge';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { knowledgeDatabaseCode } from '../knowledge/knowledge.service.js';
import { assemblePublicContext } from './assistant-context.js';
import { resolveEvidence } from '../knowledge/evidence.js';

export type AiState = components['schemas']['PublicAiState'];
export type AiInteraction = components['schemas']['PublicAiInteraction'];
export interface AiAuthority {
  principal: AuthPrincipal;
  meetingId: string;
  sessionId: string;
  generation: number;
  dispatchId: string;
  openAiDeploymentId?: string;
}
export function withAssistant<T>(
  db: PrismaClient,
  p: AuthPrincipal,
  mid: string,
  fn: Parameters<typeof withAuthorizationContext<T>>[2],
) {
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal: p, meetingId: mid },
    fn,
  ).catch(assistantError);
}
export function assistantError(error: unknown): never {
  const code = knowledgeDatabaseCode(error);
  if (code === '42501') throw new AppError(404, 'NOT_FOUND', 'Meeting assistant unavailable.');
  if (['55000', '40001', '23505'].includes(code ?? ''))
    throw new AppError(
      409,
      'AI_STATE_CHANGED',
      'Assistant state or authorization changed. Refresh and retry.',
    );
  if (code === '54000') throw new AppError(429, 'CAPACITY_LIMIT', 'Assistant queue is full.');
  if (['22023', '23514'].includes(code ?? ''))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid assistant request.');
  throw error;
}
export async function aiState(
  db: PrismaClient,
  p: AuthPrincipal,
  mid: string,
  sid: string,
): Promise<AiState> {
  return withAssistant(db, p, mid, async (tx) => {
    const [row] = await tx.$queryRaw<
      { state: AiState }[]
    >`SELECT vaartiva_ai_view(${sid}::uuid) AS state`;
    if (!row || row.state.meetingId !== mid)
      throw new AppError(404, 'NOT_FOUND', 'Assistant unavailable.');
    return row.state;
  });
}
export function question(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    Array.from(value).length > 2000 ||
    Buffer.byteLength(value) > 8000 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  )
    throw new AppError(400, 'BAD_REQUEST', 'Enter a question of 1 to 2,000 characters.');
  return value.trim();
}
export async function aiWork(
  db: PrismaClient,
  g: AiAuthority,
  owner: string,
  op: 'claim' | 'check' | 'context' | 'complete' | 'fail',
  requestId: string | null = null,
  text: string | null = null,
  sources: EvidenceReference[] = [],
  usage: unknown = null,
) {
  return withAssistant(
    db,
    g.principal,
    g.meetingId,
    async (tx) =>
      (
        await tx.$queryRaw<
          {
            work: {
              id: string;
              agentInstanceId?: string;
              floorGeneration?: number;
              prompt?: string;
              sources?: EvidenceReference[];
              voiceRequested?: boolean;
              speak?: boolean;
              deterministicText?: string;
              invocationKind?: 'EXPLICIT' | 'PROACTIVE' | 'KEYWORD';
            } | null;
          }[]
        >`SELECT vaartiva_ai_work(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${requestId}::uuid,${op},${text},${JSON.stringify(sources)}::jsonb,${JSON.stringify(usage)}::jsonb) AS work`
      )[0]!.work,
  );
}
/** No requester-private lookup can enter this audience. This is an extra filter
 * on the existing authorized retrieval, before ranking and context construction. */
export async function publicAiContext(db: PrismaClient, g: AiAuthority, prompt: string) {
  return (await assemblePublicContext(db, g, prompt)).items;
}
export async function publicSourcesCurrent(
  db: PrismaClient,
  g: Pick<AiAuthority, 'principal' | 'meetingId' | 'sessionId'>,
  sources: EvidenceReference[],
) {
  if (sources.length > 4) return false;
  const state = await aiState(db, g.principal, g.meetingId, g.sessionId);
  const permitted = await withAssistant(db, g.principal, g.meetingId, async (tx) => {
    const [row] = await tx.$queryRaw<
      { allowed: boolean }[]
    >`SELECT vaartiva_public_ai_validate_refs(${g.sessionId}::uuid,${JSON.stringify(sources)}::jsonb) AS allowed`;
    return row?.allowed === true;
  });
  if (!permitted) return false;
  for (const source of sources) {
    if (!(await resolveEvidence(db, g.principal, state.workspaceId, source)).available)
      return false;
  }
  return true;
}
