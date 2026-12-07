import { afterEach, expect, test } from 'bun:test';
import { stopLocalStream } from '../src/components/local-device-preview.tsx';
import {
  admissionNeedsRefresh,
  requestRegisteredAdmission,
  resolveMeetingInvitation,
} from '../src/lib/admission-api.ts';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('meeting invitation credentials are sent only to same-origin POST requests', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return Response.json(
      path.endsWith('/resolve') ? { meetingId: 'meeting-a' } : { id: 'admission-a' },
    );
  };
  await resolveMeetingInvitation('mi_synthetic', '123456');
  await requestRegisteredAdmission('mi_synthetic', '123456');
  expect(calls.map((call) => call.path)).toEqual([
    '/api/business/meeting-invitations/resolve',
    '/api/business/meeting-invitations/admissions',
  ]);
  expect(
    calls.every(
      (call) =>
        call.init.method === 'POST' &&
        call.init.credentials === 'same-origin' &&
        call.init.cache === 'no-store',
    ),
  ).toBe(true);
  expect(calls.map((call) => JSON.parse(call.init.body))).toEqual([
    { token: 'mi_synthetic', passcode: '123456' },
    { token: 'mi_synthetic', passcode: '123456' },
  ]);
});

test('local media cleanup stops every acquired track', () => {
  let stopped = 0;
  const stream = { getTracks: () => [{ stop: () => stopped++ }, { stop: () => stopped++ }] };
  stopLocalStream(stream);
  stopLocalStream(null);
  expect(stopped).toBe(2);
});

test('approved admissions keep reconciling until they expire or are revoked', () => {
  expect(admissionNeedsRefresh('PENDING')).toBe(true);
  expect(admissionNeedsRefresh('ADMITTED')).toBe(true);
  expect(admissionNeedsRefresh('EXPIRED')).toBe(false);
  expect(admissionNeedsRefresh('REVOKED')).toBe(false);
});
