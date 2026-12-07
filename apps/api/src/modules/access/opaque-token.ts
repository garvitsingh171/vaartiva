import { createHash, randomBytes } from 'node:crypto';

export type TokenPurpose = 'wi' | 'gi' | 'gs' | 'mi';

export function issueToken(purpose: TokenPurpose) {
  const token = `${purpose}_${randomBytes(32).toString('base64url')}`;
  return { token, digest: digestToken(purpose, token) };
}

export function digestToken(purpose: TokenPurpose, token: string): string {
  if (!new RegExp(`^${purpose}_[A-Za-z0-9_-]{43}$`).test(token)) {
    throw new Error('Invalid opaque token format.');
  }
  return createHash('sha256').update(`${purpose}:${token}`).digest('hex');
}
