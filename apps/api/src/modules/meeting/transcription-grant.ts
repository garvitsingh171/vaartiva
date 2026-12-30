import { SignJWT, jwtVerify } from 'jose';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { withKnowledge } from '../knowledge/knowledge.service.js';
import { transcriptGrantKey } from '../knowledge/transcript-ingestion.js';
import { id } from './agenda.routes.js';
export interface CaptureGrant {
  principal: AuthPrincipal;
  workspaceId: string;
  meetingId: string;
  sessionId: string;
  revision: number;
}
export interface CaptureContext {
  workspaceId: string;
  meetingId: string;
  sessionId: string;
  roomName: string;
  requested: boolean;
  revision: number;
}
export function deepgramScopeEnabled(managed: boolean, mode: string | null) {
  const production = process.env.NODE_ENV === 'production';
  if (!managed) return !production;
  return (
    process.env.TRANSCRIPTION_MANAGED_ENABLED === 'true' &&
    mode === (production ? 'production' : 'synthetic')
  );
}

export async function captureContext(
  db: PrismaClient,
  grant: CaptureGrant,
  requireCurrent = true,
): Promise<CaptureContext> {
  return withKnowledge(db, grant.principal, grant.workspaceId, async (tx) => {
    const [row] = await tx.$queryRaw<
      { context: CaptureContext }[]
    >`SELECT vaartiva_transcription_context(${grant.sessionId}::uuid) AS context`;
    const context = row!.context;
    if (
      context.workspaceId !== grant.workspaceId ||
      context.meetingId !== grant.meetingId ||
      (requireCurrent && (!context.requested || context.revision !== grant.revision))
    )
      throw new AppError(409, 'TRANSCRIPTION_CHANGED', 'Transcription authority changed.');
    const [policy] = await tx.$queryRaw<{ managed: boolean; provider: string | null }[]>`
      SELECT approval_scope ? 'managedDeepgram' AS managed, transcription_provider_id AS provider
      FROM knowledge_governance_policies WHERE workspace_id=${grant.workspaceId}::uuid`;
    if (policy?.provider === 'deepgram') {
      const [scope] = policy.managed
        ? await tx.$queryRaw<{ mode: string | null }[]>`
            SELECT vaartiva_managed_transcription_mode(${grant.workspaceId}::uuid) AS mode`
        : [];
      if (!deepgramScopeEnabled(policy.managed, scope?.mode ?? null))
        throw new AppError(
          409,
          'TRANSCRIPTION_CHANGED',
          'Deepgram has no active approval for this environment.',
        );
    }
    return context;
  });
}
export async function issueCaptureGrant(db: PrismaClient, grant: CaptureGrant) {
  await captureContext(db, grant);
  const token = await new SignJWT({
    workspaceId: grant.workspaceId,
    meetingId: grant.meetingId,
    sessionId: grant.sessionId,
    userSessionId: grant.principal.sessionId,
    revision: grant.revision,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer('vaartiva-api')
    .setAudience('vaartiva-transcription-capture')
    .setSubject(grant.principal.userId)
    .setIssuedAt()
    .setExpirationTime('90s')
    .sign(transcriptGrantKey());
  return { token, expiresInSeconds: 90 };
}
export async function verifyCaptureGrant(token: string | undefined): Promise<CaptureGrant> {
  if (!token || token.length > 2048)
    throw new AppError(401, 'UNAUTHENTICATED', 'Capture grant required.');
  try {
    const { payload: p } = await jwtVerify(token, transcriptGrantKey(), {
      algorithms: ['HS256'],
      issuer: 'vaartiva-api',
      audience: 'vaartiva-transcription-capture',
      maxTokenAge: '90s',
    });
    if (typeof p.revision !== 'number' || !Number.isSafeInteger(p.revision) || p.revision < 1)
      throw Error('Invalid revision');
    const field = (v: unknown, label: string) => id(typeof v === 'string' ? v : undefined, label);
    return {
      principal: {
        kind: 'registered',
        userId: field(p.sub, 'user ID'),
        sessionId: field(p.userSessionId, 'user session ID'),
      },
      workspaceId: field(p.workspaceId, 'workspace ID'),
      meetingId: field(p.meetingId, 'meeting ID'),
      sessionId: field(p.sessionId, 'media session ID'),
      revision: p.revision,
    };
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'Capture grant expired or invalid.');
  }
}
