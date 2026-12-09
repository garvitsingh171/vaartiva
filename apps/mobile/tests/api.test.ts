import { expect, mock, test } from 'bun:test';

const storage = new Map<string, string>();
mock.module('expo-secure-store', () => ({
  getItemAsync: async (key: string) => storage.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    storage.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    storage.delete(key);
  },
}));
process.env.EXPO_PUBLIC_API_ORIGIN = 'https://vaartiva.test';
const { signIn, business, mediaCredential, signOut, hasSession, hasRoomAccess } = await import(
  '../src/lib/api'
);

test('native sign-in stores only the server-issued bearer and media token request uses admission-gated route', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).endsWith('/sign-in/email'))
      return new Response('{}', { status: 200, headers: { 'set-auth-token': 'session-value' } });
    return Response.json({
      media: { serverUrl: 'wss://example.test', token: 'temporary-media' },
      participant: {
        identity: 'participant',
        role: 'PARTICIPANT',
        permissions: { canPublishMicrophone: true, canPublishCamera: true },
      },
    });
  }) as typeof fetch;
  await signIn('a@example.test', 'password');
  expect(storage.get('vaartiva-native-session')).toBe('session-value');
  const result = await mediaCredential('meeting-id', new AbortController().signal);
  expect(result.media.token).toBe('temporary-media');
  expect(storage.has('temporary-media')).toBe(false);
  expect(calls[1].url).toBe('https://vaartiva.test/api/business/meetings/meeting-id/media-token');
  expect(new Headers(calls[1].init.headers).get('Authorization')).toBe('Bearer session-value');
  expect(new Headers(calls[1].init.headers).get('Origin')).toBe('vaartiva://');
  await business('/meetings/meeting-id');
  expect(calls[2].init.method).toBe('GET');
});

test('native sign-out clears the persisted bearer', async () => {
  globalThis.fetch = mock(async () => Response.json({})) as typeof fetch;
  await signOut();
  expect(storage.size).toBe(0);
});

test('expired native bearer is removed after an authoritative session check', async () => {
  storage.set('vaartiva-native-session', 'expired');
  globalThis.fetch = mock(async () => Response.json(null)) as typeof fetch;
  expect(await hasSession()).toBe(false);
  expect(storage.size).toBe(0);
});

test('an admitted attendee refreshes their own admission without reading roster-only meeting details', async () => {
  storage.set('vaartiva-native-session', 'session-value');
  const paths: string[] = [];
  globalThis.fetch = mock(async (url: string | URL | Request) => {
    paths.push(String(url));
    return Response.json({ id: 'admission-id', meetingId: 'meeting-id', status: 'ADMITTED' });
  }) as typeof fetch;
  expect(await hasRoomAccess('meeting-id', 'admission-id')).toBe(true);
  expect(paths).toEqual([
    'https://vaartiva.test/api/business/meetings/meeting-id/admissions/admission-id',
  ]);
});

test('a revoked attendee loses room access', async () => {
  storage.set('vaartiva-native-session', 'session-value');
  globalThis.fetch = mock(async () =>
    Response.json({ id: 'admission-id', meetingId: 'meeting-id', status: 'REVOKED' }),
  ) as typeof fetch;
  expect(await hasRoomAccess('meeting-id', 'admission-id')).toBe(false);
});
