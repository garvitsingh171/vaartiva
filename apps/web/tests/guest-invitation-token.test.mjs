import { expect, test } from 'bun:test';
import {
  clearGuestInvitationToken,
  readGuestInvitationToken,
} from '../src/lib/guest-invitation-token.ts';

test('guest invitation survives fragment removal and Strict Mode effect replay', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const token = 'gi_example';
  expect(readGuestInvitationToken(`#token=${token}`, storage)).toBe(token);
  // React runs the mount effect again after cleanup, when the URL has no fragment.
  expect(readGuestInvitationToken('', storage)).toBe(token);
  clearGuestInvitationToken(storage);
  expect(readGuestInvitationToken('', storage)).toBeNull();
  expect(readGuestInvitationToken('#token=gi_new', storage)).toBe('gi_new');
});
