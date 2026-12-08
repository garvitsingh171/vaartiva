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

export function meetingListWhere(
  workspaceId: string,
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED' | null,
  options: {
    search?: string | null;
    scope?: 'all' | 'upcoming' | 'active' | 'previous';
    sort?: 'newest' | 'oldest';
  } = {},
  now = new Date(),
): Prisma.MeetingWhereInput {
  const scope = options.scope ?? 'all';
  const futureOccurrence = {
    status: 'SCHEDULED',
    cancelledAt: null,
    startsAt: { gte: now },
  };
  return {
    workspaceId,
    ...(status ? { status } : {}),
    ...(options.search ? { title: { contains: options.search, mode: 'insensitive' } } : {}),
    ...(scope === 'active' ? { status: 'IN_PROGRESS' } : {}),
    ...(scope === 'upcoming'
      ? {
          status: 'SCHEDULED',
          OR: [
            { schedule: { is: { cancelledAt: null, occurrences: { some: futureOccurrence } } } },
            { schedule: { is: null }, scheduledAt: { gte: now } },
          ],
        }
      : {}),
    ...(scope === 'previous'
      ? {
          OR: [
            { status: { in: ['ENDED', 'CANCELLED'] } },
            {
              status: 'SCHEDULED',
              schedule: {
                is: {
                  OR: [{ cancelledAt: { not: null } }, { occurrences: { none: futureOccurrence } }],
                },
              },
            },
            { status: 'SCHEDULED', schedule: { is: null }, scheduledAt: { lt: now } },
          ],
        }
      : {}),
  };
}

export function listWorkspaceMeetings(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  limit: number,
  cursor: string | null,
  status: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED' | null,
  options: {
    search?: string | null;
    scope?: 'all' | 'upcoming' | 'active' | 'previous';
    sort?: 'newest' | 'oldest';
  } = {},
  now = new Date(),
) {
  const direction = options.sort === 'oldest' ? 'asc' : 'desc';
  return tx.meeting.findMany({
    where: meetingListWhere(workspaceId, status, options, now),
    select: meetingSelect,
    orderBy: [{ createdAt: direction }, { id: direction }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
}
