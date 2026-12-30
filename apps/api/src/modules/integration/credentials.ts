import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AppError } from '../../middleware/app-error.js';
export interface SealedCredential {
  version: 1;
  keyId: string;
  nonce: string;
  ciphertext: string;
  tag: string;
}
export interface CredentialContext {
  workspaceId: string;
  ownerId: string;
  connectionId: string;
  connectorId: string;
  revision: number;
  purpose: 'credential' | 'oauth' | 'sync';
}
const unavailable = () =>
  new AppError(503, 'CREDENTIAL_UNAVAILABLE', 'Integration credentials are unavailable.');
/** API-only development key ring. No production fallback or managed KMS implied. */
export class CredentialStore {
  constructor(
    private readonly activeKeyId: string,
    private readonly keys: ReadonlyMap<string, Buffer>,
  ) {
    if (!keys.has(activeKeyId) || [...keys.values()].some((k) => k.length !== 32))
      throw unavailable();
  }
  seal(value: object, context: CredentialContext): SealedCredential {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.keys.get(this.activeKeyId)!, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify(context)));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), 'utf8'),
      cipher.final(),
    ]);
    return {
      version: 1,
      keyId: this.activeKeyId,
      nonce: nonce.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    };
  }
  open(value: SealedCredential, context: CredentialContext): unknown {
    try {
      const key = this.keys.get(value.keyId);
      if (value.version !== 1 || !key) throw unavailable();
      const nonce = Buffer.from(value.nonce, 'base64'),
        tag = Buffer.from(value.tag, 'base64');
      if (nonce.length !== 12 || tag.length !== 16) throw unavailable();
      const cipher = createDecipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(JSON.stringify(context)));
      cipher.setAuthTag(tag);
      return JSON.parse(
        Buffer.concat([
          cipher.update(Buffer.from(value.ciphertext, 'base64')),
          cipher.final(),
        ]).toString('utf8'),
      ) as unknown;
    } catch {
      throw unavailable();
    }
  }
}
export function credentialStore(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV === 'production') throw unavailable();
  const active = env.CONNECTOR_CREDENTIAL_ACTIVE_KEY_ID;
  const configured = env.CONNECTOR_CREDENTIAL_KEYS;
  if (active || configured) {
    try {
      if (!active || !/^[a-zA-Z0-9_-]{1,64}$/.test(active) || !configured) throw unavailable();
      const data: unknown = JSON.parse(configured);
      if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 8)
        throw unavailable();
      const keys = new Map<string, Buffer>();
      for (const [id, v] of Object.entries(data)) {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v))
          throw unavailable();
        keys.set(id, Buffer.from(v, 'hex'));
      }
      return new CredentialStore(active, keys);
    } catch {
      throw unavailable();
    }
  }
  const key = env.CONNECTOR_CREDENTIAL_KEY;
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw unavailable();
  return new CredentialStore('local-v1', new Map([['local-v1', Buffer.from(key, 'hex')]]));
}
