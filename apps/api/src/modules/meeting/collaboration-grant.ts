import { createHmac, timingSafeEqual } from 'node:crypto';

type CollaborationGrantBase = {
  documentId: string;
  generation: number;
  meetingId: string;
  occurrenceId: string | null;
  sessionId: string;
  readOnly: boolean;
  expiresAt: number;
};
export type CollaborationGrant = CollaborationGrantBase &
  (
    | { kind: 'registered'; userId: string }
    | { kind: 'guest'; guestId: string; workspaceId: string }
  );
type CollaborationGrantInput = CollaborationGrant extends infer Grant
  ? Grant extends CollaborationGrantBase
    ? Omit<Grant, 'expiresAt'>
    : never
  : never;

function secret(): string {
  const value = process.env.COLLABORATION_GRANT_SECRET;
  if (!value || Buffer.byteLength(value) < 32)
    throw new Error('COLLABORATION_GRANT_SECRET must contain at least 32 bytes.');
  return value;
}

function signature(encoded: string): Buffer {
  return createHmac('sha256', secret()).update(encoded).digest();
}

export function issueCollaborationGrant(input: CollaborationGrantInput): string {
  const payload = Buffer.from(
    JSON.stringify({ ...input, expiresAt: Date.now() + 90_000 }),
  ).toString('base64url');
  return `${payload}.${signature(payload).toString('base64url')}`;
}

export function verifyCollaborationGrant(token: string | undefined): CollaborationGrant {
  if (!token || token.length > 2048) throw new Error('Invalid collaboration grant.');
  const [payload, supplied, extra] = token.split('.');
  if (!payload || !supplied || extra) throw new Error('Invalid collaboration grant.');
  const expected = signature(payload);
  const actual = Buffer.from(supplied, 'base64url');
  if (
    actual.toString('base64url') !== supplied ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  )
    throw new Error('Invalid collaboration grant.');
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Invalid collaboration grant.');
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('documentId' in value) ||
    !('meetingId' in value) ||
    !('kind' in value) ||
    !('sessionId' in value) ||
    !('readOnly' in value) ||
    !('expiresAt' in value)
  )
    throw new Error('Invalid collaboration grant.');
  const grant = value as CollaborationGrant;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    !uuid.test(grant.documentId) ||
    !Number.isSafeInteger(grant.generation) ||
    grant.generation < 1 ||
    !uuid.test(grant.meetingId) ||
    !uuid.test(grant.sessionId) ||
    (grant.kind === 'registered' && !uuid.test(grant.userId)) ||
    (grant.kind === 'guest' && (!uuid.test(grant.guestId) || !uuid.test(grant.workspaceId))) ||
    (grant.kind !== 'registered' && grant.kind !== 'guest') ||
    (grant.occurrenceId !== null && !uuid.test(grant.occurrenceId)) ||
    typeof grant.readOnly !== 'boolean' ||
    !Number.isSafeInteger(grant.expiresAt) ||
    grant.expiresAt <= Date.now()
  )
    throw new Error('Expired or invalid collaboration grant.');
  return grant;
}
