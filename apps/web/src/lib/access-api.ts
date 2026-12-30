import { businessRequest, BusinessRequestError } from './account-api';

export type Member = {
  membershipId: string;
  userId: string;
  displayName: string;
  email?: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  joinedAt: string;
};
export type Invitation = {
  id: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};
export type Guest = {
  id: string;
  displayName: string;
  status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'EXPIRED';
  createdAt: string;
  expiresAt: string;
  admittedAt: string | null;
  deniedAt: string | null;
  revokedAt: string | null;
};
export type GuestInvitation = {
  id: string;
  status: 'PENDING' | 'REDEEMED' | 'REVOKED' | 'EXPIRED';
  expiresAt: string;
  createdAt: string;
  url?: string;
};
type Page<T, K extends string> = { nextCursor: string | null } & Record<K, T[]>;
const json = (body: unknown): RequestInit => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const workspace = (id: string) => `/api/business/workspaces/${encodeURIComponent(id)}`;
const meeting = (id: string) => `/api/business/meetings/${encodeURIComponent(id)}`;
const guest = '/api/business/guest';

async function allPages<T, K extends string>(path: string, field: K): Promise<Page<T, K>> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100';
    const page: Page<T, K> = await businessRequest<Page<T, K>>(`${path}${query}`);
    items.push(...page[field]);
    cursor = page.nextCursor;
  } while (cursor);
  return { [field]: items, nextCursor: null } as Page<T, K>;
}

export const listMembers = (id: string) =>
  allPages<Member, 'members'>(`${workspace(id)}/members`, 'members');
export const setMemberRole = (id: string, membershipId: string, role: 'ADMIN' | 'MEMBER') =>
  businessRequest<{ membershipId: string; role: string }>(
    `${workspace(id)}/members/${membershipId}`,
    { method: 'PATCH', ...json({ role }) },
  );
export const removeMember = (id: string, membershipId: string) =>
  businessRequest<{ removed: boolean }>(`${workspace(id)}/members/${membershipId}`, {
    method: 'DELETE',
  });
export const listInvitations = (id: string) =>
  allPages<Invitation, 'invitations'>(`${workspace(id)}/invitations`, 'invitations');
export const createInvitation = (id: string, email: string, role: 'ADMIN' | 'MEMBER') =>
  businessRequest<Invitation>(`${workspace(id)}/invitations`, {
    method: 'POST',
    ...json({ email, role }),
  });
export const resendInvitation = (id: string, invitationId: string) =>
  businessRequest<Invitation>(`${workspace(id)}/invitations/${invitationId}/resend`, {
    method: 'POST',
    ...json({}),
  });
export const revokeInvitation = (id: string, invitationId: string) =>
  businessRequest<Invitation>(`${workspace(id)}/invitations/${invitationId}`, { method: 'DELETE' });
export const inspectInvitation = (token: string) =>
  businessRequest<{ status: string; workspaceName?: string; role?: string; expiresAt?: string }>(
    '/api/business/workspace-invitations/inspect',
    { method: 'POST', ...json({ token }) },
  );
export const acceptInvitation = (token: string) =>
  businessRequest<{ workspaceId: string; membershipId: string; role: string }>(
    '/api/business/workspace-invitations/accept',
    { method: 'POST', ...json({ token }) },
  );
export const listMeetingGuests = (id: string) =>
  allPages<Guest, 'guests'>(`${meeting(id)}/guests`, 'guests');
export const listGuestInvitations = (id: string) =>
  allPages<GuestInvitation, 'invitations'>(`${meeting(id)}/guest-invitations`, 'invitations');
export const createGuestInvitation = (id: string) =>
  businessRequest<GuestInvitation>(`${meeting(id)}/guest-invitations`, {
    method: 'POST',
    ...json({}),
  });
export const revokeGuestInvitation = (id: string, invitationId: string) =>
  businessRequest<GuestInvitation>(`${meeting(id)}/guest-invitations/${invitationId}`, {
    method: 'DELETE',
  });
export const actOnGuest = (id: string, guestId: string, action: 'admit' | 'deny' | 'revoke') =>
  businessRequest<Guest>(`${meeting(id)}/guests/${guestId}/${action}`, {
    method: 'POST',
    ...json({}),
  });

// Guest calls deliberately avoid the registered-account request helper's sign-in redirect.
async function guestRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${guest}${path}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
    const message = error && typeof error === 'object' && 'message' in error ? error.message : null;
    throw new BusinessRequestError(
      typeof message === 'string' ? message : 'Guest request failed.',
      response.status,
    );
  }
  return payload as T;
}
export const inspectGuestInvitation = (token: string) =>
  guestRequest<{
    status: string;
    meetingTitle?: string;
    expiresAt?: string;
    nextOccurrence?: { id: string; startsAt: string; endsAt: string; timezone: string } | null;
  }>('/invitations/inspect', { method: 'POST', ...json({ token }) });
export const redeemGuestInvitation = (token: string, displayName: string) =>
  guestRequest<Guest>('/invitations/redeem', { method: 'POST', ...json({ token, displayName }) });
export const getGuestAdmission = () =>
  guestRequest<{
    room?: import('./admission-api').WaitingState | null;
    guestId: string;
    meetingId: string;
    displayName: string;
    status: Guest['status'];
  }>('/admission');
export const signOutGuest = () =>
  guestRequest<{ signedOut: boolean }>('/sign-out', { method: 'POST', ...json({}) });
