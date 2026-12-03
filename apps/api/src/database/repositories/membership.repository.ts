import type { Prisma } from '../generated/prisma/client.js';

export function findActiveMemberInWorkspace(
  tx: Pick<Prisma.TransactionClient, 'workspaceMember'>,
  workspaceId: string,
  membershipId: string,
) {
  return tx.workspaceMember.findFirst({
    where: { id: membershipId, workspaceId, removedAt: null },
    select: { id: true, userId: true, role: true },
  });
}
