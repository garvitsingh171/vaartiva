import type { components } from '@vaartiva/contracts/business-api';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize, evaluatePolicy } from '../../authorization/policy.js';
import { localSyntheticAiConfigured } from '../../config/env.js';
import type { PrismaClient } from '../../database/client.js';
import type { KnowledgeGovernancePolicy, Prisma } from '../../database/generated/prisma/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { object } from '../meeting/agenda.routes.js';
import { assistantCapability, configuredOpenAiDeployment } from '../meeting/assistant-worker.js';
import { transcriptionCapabilities } from '../meeting/transcription-worker.js';
import { deepgramScopeEnabled } from '../meeting/transcription-grant.js';
import { knowledgeDatabaseCode } from '../knowledge/knowledge.service.js';
import { requireActiveWorkspaceMembership } from './workspace.service.js';

type Preferences = components['schemas']['WorkspaceAiPreferences'];
type Settings = components['schemas']['WorkspaceAiSettings'];
type Capability = components['schemas']['WorkspaceAiCapability'];
type Provider = components['schemas']['WorkspaceAiProvider'];
type Reason = components['schemas']['WorkspaceAiReason'];
type Patch = components['schemas']['WorkspaceAiPatch'];
export const aiBooleanFields = [
  'publicAiAllowed',
  'publicAiVoiceAllowed',
  'liveTranscriptionAllowed',
  'savedTranscriptionAllowed',
  'selectiveTranscriptionAllowed',
  'transcriptAiContextAllowed',
  'transcriptIndexingAllowed',
  'keywordActivationAllowed',
  'proactiveFacilitationAllowed',
  'personalMemoryAllowed',
  'organizationMemoryAllowed',
] as const satisfies readonly (keyof Preferences)[];
export const aiRetentionFields = [
  'publicAiMaxAgeSeconds',
  'transcriptionMaxAgeSeconds',
  'transcriptMaxAgeSeconds',
  'memoryMaxAgeSeconds',
] as const satisfies readonly (keyof Preferences)[];

export const disabledAiPreferences: Preferences = {
  publicAiAllowed: false,
  publicAiVoiceAllowed: false,
  liveTranscriptionAllowed: false,
  savedTranscriptionAllowed: false,
  selectiveTranscriptionAllowed: false,
  transcriptAiContextAllowed: false,
  transcriptIndexingAllowed: false,
  keywordActivationAllowed: false,
  proactiveFacilitationAllowed: false,
  personalMemoryAllowed: false,
  organizationMemoryAllowed: false,
  publicAiMaxAgeSeconds: null,
  transcriptionMaxAgeSeconds: null,
  transcriptMaxAgeSeconds: null,
  memoryMaxAgeSeconds: null,
};

/** Only known preference fields leave the persistence boundary. Approval references stay private. */
function preferences(value: KnowledgeGovernancePolicy | Prisma.JsonValue | null): Preferences {
  const result = { ...disabledAiPreferences };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const key of aiBooleanFields) result[key] = Reflect.get(value, key) === true;
  for (const key of aiRetentionFields) {
    const age: unknown = Reflect.get(value, key);
    result[key] = typeof age === 'number' && Number.isSafeInteger(age) && age > 0 ? age : null;
  }
  return result;
}

export function workspaceAiPatch(value: unknown): Patch {
  const body = object(value, ['expectedRevision', 'changes', 'confirmed']);
  const expectedRevision = body.expectedRevision;
  if (
    typeof expectedRevision !== 'number' ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0 ||
    expectedRevision > 2147483646 ||
    body.confirmed !== true
  )
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Confirm the processing notice and provide the current revision.',
    );
  const changes = object(body.changes, [...aiBooleanFields, ...aiRetentionFields]);
  if (!Object.keys(changes).length)
    throw new AppError(400, 'BAD_REQUEST', 'Choose at least one setting to change.');
  const validated: Patch['changes'] = {};
  for (const key of aiBooleanFields) {
    if (!Object.hasOwn(changes, key)) continue;
    const choice = changes[key];
    if (typeof choice !== 'boolean')
      throw new AppError(400, 'BAD_REQUEST', 'Capability choices must be boolean values.');
    validated[key] = choice;
  }
  for (const key of aiRetentionFields) {
    if (!Object.hasOwn(changes, key)) continue;
    const age = changes[key];
    if (
      age !== null &&
      (typeof age !== 'number' || !Number.isSafeInteger(age) || age < 1 || age > 2147483647)
    )
      throw new AppError(400, 'BAD_REQUEST', 'Retention must be a positive number of seconds.');
    validated[key] = age;
  }
  return { expectedRevision, confirmed: true, changes: validated };
}

async function readPolicy(db: PrismaClient, principal: AuthPrincipal, workspaceId: string) {
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal, workspaceId },
    async (tx) => {
      const { workspace } = await requireActiveWorkspaceMembership(tx, principal, workspaceId);
      const facts = {
        principal,
        workspaceId,
        type: workspace.type,
        membership: { userId: principal.userId, role: workspace.role, active: true },
      };
      authorize({ action: 'workspace.ai.read', ...facts });
      const policy = await tx.knowledgeGovernancePolicy.findUnique({ where: { workspaceId } });
      const [local] = await tx.$queryRaw<{ maxAge: number | null }[]>`
      SELECT vaartiva_local_ai_authorization(${workspaceId}::uuid) AS "maxAge"`;
      const envelope = policy?.approvalScope;
      const managed =
        envelope && typeof envelope === 'object' && !Array.isArray(envelope)
          ? envelope.managedDeepgram
          : null;
      const [deployment] = managed
        ? await tx.$queryRaw<{ mode: string | null }[]>`
            SELECT vaartiva_managed_transcription_mode(${workspaceId}::uuid) AS mode`
        : [];
      const openAiDeployment = configuredOpenAiDeployment();
      const [openAi] =
        openAiDeployment && policy?.publicAiProviderId === 'openai'
          ? await tx.$queryRaw<
              {
                approval: {
                  model: string;
                  speechModel: string | null;
                  proactive: boolean | null;
                } | null;
              }[]
            >`
            SELECT vaartiva_workspace_openai_readiness(${workspaceId}::uuid,${openAiDeployment}::uuid) AS approval`
          : [];
      return {
        policy,
        managed,
        deepgramApproved: deepgramScopeEnabled(Boolean(managed), deployment?.mode ?? null),
        localMaxAge: local?.maxAge ?? null,
        openAi: openAi?.approval ?? null,
        openAiDeployment,
        canManage: evaluatePolicy({ action: 'workspace.ai.manage', ...facts }).allowed,
      };
    },
  );
}

export async function workspaceAiSettings(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
): Promise<Settings> {
  // Membership is established before asking any service about deployment capabilities.
  const current = await readPolicy(db, principal, workspaceId);
  const [assistant, transcription] = await Promise.all([
    assistantCapability(),
    transcriptionCapabilities(),
  ]);
  const localAuthorized = localSyntheticAiConfigured() && current.localMaxAge !== null;
  const localReady =
    localAuthorized &&
    assistant.localSyntheticAuthorized === true &&
    assistant.available &&
    assistant.providerId === 'mock-local';
  const prefs = preferences(current.policy);
  const scope = preferences(current.policy?.approvalScope ?? null);
  const managed = current.managed;
  const managedNotice =
    managed &&
    typeof managed === 'object' &&
    !Array.isArray(managed) &&
    managed.revoked === false &&
    typeof managed.notice === 'string'
      ? managed.notice
      : null;
  if (!current.deepgramApproved) scope.liveTranscriptionAllowed = false;
  scope.savedTranscriptionAllowed = Boolean(
    current.deepgramApproved &&
      managed &&
      typeof managed === 'object' &&
      !Array.isArray(managed) &&
      managed.allowSavedTranscripts === true,
  );
  const envelope = current.policy?.approvalScope;
  const pilot =
    envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? envelope.localDeepgram
      : null;
  const pilotNotice =
    pilot &&
    typeof pilot === 'object' &&
    !Array.isArray(pilot) &&
    pilot.revoked === false &&
    typeof pilot.notice === 'string'
      ? pilot.notice
      : null;
  if (!current.policy && localAuthorized) {
    scope.publicAiAllowed = true;
    scope.publicAiVoiceAllowed = true;
    scope.publicAiMaxAgeSeconds = current.localMaxAge;
    prefs.publicAiMaxAgeSeconds = current.localMaxAge;
  }
  const selected = current.policy?.publicAiProviderId ?? (localAuthorized ? 'mock-local' : null);
  const openAiReady =
    current.openAi !== null &&
    assistant.available &&
    assistant.providerId === 'openai' &&
    assistant.deploymentId === current.openAiDeployment &&
    assistant.model === current.openAi.model;
  const indiaSpeechReady =
    openAiReady &&
    Boolean(current.openAi?.speechModel) &&
    assistant.voiceModel === current.openAi?.speechModel &&
    assistant.voiceRegion === 'in';
  const assistantReasons: Reason[] = [];
  if (selected === 'mock-local' && !localAuthorized)
    assistantReasons.push('LOCAL_AUTHORIZATION_REQUIRED');
  if (selected === 'mock-local' && assistant.localSyntheticAuthorized !== true)
    assistantReasons.push('LOCAL_AUTHORIZATION_REQUIRED');
  if (!assistant.available)
    assistantReasons.push(
      assistant.runtimeEnabled === false ? 'RUNTIME_DISABLED' : 'WORKER_UNAVAILABLE',
    );
  if (selected && assistant.providerId !== selected) assistantReasons.push('PROVIDER_MISMATCH');
  if (selected !== 'mock-local' && (selected !== 'openai' || !current.openAi))
    assistantReasons.push('OPERATOR_APPROVAL_REQUIRED');
  if (selected === 'openai' && current.openAi && assistant.available && !openAiReady)
    assistantReasons.push('PROVIDER_MISMATCH');
  if (selected === 'google-vertex') assistantReasons.push('GOOGLE_ACTIVATION_BLOCKED');
  if (assistant.providerId === 'openai' && assistant.configured === false)
    assistantReasons.push('PROVIDER_NOT_CONFIGURED');
  const transcriptionReasons: Reason[] = [];
  if (transcription.configured === false) transcriptionReasons.push('PROVIDER_NOT_CONFIGURED');
  if (!transcription.available)
    transcriptionReasons.push(
      transcription.runtimeEnabled === false ? 'RUNTIME_DISABLED' : 'WORKER_UNAVAILABLE',
    );
  if (managed && !transcription.managedRuntimeEnabled)
    transcriptionReasons.push('RUNTIME_DISABLED');
  if (transcription.providerId && transcription.providerId !== 'deepgram')
    transcriptionReasons.push('PROVIDER_MISMATCH');
  if (
    transcription.providerId === 'deepgram' &&
    (!transcription.regionalValidation || !transcription.modelImprovementOptOut)
  )
    transcriptionReasons.push('REGIONAL_VALIDATION_REQUIRED');
  const assistantAvailable = assistantReasons.length === 0 && (localReady || openAiReady);
  const transcriptionAvailable = transcriptionReasons.length === 0;
  const capabilities: Capability[] = aiBooleanFields.map((key) => {
    const capture = [
      'liveTranscriptionAllowed',
      'savedTranscriptionAllowed',
      'selectiveTranscriptionAllowed',
      'transcriptIndexingAllowed',
    ].includes(key);
    const memory = key === 'personalMemoryAllowed' || key === 'organizationMemoryAllowed';
    const reasons: Reason[] = memory
      ? []
      : capture
        ? [...transcriptionReasons]
        : [...assistantReasons];
    let runtimeAvailable = memory || (capture ? transcription.available : assistant.available);
    if (capture && scope[key] && current.policy?.transcriptionProviderId !== 'deepgram')
      reasons.push('PROVIDER_MISMATCH');
    if (key === 'publicAiVoiceAllowed')
      runtimeAvailable = runtimeAvailable && assistant.voiceAvailable === true;
    if (
      key === 'publicAiVoiceAllowed' &&
      (!assistant.voiceAvailable || (selected === 'openai' && !indiaSpeechReady))
    )
      reasons.push('FEATURE_DISABLED');
    if (key === 'transcriptAiContextAllowed' && selected === 'openai')
      reasons.push('FEATURE_DISABLED');
    if (key === 'keywordActivationAllowed' || key === 'proactiveFacilitationAllowed') {
      const local = process.env.ASSISTANT_PROVIDER === 'mock';
      const approvedSpeech =
        key === 'proactiveFacilitationAllowed' &&
        indiaSpeechReady &&
        current.openAi?.proactive === true;
      if (
        process.env.FACILITATION_ENABLED !== 'true' ||
        !(local || approvedSpeech) ||
        !assistant.facilitationAvailable
      )
        reasons.push('FEATURE_DISABLED');
    }
    if (!scope[key]) reasons.push('OPERATOR_APPROVAL_REQUIRED');
    const canEnable = scope[key] && runtimeAvailable && reasons.length === 0;
    if (!prefs[key]) reasons.push('WORKSPACE_DISABLED');
    if (
      (key === 'publicAiVoiceAllowed' && !prefs.publicAiAllowed) ||
      (key === 'transcriptAiContextAllowed' && !prefs.publicAiAllowed) ||
      (key === 'savedTranscriptionAllowed' && !prefs.liveTranscriptionAllowed) ||
      (key === 'selectiveTranscriptionAllowed' && !prefs.liveTranscriptionAllowed)
    )
      reasons.push('DEPENDENCY_DISABLED');
    return {
      id: key,
      requested: prefs[key],
      approved: scope[key],
      configured: memory
        ? true
        : capture
          ? (transcription.configured ?? null)
          : key === 'publicAiVoiceAllowed'
            ? (assistant.voiceConfigured ?? null)
            : (assistant.configured ?? null),
      runtimeAvailable,
      canEnable,
      eligible: prefs[key] && canEnable && !reasons.includes('DEPENDENCY_DISABLED'),
      requiresMeetingRequest: !memory,
      requiresParticipantConsent: !memory && key !== 'publicAiAllowed',
      reasons: [...new Set(reasons)],
    };
  });
  capabilities.push({
    id: 'knowledgeContext',
    requested: prefs.publicAiAllowed,
    approved: scope.publicAiAllowed,
    configured: assistant.configured ?? null,
    runtimeAvailable: assistantAvailable,
    canEnable: false,
    eligible: prefs.publicAiAllowed && scope.publicAiAllowed && assistantAvailable,
    requiresMeetingRequest: true,
    requiresParticipantConsent: false,
    reasons: !prefs.publicAiAllowed ? ['WORKSPACE_DISABLED'] : [...assistantReasons],
  });
  const providers: Provider[] = [
    {
      id: 'mock-local',
      name: 'Local test provider',
      model: 'Deterministic test replies',
      region: 'Local deployment',
      mode: 'SYNTHETIC',
      configured: assistant.providerId === 'mock-local' ? (assistant.configured ?? null) : false,
      runtimeAvailable: assistant.providerId === 'mock-local' && assistant.available,
      approvalRequired: !localAuthorized,
      reasons: localReady
        ? []
        : [
            ...new Set<Reason>([
              ...(!localAuthorized ? ['LOCAL_AUTHORIZATION_REQUIRED' as const] : []),
              ...(!assistant.available ? ['WORKER_UNAVAILABLE' as const] : []),
              ...(assistant.providerId !== 'mock-local' ? ['PROVIDER_MISMATCH' as const] : []),
              ...(assistant.localSyntheticAuthorized !== true
                ? ['LOCAL_AUTHORIZATION_REQUIRED' as const]
                : []),
            ]),
          ],
    },
    {
      id: 'openai',
      name: 'OpenAI text assistant',
      model: assistant.providerId === 'openai' ? (assistant.model ?? null) : null,
      region: 'India · regional project required',
      mode: 'EXTERNAL',
      configured: assistant.providerId === 'openai' ? (assistant.configured ?? null) : false,
      runtimeAvailable: openAiReady,
      approvalRequired: !current.openAi,
      reasons: openAiReady ? [] : [...assistantReasons],
    },
    indiaSpeechReady
      ? {
          id: 'deepgram-voice',
          name: 'Deepgram India speech',
          model: assistant.voiceModel ?? null,
          region: 'India',
          mode: 'EXTERNAL',
          configured: true,
          runtimeAvailable: true,
          approvalRequired: false,
          reasons: [],
        }
      : {
          id: 'openai-voice',
          name: 'OpenAI speech',
          model: null,
          region:
            assistant.voiceRegion === 'eu'
              ? 'Europe'
              : assistant.voiceRegion === 'us'
                ? 'United States'
                : 'Europe or United States · separate approval',
          mode: 'EXTERNAL',
          configured:
            assistant.providerId === 'openai' ? (assistant.voiceConfigured ?? null) : false,
          runtimeAvailable: false,
          approvalRequired: true,
          reasons: ['OPERATOR_APPROVAL_REQUIRED'],
        },
    {
      id: 'deepgram',
      name: 'Deepgram transcription',
      model: 'Nova-3 · multilingual · improvement opt-out',
      region: 'India',
      mode: 'EXTERNAL',
      configured: transcription.configured ?? null,
      runtimeAvailable: transcriptionAvailable,
      approvalRequired: !scope.liveTranscriptionAllowed,
      reasons: [
        ...transcriptionReasons,
        ...(!scope.liveTranscriptionAllowed ? ['OPERATOR_APPROVAL_REQUIRED' as const] : []),
      ],
    },
  ];
  return {
    workspaceId,
    revision: current.policy?.revision ?? 0,
    version: current.policy?.version ?? null,
    status: !current.policy
      ? 'MISSING'
      : current.policy.approvalReference.startsWith('local-synthetic:')
        ? 'LOCAL_SYNTHETIC'
        : 'OPERATOR_APPROVED',
    canManage: current.canManage,
    preferences: prefs,
    approvedScope: scope,
    notice: current.policy
      ? [...new Set([current.policy.notice, pilotNotice, managedNotice].filter(Boolean))].join(
          '\n\n',
        )
      : 'AI processing is disabled. Local testing produces deterministic synthetic replies only; test voice is silent. Use synthetic content only. Workspace preferences never grant participant consent or start a meeting capability.',
    updatedAt: current.policy?.updatedAt.toISOString() ?? null,
    capabilities,
    providers,
    participantConsent: 'MEETING_SPECIFIC',
    processing: 'MEETING_SPECIFIC',
  };
}

export async function saveWorkspaceAiSettings(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  patch: Patch,
): Promise<Settings> {
  const current = await workspaceAiSettings(db, principal, workspaceId);
  if (!current.canManage)
    throw new AppError(403, 'FORBIDDEN', 'Only the workspace owner can manage AI preferences.');
  if (patch.expectedRevision !== current.revision)
    throw new AppError(
      409,
      'AI_SETTINGS_CHANGED',
      'AI settings changed. Reload the saved settings and review your changes.',
    );
  for (const key of aiBooleanFields) {
    if (
      patch.changes[key] === true &&
      !current.preferences[key] &&
      !current.capabilities.find((capability) => capability.id === key)?.canEnable
    )
      throw new AppError(
        409,
        'AI_CAPABILITY_UNAVAILABLE',
        'This capability requires eligible deployment configuration and separate operator approval. Refresh availability.',
      );
  }
  const localReady =
    current.providers.find((provider) => provider.id === 'mock-local')?.reasons.length === 0;
  try {
    await withAuthorizationContext(
      db,
      { kind: 'registered', principal, workspaceId },
      async (tx) => {
        await tx.$queryRaw`SELECT vaartiva_save_workspace_ai(${workspaceId}::uuid,${patch.expectedRevision}::integer,${JSON.stringify(patch.changes)}::jsonb,${patch.confirmed},${localReady})`;
      },
    );
  } catch (error) {
    const code = knowledgeDatabaseCode(error);
    if (code === '42501')
      throw new AppError(403, 'FORBIDDEN', 'Workspace authority changed. Reload settings.');
    if (['40001', '40P01', '23505'].includes(code ?? ''))
      throw new AppError(
        409,
        'AI_SETTINGS_CHANGED',
        'AI settings changed. Reload the saved settings and review your changes.',
      );
    if (code === '55000')
      throw new AppError(
        409,
        'AI_APPROVAL_REQUIRED',
        'The requested capability needs separate operator approval.',
      );
    if (['22023', '23514'].includes(code ?? ''))
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Settings exceed the approved scope or retention limits.',
      );
    throw error;
  }
  return workspaceAiSettings(db, principal, workspaceId);
}

export async function workspaceAiHistory(
  db: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
): Promise<components['schemas']['WorkspaceAiHistory']> {
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal, workspaceId },
    async (tx) => {
      const { workspace } = await requireActiveWorkspaceMembership(tx, principal, workspaceId);
      authorize({
        action: 'workspace.ai.manage',
        principal,
        workspaceId,
        type: workspace.type,
        membership: { userId: principal.userId, role: workspace.role, active: true },
      });
      const [row] = await tx.$queryRaw<{ history: components['schemas']['WorkspaceAiHistory'] }[]>`
      SELECT vaartiva_workspace_ai_history(${workspaceId}::uuid) AS history`;
      return row!.history;
    },
  );
}
