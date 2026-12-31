import { parseObjectStorageConfig } from './object-storage.js';
import type { ObjectStorageConfig } from './object-storage.js';

const nodeEnvironments = ['development', 'test', 'production'] as const;

export type NodeEnvironment = (typeof nodeEnvironments)[number];

export interface ApiEnvironment {
  embeddingEnabled: boolean;
  assistantPricing?: { providerId: string; version: string; input: number; output: number };
  assistantContextBudget: { total: number; output: number; instructions: number; overhead: number };
  assistantContextTimeoutMs: number;
  assistantBargeInEnabled: boolean;
  port: number;
  host: string;
  nodeEnv: NodeEnvironment;
  objectStorage?: ObjectStorageConfig;
  livekit?: {
    url: string;
    internalUrl?: string;
    apiKey: string;
    apiSecret: string;
    tokenTtlSeconds: number;
    mode: 'cloud' | 'self_hosted';
  };
  collaborationGrantSecret?: string;
  collaborationControlUrl?: string;
  notesCheckpointIntervalSeconds: number;
  workspaceFiles: { maxBytes: number; quotaBytes: number; uploadTtlSeconds: number };
  knowledge: {
    maxBytes: number;
    uploadTtlSeconds: number;
    downloadTtlSeconds: number;
    targetChars: number;
    maxChars: number;
    overlapChars: number;
  };
}

function isNodeEnvironment(value: string): value is NodeEnvironment {
  return nodeEnvironments.some((nodeEnvironment) => nodeEnvironment === value);
}

/** Conservative operator tuning may only tighten the local delivery budget. */
export function facilitatorPolicy(environment: NodeJS.ProcessEnv = process.env) {
  const bound = (key: string, fallback: number, min: number, max: number) => {
    const raw = environment[key];
    const value = raw === undefined ? fallback : Number(raw);
    if (
      (raw !== undefined && !/^\d+$/.test(raw)) ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    )
      throw new Error(`${key} must be an integer from ${min} to ${max}.`);
    return value;
  };
  return {
    settleMs: bound('FACILITATOR_SETTLE_MS', 2000, 2000, 10000),
    lifetimeMs: bound('FACILITATOR_LIFETIME_SECONDS', 900, 60, 900) * 1000,
    cooldownMs: bound('FACILITATOR_COOLDOWN_SECONDS', 30, 30, 300) * 1000,
    categoryCooldownMs: bound('FACILITATOR_CATEGORY_COOLDOWN_SECONDS', 60, 60, 600) * 1000,
    hourlyLimit: bound('FACILITATOR_HOURLY_LIMIT', 40, 1, 40),
  };
}

export function parseEnvironment(environment: NodeJS.ProcessEnv = process.env): ApiEnvironment {
  const config = parseSettings(environment);
  if (config.nodeEnv === 'production' && !config.collaborationGrantSecret)
    throw new Error('COLLABORATION_GRANT_SECRET is required in production.');
  return config;
}

// Isolated API jobs have no authority to sign collaboration grants.
export function parseMaintenanceEnvironment(environment: NodeJS.ProcessEnv = process.env) {
  const { nodeEnv, objectStorage, livekit, workspaceFiles, knowledge, embeddingEnabled } =
    parseSettings(environment);
  return { nodeEnv, objectStorage, livekit, workspaceFiles, knowledge, embeddingEnabled };
}

function parseSettings(environment: NodeJS.ProcessEnv): ApiEnvironment {
  localSyntheticAiConfigured(environment);
  facilitatorPolicy(environment);
  for (const name of [
    'TRANSCRIPTION_MANAGED_ENABLED',
    'ASSISTANT_BARGE_IN_ENABLED',
    'EMBEDDING_ENABLED',
    'AGENTS_ENABLED',
    'CONNECTORS_ENABLED',
    'GITHUB_MCP_ENABLED',
    'CONNECTOR_REAL_READS_ENABLED',
    'CONNECTOR_REAL_ACTIONS_ENABLED',
    'ACTION_EXECUTION_ENABLED',
    'PRODUCTIVITY_CONNECTORS_ENABLED',
    'CONNECTOR_WEBHOOKS_ENABLED',
    'CONNECTOR_SYNC_ENABLED',
    'CONNECTOR_REAL_WEBHOOKS_ENABLED',
    'EXTERNAL_MEETINGS_ENABLED',
    'EXTERNAL_MEET_SYNTHETIC_IMPORTS_ENABLED',
    'ZOOM_RTMS_ENABLED',
    'MULTI_AGENT_ENABLED',
    'FACILITATION_ENABLED',
    'FACILITATOR_REMINDERS_ENABLED',
  ])
    if (environment[name] !== undefined && !['true', 'false'].includes(environment[name]!))
      throw new Error(`${name} must be true or false.`);
  if (environment.NODE_ENV === 'production' && environment.MULTI_AGENT_ENABLED === 'true')
    throw new Error('Production multi-agent activation is not approved.');
  if (
    environment.NODE_ENV === 'production' &&
    environment.FACILITATION_ENABLED === 'true' &&
    (environment.ASSISTANT_PROVIDER !== 'openai' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
        environment.ASSISTANT_OPENAI_DEPLOYMENT_ID ?? '',
      ))
  )
    throw new Error('FACILITATION_ENABLED requires a configured OpenAI assistant.');
  if (!['mock', 'live'].includes(environment.CONNECTOR_PROVIDER_MODE ?? 'mock'))
    throw new Error('CONNECTOR_PROVIDER_MODE must be mock or live.');
  const embeddingEnabled = environment.EMBEDDING_ENABLED === 'true';
  const rawPort = environment.PORT;
  let port = 5000;

  if (rawPort !== undefined) {
    if (!/^\d+$/.test(rawPort)) {
      throw new Error('PORT must be an integer between 1 and 65535.');
    }

    port = Number(rawPort);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      throw new Error('PORT must be an integer between 1 and 65535.');
    }
  }

  const host = environment.HOST === undefined ? '127.0.0.1' : environment.HOST.trim();
  if (!host) {
    throw new Error('HOST must not be empty.');
  }

  const rawNodeEnv = environment.NODE_ENV ?? 'development';
  if (!isNodeEnvironment(rawNodeEnv)) {
    throw new Error('NODE_ENV must be development, test, or production.');
  }

  const objectStorage = parseObjectStorageConfig(environment, rawNodeEnv);
  const collaborationGrantSecret = environment.COLLABORATION_GRANT_SECRET;
  if (collaborationGrantSecret && Buffer.byteLength(collaborationGrantSecret) < 32)
    throw new Error('COLLABORATION_GRANT_SECRET must contain at least 32 bytes.');
  const notesCheckpointIntervalSeconds = Number(
    environment.NOTES_CHECKPOINT_INTERVAL_SECONDS ?? '60',
  );
  if (
    !Number.isInteger(notesCheckpointIntervalSeconds) ||
    notesCheckpointIntervalSeconds < 30 ||
    notesCheckpointIntervalSeconds > 3600
  )
    throw new Error('NOTES_CHECKPOINT_INTERVAL_SECONDS must be 30 to 3600.');
  let collaborationControlUrl: string | undefined;
  if (environment.COLLABORATION_CONTROL_URL) {
    const url = new URL(environment.COLLABORATION_CONTROL_URL);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      (rawNodeEnv === 'production' && url.protocol !== 'https:')
    )
      throw new Error('COLLABORATION_CONTROL_URL must be an HTTP origin (HTTPS in production).');
    collaborationControlUrl = url.origin;
  }
  const livekitFields = [
    environment.LIVEKIT_URL,
    environment.LIVEKIT_API_KEY,
    environment.LIVEKIT_API_SECRET,
  ];
  let livekit: ApiEnvironment['livekit'];
  if (livekitFields.some(Boolean)) {
    if (!livekitFields.every(Boolean))
      throw new Error(
        'LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be configured together.',
      );
    const url = new URL(environment.LIVEKIT_URL!);
    if (
      !['ws:', 'wss:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== '/'
    )
      throw new Error('LIVEKIT_URL must be a WebSocket origin.');
    if (rawNodeEnv === 'production' && url.protocol !== 'wss:')
      throw new Error('Production LIVEKIT_URL must use WSS.');
    if (!['cloud', 'self_hosted'].includes(environment.LIVEKIT_DEPLOYMENT_MODE ?? ''))
      throw new Error('LIVEKIT_DEPLOYMENT_MODE must be cloud or self_hosted.');
    const ttl =
      environment.LIVEKIT_TOKEN_TTL_SECONDS === undefined
        ? 300
        : Number(environment.LIVEKIT_TOKEN_TTL_SECONDS);
    if (!Number.isSafeInteger(ttl) || ttl < 60 || ttl > 600)
      throw new Error('LIVEKIT_TOKEN_TTL_SECONDS must be 60 to 600.');
    let internalUrl: string | undefined;
    if (environment.LIVEKIT_INTERNAL_URL) {
      const internal = new URL(environment.LIVEKIT_INTERNAL_URL);
      if (
        !['ws:', 'wss:'].includes(internal.protocol) ||
        internal.username ||
        internal.password ||
        internal.pathname !== '/' ||
        internal.search ||
        internal.hash ||
        (rawNodeEnv === 'production' && internal.protocol !== 'wss:')
      )
        throw new Error('LIVEKIT_INTERNAL_URL must be a WebSocket origin (WSS in production).');
      internalUrl = internal.origin;
    }
    livekit = {
      url: url.origin,
      ...(internalUrl ? { internalUrl } : {}),
      apiKey: environment.LIVEKIT_API_KEY!,
      apiSecret: environment.LIVEKIT_API_SECRET!,
      tokenTtlSeconds: ttl,
      mode: environment.LIVEKIT_DEPLOYMENT_MODE as 'cloud' | 'self_hosted',
    };
  } else if (environment.LIVEKIT_INTERNAL_URL !== undefined)
    throw new Error('LIVEKIT_INTERNAL_URL requires LiveKit credentials.');
  else if (environment.LIVEKIT_TOKEN_TTL_SECONDS !== undefined)
    throw new Error('LIVEKIT_TOKEN_TTL_SECONDS requires LiveKit credentials.');

  const bounded = (key: string, fallback: number, min: number, max: number) => {
    const raw = environment[key];
    if (raw !== undefined && !/^\d+$/.test(raw)) throw new Error(`${key} must be an integer.`);
    const value = raw === undefined ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max)
      throw new Error(`${key} must be ${min} to ${max}.`);
    return value;
  };
  const workspaceFiles = {
    maxBytes: bounded('WORKSPACE_FILE_MAX_BYTES', 10485760, 1, 20971520),
    quotaBytes: bounded('WORKSPACE_STORAGE_QUOTA_BYTES', 104857600, 1, 2147483647),
    uploadTtlSeconds: bounded('WORKSPACE_UPLOAD_TTL_SECONDS', 1800, 60, 3600),
  };
  if (workspaceFiles.quotaBytes < workspaceFiles.maxBytes)
    throw new Error('Workspace quota must accommodate one maximum file.');
  const producerKey = environment.TRANSCRIPT_PRODUCER_KEY,
    transcriptSecret = environment.TRANSCRIPT_GRANT_SECRET;
  if (
    Boolean(producerKey) !== Boolean(transcriptSecret) ||
    (producerKey &&
      transcriptSecret &&
      (Buffer.byteLength(producerKey) < 32 ||
        Buffer.byteLength(transcriptSecret) < 32 ||
        producerKey === transcriptSecret))
  )
    throw new Error(
      'Transcript ingress requires distinct producer and API-only grant secrets of at least 32 bytes.',
    );
  const knowledge = {
    maxBytes: bounded('KNOWLEDGE_MAX_BYTES', 10485760, 1, 20971520),
    uploadTtlSeconds: bounded('KNOWLEDGE_UPLOAD_TTL_SECONDS', 300, 60, 900),
    downloadTtlSeconds: bounded('KNOWLEDGE_DOWNLOAD_TTL_SECONDS', 60, 10, 120),
    targetChars: bounded('KNOWLEDGE_TARGET_CHARS', 2048, 64, 8192),
    maxChars: bounded('KNOWLEDGE_MAX_CHARS', 3072, 64, 10000),
    overlapChars: bounded('KNOWLEDGE_OVERLAP_CHARS', 256, 0, 2048),
  };
  if (knowledge.targetChars > knowledge.maxChars || knowledge.overlapChars >= knowledge.targetChars)
    throw new Error('Knowledge overlap must be smaller than target, and target <= maximum.');
  const priceKeys = [
    'ASSISTANT_PRICE_PROVIDER_ID',
    'ASSISTANT_PRICE_VERSION',
    'ASSISTANT_INPUT_MICRO_USD_PER_MILLION',
    'ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION',
  ];
  const hasPrices = priceKeys.some((key) => environment[key] !== undefined);
  let assistantPricing: ApiEnvironment['assistantPricing'];
  if (hasPrices) {
    if (
      !priceKeys.every((key) => Boolean(environment[key])) ||
      !/^[a-z][a-z0-9._-]{0,99}$/.test(environment.ASSISTANT_PRICE_PROVIDER_ID!) ||
      !/^[A-Za-z0-9._-]{1,100}$/.test(environment.ASSISTANT_PRICE_VERSION!)
    )
      throw new Error('Assistant prices require a complete provider-bound, versioned tariff.');
    assistantPricing = {
      providerId: environment.ASSISTANT_PRICE_PROVIDER_ID!,
      version: environment.ASSISTANT_PRICE_VERSION!,
      input: bounded('ASSISTANT_INPUT_MICRO_USD_PER_MILLION', 0, 0, 1000000000),
      output: bounded('ASSISTANT_OUTPUT_MICRO_USD_PER_MILLION', 0, 0, 1000000000),
    };
  }
  return {
    assistantBargeInEnabled: environment.ASSISTANT_BARGE_IN_ENABLED === 'true',
    assistantContextTimeoutMs: bounded('ASSISTANT_CONTEXT_TIMEOUT_MS', 1000, 100, 1000),
    assistantContextBudget: {
      total: bounded('ASSISTANT_CONTEXT_TOKENS', 24576, 18432, 32768),
      output: 8192,
      instructions: 1024,
      overhead: 512,
    },
    ...(assistantPricing ? { assistantPricing } : {}),
    embeddingEnabled,
    port,
    knowledge,
    workspaceFiles,
    host,
    notesCheckpointIntervalSeconds,
    nodeEnv: rawNodeEnv,
    ...(objectStorage ? { objectStorage } : {}),
    ...(livekit ? { livekit } : {}),
    ...(collaborationControlUrl ? { collaborationControlUrl } : {}),
    ...(collaborationGrantSecret ? { collaborationGrantSecret } : {}),
  };
}

/** An explicit deployment authorization, separate from environment and browser preferences. */
export function localSyntheticAiConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  const value = environment.AI_LOCAL_SYNTHETIC_AUTHORIZATION ?? 'disabled';
  if (!['disabled', 'local-synthetic-only'].includes(value))
    throw new Error('AI_LOCAL_SYNTHETIC_AUTHORIZATION must be disabled or local-synthetic-only.');
  if (value === 'disabled') return false;
  if (
    (environment.NODE_ENV ?? 'development') !== 'development' ||
    environment.ASSISTANT_PROVIDER !== 'mock'
  )
    throw new Error(
      'Local synthetic authorization requires development and ASSISTANT_PROVIDER=mock.',
    );
  return true;
}
