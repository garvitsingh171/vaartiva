import type { Prisma } from '../generated/prisma/client.js';

export const workspaceSelect = {
  id: true,
  name: true,
  type: true,
  createdAt: true,
  updatedAt: true,
} as const;

// The caller supplies the transaction established by withAuthorizationContext.
// A matching row is a fact for the policy engine, not an authorization decision.
export function findActiveWorkspaceMembership(
  tx: Pick<Prisma.TransactionClient, 'workspaceMember'>,
  userId: string,
  workspaceId: string,
) {
  return tx.workspaceMember.findFirst({
    where: { userId, workspaceId, removedAt: null },
    select: { id: true, userId: true, role: true, workspace: { select: workspaceSelect } },
  });
}
