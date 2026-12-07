import type { Prisma } from '../generated/prisma/client.js';

export const meetingSelect = {
  id: true,
  publicMeetingId: true,
  requiresPasscode: true,
  workspaceId: true,
  createdByMembershipId: true,
  title: true,
  description: true,
  status: true,
  scheduledAt: true,
  startedAt: true,
  endedAt: true,
  createdAt: true,
  updatedAt: true,
  version: true,
} as const;

export function findMeeting(tx: Prisma.TransactionClient, id: string) {
  return tx.meeting.findFirst({ where: { id }, select: meetingSelect });
}

export function listWorkspaceMeetings(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  limit: number,
  cursor: string | null,
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED' | null,
) {
  return tx.meeting.findMany({
    where: { workspaceId, ...(status ? { status } : {}) },
    select: meetingSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
}
