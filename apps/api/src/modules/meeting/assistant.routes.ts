import { multiAgentEnabled } from './meeting-agents.service.js';
import type { components } from '@vaartiva/contracts/business-api';
import { localSyntheticAiConfigured, parseEnvironment } from '../../config/env.js';
import { assemblePublicContext } from './assistant-context.js';
import { voicePermission, removeAssistantMedia } from './assistant-voice.js';
import { knowledgeDatabaseCode } from '../knowledge/knowledge.service.js';
import { requireGuestSession } from '../guest/guest.session.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { authenticateTranscriptProducer } from '../knowledge/transcript-ingestion.js';
import { evidenceReference } from '../knowledge/evidence.js';
import { id, object } from './agenda.routes.js';
import { consentRevision } from '../knowledge/transcript-indexing.js';
import {
  facilitationStatus,
  setFacilitation,
  decideFacilitation,
  requireLocalFacilitation,
  facilitationRuntimeEnabled,
  queueProactiveSuggestion,
  matchActivationPhrase,
} from './facilitation-controls.js';
import { privateConversationSnapshot, sendPrivateMessage } from './private-assistant.service.js';
import { transcriptCursorTimestamp } from './transcription-persistence.js';
import {
  aiState,
  assistantError,
  withAssistant,
  question,
  aiWork,
  publicAiContext,
  publicSourcesCurrent,
  type AiState,
  type AiInteraction,
} from './assistant.service.js';
import {
  assistantCapability,
  dispatchAssistant,
  stopAssistant,
  cancelAssistantTurn,
  issueAssistantGrant,
  verifyAssistantGrant,
  configuredOpenAiDeployment,
  openAiApproval,
} from './assistant-worker.js';

const field = (v: unknown) => id(typeof v === 'string' ? v : undefined, 'assistant ID');
export function createAssistantRouters(deps: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const db = deps.database,
    meeting = Router(),
    internal = Router(),
    guest = Router();
  meeting.use(requireAuth(deps.auth, db), requireSameOrigin(deps.publicOrigin));
  meeting.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  guest.use(requireSameOrigin(deps.publicOrigin), requireGuestSession(db));
  meeting.get('/:meetingId/assistant/facilitation', async (req, res) => {
    if (Object.keys(req.query).some((key) => key !== 'sessionId'))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid facilitation query.');
    await enforceRateLimit(db, `facilitation-read:${req.principal!.userId}`, 60000, 90);
    res.json(
      await facilitationStatus(
        db,
        req.principal!,
        id(req.params.meetingId, 'meeting ID'),
        id(req.query.sessionId as string, 'session ID'),
      ),
    );
  });
  meeting.put('/:meetingId/assistant/facilitation', async (req, res) => {
    const b = object(req.body, [
      'sessionId',
      'expectedRevision',
      'proactiveEnabled',
      'keywordEnabled',
    ]);
    if (
      !Number.isSafeInteger(b.expectedRevision) ||
      (b.expectedRevision as number) < 1 ||
      (b.expectedRevision as number) > 2147483646 ||
      typeof b.proactiveEnabled !== 'boolean' ||
      typeof b.keywordEnabled !== 'boolean'
    )
      throw new AppError(400, 'BAD_REQUEST', 'Specify current revision and feature choices.');
    await enforceRateLimit(db, `facilitation-controls:${req.principal!.userId}`, 60000, 20);
    res.json(
      await setFacilitation(
        db,
        req.principal!,
        id(req.params.meetingId, 'meeting ID'),
        id(b.sessionId as string, 'session ID'),
        b.expectedRevision as number,
        b.proactiveEnabled,
        b.keywordEnabled,
      ),
    );
  });
  meeting.post('/:meetingId/assistant/facilitation/consent', async (req, res) => {
    const b = object(req.body, [
      'sessionId',
      'requestId',
      'purpose',
      'decision',
      'policyVersion',
      'expectedRevision',
    ]);
    if (
      (b.purpose !== 'KEYWORD_ACTIVATION' && b.purpose !== 'PROACTIVE_FACILITATION') ||
      !['GRANTED', 'DENIED', 'WITHDRAWN'].includes(b.decision as string) ||
      typeof b.policyVersion !== 'string' ||
      !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(b.policyVersion)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid purpose consent command.');
    await enforceRateLimit(db, `facilitation-consent:${req.principal!.userId}`, 60000, 30);
    res.json(
      await decideFacilitation(
        db,
        req.principal!,
        id(req.params.meetingId, 'meeting ID'),
        id(b.sessionId as string, 'session ID'),
        b.purpose,
        b.decision as 'GRANTED' | 'DENIED' | 'WITHDRAWN',
        b.policyVersion,
        id(b.requestId as string, 'request ID'),
        consentRevision(b.expectedRevision),
      ),
    );
  });
  meeting.post('/:meetingId/assistant/facilitation/synthetic-keyword', async (req, res) => {
    requireLocalFacilitation();
    const b = object(req.body, [
      'sessionId',
      'requestId',
      'trackId',
      'consentRevision',
      'text',
      'finalized',
      'origin',
      'capturedAt',
      'destination',
      'conversationId',
      'synthetic',
    ]);
    const mid = id(req.params.meetingId, 'meeting ID'),
      sid = id(b.sessionId as string, 'session ID'),
      rid = id(b.requestId as string, 'request ID'),
      track = id(b.trackId as string, 'track ID'),
      p = req.principal!;
    if (
      b.synthetic !== true ||
      b.finalized !== true ||
      b.origin !== 'human' ||
      typeof b.text !== 'string' ||
      typeof b.capturedAt !== 'number' ||
      !Number.isFinite(b.capturedAt) ||
      Date.now() - b.capturedAt < 0 ||
      Date.now() - b.capturedAt > 3000 ||
      (b.destination !== 'public' && b.destination !== 'private')
    )
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Only current finalized synthetic human fixtures are accepted.',
      );
    const state = await aiState(db, p, mid, sid),
      revision = BigInt(consentRevision(b.consentRevision));
    await enforceRateLimit(db, `keyword:${sid}:${p.userId}`, 60000, 6);
    const allowed = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { ok: boolean }[]
          >`SELECT vaartiva_keyword_authorized(${sid}::uuid,${track}::uuid,${revision}) AS ok`
        )[0]?.ok,
    );
    if (!allowed)
      throw new AppError(
        409,
        'ACTIVATION_STALE',
        'Keyword consent or attributed track is unavailable.',
      );
    const keywordPolicy = await facilitationStatus(db, p, mid, sid);
    const text = matchActivationPhrase(b.text, keywordPolicy.keywordPhrases);
    if (!text) {
      res.json({ activated: false });
      return;
    }
    if (b.destination === 'private') {
      const cid = id(b.conversationId as string, 'conversation ID'),
        conversation = await privateConversationSnapshot(db, p, state.workspaceId, cid);
      if (
        conversation.meetingId !== mid ||
        conversation.occurrenceId !== (state.occurrenceId ?? null)
      )
        throw new AppError(404, 'NOT_FOUND', 'Private conversation unavailable.');
      res.status(202).json({
        activated: true,
        ...(await sendPrivateMessage(
          db,
          p,
          state.workspaceId,
          cid,
          rid,
          question(text),
          'knowledge-specialist',
          { sessionId: sid, trackId: track, consentSequence: revision },
        )),
      });
    } else {
      if (b.conversationId !== undefined)
        throw new AppError(
          400,
          'BAD_REQUEST',
          'Public activation cannot target a private conversation.',
        );
      await withAssistant(
        db,
        p,
        mid,
        (tx) =>
          tx.$queryRaw`SELECT vaartiva_enqueue_keyword(${sid}::uuid,${rid}::uuid,${track}::uuid,${revision},${question(text)})`,
      );
      res.status(202).json({ activated: true, requestId: rid });
    }
  });
  for (const [router, path, isGuest] of [
    [meeting, '/:meetingId/assistant/presence', false],
    [guest, '/meetings/:meetingId/assistant/presence', true],
  ] as const) {
    router.get(path, async (req, res) => {
      const mid = id(req.params.meetingId, 'meeting ID'),
        p = isGuest ? req.guestPrincipal! : req.principal!;
      const context =
        p.kind === 'guest'
          ? { kind: 'guest' as const, principal: p }
          : { kind: 'registered' as const, principal: p, meetingId: mid };
      const presence = await withAuthorizationContext(
        db,
        context,
        async (tx) =>
          (
            await tx.$queryRaw<
              { p: { identity: string | null; connected: boolean } }[]
            >`SELECT vaartiva_ai_presence(${mid}::uuid) AS p`
          )[0]!.p,
      ).catch((error: unknown) => {
        if (knowledgeDatabaseCode(error) === '42501')
          throw new AppError(404, 'NOT_FOUND', 'Assistant presence unavailable.');
        throw error;
      });
      res.set('Cache-Control', 'private, no-store').json(presence);
    });
  }
  meeting.get('/:meetingId/assistant', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      p = req.principal!;
    await enforceRateLimit(db, `ai-status:${mid}:${p.userId}`, 60000, 120);
    const state = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { state: AiState | null }[]
          >`SELECT vaartiva_ai_latest(${mid}::uuid) AS state`
        )[0]!.state,
    );
    const capability = await assistantCapability();
    const approval =
      state?.providerId === 'openai'
        ? await openAiApproval(db, { principal: p, meetingId: mid, sessionId: state.sessionId })
        : null;
    const deploymentAllowed =
      state?.providerId === 'openai'
        ? approval !== null &&
          capability.deploymentId === configuredOpenAiDeployment() &&
          capability.model === approval.model
        : state?.providerId !== 'mock-local' ||
          (localSyntheticAiConfigured() && capability.localSyntheticAuthorized === true);
    const unavailableReasons: components['schemas']['WorkspaceAiReason'][] = [];
    if (!state?.allowed)
      unavailableReasons.push(
        state?.policyVersion ? 'WORKSPACE_DISABLED' : 'OPERATOR_APPROVAL_REQUIRED',
      );
    if (!capability.available)
      unavailableReasons.push(
        capability.runtimeEnabled === false ? 'RUNTIME_DISABLED' : 'WORKER_UNAVAILABLE',
      );
    if (!deploymentAllowed && state?.providerId === 'mock-local')
      unavailableReasons.push('LOCAL_AUTHORIZATION_REQUIRED');
    if (capability.providerId === 'openai') {
      if (!deploymentAllowed || state?.providerId !== 'openai')
        unavailableReasons.push('OPERATOR_APPROVAL_REQUIRED');
      if (!capability.configured) unavailableReasons.push('PROVIDER_NOT_CONFIGURED');
    }
    if (state?.providerId && capability.providerId !== state.providerId)
      unavailableReasons.push('PROVIDER_MISMATCH');
    if (state && ['ABSENT', 'STOPPED', 'FAILED', 'UNAVAILABLE'].includes(state.state))
      unavailableReasons.push('MEETING_HOST_REQUEST_REQUIRED');
    res.json({
      unavailableReasons,
      session: state,
      available: Boolean(
        state?.allowed &&
          deploymentAllowed &&
          capability.available &&
          capability.providerId === state.providerId,
      ),
      voiceAvailable:
        deploymentAllowed &&
        capability.voiceAvailable === true &&
        state?.speechEnabled === true &&
        (state.providerId !== 'openai' ||
          (Boolean(approval?.speechModel) && capability.voiceModel === approval?.speechModel)),
    });
  });
  meeting.put('/:meetingId/assistant', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      p = req.principal!,
      data = object(req.body, ['sessionId', 'requestId', 'enabled']),
      sid = field(data.sessionId),
      rid = field(data.requestId);
    if (typeof data.enabled !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Choose whether the assistant should join.');
    await enforceRateLimit(db, `ai-dispatch:${mid}:${p.userId}`, 60000, 20);
    const before = await aiState(db, p, mid, sid);
    if (data.enabled) {
      const c = await assistantCapability();
      const approval =
        before.providerId === 'openai'
          ? await openAiApproval(db, { principal: p, meetingId: mid, sessionId: sid })
          : null;
      if (
        !c.available ||
        c.providerId !== before.providerId ||
        (c.providerId === 'openai' &&
          (!approval ||
            c.deploymentId !== configuredOpenAiDeployment() ||
            c.model !== approval.model)) ||
        (c.providerId === 'mock-local' &&
          (!localSyntheticAiConfigured() || c.localSyntheticAuthorized !== true))
      )
        throw new AppError(
          503,
          'AI_UNAVAILABLE',
          'No approved conversational provider is available.',
        );
    }
    const state = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { state: AiState }[]
          >`SELECT vaartiva_request_ai(${sid}::uuid,${rid}::uuid,${data.enabled as boolean}) AS state`
        )[0]!.state,
    );
    if (data.enabled && state.state === 'REQUESTED' && state.dispatchId)
      await dispatchAssistant(db, {
        principal: p,
        meetingId: mid,
        sessionId: sid,
        generation: state.generation,
        dispatchId: state.dispatchId,
      });
    if (!data.enabled && before.identity) {
      try {
        if (before.dispatchId)
          await stopAssistant({
            principal: p,
            meetingId: mid,
            sessionId: sid,
            generation: before.generation,
            dispatchId: before.dispatchId,
          });
        await removeAssistantMedia(before.roomName, before.identity);
        if (state.dispatchId)
          await withAssistant(
            db,
            p,
            mid,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_ai_removed(${sid}::uuid,${state.generation}::integer,${state.dispatchId}::uuid)`,
          );
      } catch {
        throw new AppError(
          503,
          'AI_UNAVAILABLE',
          'Processing stopped; media removal could not be confirmed. Retry removal.',
        );
      }
    }
    res.json(data.enabled ? state : await aiState(db, p, mid, sid));
  });
  meeting.get('/:meetingId/assistant/interactions', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      sid = field(req.query.sessionId),
      p = req.principal!;
    await aiState(db, p, mid, sid);
    await enforceRateLimit(db, `ai-history:${sid}:${p.userId}`, 60000, 120);
    const before =
        req.query.beforeTime === undefined ? null : transcriptCursorTimestamp(req.query.beforeTime),
      beforeId = req.query.beforeId === undefined ? null : field(req.query.beforeId);
    if ((before === null) !== (beforeId === null))
      throw new AppError(400, 'BAD_REQUEST', 'Both cursor fields are required.');
    const interactions = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { items: AiInteraction[] }[]
          >`SELECT vaartiva_ai_history(${sid}::uuid,${before}::timestamptz,${beforeId}::uuid) AS items`
        )[0]!.items,
    );
    for (const item of interactions) {
      const sources = item.sources.map(evidenceReference);
      if (
        !(await publicSourcesCurrent(db, { principal: p, meetingId: mid, sessionId: sid }, sources))
      ) {
        item.response = null;
        item.sources = [];
        item.context = {};
        item.segments = [];
        item.publishedCharacters = 0;
        item.status = 'FAILED';
        item.failureCode = 'CONTEXT_UNAVAILABLE';
      }
    }
    res.json({ interactions });
  });
  meeting.post('/:meetingId/assistant/interactions', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      data = object(req.body, ['sessionId', 'requestId', 'question', 'voiceRequested']),
      sid = field(data.sessionId),
      rid = field(data.requestId),
      p = req.principal!,
      text = question(data.question);
    if (data.voiceRequested !== undefined && typeof data.voiceRequested !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Invalid speech request.');
    const currentState = await aiState(db, p, mid, sid);
    const approval =
      currentState.providerId === 'openai'
        ? await openAiApproval(db, { principal: p, meetingId: mid, sessionId: sid })
        : null;
    if (currentState.providerId === 'openai' && !approval)
      throw new AppError(503, 'AI_UNAVAILABLE', 'OpenAI text approval is unavailable.');
    if (data.voiceRequested) {
      const capability = await assistantCapability();
      if (
        !capability.voiceAvailable ||
        (currentState.providerId === 'openai' &&
          (!approval?.speechModel || capability.voiceModel !== approval.speechModel))
      )
        throw new AppError(503, 'AI_UNAVAILABLE', 'Speech provider unavailable.');
    }
    if (currentState.providerId === 'mock-local' && !localSyntheticAiConfigured())
      throw new AppError(
        503,
        'AI_UNAVAILABLE',
        'Local synthetic processing is not authorized in this deployment.',
      );
    await enforceRateLimit(db, `ai-invoke:${sid}:${p.userId}`, 60000, 12);
    await withAssistant(
      db,
      p,
      mid,
      (tx) =>
        tx.$queryRaw`SELECT vaartiva_ai_enqueue_voice(${sid}::uuid,${rid}::uuid,${text},${data.voiceRequested === true})`,
    );
    res.status(202).json({ requestId: rid });
  });
  meeting.post('/:meetingId/assistant/interactions/:requestId/cancel', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      rid = id(req.params.requestId, 'request ID'),
      data = object(req.body, ['sessionId']),
      sid = field(data.sessionId),
      p = req.principal!;
    const state = await aiState(db, p, mid, sid);
    await enforceRateLimit(db, `ai-cancel:${sid}:${p.userId}`, 60000, 60);
    const changed = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { cancelled: boolean }[]
          >`SELECT vaartiva_ai_cancel(${sid}::uuid,${rid}::uuid) AS cancelled`
        )[0]?.cancelled === true,
    );
    if (changed && state.dispatchId)
      await cancelAssistantTurn(
        {
          principal: p,
          meetingId: mid,
          sessionId: sid,
          generation: state.generation,
          dispatchId: state.dispatchId,
        },
        rid,
      );
    res.json({ requestId: rid });
  });
  internal.use((req, res, next) => {
    authenticateTranscriptProducer(req.get('x-transcript-service-key'));
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  internal.post('/tick', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'connected', 'busyRequestId']),
      g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken);
    if (typeof data.connected !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Connection confirmation required.');
    const state = await aiState(db, g.principal, g.meetingId, g.sessionId);
    const providerApproval = g.openAiDeploymentId
      ? await openAiApproval(db, g, g.openAiDeploymentId)
      : null;
    if (state.providerId === 'openai' && !providerApproval)
      throw new AppError(503, 'AI_UNAVAILABLE', 'OpenAI deployment approval is unavailable.');
    const proactiveAvailable =
      state.providerId === 'openai'
        ? process.env.FACILITATION_ENABLED === 'true' &&
          providerApproval?.proactive === true &&
          Boolean(providerApproval.speechModel)
        : facilitationRuntimeEnabled();
    if (state.providerId === 'mock-local' && !localSyntheticAiConfigured())
      throw new AppError(
        503,
        'AI_UNAVAILABLE',
        'Local synthetic processing is not authorized in this deployment.',
      );
    const lease = await withAssistant(
      db,
      g.principal,
      g.meetingId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { lease: AiState & { validForMs: number } }[]
          >`SELECT vaartiva_ai_heartbeat(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${data.connected as boolean}) AS lease`
        )[0]!.lease,
    );
    let current = true,
      job: {
        id: string;
        prompt: string;
        context: Awaited<ReturnType<typeof publicAiContext>>;
        voiceRequested: boolean;
        deterministicText?: string;
      } | null = null;
    if (data.busyRequestId !== null) {
      const rid = field(data.busyRequestId),
        check = await aiWork(db, g, owner, 'check', rid);
      current = Boolean(
        check &&
          (check.invocationKind !== 'PROACTIVE' || proactiveAvailable) &&
          (!check.agentInstanceId || multiAgentEnabled()) &&
          (await publicSourcesCurrent(db, g, check.sources ?? [])),
      );
      if (!current) await aiWork(db, g, owner, 'fail', rid);
    } else if (data.connected) {
      let work = await aiWork(db, g, owner, 'claim');
      if (!work && (await queueProactiveSuggestion(db, g)))
        work = await aiWork(db, g, owner, 'claim');
      if (
        work?.invocationKind &&
        work.invocationKind !== 'EXPLICIT' &&
        (work.invocationKind === 'PROACTIVE' ? !proactiveAvailable : !facilitationRuntimeEnabled())
      ) {
        await aiWork(db, g, owner, 'fail', work.id);
        work = null;
      }
      if (work?.agentInstanceId && !multiAgentEnabled()) {
        await aiWork(db, g, owner, 'fail', work.id);
        work = null;
      }
      if (work?.prompt) {
        let assembled;
        try {
          assembled = work.deterministicText
            ? {
                items: [],
                metadata: { visibility: 'PUBLIC_MEETING', provenance: 'structured_rule' },
              }
            : await assemblePublicContext(db, g, work.prompt, providerApproval ?? undefined);
        } catch {
          await withAssistant(
            db,
            g.principal,
            g.meetingId,
            (tx) =>
              tx.$queryRaw`SELECT vaartiva_ai_failure(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${work.id}::uuid,'CONTEXT_UNAVAILABLE')`,
          );
          console.warn(JSON.stringify({ event: 'assistant.context.failed' }));
          res.json({
            validForMs: lease.validForMs,
            grant: await issueAssistantGrant(g),
            current: false,
            job: null,
            roomName: state.roomName,
            identity: state.identity,
          });
          return;
        }
        const context = assembled.items;
        const attached = await aiWork(
          db,
          g,
          owner,
          'context',
          work.id,
          null,
          context.map((c) => c.evidence),
          assembled.metadata,
        );
        if (attached)
          job = {
            id: work.id,
            prompt: work.prompt,
            context,
            voiceRequested: work.voiceRequested === true,
            ...(work.deterministicText ? { deterministicText: work.deterministicText } : {}),
          };
      }
    }
    res.json({
      validForMs: lease.validForMs,
      ...(proactiveAvailable
        ? {
            turnClearMs: await withAssistant(
              db,
              g.principal,
              g.meetingId,
              async (tx) =>
                (
                  await tx.$queryRaw<
                    { ms: number }[]
                  >`SELECT vaartiva_proactive_turn_ms(${g.sessionId}::uuid) AS ms`
                )[0]?.ms ?? 0,
            ),
          }
        : {}),
      grant: await issueAssistantGrant(g),
      current,
      job,
      roomName: state.roomName,
      identity: state.identity,
    });
  });
  internal.post('/reserve-text', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId']);
    const g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken),
      rid = field(data.requestId),
      deployment = g.openAiDeploymentId;
    const approval = deployment ? await openAiApproval(db, g, deployment) : null;
    if (!deployment || !approval) {
      res.json({ status: 'DENIED' });
      return;
    }
    const current = await aiWork(db, g, owner, 'check', rid);
    if (!current || !(await publicSourcesCurrent(db, g, current.sources ?? []))) {
      res.json({ status: 'DENIED' });
      return;
    }
    const [result] = await withAssistant(
      db,
      g.principal,
      g.meetingId,
      (tx) =>
        tx.$queryRaw<
          { status: string }[]
        >`SELECT vaartiva_reserve_openai_turn(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${deployment}::uuid) AS status`,
    );
    if (result.status !== 'RESERVED')
      console.warn(
        JSON.stringify({
          event: 'assistant.provider.reservation_denied',
          requestId: rid,
          status: result.status,
        }),
      );
    const { model, projectId, maxInputBytes, maxOutputTokens } = approval;
    res.json(
      result.status === 'RESERVED'
        ? { status: result.status, model, projectId, maxInputBytes, maxOutputTokens }
        : result,
    );
  });
  internal.post('/complete', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId', 'text', 'usage', 'failed']),
      g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken),
      rid = field(data.requestId);
    if (typeof data.failed !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Completion state required.');
    if (g.openAiDeploymentId && !(await openAiApproval(db, g, g.openAiDeploymentId))) {
      await aiWork(db, g, owner, 'fail', rid);
      res.json({ accepted: false });
      return;
    }
    const check = await aiWork(db, g, owner, 'check', rid);
    if (!check || !(await publicSourcesCurrent(db, g, check.sources ?? []))) {
      await aiWork(db, g, owner, 'fail', rid);
      res.json({ accepted: false });
      return;
    }
    if (
      !data.failed &&
      (typeof data.text !== 'string' ||
        !data.text.trim() ||
        Buffer.byteLength(data.text) > 32000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(data.text))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid generated response.');
    const usage = object(data.usage, ['inputTokens', 'outputTokens', 'ttsRequestedCharacters']);
    for (const v of [usage.inputTokens, usage.outputTokens])
      if (v !== null && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 1000000))
        throw new AppError(400, 'BAD_REQUEST', 'Invalid usage.');
    if (
      usage.ttsRequestedCharacters !== undefined &&
      (typeof usage.ttsRequestedCharacters !== 'number' ||
        !Number.isSafeInteger(usage.ttsRequestedCharacters) ||
        usage.ttsRequestedCharacters < 0 ||
        usage.ttsRequestedCharacters > 32000)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid speech usage.');
    const prices = parseEnvironment().assistantPricing;
    const provider = (await aiState(db, g.principal, g.meetingId, g.sessionId)).providerId;
    const known =
      !data.failed &&
      prices?.providerId === provider &&
      typeof usage.inputTokens === 'number' &&
      typeof usage.outputTokens === 'number';
    const trackedUsage = {
      ...usage,
      estimatedTextCostMicroUsd: known
        ? Math.ceil(
            ((usage.inputTokens as number) * prices!.input +
              (usage.outputTokens as number) * prices!.output) /
              1000000,
          )
        : null,
      textPriceVersion: known ? prices!.version : null,
    };
    const accepted = await aiWork(
      db,
      g,
      owner,
      data.failed ? 'fail' : 'complete',
      rid,
      data.failed ? null : (data.text as string),
      [],
      trackedUsage,
    );
    res.json({ accepted: Boolean(accepted), speak: accepted?.speak === true });
  });
  internal.post('/failure', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId', 'code']);
    const g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]);
    const owner = field(data.ownerToken),
      rid = field(data.requestId);
    if (
      typeof data.code !== 'string' ||
      ![
        'LLM_FIRST_TOKEN_TIMEOUT',
        'LLM_INACTIVITY_TIMEOUT',
        'LLM_TIMEOUT',
        'TTS_FIRST_AUDIO_TIMEOUT',
        'TTS_INACTIVITY_TIMEOUT',
        'AUDIO_TIMEOUT',
        'TURN_TIMEOUT',
        'PROVIDER_RATE_LIMITED',
        'BUDGET_EXHAUSTED',
        'PROVIDER_UNAVAILABLE',
        'INVALID_PROVIDER_RESPONSE',
        'CONTEXT_UNAVAILABLE',
        'EXECUTION_FAILED',
        'HUMAN_TURN',
      ].includes(data.code)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid failure classification.');
    const code = data.code;
    const accepted = await withAssistant(
      db,
      g.principal,
      g.meetingId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { accepted: boolean }[]
          >`SELECT vaartiva_ai_failure(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${code}) AS accepted`
        )[0]?.accepted === true,
    );
    res.json({ accepted });
  });
  internal.post('/segment', async (req, res) => {
    const data = object(req.body, [
      'ownerToken',
      'requestId',
      'sequence',
      'start',
      'end',
      'published',
    ]);
    const g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]);
    const owner = field(data.ownerToken),
      rid = field(data.requestId);
    const integer = (v: unknown, max: number) => {
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
        throw new AppError(400, 'BAD_REQUEST', 'Invalid stream coordinates.');
      return v;
    };
    const sequence = integer(data.sequence, 63),
      start = integer(data.start, 32000),
      end = integer(data.end, 32000);
    if (typeof data.published !== 'boolean' || end <= start || end - start > 1000)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid segment.');
    const published = data.published;
    const deployment = g.openAiDeploymentId;
    const approval = deployment ? await openAiApproval(db, g, deployment) : null;
    if (deployment && !approval?.speechModel) {
      res.json({ accepted: false });
      return;
    }
    const result = await withAssistant(db, g.principal, g.meetingId, async (tx) => {
      const [segment] = await tx.$queryRaw<
        { accepted: boolean }[]
      >`SELECT vaartiva_ai_segment(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${sequence}::integer,${start}::integer,${end}::integer,${published}) AS accepted`;
      if (!deployment || !segment.accepted || published) return segment;
      const [reservation] = await tx.$queryRaw<
        { status: string }[]
      >`SELECT vaartiva_reserve_assistant_speech(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${deployment}::uuid,${sequence}::integer) AS status`;
      return reservation.status === 'RESERVED'
        ? { accepted: true, speechModel: approval?.speechModel }
        : { accepted: false, status: reservation.status };
    });
    res.json(result);
  });
  internal.post('/speech-usage', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId', 'sequence', 'characters']);
    const g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken),
      rid = field(data.requestId),
      { sequence, characters } = data;
    if (
      !g.openAiDeploymentId ||
      typeof sequence !== 'number' ||
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      sequence > 63 ||
      typeof characters !== 'number' ||
      !Number.isSafeInteger(characters) ||
      characters < 1 ||
      characters > 4000
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid speech usage.');
    const [result] = await withAssistant(
      db,
      g.principal,
      g.meetingId,
      (tx) =>
        tx.$queryRaw<
          { accepted: boolean }[]
        >`SELECT vaartiva_measure_assistant_speech(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${sequence}::integer,${characters}::integer) AS accepted`,
    );
    res.json(result);
  });
  internal.post('/partial', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId', 'revision', 'text']),
      g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken),
      rid = field(data.requestId);
    if (
      !Number.isSafeInteger(data.revision) ||
      typeof data.revision !== 'number' ||
      data.revision < 1 ||
      data.revision > 1024 ||
      typeof data.text !== 'string' ||
      !data.text.trim() ||
      Buffer.byteLength(data.text) > 32000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(data.text)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid response fragment.');
    if (g.openAiDeploymentId && !(await openAiApproval(db, g, g.openAiDeploymentId))) {
      res.json({ accepted: false });
      return;
    }
    const current = await aiWork(db, g, owner, 'check', rid);
    if (!current || !(await publicSourcesCurrent(db, g, current.sources ?? []))) {
      res.json({ accepted: false });
      return;
    }
    const accepted = await withAssistant(
      db,
      g.principal,
      g.meetingId,
      async (tx) =>
        (
          await tx.$queryRaw<
            { accepted: boolean }[]
          >`SELECT vaartiva_ai_partial(${g.sessionId}::uuid,${g.dispatchId}::uuid,${g.generation}::integer,${owner}::uuid,${rid}::uuid,${data.revision as number}::integer,${data.text as string}) AS accepted`
        )[0]!.accepted,
    );
    res.json({ accepted });
  });
  internal.post('/voice', async (req, res) => {
    const data = object(req.body, ['ownerToken', 'requestId', 'finished', 'failed']),
      g = await verifyAssistantGrant(/^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1]),
      owner = field(data.ownerToken),
      rid = field(data.requestId);
    if (typeof data.finished !== 'boolean' || typeof data.failed !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Speech state required.');
    if (data.finished) {
      await voicePermission(db, g, owner, rid, false);
      const accepted = await withAssistant(
        db,
        g.principal,
        g.meetingId,
        async (tx) =>
          (
            await tx.$queryRaw<
              { done: boolean }[]
            >`SELECT vaartiva_ai_voice_finish(${g.sessionId}::uuid,${rid}::uuid,${g.generation}::integer,${owner}::uuid,${data.failed as boolean}) AS done`
          )[0]!.done,
      );
      res.json({ accepted, validForMs: 0 });
    } else {
      const approved =
        !g.openAiDeploymentId ||
        Boolean((await openAiApproval(db, g, g.openAiDeploymentId))?.speechModel);
      const accepted = await voicePermission(db, g, owner, rid, approved);
      res.json({ accepted, validForMs: accepted ? 500 : 0 });
    }
  });
  for (const [router, path, isGuest] of [
    [meeting, '/:meetingId/assistant/speech', false],
    [guest, '/meetings/:meetingId/assistant/speech', true],
  ] as const) {
    const context = (req: import('express').Request, mid: string) =>
      isGuest
        ? { kind: 'guest' as const, principal: req.guestPrincipal! }
        : { kind: 'registered' as const, principal: req.principal!, meetingId: mid };
    router.get(path, async (req, res) => {
      const mid = id(req.params.meetingId, 'meeting ID');
      await enforceRateLimit(
        db,
        `ai-speech-status:${mid}:${isGuest ? req.guestPrincipal!.guestId : req.principal!.userId}`,
        60000,
        120,
      );
      const state = await withAuthorizationContext(
        db,
        context(req, mid),
        async (tx) =>
          (
            await tx.$queryRaw<
              { state: unknown }[]
            >`SELECT vaartiva_ai_speech_status((SELECT session_id FROM vaartiva_media_credential_state(${mid}::uuid))) AS state`
          )[0]!.state,
      ).catch(assistantError);
      res.set('Cache-Control', 'private, no-store').json(state);
    });
    router.post(path, async (req, res) => {
      const mid = id(req.params.meetingId, 'meeting ID'),
        data = object(req.body, [
          'sessionId',
          'decision',
          'policyVersion',
          'requestId',
          'expectedRevision',
        ]),
        sid = field(data.sessionId),
        rid = field(data.requestId);
      if (
        !['GRANTED', 'DENIED', 'WITHDRAWN'].includes(String(data.decision)) ||
        typeof data.policyVersion !== 'string' ||
        !data.policyVersion.trim() ||
        data.policyVersion.length > 100 ||
        typeof data.expectedRevision !== 'string' ||
        !/^(0|[1-9][0-9]{0,17})$/.test(data.expectedRevision)
      )
        throw new AppError(400, 'BAD_REQUEST', 'Invalid speech consent.');
      await withAuthorizationContext(db, context(req, mid), async (tx) => {
        const rows = await tx.$queryRaw<
          { session_id: string }[]
        >`SELECT session_id FROM vaartiva_media_credential_state(${mid}::uuid)`;
        if (rows[0]?.session_id !== sid)
          throw new AppError(404, 'NOT_FOUND', 'Speech unavailable.');
      }).catch(assistantError);
      await enforceRateLimit(
        db,
        `ai-speech-consent:${sid}:${isGuest ? req.guestPrincipal!.guestId : req.principal!.userId}`,
        60000,
        30,
      );
      const state = await withAuthorizationContext(
        db,
        context(req, mid),
        async (tx) =>
          (
            await tx.$queryRaw<
              { state: unknown }[]
            >`SELECT vaartiva_ai_speech_decide(${sid}::uuid,${data.decision as string},${data.policyVersion as string},${rid}::uuid,${data.expectedRevision as string}::bigint) AS state`
          )[0]!.state,
      ).catch(assistantError);
      res.set('Cache-Control', 'private, no-store').json(state);
    });
  }
  meeting.put('/:meetingId/assistant/speech', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      data = object(req.body, ['sessionId', 'enabled']),
      sid = field(data.sessionId),
      p = req.principal!;
    if (typeof data.enabled !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Speech setting required.');
    await aiState(db, p, mid, sid);
    await enforceRateLimit(db, `ai-speech-setting:${sid}:${p.userId}`, 60000, 20);
    await withAssistant(
      db,
      p,
      mid,
      (tx) => tx.$queryRaw`SELECT vaartiva_ai_set_speech(${sid}::uuid,${data.enabled as boolean})`,
    );
    res.json({ enabled: data.enabled });
  });
  meeting.get('/:meetingId/assistant/context', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      p = req.principal!;
    const latest = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { state: AiState | null }[]
          >`SELECT vaartiva_ai_latest(${mid}::uuid) AS state`
        )[0]?.state,
    );
    if (!latest) throw new AppError(404, 'NOT_FOUND', 'Meeting session unavailable.');
    await enforceRateLimit(db, `ai-context:${latest.sessionId}:${p.userId}`, 60000, 120);
    const state = await withAssistant(
      db,
      p,
      mid,
      async (tx) =>
        (
          await tx.$queryRaw<
            { state: unknown }[]
          >`SELECT vaartiva_ai_context_status(${latest.sessionId}::uuid) AS state`
        )[0]?.state,
    );
    res.json(state);
  });
  meeting.post('/:meetingId/assistant/context', async (req, res) => {
    const mid = id(req.params.meetingId, 'meeting ID'),
      p = req.principal!;
    const data = object(req.body, [
      'sessionId',
      'decision',
      'policyVersion',
      'requestId',
      'expectedRevision',
    ]);
    const sid = field(data.sessionId),
      rid = field(data.requestId);
    await aiState(db, p, mid, sid);
    if (
      typeof data.decision !== 'string' ||
      !['GRANTED', 'DENIED', 'WITHDRAWN'].includes(data.decision) ||
      typeof data.policyVersion !== 'string' ||
      !/^APPROVED-[A-Za-z0-9._-]{1,90}$/.test(data.policyVersion) ||
      typeof data.expectedRevision !== 'string' ||
      !/^(0|[1-9][0-9]{0,17})$/.test(data.expectedRevision)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid context consent.');
    const decision = data.decision,
      version = data.policyVersion,
      revision = data.expectedRevision;
    await enforceRateLimit(db, `ai-context-consent:${sid}:${p.userId}`, 60000, 30);
    const state = await withAssistant(db, p, mid, async (tx) => {
      await tx.$queryRaw`SELECT vaartiva_decide_processing_consent(${sid}::uuid,'PUBLIC_AI_CONTEXT',${decision},${version},${rid}::uuid,${revision}::bigint)`;
      return (
        await tx.$queryRaw<
          { state: unknown }[]
        >`SELECT vaartiva_ai_context_status(${sid}::uuid) AS state`
      )[0]?.state;
    });
    res.json(state);
  });
  return { meeting, internal, guest };
}
