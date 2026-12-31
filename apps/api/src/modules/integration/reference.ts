import { externalDefinitions } from './external-meetings.js';
import { productivityDefinitions } from './productivity-definitions.js';
import { actionDefinitions } from './action-definitions.js';
import { createHash } from 'node:crypto';
import { AppError } from '../../middleware/app-error.js';
import { credentialStore } from './credentials.js';
import { ConnectorRegistry } from './registry.js';
import type { ConnectorDefinition } from '@vaartiva/contracts/connectors';
const empty = { type: 'object', additionalProperties: false, properties: {} };
export const referenceDefinition: ConnectorDefinition = {
  id: 'synthetic-notes',
  version: '1.0.0',
  name: 'Synthetic notes (development only)',
  description: 'Deterministic fixture. No external account is connected.',
  authentication: 'synthetic',
  ownership: ['user'],
  enabled: true,
  simulation: true,
  capabilities: [
    {
      id: 'notes.read',
      version: '1.0.0',
      description: 'Read a synthetic note',
      inputSchema: empty,
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text: { type: 'string', maxLength: 200 } },
      },
      requiredScopes: ['notes:read'],
      agentCapability: 'knowledge_retrieval',
      purpose: 'knowledge',
      sideEffect: 'read',
      approval: 'none',
      execution: 'read-only',
      risk: 'low',
    },
    {
      id: 'notes.draft',
      version: '1.0.0',
      description: 'Propose creating a synthetic note; approval does not execute it',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'body'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          body: { type: 'string', minLength: 1, maxLength: 2000 },
        },
      },
      outputSchema: empty,
      requiredScopes: ['notes:draft'],
      agentCapability: 'structured_analysis',
      purpose: 'decision_analysis',
      sideEffect: 'create',
      approval: 'owner',
      execution: 'proposal-only',
      risk: 'consequential',
    },
  ],
};
// Presence checks give the directory a useful explanation. They never prove
// provider access or replace current ownership, OAuth and dispatch checks.
export function connectorSetupIssue(
  d: ConnectorDefinition,
  env: NodeJS.ProcessEnv,
): ConnectorDefinition['setupIssue'] {
  if (!d.enabled || d.simulation || d.authentication === 'internal') return;
  if (
    env.CONNECTOR_PROVIDER_MODE !== 'live' ||
    env.CONNECTOR_REAL_READS_ENABLED !== 'true' ||
    (env.NODE_ENV === 'production' &&
      !['github', 'google-calendar', 'google-drive', 'gmail'].includes(d.id))
  )
    return 'OPERATOR_APPROVAL_REQUIRED';
  const prefix = d.id === 'github' ? 'GITHUB_APP' : d.id.replaceAll('-', '_').toUpperCase();
  if (!env[prefix + '_CLIENT_ID']?.trim() || !env[prefix + '_CLIENT_SECRET']?.trim())
    return 'CREDENTIALS_REQUIRED';
  if (
    d.id === 'github' &&
    (!env.GITHUB_APP_PRIVATE_KEY_FILE?.trim() ||
      !Number.isSafeInteger(Number(env.GITHUB_APP_ID)) ||
      Number(env.GITHUB_APP_ID) <= 0)
  )
    return 'CREDENTIALS_REQUIRED';
  try {
    credentialStore(env);
  } catch {
    return 'KEY_STORE_REQUIRED';
  }
}

export function connectorRegistry() {
  const registry = new ConnectorRegistry();
  registry.register(
    {
      ...referenceDefinition,
      enabled: process.env.CONNECTORS_ENABLED === 'true' && process.env.NODE_ENV !== 'production',
    },
    buildReferenceProposal,
  );
  for (const definition of [
    ...actionDefinitions(),
    ...productivityDefinitions(),
    ...externalDefinitions(),
  ]) {
    const setupIssue = connectorSetupIssue(definition, process.env);
    registry.register(setupIssue ? { ...definition, enabled: false, setupIssue } : definition);
  }
  return registry;
}

/** Connector-owned action construction; the core agent orchestrator is unchanged. */
export function buildReferenceProposal(output: unknown, candidateIndex: number) {
  const candidate = (
    output as { candidates?: { title?: unknown; proposed_decision?: unknown }[] } | null
  )?.candidates?.[candidateIndex];
  if (
    typeof candidate?.title !== 'string' ||
    typeof candidate.proposed_decision !== 'string' ||
    !candidate.proposed_decision
  )
    throw new AppError(
      409,
      'NO_ACTION_CANDIDATE',
      'This advisory result has no actionable proposal.',
    );
  return {
    capabilityId: 'notes.draft',
    payload: { title: candidate.title, body: candidate.proposed_decision },
  };
}

/** Server-owned adapter; no endpoints, scopes or ownership come from the model. */
export interface ConnectorCredential {
  accessToken: string;
  refreshToken?: string;
  scopes: string[];
  expiresAt: string;
}
export interface ConnectorLifecycleAdapter {
  readonly mechanism: 'synthetic' | 'oauth2-pkce';
  exchange(input: {
    code: string;
    expectedCodeHash: string;
    verifier: string;
    challenge: string;
    redirectUri: string;
    signal: AbortSignal;
  }): Promise<ConnectorCredential>;
  refresh?: (credential: ConnectorCredential, signal: AbortSignal) => Promise<ConnectorCredential>;
  revoke?: (credential: ConnectorCredential, signal: AbortSignal) => Promise<void>;
  read?: (credential: ConnectorCredential, signal: AbortSignal) => Promise<{ text: string }>;
}
export class ConnectorProviderError extends Error {
  constructor(readonly reason: 'UNAVAILABLE' | 'REAUTHORIZATION_REQUIRED' | 'INVALID_RESPONSE') {
    super('Connector operation failed.');
  }
}
export const referenceRedirectUri = 'https://synthetic.invalid/vaartiva/callback';
export const referenceLifecycle: ConnectorLifecycleAdapter = {
  mechanism: 'synthetic',
  async exchange({ code, expectedCodeHash, verifier, challenge, redirectUri, signal }) {
    signal.throwIfAborted();
    if (
      redirectUri !== referenceRedirectUri ||
      !/^[A-Za-z0-9_-]{43}$/.test(code) ||
      createHash('sha256').update(code).digest('hex') !== expectedCodeHash ||
      createHash('sha256').update(verifier).digest('base64url') !== challenge
    )
      throw new ConnectorProviderError('REAUTHORIZATION_REQUIRED');
    return {
      accessToken: 'synthetic-fixture-only',
      refreshToken: 'synthetic-refresh-v1',
      scopes: ['notes:read', 'notes:draft'],
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    };
  },
  async refresh(credential, signal) {
    signal.throwIfAborted();
    if (!credential.refreshToken?.startsWith('synthetic-refresh-'))
      throw new ConnectorProviderError('REAUTHORIZATION_REQUIRED');
    return {
      ...credential,
      refreshToken: credential.refreshToken + 'r',
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    };
  },
  async revoke(_credential, signal) {
    signal.throwIfAborted();
  },
  async read(credential, signal) {
    signal.throwIfAborted();
    if (credential.accessToken !== 'synthetic-fixture-only')
      throw new ConnectorProviderError('REAUTHORIZATION_REQUIRED');
    return { text: 'Synthetic reference note. No provider was contacted.' };
  },
};
/** No retries at this boundary: explicit retry can reacquire an expired lease. */
export async function providerOperation<T>(
  operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new ConnectorProviderError('UNAVAILABLE'));
        }, 5000);
      }),
    ]);
  } catch (error) {
    if (error instanceof ConnectorProviderError) throw error;
    throw new ConnectorProviderError('UNAVAILABLE');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
export function validateCredential(
  value: unknown,
  requiredScopes: readonly string[],
): ConnectorCredential {
  if (!value || typeof value !== 'object') throw new ConnectorProviderError('INVALID_RESPONSE');
  const c = value as Partial<ConnectorCredential>;
  if (
    typeof c.accessToken !== 'string' ||
    !c.accessToken ||
    c.accessToken.length > 8192 ||
    (c.refreshToken !== undefined &&
      (typeof c.refreshToken !== 'string' || !c.refreshToken || c.refreshToken.length > 8192)) ||
    !Array.isArray(c.scopes) ||
    c.scopes.some((s) => typeof s !== 'string' || !['notes:read', 'notes:draft'].includes(s)) ||
    !requiredScopes.every((s) => c.scopes!.includes(s)) ||
    typeof c.expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(c.expiresAt)) ||
    Date.parse(c.expiresAt) <= Date.now()
  )
    throw new ConnectorProviderError('INVALID_RESPONSE');
  return c as ConnectorCredential;
}
