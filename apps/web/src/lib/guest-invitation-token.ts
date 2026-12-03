const pendingGuestInvitationKey = 'vaartiva-pending-guest-invitation:v1';

export function readGuestInvitationToken(
  fragment: string,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
): string | null {
  const fromLink = new URLSearchParams(fragment.slice(1)).get('token');
  if (fromLink) storage.setItem(pendingGuestInvitationKey, fromLink);
  return fromLink ?? storage.getItem(pendingGuestInvitationKey);
}

export function clearGuestInvitationToken(storage: Pick<Storage, 'removeItem'>) {
  storage.removeItem(pendingGuestInvitationKey);
}
