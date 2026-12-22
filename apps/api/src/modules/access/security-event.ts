import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { currentRequestId } from '../../middleware/request-context.js';

export type SecurityEventType =
  | 'account.profile.updated'
  | 'account.preferences.updated'
  | 'account.avatar.updated'
  | 'account.avatar.removed';

/** Required security evidence is written in the same transaction as its mutation. */
export async function recordSecurityEvent(
  tx: Prisma.TransactionClient,
  input: { eventType: SecurityEventType; actorUserId: string },
): Promise<void> {
  await tx.securityEvent.create({
    data: {
      eventType: input.eventType,
      actorType: 'REGISTERED',
      actorUserId: input.actorUserId,
      targetType: 'ACCOUNT',
      targetId: input.actorUserId,
      outcome: 'SUCCESS',
      requestId: currentRequestId() ?? randomUUID(),
    },
  });
}

/** Generic own-account denial evidence carries no inaccessible resource identifiers. */
export async function recordConnectorDenial(tx: Prisma.TransactionClient, actorUserId: string) {
  await tx.securityEvent.create({
    data: {
      eventType: 'authorization.denied',
      actorType: 'REGISTERED',
      actorUserId,
      outcome: 'DENIED',
      reasonCode: 'CONNECTOR_ACCESS_DENIED',
      requestId: currentRequestId() ?? randomUUID(),
    },
  });
}
