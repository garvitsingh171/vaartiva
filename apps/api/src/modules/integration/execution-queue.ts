import { randomUUID } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { Prisma, ConnectorActionProposal } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { audit } from './integration-context.js';
import { executionConfiguration, operationIdentity } from './execution-policy.js';

/** Shares the approval mutation transaction; PostgreSQL is both queue and outbox. */
export async function enqueueApprovedTx(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  proposal: ConnectorActionProposal,
  simulation: boolean,
) {
  executionConfiguration();
  const existing = await tx.connectorActionExecution.findUnique({
    where: { operationKey: operationIdentity(proposal.id, proposal.digest) },
  });
  if (existing) return existing;
  if (
    proposal.status !== 'APPROVED' ||
    proposal.ownerId !== p.userId ||
    proposal.workspaceId !== w ||
    proposal.expiresAt.getTime() <= Date.now()
  )
    throw new AppError(409, 'CONFLICT', 'Approval is not eligible for execution.');
  if (
    (await tx.connectorActionExecution.count({
      where: {
        workspaceId: w,
        ownerId: p.userId,
        status: { in: ['QUEUED', 'RUNNING', 'RETRY_SCHEDULED', 'RECONCILIATION_REQUIRED'] },
      },
    })) >= 100
  )
    throw new AppError(429, 'RATE_LIMITED', 'Review pending executions first.');
  const row = await tx.connectorActionExecution.create({
    data: {
      id: randomUUID(),
      proposalId: proposal.id,
      workspaceId: w,
      ownerId: p.userId,
      sessionId: p.sessionId,
      digest: proposal.digest,
      operationKey: operationIdentity(proposal.id, proposal.digest),
      deadline: proposal.expiresAt,
      simulation,
    },
  });
  await audit(tx, p, w, 'action.queued', row.id);
  return row;
}
