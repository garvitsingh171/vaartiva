import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { issueToken } from '../access/opaque-token.js';

const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const attempts = 5;

function derive(passcode: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passcode, salt, 64, scryptOptions, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function publicMeetingId(draw: typeof randomInt = randomInt): string {
  return draw(0, 1_000_000_000_000).toString().padStart(12, '0');
}

export function normalizePublicMeetingId(value: string): string | null {
  const canonical = value.replace(/ /g, '');
  return /^\d{12}$/.test(canonical) ? canonical : null;
}

export function displayPublicMeetingId(value: string): string {
  return value.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
}

export function generatedPasscode(draw: typeof randomInt = randomInt): string {
  return draw(0, 1_000_000).toString().padStart(6, '0');
}

export async function hashPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(passcode, salt);
  return `scrypt$32768$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPasscode(passcode: string, representation: string): Promise<boolean> {
  const match = /^scrypt\$32768\$8\$1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{86})$/.exec(
    representation,
  );
  if (!match) return false;
  const expected = Buffer.from(match[2]!, 'base64url');
  const actual = await derive(passcode, Buffer.from(match[1]!, 'base64url'));
  return timingSafeEqual(actual, expected);
}

export function issueMeetingCredentials() {
  const invitation = issueToken('mi');
  return {
    meetingId: publicMeetingId(),
    token: invitation.token,
    tokenDigest: invitation.digest,
  };
}

export function invitationUrl(origin: string, token: string): string {
  return new URL(`/join#meeting=${encodeURIComponent(token)}`, origin).toString();
}

export function isGeneratedCredentialCollision(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const item = error as {
    code?: unknown;
    meta?: { target?: unknown; code?: unknown; message?: unknown };
    constraint?: unknown;
  };
  const constraints = ['meetings_public_meeting_id_uq', 'meetings_invitation_token_digest_uq'];
  if (item.code === 'P2002') {
    const target = item.meta?.target;
    return typeof target === 'string'
      ? constraints.includes(target) ||
          ['public_meeting_id', 'invitation_token_digest'].includes(target)
      : Array.isArray(target) &&
          target.length === 1 &&
          [
            'publicMeetingId',
            'invitationTokenDigest',
            'public_meeting_id',
            'invitation_token_digest',
          ].includes(target[0]);
  }
  if (item.code === 'P2010' && item.meta?.code === '23505')
    return constraints.some((name) => String(item.meta?.message ?? '').includes(name));
  return item.code === '23505' && constraints.includes(String(item.constraint ?? ''));
}

export const maxCredentialAttempts = attempts;
