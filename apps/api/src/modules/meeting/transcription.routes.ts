import { Router } from 'express';
import type { components } from '@vaartiva/contracts/business-api';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { requireGuestSession, type GuestPrincipal } from '../guest/guest.session.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { knowledgeDatabaseCode, withKnowledge } from '../knowledge/knowledge.service.js';
import { authenticateTranscriptProducer } from '../knowledge/transcript-ingestion.js';
import { consentRevision } from '../knowledge/transcript-indexing.js';
import { id, object } from './agenda.routes.js';
import { audioTrackGate, reconcileAudioTracks } from './transcription.service.js';
import {
  captureContext,
  deepgramScopeEnabled,
  issueCaptureGrant,
  verifyCaptureGrant,
  type CaptureGrant,
} from './transcription-grant.js';
import {
  captureEvent,
  persistCaptureEvent,
  transcriptCursorTimestamp,
  utcTimestamp,
} from './transcription-persistence.js';
import { transcriptionCapabilities, startTranscriptionWorker } from './transcription-worker.js';
import { cancelAssistantTurn } from './assistant-worker.js';
import { parseEnvironment } from '../../config/env.js';
import { facilitationRuntimeEnabled, proactiveSpeechApproved } from './facilitation-controls.js';

function inputId(value: unknown, label: string) {
  return id(typeof value === 'string' ? value : undefined, label);
}
function commandRevision(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2147483646)
    throw new AppError(400, 'BAD_REQUEST', 'A valid expectedRevision is required.');
  return value;
}
function translate(error: unknown): never {
  const code = knowledgeDatabaseCode(error);
  if (code === '54000')
    throw new AppError(429, 'CAPACITY_LIMIT', 'Transcription capacity reached.');
  if (code === 'VTD01')
    throw new AppError(429, 'TRANSCRIPTION_BUDGET_EXHAUSTED', 'Transcription usage limit reached.');
  if (code === '42501') throw new AppError(404, 'NOT_FOUND', 'Transcription unavailable.');
  if (['55000', '23505', '40001', '40P01'].includes(code ?? ''))
    throw new AppError(409, 'CONFLICT', 'Transcription or consent changed. Refresh and retry.');
  if (['22023', '23514'].includes(code ?? ''))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid transcription command.');
  throw error;
}
function asParticipant<T>(
  db: PrismaClient,
  p: AuthPrincipal | GuestPrincipal,
  mid: string,
  fn: Parameters<typeof withAuthorizationContext<T>>[2],
) {
  return withAuthorizationContext(
    db,
    p.kind === 'guest'
      ? { kind: 'guest', principal: p }
      : { kind: 'registered', principal: p, meetingId: mid },
    fn,
  ).catch(translate);
}
async function status(db: PrismaClient, p: AuthPrincipal | GuestPrincipal, mid: string) {
  await enforceRateLimit(
    db,
    `transcription-status:${mid}:${p.kind === 'guest' ? p.guestId : p.userId}`,
    60000,
    120,
  );
  const { managed, managedMode, ...data } = await asParticipant(db, p, mid, async (tx) => {
    const [row] = await tx.$queryRaw<
      {
        status: {
          sessionId: string;
          occurrenceId: string | null;
          requested: boolean;
          revision: number;
          canManage: boolean;
          myDecision: string;
          consentRevision: string;
          activeStreams: number;
          managed?: boolean;
          managedMode?: string | null;
          policy: {
            allowed: boolean;
            providerId: string | null;
            version: string;
            notice: string;
            selective: boolean;
            maxAgeSeconds: number | null;
          } | null;
        };
      }[]
    >`SELECT vaartiva_transcription_status(${mid}::uuid) AS status`;
    return row!.status;
  });
  const capability = await transcriptionCapabilities(
    data.requested && p.kind !== 'guest'
      ? { sessionId: data.sessionId, revision: data.revision }
      : undefined,
  );
  const regionalApproval =
    data.policy?.providerId !== 'deepgram' ||
    (capability.regionalValidation === true && capability.modelImprovementOptOut === true);
  const approvalActive =
    data.policy?.providerId !== 'deepgram' ||
    deepgramScopeEnabled(managed === true, managedMode ?? null);
  const providerAvailable =
    approvalActive &&
    regionalApproval &&
    capability.available &&
    capability.providerId === data.policy?.providerId &&
    (managed !== true || capability.managedRuntimeEnabled === true);
  const unavailableReasons: components['schemas']['WorkspaceAiReason'][] = [];
  if (!approvalActive) unavailableReasons.push('OPERATOR_APPROVAL_REQUIRED');
  if (managed === true && capability.managedRuntimeEnabled === false)
    unavailableReasons.push('RUNTIME_DISABLED');
  if (!regionalApproval && capability.providerId === 'deepgram')
    unavailableReasons.push('REGIONAL_VALIDATION_REQUIRED');
  if (approvalActive && !data.policy?.allowed)
    unavailableReasons.push(data.policy ? 'WORKSPACE_DISABLED' : 'OPERATOR_APPROVAL_REQUIRED');
  if (!capability.available)
    unavailableReasons.push(
      capability.configured === false
        ? 'PROVIDER_NOT_CONFIGURED'
        : capability.runtimeEnabled === false
          ? 'RUNTIME_DISABLED'
          : 'WORKER_UNAVAILABLE',
    );
  if (
    data.policy?.providerId &&
    capability.providerId &&
    capability.providerId !== data.policy.providerId
  )
    unavailableReasons.push('PROVIDER_MISMATCH');
  if (!data.requested) unavailableReasons.push('MEETING_HOST_REQUEST_REQUIRED');
  if (data.myDecision !== 'GRANTED') unavailableReasons.push('PARTICIPANT_CONSENT_REQUIRED');
  return {
    ...data,
    ...(providerAvailable && capability.captureActivity && data.activeStreams === 0
      ? { captureActivity: capability.captureActivity }
      : {}),
    unavailableReasons: [...new Set(unavailableReasons)],
    providerAvailable,
    state: !data.requested
      ? 'DISABLED'
      : !data.policy?.allowed || !providerAvailable
        ? 'BLOCKED'
        : data.activeStreams > 0
          ? 'ACTIVE'
          : 'AWAITING_ELIGIBILITY',
  };
}
export function createTranscriptionRouters(deps: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const { database: db } = deps,
    meeting = Router(),
    guest = Router();
  meeting.use(requireAuth(deps.auth, db), requireSameOrigin(deps.publicOrigin));
  guest.use(requireSameOrigin(deps.publicOrigin));
  for (const [router, prefix, isGuest] of [
    [meeting, '', false],
    [guest, '/meetings', true],
  ] as const) {
    const path = `${prefix}/:meetingId/transcription`;
    const auth = isGuest ? [requireGuestSession(db)] : [];
    router.get(path, ...auth, async (req, res) => {
      res
        .set('Cache-Control', 'private, no-store')
        .json(
          await status(
            db,
            isGuest ? req.guestPrincipal! : req.principal!,
            id(req.params.meetingId, 'meeting ID'),
          ),
        );
    });
    router.post(`${path}/consent`, ...auth, async (req, res) => {
      const p = isGuest ? req.guestPrincipal! : req.principal!,
        mid = id(req.params.meetingId, 'meeting ID');
      const data = object(req.body, [
        'sessionId',
        'decision',
        'policyVersion',
        'requestId',
        'expectedRevision',
      ]);
      const current = await status(db, p, mid),
        sid = inputId(data.sessionId, 'session ID');
      if (current.sessionId !== sid)
        throw new AppError(404, 'NOT_FOUND', 'Meeting session unavailable.');
      if (
        !['GRANTED', 'DENIED', 'WITHDRAWN'].includes(String(data.decision)) ||
        typeof data.policyVersion !== 'string' ||
        !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(data.policyVersion)
      )
        throw new AppError(400, 'BAD_REQUEST', 'Choose a supported consent decision and policy.');
      const revision = consentRevision(data.expectedRevision),
        requestId = inputId(data.requestId, 'request ID');
      await enforceRateLimit(
        db,
        `transcription-consent:${sid}:${p.kind === 'guest' ? p.guestId : p.userId}`,
        60000,
        30,
      );
      await asParticipant(
        db,
        p,
        mid,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'LIVE_TRANSCRIPTION',${String(data.decision)},${data.policyVersion as string},${requestId}::uuid,${BigInt(revision)})`,
      );
      res
        .set('Cache-Control', 'private, no-store')
        .status(200)
        .json(await status(db, p, mid));
    });
  }
  meeting.put('/:meetingId/transcription', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      p = req.principal!;
    await enforceRateLimit(db, `transcription-request:${mid}:${p.userId}`, 60000, 30);
    const data = object(req.body, ['sessionId', 'expectedRevision', 'requested']),
      sid = inputId(data.sessionId, 'session ID');
    const current = await status(db, p, mid);
    if (current.sessionId !== sid)
      throw new AppError(404, 'NOT_FOUND', 'Meeting session unavailable.');
    if (typeof data.requested !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'A transcription request is required.');
    const rev = commandRevision(data.expectedRevision);
    await asParticipant(
      db,
      p,
      mid,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_set_transcription(${sid}::uuid,${rev}::integer,${data.requested as boolean})`,
    );
    const updated = await status(db, p, mid);
    if (data.requested && updated.providerAvailable)
      await startTranscriptionWorker(db, {
        principal: p,
        workspaceId: await sessionWorkspace(db, p, mid, sid),
        meetingId: mid,
        sessionId: sid,
        revision: updated.revision,
      });
    res.set('Cache-Control', 'private, no-store').json(updated);
  });
  meeting.get('/:meetingId/transcription/events', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      sid = inputId(req.query.sessionId, 'session ID');
    await enforceRateLimit(db, `transcription-read:${sid}:${req.principal!.userId}`, 60000, 120);
    const before =
      req.query.beforeTime === undefined ? null : transcriptCursorTimestamp(req.query.beforeTime);
    const beforeId =
      req.query.beforeId === undefined ? null : inputId(req.query.beforeId, 'event ID');
    if ((before === null) !== (beforeId === null))
      throw new AppError(400, 'BAD_REQUEST', 'Both cursor fields are required.');
    const events = await asParticipant(db, req.principal!, mid, async (tx) => {
      const [match] = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_transcript_session_matches(${sid}::uuid,${mid}::uuid) AS allowed`;
      if (!match?.allowed) throw new AppError(404, 'NOT_FOUND', 'Transcript unavailable.');
      return (
        await tx.$queryRaw<
          { events: unknown[] }[]
        >`SELECT vaartiva_read_transcript_events(${sid}::uuid,${before}::timestamptz,${beforeId}::uuid) AS events`
      )[0]!.events;
    });
    res.set('Cache-Control', 'private, no-store').json({ events });
  });
  meeting.get('/:meetingId/transcription/captions', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      sid = inputId(req.query.sessionId, 'session ID');
    await enforceRateLimit(db, `captions-read:${sid}:${req.principal!.userId}`, 60000, 120);
    const captions = await asParticipant(db, req.principal!, mid, async (tx) => {
      return (
        await tx.$queryRaw<
          { captions: unknown }[]
        >`SELECT vaartiva_read_live_captions(${sid}::uuid,${mid}::uuid) AS captions`
      )[0]!.captions;
    });
    res.set('Cache-Control', 'private, no-store').json(captions);
  });
  meeting.delete('/:meetingId/transcription/events', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      data = object(req.body, ['sessionId']),
      sid = inputId(data.sessionId, 'session ID');
    await enforceRateLimit(db, `transcription-delete:${sid}:${req.principal!.userId}`, 60000, 10);
    await asParticipant(db, req.principal!, mid, async (tx) => {
      const [match] = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_transcript_session_matches(${sid}::uuid,${mid}::uuid) AS allowed`;
      if (!match?.allowed) throw new AppError(404, 'NOT_FOUND', 'Meeting session unavailable.');
      await tx.$queryRaw`SELECT vaartiva_delete_transcript_capture(${sid}::uuid)`;
    });
    res.set('Cache-Control', 'private, no-store').status(202).json({ status: 'PENDING' });
  });
  return { meeting, guest };
}
async function sessionWorkspace(db: PrismaClient, p: AuthPrincipal, mid: string, sid: string) {
  return asParticipant(
    db,
    p,
    mid,
    async (tx) =>
      (
        await tx.$queryRaw<
          { context: { workspaceId: string } }[]
        >`SELECT vaartiva_transcription_context(${sid}::uuid) AS context`
      )[0]!.context.workspaceId,
  );
}

export function createCaptureIngressRouter(db: PrismaClient) {
  const router = Router();
  router.use(async (req, res, next) => {
    try {
      authenticateTranscriptProducer(req.get('x-transcript-service-key'));
      res.set('Cache-Control', 'private, no-store');
      next();
    } catch (e) {
      next(e);
    }
  });
  const grant = async (req: { get: (name: string) => string | undefined }) =>
    verifyCaptureGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]);
  const scope = async (g: CaptureGrant, tid: string) => {
    const gate = await audioTrackGate(db, g.principal, g.workspaceId, tid);
    if (gate.sessionId !== g.sessionId || gate.meetingId !== g.meetingId)
      throw new AppError(404, 'NOT_FOUND', 'Track unavailable.');
    return gate;
  };
  router.post('/grants/renew', async (req, res) => {
    object(req.body, []);
    const g = await grant(req);
    res.json(await issueCaptureGrant(db, g));
  });
  router.post('/tracks', async (req, res) => {
    object(req.body, []);
    const g = await grant(req);
    await captureContext(db, g);
    await enforceRateLimit(db, `transcription-track-snapshot:${g.sessionId}`, 60000, 180);
    const tracks = await reconcileAudioTracks(db, g.principal, g.workspaceId, g.sessionId).catch(
      translate,
    );
    const observerEnabled = facilitationRuntimeEnabled() || (await proactiveSpeechApproved(db, g));
    const observer =
      observerEnabled &&
      (await withKnowledge(
        db,
        g.principal,
        g.workspaceId,
        async (tx) =>
          (
            await tx.$queryRaw<
              { ok: boolean }[]
            >`SELECT vaartiva_facilitation_observer_allowed(${g.sessionId}::uuid) AS ok`
          )[0]?.ok,
      ));
    res.json({
      tracks: await Promise.all(tracks.map((t) => scope(g, t.id))),
      ...(observerEnabled ? { facilitationObserverMs: observer ? 500 : 0 } : {}),
    });
  });
  router.post('/turn-observation', async (req, res) => {
    const g = await grant(req);
    await captureContext(db, g);
    if (!facilitationRuntimeEnabled() && !(await proactiveSpeechApproved(db, g))) {
      res.json({ accepted: false });
      return;
    }
    const data = object(req.body, ['leases', 'speaking', 'observedAt']);
    if (
      !Array.isArray(data.leases) ||
      data.leases.length > 24 ||
      typeof data.speaking !== 'boolean' ||
      typeof data.observedAt !== 'number' ||
      !Number.isSafeInteger(data.observedAt) ||
      Date.now() - data.observedAt < 0 ||
      Date.now() - data.observedAt >= 1000
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid turn observation.');
    const leases = data.leases.map((value) => {
      const e = object(value, ['trackId', 'streamId', 'leaseToken']);
      return {
        trackId: inputId(e.trackId, 'track ID'),
        streamId: inputId(e.streamId, 'stream ID'),
        leaseToken: inputId(e.leaseToken, 'lease token'),
      };
    });
    await enforceRateLimit(db, `capture-turn:${g.sessionId}`, 60000, 180);
    const accepted = await withKnowledge(
      db,
      g.principal,
      g.workspaceId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { ok: boolean }[]
          >`SELECT vaartiva_record_turn_observation(${g.sessionId}::uuid,${g.revision}::integer,${JSON.stringify(leases)}::jsonb,${data.speaking as boolean},${BigInt(data.observedAt as number)}) AS ok`
        )[0]?.ok === true,
    );
    res.json({ accepted });
  });
  router.post('/streams/claim', async (req, res) => {
    const data = object(req.body, ['trackId', 'streamId', 'ownerId']),
      g = await grant(req);
    await captureContext(db, g);
    const tid = inputId(data.trackId, 'track ID');
    await scope(g, tid);
    await enforceRateLimit(db, `transcription-claim:${g.sessionId}`, 60000, 60);
    const stream = inputId(data.streamId, 'stream ID'),
      owner = inputId(data.ownerId, 'owner ID');
    res.json(
      await withKnowledge(
        db,
        g.principal,
        g.workspaceId,
        async (tx) =>
          (
            await tx.$queryRaw<
              { lease: unknown }[]
            >`SELECT vaartiva_claim_transcription(${tid}::uuid,${stream}::uuid,${owner}::uuid,${g.revision}::integer) AS lease`
          )[0]!.lease,
      ).catch(translate),
    );
  });
  router.post('/barge-in', async (req, res) => {
    const data = object(req.body, ['trackId', 'streamId', 'leaseToken', 'activityId']),
      g = await grant(req);
    const tid = inputId(data.trackId, 'track ID'),
      stream = inputId(data.streamId, 'stream ID'),
      token = inputId(data.leaseToken, 'lease token'),
      activity = inputId(data.activityId, 'activity ID');
    await captureContext(db, g);
    await scope(g, tid);
    if (!parseEnvironment().assistantBargeInEnabled) {
      res.json({ accepted: false });
      return;
    }
    await enforceRateLimit(db, `capture-barge-in:${g.sessionId}`, 60000, 120);
    const result = await withKnowledge(
      db,
      g.principal,
      g.workspaceId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { turn: { requestId: string; generation: number; dispatchId: string } | null }[]
          >`
        SELECT vaartiva_ai_capture_barge_in(${g.sessionId}::uuid,${tid}::uuid,${stream}::uuid,${token}::uuid,${g.revision}::integer,${activity}::uuid) AS turn`
        )[0]?.turn,
    ).catch(translate);
    // Cancellation is authoritative before signalling. Existing heartbeat/permit
    // expiry fences output if direct worker delivery is unavailable.
    if (result)
      await cancelAssistantTurn(
        { ...g, generation: result.generation, dispatchId: result.dispatchId },
        result.requestId,
      );
    res.json({ accepted: Boolean(result) });
  });
  router.post('/streams/renew', async (req, res) => {
    const data = object(req.body, [
        'trackId',
        'streamId',
        'leaseToken',
        'audioStartedAt',
        'audioThrough',
        'providerActive',
      ]),
      g = await grant(req);
    await captureContext(db, g);
    await enforceRateLimit(db, `transcription-renew:${g.sessionId}`, 60000, 6000);
    const tid = inputId(data.trackId, 'track ID'),
      stream = inputId(data.streamId, 'stream ID'),
      token = inputId(data.leaseToken, 'lease token');
    const authority = await scope(g, tid);
    if (!authority.eligible)
      throw new AppError(
        409,
        authority.consentState === 'WITHDRAWN' ? 'CONSENT_REVOKED' : 'TRACK_INELIGIBLE',
        'Track is no longer eligible.',
      );
    const t0 = data.audioStartedAt === null ? null : utcTimestamp(data.audioStartedAt),
      t1 = data.audioThrough === null ? null : utcTimestamp(data.audioThrough);
    if (typeof data.providerActive !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Provider state required.');
    res.json(
      await withKnowledge(db, g.principal, g.workspaceId, async (tx) => {
        const [match] = await tx.$queryRaw<
          { allowed: boolean }[]
        >`SELECT vaartiva_transcription_stream_matches(${g.sessionId}::uuid,${tid}::uuid,${stream}::uuid,${token}::uuid) AS allowed`;
        if (!match?.allowed) throw new AppError(404, 'NOT_FOUND', 'Stream unavailable.');
        return (
          await tx.$queryRaw<
            { lease: unknown }[]
          >`SELECT vaartiva_renew_transcription(${stream}::uuid,${token}::uuid,${t0 ? new Date(t0) : null}::timestamptz,${t1 ? new Date(t1) : null}::timestamptz,${data.providerActive as boolean},${g.revision}::integer) AS lease`
        )[0]!.lease;
      }).catch(translate),
    );
  });
  router.post('/captions', async (req, res) => {
    const data = object(req.body, ['trackId', 'streamId', 'leaseToken', 'event', 'revision']),
      g = await grant(req);
    await captureContext(db, g);
    const tid = inputId(data.trackId, 'track ID');
    await scope(g, tid);
    const stream = inputId(data.streamId, 'stream ID'),
      token = inputId(data.leaseToken, 'lease token');
    const interim = object(data.event, [
      'eventId',
      'kind',
      'final',
      'startedAt',
      'endedAt',
      'text',
      'language',
    ]);
    if (interim.final !== false || interim.kind !== 'PARTIAL')
      throw new AppError(400, 'BAD_REQUEST', 'Interim caption required.');
    const event = captureEvent({ ...interim, kind: 'FINAL', final: true });
    if (event.kind !== 'FINAL') throw new AppError(400, 'BAD_REQUEST', 'Caption text required.');
    const rev = commandRevision(data.revision);
    if (rev < 1) throw new AppError(400, 'BAD_REQUEST', 'Positive caption revision required.');
    await enforceRateLimit(db, `caption-ingress:${g.sessionId}`, 60000, 1800);
    await withKnowledge(db, g.principal, g.workspaceId, async (tx) => {
      const [match] = await tx.$queryRaw<
        { allowed: boolean }[]
      >`SELECT vaartiva_transcription_stream_matches(${g.sessionId}::uuid,${tid}::uuid,${stream}::uuid,${token}::uuid) AS allowed`;
      if (!match?.allowed) throw new AppError(404, 'NOT_FOUND', 'Stream unavailable.');
      await tx.$queryRaw`SELECT vaartiva_store_caption(${stream}::uuid,${token}::uuid,${event.eventId}::uuid,${rev}::integer,${event.text},${new Date(event.startedAt)}::timestamptz,${new Date(event.endedAt)}::timestamptz,${g.revision}::integer)`;
    }).catch(translate);
    res.json({ accepted: true });
  });
  router.post('/events', async (req, res) => {
    const data = object(req.body, ['trackId', 'streamId', 'leaseToken', 'event']),
      g = await grant(req),
      tid = inputId(data.trackId, 'track ID');
    await captureContext(db, g, false);
    await scope(g, tid);
    const stream = data.streamId === null ? null : inputId(data.streamId, 'stream ID'),
      token = data.leaseToken === null ? null : inputId(data.leaseToken, 'lease token');
    if ((stream === null) !== (token === null))
      throw new AppError(400, 'BAD_REQUEST', 'Stream and lease token must be provided together.');
    await enforceRateLimit(db, `transcription-events:${g.sessionId}`, 60000, 900);
    res.json(
      await persistCaptureEvent(
        db,
        g.principal,
        g.workspaceId,
        tid,
        stream,
        token,
        captureEvent(data.event),
        g.revision,
      ),
    );
  });
  return router;
}
