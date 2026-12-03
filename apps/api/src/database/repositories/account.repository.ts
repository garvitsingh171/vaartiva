import type { Prisma } from '../generated/prisma/client.js';

type AccountTransaction = Pick<Prisma.TransactionClient, 'user'>;
const profileSelect = {
  id: true,
  email: true,
  displayName: true,
  emailVerified: true,
  avatarObjectKey: true,
  createdAt: true,
} as const;
const settingsSelect = { theme: true, timezone: true } as const;

export function findAccountProfile(tx: AccountTransaction, userId: string) {
  return tx.user.findUnique({ where: { id: userId }, select: profileSelect });
}

export function updateAccountDisplayName(
  tx: AccountTransaction,
  userId: string,
  displayName: string,
) {
  return tx.user.update({ where: { id: userId }, data: { displayName }, select: profileSelect });
}

export function findAccountSettings(tx: AccountTransaction, userId: string) {
  return tx.user.findUnique({ where: { id: userId }, select: settingsSelect });
}

export function updateAccountSettings(
  tx: AccountTransaction,
  userId: string,
  settings: { theme?: 'LIGHT' | 'DARK' | 'SYSTEM'; timezone?: string },
) {
  return tx.user.update({ where: { id: userId }, data: settings, select: settingsSelect });
}

export function replaceAccountAvatar(
  tx: AccountTransaction,
  userId: string,
  previousKey: string | null,
  nextKey: string | null,
) {
  return tx.user.updateMany({
    where: { id: userId, avatarObjectKey: previousKey },
    data: { avatarObjectKey: nextKey },
  });
}
