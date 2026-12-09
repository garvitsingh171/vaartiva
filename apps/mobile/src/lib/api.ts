import * as SecureStore from 'expo-secure-store';

const origin = process.env.EXPO_PUBLIC_API_ORIGIN?.replace(/\/$/, '');
const key = 'vaartiva-native-session';

function endpoint(path: string) {
  if (!origin || !/^https?:\/\//.test(origin)) throw new Error('Configure EXPO_PUBLIC_API_ORIGIN.');
  return `${origin}${path}`;
}

export async function signIn(email: string, password: string) {
  const response = await fetch(endpoint('/api/auth/sign-in/email'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'vaartiva://' },
    body: JSON.stringify({ email, password }),
    credentials: 'omit',
  });
  if (!response.ok) throw new Error('Sign in failed. Check your verified account and password.');
  const token = response.headers.get('set-auth-token');
  if (!token) throw new Error('Native session was not issued.');
  await SecureStore.setItemAsync(key, token);
}

export async function signOut() {
  const token = await SecureStore.getItemAsync(key);
  if (token) {
    const response = await fetch(endpoint('/api/auth/sign-out'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: 'vaartiva://' },
      credentials: 'omit',
    });
    if (!response.ok) throw new Error('Could not sign out. Retry when connected.');
  }
  await SecureStore.deleteItemAsync(key);
}

export async function hasSession() {
  const token = await SecureStore.getItemAsync(key);
  if (!token) return false;
  try {
    const response = await fetch(endpoint('/api/auth/get-session'), {
      headers: { Authorization: `Bearer ${token}`, Origin: 'vaartiva://' },
      credentials: 'omit',
    });
    const payload: unknown = response.ok ? await response.json() : null;
    if (
      response.ok &&
      payload &&
      typeof payload === 'object' &&
      'session' in payload &&
      payload.session
    )
      return true;
    if (response.status === 401 || response.status === 403 || response.ok)
      await SecureStore.deleteItemAsync(key);
  } catch {
    /* Keep the secure session during a temporary network outage. */
  }
  return false;
}

export async function business<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  signal?: AbortSignal,
  connectionId?: string,
): Promise<T> {
  const token = await SecureStore.getItemAsync(key);
  if (!token) throw new Error('Sign in to continue.');
  const response = await fetch(endpoint(`/api/business${path}`), {
    method,
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'vaartiva://',
      ...(connectionId ? { 'X-Meeting-Connection': connectionId } : {}),
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    signal,
  });
  if (response.status === 409) {
    const payload = (await response.json()) as {
      handoffRequired?: boolean;
      revision?: string;
      error?: { code?: string };
    };
    if (payload.handoffRequired && payload.revision) throw new HandoffRequired(payload.revision);
    if (payload.error?.code === 'OBSOLETE_CONNECTION') throw new ObsoleteConnection();
  }
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? 'Session expired. Sign in again.'
        : response.status === 404 || response.status === 403
          ? 'Meeting access is unavailable.'
          : 'Request failed. Retry.',
    );
  return response.json() as Promise<T>;
}

export class HandoffRequired extends Error {
  constructor(public readonly revision: string) {
    super('This meeting is already connected elsewhere.');
  }
}
export class ObsoleteConnection extends Error {
  constructor() {
    super('This meeting moved to another device.');
  }
}

export type Admission = {
  id: string;
  meetingId: string;
  status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'CANCELLED' | 'EXPIRED';
};
export type MediaCredential = {
  media: { serverUrl: string; token: string };
  participant: {
    identity: string;
    role: string;
    permissions: { canPublishMicrophone: boolean; canPublishCamera: boolean };
  };
};

export const requestAdmission = (invitation: string, passcode: string) =>
  business<Admission>('/meeting-invitations/admissions', 'POST', {
    token: invitation,
    ...(passcode ? { passcode } : {}),
  });
export const getAdmission = (meetingId: string, admissionId: string) =>
  business<Admission>(
    `/meetings/${encodeURIComponent(meetingId)}/admissions/${encodeURIComponent(admissionId)}`,
  );
/** Admission is authoritative for invited participants; meeting details are roster-only. */
export async function hasRoomAccess(meetingId: string, admissionId?: string) {
  if (admissionId) {
    const admission = await getAdmission(meetingId, admissionId);
    return admission.status === 'ADMITTED';
  }
  const meeting = await business<{ status: string }>(`/meetings/${encodeURIComponent(meetingId)}`);
  return meeting.status === 'IN_PROGRESS';
}
export const newMediaConnection = (meetingId: string) =>
  business<{ connectionId: string }>(
    `/meetings/${encodeURIComponent(meetingId)}/media-connection/new`,
    'POST',
  );
export const confirmMediaHandoff = (
  meetingId: string,
  connectionId: string,
  expectedRevision: string,
) =>
  business<{ transferred: boolean }>(
    `/meetings/${encodeURIComponent(meetingId)}/media-handoff`,
    'POST',
    { expectedRevision },
    undefined,
    connectionId,
  );
export const releaseMediaConnection = (meetingId: string, connectionId: string) =>
  business(
    `/meetings/${encodeURIComponent(meetingId)}/media-connection/release`,
    'POST',
    {},
    undefined,
    connectionId,
  );
export const heartbeatMediaConnection = (meetingId: string, connectionId: string) =>
  business(
    `/meetings/${encodeURIComponent(meetingId)}/media-connection/heartbeat`,
    'POST',
    {},
    undefined,
    connectionId,
  );
export const mediaCredential = (meetingId: string, connectionId: string, signal: AbortSignal) =>
  business<MediaCredential>(
    `/meetings/${encodeURIComponent(meetingId)}/media-token`,
    'POST',
    {},
    signal,
    connectionId,
  );
