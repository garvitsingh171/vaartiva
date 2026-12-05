import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { currentRequestId } from '../../middleware/request-context.js';

export async function recordAccessChange(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    meetingId?: string;
    actorUserId?: string;
    actorGuestId?: string;
    actorMembershipId?: string;
    action: string;
    targetType: string;
    targetId: string;
    previousValue?: string;
    resultingValue?: string;
    requestId?: string;
  },
) {
  await tx.accessAudit.create({
    data: { ...input, requestId: currentRequestId() ?? input.requestId ?? randomUUID() },
  });
}
