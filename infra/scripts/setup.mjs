import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  chmodSync,
} from 'node:fs';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) =>
  existsSync(resolve(root, path)) ? parseEnv(readFileSync(resolve(root, path), 'utf8')) : {};
const infra = read('infra/.env');
const api = read('apps/api/.env');
const secret = () => randomBytes(32).toString('hex');
const usable = (value) =>
  value &&
  !/^<[^>]+>$/.test(value) &&
  !value.startsWith('replace-with-') &&
  !value.startsWith('change-me');
const pick = (...values) => values.find(usable) ?? secret();
const backup = resolve(root, 'infra/backups', `env-${Date.now()}`);
let backedUp = false;
function update(path, values) {
  const target = resolve(root, path);
  const previous = existsSync(target) ? readFileSync(target, 'utf8') : '';
  const remaining = { ...values };
  const previousValues = parseEnv(previous);
  const encode = (name, value) => {
    if (name !== 'SERVICE_AUTH_PUBLIC_KEYS') return JSON.stringify(value);
    if (value.includes("'")) throw new Error('Use a simple file path for local public keys.');
    return "'" + value + "'";
  };
  const lines = previous.split('\n').map((line) => {
    const match = /^(?:export )?([A-Z][A-Z0-9_]*)=/.exec(line);
    if (!match || !(match[1] in remaining)) return line;
    const name = match[1];
    const value = remaining[name];
    delete remaining[name];
    if (previousValues[name] === value) return line;
    return `${name}=${encode(name, value)}`;
  });
  for (const [name, value] of Object.entries(remaining))
    lines.push(`${name}=${encode(name, value)}`);
  const next = lines.join('\n').replace(/\n+$/, '') + '\n';
  if (previous === next) return;
  if (previous) {
    mkdirSync(backup, { recursive: true, mode: 0o700 });
    const destination = resolve(backup, path.replaceAll('/', '__'));
    copyFileSync(target, destination);
    chmodSync(destination, 0o600);
    backedUp = true;
  }
  writeFileSync(target, next, { mode: 0o600 });
  chmodSync(target, 0o600);
  console.info(`Configured ${path}; existing values backed up before changes.`);
}

infra.POSTGRES_PASSWORD = pick(infra.POSTGRES_PASSWORD);
for (const [name, urlName, role] of [
  ['POSTGRES_APP_PASSWORD', 'DATABASE_URL', 'vaartiva_app_local'],
  ['POSTGRES_AUTH_PASSWORD', 'AUTH_DATABASE_URL', 'vaartiva_auth_local'],
  ['POSTGRES_PRIVACY_PASSWORD', 'PRIVACY_DATABASE_URL', 'vaartiva_privacy_local'],
  [
    'POSTGRES_MEETING_WORKER_PASSWORD',
    'MEETING_WORKER_DATABASE_URL',
    'vaartiva_meeting_worker_local',
  ],
]) {
  let password;
  if (usable(infra[urlName])) {
    const url = new URL(infra[urlName]);
    // Do not silently import a credential belonging to an unrelated database.
    if (url.username === role && ['localhost', '127.0.0.1'].includes(url.hostname))
      password = decodeURIComponent(url.password);
  }
  infra[name] = pick(infra[name], password);
  if (!/^[A-Za-z0-9_-]+$/.test(infra[name]))
    throw new Error(`${name} must be URL-safe for Compose. Existing files were not changed.`);
  infra[urlName] = `postgresql://${role}:${infra[name]}@127.0.0.1:5433/vaartiva`;
  api[urlName] = infra[urlName];
}
if (!/^[A-Za-z0-9_-]+$/.test(infra.POSTGRES_PASSWORD))
  throw new Error(
    'POSTGRES_PASSWORD must be URL-safe for Compose. Existing files were not changed.',
  );
const authSecret = pick(api.BETTER_AUTH_SECRET, infra.BETTER_AUTH_SECRET);
if (usable(api.BETTER_AUTH_SECRET) && api.BETTER_AUTH_SECRET !== authSecret)
  console.warn('The API authentication secret changed; existing local sessions will be invalid.');
if (usable(infra.BETTER_AUTH_SECRET) && infra.BETTER_AUTH_SECRET !== authSecret)
  console.warn(
    'Synchronizing infra authentication secret to the existing API secret. Host CLI sessions using the old infra secret become invalid.',
  );
Object.assign(infra, {
  POSTGRES_DB: 'vaartiva',
  POSTGRES_USER: 'vaartiva_local',
  MIGRATION_DATABASE_URL: `postgresql://vaartiva_local:${infra.POSTGRES_PASSWORD}@127.0.0.1:5433/vaartiva`,
  TEST_DATABASE_URL: `postgresql://vaartiva_local:${infra.POSTGRES_PASSWORD}@127.0.0.1:5433/vaartiva_test`,
  BETTER_AUTH_SECRET: authSecret,
  COLLABORATION_GRANT_SECRET: pick(
    api.COLLABORATION_GRANT_SECRET,
    infra.COLLABORATION_GRANT_SECRET,
  ),
  LIVEKIT_API_KEY: pick(infra.LIVEKIT_API_KEY, api.LIVEKIT_API_KEY),
  LIVEKIT_API_SECRET: pick(infra.LIVEKIT_API_SECRET, api.LIVEKIT_API_SECRET),
});
if (
  !/^[A-Za-z0-9_-]+$/.test(infra.LIVEKIT_API_KEY) ||
  !/^[A-Za-z0-9_-]+$/.test(infra.LIVEKIT_API_SECRET)
)
  throw new Error('Local LiveKit credentials must be URL-safe. Existing files were not changed.');
Object.assign(api, {
  PORT: '5000',
  HOST: '127.0.0.1',
  NODE_ENV: 'development',
  WEB_APP_URL: 'http://localhost:3000',
  BETTER_AUTH_URL: 'http://localhost:3000',
  BETTER_AUTH_SECRET: infra.BETTER_AUTH_SECRET,
  COLLABORATION_GRANT_SECRET: infra.COLLABORATION_GRANT_SECRET,
  COLLABORATION_CONTROL_URL: 'http://127.0.0.1:1234',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  EMAIL_FROM: api.EMAIL_FROM || 'Vaartiva <no-reply@vaartiva.local>',
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_INTERNAL_URL: 'ws://127.0.0.1:7880',
  LIVEKIT_API_KEY: infra.LIVEKIT_API_KEY,
  LIVEKIT_API_SECRET: infra.LIVEKIT_API_SECRET,
  LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
});
// Existing external credentials remain in the backed-up original and active files.
// Docker explicitly selects Moto, so no R2 request can occur on ordinary startup.
if (!api.OBJECT_STORAGE_PROVIDER || api.OBJECT_STORAGE_PROVIDER === 'moto')
  Object.assign(api, {
    OBJECT_STORAGE_PROVIDER: 'moto',
    OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
    OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://localhost:9000',
    OBJECT_STORAGE_REGION: 'us-east-1',
    OBJECT_STORAGE_BUCKET: 'vaartiva-local',
    OBJECT_STORAGE_ACCESS_KEY_ID: 'test',
    OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test',
    OBJECT_STORAGE_FORCE_PATH_STYLE: 'true',
    OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: '300',
  });
// Host database tests load infra/.env directly. Supply complete local setting groups
// so Compose interpolation credentials cannot become partial runtime configuration.
Object.assign(infra, {
  WEB_APP_URL: 'http://localhost:3000',
  BETTER_AUTH_URL: 'http://localhost:3000',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  EMAIL_FROM: 'Vaartiva <no-reply@vaartiva.local>',
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_DEPLOYMENT_MODE: 'self_hosted',
  OBJECT_STORAGE_PROVIDER: 'moto',
  OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
  OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://localhost:9000',
  OBJECT_STORAGE_REGION: 'us-east-1',
  OBJECT_STORAGE_BUCKET: 'vaartiva-local',
  OBJECT_STORAGE_ACCESS_KEY_ID: 'test',
  OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test',
  OBJECT_STORAGE_FORCE_PATH_STYLE: 'true',
  OBJECT_STORAGE_SIGNED_URL_TTL_SECONDS: '300',
});
const keys = resolve(root, 'infra/secrets/service-auth');
const privatePath = resolve(keys, 'api-private.pem');
const publicPath = resolve(keys, 'api-public.pem');
if (existsSync(privatePath) !== existsSync(publicPath))
  throw new Error('Incomplete local key pair. Restore the missing key before setup.');
if (!existsSync(privatePath)) {
  mkdirSync(keys, { recursive: true, mode: 0o700 });
  const pair = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  writeFileSync(privatePath, pair.privateKey, { flag: 'wx', mode: 0o600 });
  writeFileSync(publicPath, pair.publicKey, { flag: 'wx', mode: 0o644 });
}
const worker = read('services/ai-worker/.env');
// Docker cannot create a nested volume mount point inside the read-only src bind.
// A fresh checkout has no generated client yet. The image supplies its contents.
mkdirSync(resolve(root, 'apps/api/src/database/generated'), { recursive: true });
api.SERVICE_AUTH_KEY_ID ||= 'api-v1';
api.SERVICE_AUTH_PRIVATE_KEY_FILE ||= privatePath;
api.AI_WORKER_INTERNAL_URL ||= 'http://127.0.0.1:8000';
api.TRANSCRIPT_PRODUCER_KEY = pick(api.TRANSCRIPT_PRODUCER_KEY, worker.TRANSCRIPT_PRODUCER_KEY);
api.TRANSCRIPT_GRANT_SECRET = pick(api.TRANSCRIPT_GRANT_SECRET);
update('.env', { COMPOSE_FILE: 'infra/compose.yaml', COMPOSE_ENV_FILES: 'infra/.env' });
update('infra/.env', infra);
update('apps/api/.env', api);
update('apps/web/.env.local', {
  API_INTERNAL_URL: 'http://127.0.0.1:5000',
  NEXT_PUBLIC_COLLABORATION_URL: 'ws://localhost:1234',
});
update('services/collaboration/.env', {
  NODE_ENV: 'development',
  COLLABORATION_HOST: '127.0.0.1',
  COLLABORATION_PORT: '1234',
  COLLABORATION_API_URL: 'http://127.0.0.1:5000',
  COLLABORATION_GRANT_SECRET: infra.COLLABORATION_GRANT_SECRET,
});
update('services/ai-worker/.env', {
  AI_WORKER_ENV: worker.AI_WORKER_ENV || 'development',
  SERVICE_AUTH_PUBLIC_KEYS:
    worker.SERVICE_AUTH_PUBLIC_KEYS || JSON.stringify({ 'api-v1': publicPath }),
  TRANSCRIPT_PRODUCER_KEY: worker.TRANSCRIPT_PRODUCER_KEY || api.TRANSCRIPT_PRODUCER_KEY,
});
if (backedUp) console.info(`Private previous environment files: ${relative(root, backup)}`);
console.info(
  'No database was changed. Docker uses a separate vaartiva_postgres_mvp_v1 volume. Optional provider switches and credentials were preserved.',
);
