import { businessRequest } from './account-api';

export type WaitingState = { title: string; status: string; moderatorActive: boolean };
export function waitingMessage(room?: WaitingState | null) {
  if (room?.status === 'SCHEDULED') return 'Waiting for host. This meeting has not started yet.';
  if (room?.moderatorActive === false)
    return 'Waiting for host. No host or co-host has an active room connection. Your request is still pending.';
  return 'Waiting for a meeting host to admit you.';
}
export type Admission = {
  room?: WaitingState | null;
  id: string;
  meetingId: string;
  occurrenceId: string | null;
  status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'CANCELLED' | 'EXPIRED';
  version: number;
  requestedAt: string;
  expiresAt: string;
  decidedAt: string | null;
};
export type HostAdmission = Admission & { displayName: string; identity: 'REGISTERED' };
export const admissionNeedsRefresh = (status: Admission['status'] | undefined) =>
  status === 'PENDING' || status === 'ADMITTED';
const meeting = (id: string) => `/api/business/meetings/${encodeURIComponent(id)}`;
const invitation = '/api/business/meeting-invitations';
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
async function invitationRequest<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...post(body),
  });
  if (response.status === 401)
    throw new Error('Sign in to your Vaartiva account, then reopen this invitation link.');
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const reason =
      payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
    const message =
      reason && typeof reason === 'object' && 'message' in reason ? reason.message : null;
    throw new Error(typeof message === 'string' ? message : 'Meeting invitation is unavailable.');
  }
  return response.json() as Promise<T>;
}

export const resolveMeetingInvitation = (token: string, passcode: string | null) =>
  invitationRequest<{
    meetingId: string;
    title: string;
    status: string;
    direct: boolean;
    admissionId: string | null;
    publicMeetingId: string | null;
    requiresPasscode: boolean;
    nextOccurrence: { id: string; startsAt: string; endsAt: string; timezone: string } | null;
  }>(`${invitation}/resolve`, { token, ...(passcode ? { passcode } : {}) });
export const requestRegisteredAdmission = (token: string, passcode: string | null) =>
  invitationRequest<Admission>(`${invitation}/admissions`, {
    token,
    ...(passcode ? { passcode } : {}),
  });
export const getRegisteredAdmission = (meetingId: string, admissionId: string) =>
  businessRequest<Admission>(`${meeting(meetingId)}/admissions/${encodeURIComponent(admissionId)}`);
export const cancelRegisteredAdmission = (meetingId: string, admissionId: string) =>
  businessRequest<Admission>(
    `${meeting(meetingId)}/admissions/${encodeURIComponent(admissionId)}/cancel`,
    post({}),
  );
export const listRegisteredAdmissions = (meetingId: string) =>
  businessRequest<{ admissions: HostAdmission[] }>(`${meeting(meetingId)}/admissions`);
export const decideRegisteredAdmission = (
  meetingId: string,
  admissionId: string,
  action: 'admit' | 'deny',
) =>
  businessRequest<Admission>(
    `${meeting(meetingId)}/admissions/${encodeURIComponent(admissionId)}/${action}`,
    post({}),
  );
export const hostAdmissionEventsUrl = (meetingId: string) =>
  `${meeting(meetingId)}/admissions/events`;
export const startMediaSession = (meetingId: string) =>
  businessRequest<{ sessionId: string; status: 'IN_PROGRESS' }>(
    `${meeting(meetingId)}/media-session/start`,
    post({}),
  );
export const endMediaSession = (meetingId: string, expectedSessionId?: string) =>
  businessRequest<{
    sessionId: string;
    status: 'ENDED';
    alreadyEnded?: boolean;
    notesCheckpoint?: 'NONE' | 'FLUSHED' | 'DURABLE_ONLY';
  }>(`${meeting(meetingId)}/media-session/end`, post({ expectedSessionId }));
export const participantAdmissionEventsUrl = (meetingId: string, admissionId: string) =>
  `${meeting(meetingId)}/admissions/${encodeURIComponent(admissionId)}/events`;
