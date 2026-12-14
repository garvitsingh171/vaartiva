import { transcriptProducerConfigured } from './transcript-ingestion.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { knowledgeUnavailable, withKnowledge } from './knowledge.service.js';

export function indexingState(input: {
  requested: boolean;
  policyAllowed: boolean;
  sessionEnded: boolean;
  producerAvailable: boolean;
  allConsented: boolean;
  guestOrUnknown: boolean;
}) {
  if (input.sessionEnded) return { state: 'STOPPED', reason: 'SESSION_ENDED' } as const;
  if (!input.requested) return { state: 'DISABLED', reason: 'NOT_REQUESTED' } as const;
  if (!input.policyAllowed) return { state: 'BLOCKED', reason: 'POLICY_RESTRICTED' } as const;
  if (!input.producerAvailable)
    return { state: 'BLOCKED', reason: 'TRANSCRIPT_SOURCE_UNAVAILABLE' } as const;
  if (input.guestOrUnknown)
    return { state: 'BLOCKED', reason: 'CONTRIBUTOR_UNVERIFIABLE' } as const;
  if (!input.allConsented)
    return { state: 'AWAITING_CONSENT', reason: 'CONSENT_REQUIRED' } as const;
  return { state: 'ACTIVE', reason: null } as const;
}
export function transcriptIndexingStatus(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  meetingId: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const meeting = await tx.meeting.findFirst({
      where: { id: meetingId, workspaceId: w },
      select: { id: true },
    });
    const [role] = await tx.$queryRaw<
      { role: string | null }[]
    >`SELECT vaartiva_meeting_role(${meetingId}::uuid) AS role`;
    if (!meeting || !role?.role) throw knowledgeUnavailable();
    const [sessionRow] = await tx.$queryRaw<
      { session: { id: string; occurrenceId: string | null; endedAt: string | null } | null }[]
    >`SELECT vaartiva_get_knowledge_session(${w}::uuid,${meetingId}::uuid) AS session`;
    const session = sessionRow?.session ?? null;
    const policy = await tx.knowledgeGovernancePolicy.findUnique({
      where: { workspaceId: w },
      select: {
        version: true,
        notice: true,
        transcriptIndexingAllowed: true,
        transcriptMaxAgeSeconds: true,
      },
    });
    const config = session
      ? await tx.meetingKnowledgeIndexing.findUnique({ where: { sessionId: session.id } })
      : null;
    const receipts = session
      ? (
          await Promise.all(
            ['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING'].map((purpose) =>
              tx.meetingProcessingConsent.findMany({
                where: { sessionId: session.id, userId: p.userId, purpose },
                orderBy: { sequence: 'desc' },
                take: 1,
                select: {
                  id: true,
                  purpose: true,
                  decision: true,
                  previousDecision: true,
                  sequence: true,
                  policyVersion: true,
                  decidedAt: true,
                },
              }),
            ),
          )
        ).flat()
      : [];
    const [gateRow] = session
      ? await tx.$queryRaw<
          { gate: { eligible: boolean; revision: number } }[]
        >`SELECT vaartiva_transcript_gate(${w}::uuid,${meetingId}::uuid,${session.id}::uuid) AS gate`
      : [];
    const configured = transcriptProducerConfigured();
    return {
      sessionId: session?.id ?? null,
      occurrenceId: session?.occurrenceId ?? null,
      requested: config?.requested ?? false,
      revision: config?.revision ?? 0,
      ...indexingState({
        requested: config?.requested ?? false,
        policyAllowed: policy?.transcriptIndexingAllowed === true,
        sessionEnded: !session || session.endedAt !== null,
        producerAvailable: configured,
        allConsented: gateRow?.gate.eligible === true,
        guestOrUnknown: false,
      }),
      producerAvailable: configured,
      destination: 'MEETING',
      externalProcessingAllowed: false,
      canManage: ['HOST', 'CO_HOST'].includes(role.role) && Boolean(session && !session.endedAt),
      policy: policy
        ? {
            version: policy.version,
            notice: policy.notice,
            indexingAllowed: policy.transcriptIndexingAllowed,
            maxAgeSeconds: policy.transcriptMaxAgeSeconds,
          }
        : null,
      myDecisions: receipts.map(({ sequence, ...r }) => ({
        ...r,
        revision: sequence.toString(),
        decidedAt: r.decidedAt.toISOString(),
      })),
    };
  });
}
export async function setTranscriptIndexing(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  meetingId: string,
  sessionId: string,
  revision: number,
  requested: boolean,
) {
  await withKnowledge(db, p, w, async (tx) => {
    const [row] = await tx.$queryRaw<
      { session: { id: string } | null }[]
    >`SELECT vaartiva_get_knowledge_session(${w}::uuid,${meetingId}::uuid) AS session`;
    if (row?.session?.id !== sessionId) throw knowledgeUnavailable();
    await tx.$queryRaw`SELECT vaartiva_set_knowledge_indexing(${sessionId}::uuid,${revision}::integer,${requested}::boolean)`;
  });
  return transcriptIndexingStatus(db, p, w, meetingId);
}
export function recordTranscriptConsent(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  meetingId: string,
  input: {
    sessionId: string;
    purpose: string;
    decision: string;
    policyVersion: string;
    requestId: string;
    expectedRevision?: string;
  },
) {
  if (
    !['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING'].includes(input.purpose) ||
    !['GRANTED', 'DENIED', 'WITHDRAWN'].includes(input.decision) ||
    !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(input.policyVersion)
  )
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Choose a supported purpose, decision and policy version.',
    );
  return withKnowledge(db, p, w, async (tx) => {
    const [session] = await tx.$queryRaw<
      { session: { id: string } | null }[]
    >`SELECT vaartiva_get_knowledge_session(${w}::uuid,${meetingId}::uuid) AS session`;
    if (session?.session?.id !== input.sessionId) throw knowledgeUnavailable();
    // Non-HTTP, trusted integrations may reconcile their own current decision.
    // HTTP callers must supply the revision they actually observed.
    const current =
      input.expectedRevision === undefined
        ? await tx.meetingProcessingConsent.findFirst({
            where: { sessionId: input.sessionId, userId: p.userId, purpose: input.purpose },
            orderBy: { sequence: 'desc' },
            select: { sequence: true },
          })
        : null;
    const expected = consentRevision(input.expectedRevision ?? current?.sequence.toString() ?? '0');
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT vaartiva_decide_processing_consent(${input.sessionId}::uuid,${input.purpose},${input.decision},${input.policyVersion},${input.requestId}::uuid,${BigInt(expected)}) AS id`;
    return { id: row!.id, decision: input.decision };
  });
}

export function consentRevision(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9]\d{0,18})$/.test(value) ||
    BigInt(value) > 9223372036854775807n
  )
    throw new AppError(400, 'BAD_REQUEST', 'The current consent revision is required.');
  return value;
}
