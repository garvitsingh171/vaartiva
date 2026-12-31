import { requireDatabaseUrl } from '../database/client.js';
import { signWorkerToken, workerConfig } from '../integrations/ai-worker/client.js';
import { parseEnvironment, type ApiEnvironment } from './env.js';
import { parseAuthConfig, type AuthConfig } from './auth.js';

/** Shared by the API entrypoint and offline diagnostics. Never emit parser input. */
export async function checkApiConfiguration(env: NodeJS.ProcessEnv) {
  const issues: string[] = [];
  let environment: ApiEnvironment | undefined;
  let authConfig: AuthConfig | undefined;
  for (const name of ['DATABASE_URL', 'AUTH_DATABASE_URL']) {
    try {
      requireDatabaseUrl(env[name]);
    } catch {
      issues.push(name);
    }
  }
  if (env.DATABASE_URL && env.DATABASE_URL === env.AUTH_DATABASE_URL)
    issues.push('DATABASE_URL and AUTH_DATABASE_URL must use separate identities');
  const invalid = (error: unknown, group: string) => {
    // Only expose a field name from the known configuration errors.
    const field = error instanceof Error && /^([A-Z][A-Z0-9_]+) /.exec(error.message)?.[1];
    issues.push(field || group);
  };
  try {
    environment = parseEnvironment(env);
  } catch (error) {
    invalid(error, 'API settings');
  }
  try {
    authConfig = parseAuthConfig(env, env.NODE_ENV === 'production' ? 'production' : 'development');
  } catch (error) {
    invalid(error, 'Authentication settings');
  }
  const managed = env.TRANSCRIPTION_MANAGED_ENABLED === 'true';
  if (managed && !environment?.livekit) issues.push('LIVEKIT_URL and credentials');
  if (managed && !env.TRANSCRIPT_PRODUCER_KEY)
    issues.push('TRANSCRIPT_PRODUCER_KEY and TRANSCRIPT_GRANT_SECRET');
  if (
    managed ||
    environment?.embeddingEnabled ||
    env.AGENTS_ENABLED === 'true' ||
    Boolean(env.ASSISTANT_OPENAI_DEPLOYMENT_ID) ||
    env.AI_LOCAL_SYNTHETIC_AUTHORIZATION === 'local-synthetic-only'
  ) {
    try {
      await signWorkerToken(workerConfig(env));
    } catch {
      issues.push('AI_WORKER_INTERNAL_URL or SERVICE_AUTH_KEY_ID or SERVICE_AUTH_PRIVATE_KEY_FILE');
    }
  }
  return { issues, environment, authConfig };
}
