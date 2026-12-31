import { createHash } from 'node:crypto';
import { AppError } from '../../middleware/app-error.js';
export function executionConfiguration() {
  if (process.env.ACTION_EXECUTION_ENABLED !== 'true' || process.env.CONNECTORS_ENABLED !== 'true')
    throw new AppError(503, 'PROCESSING_DISABLED', 'Action execution is disabled.');
}
export const operationIdentity = (proposalId: string, digest: string) =>
  createHash('sha256')
    .update('vaartiva.execution.v1\0')
    .update(proposalId)
    .update('\0')
    .update(digest)
    .digest('hex');
export type FailureKind =
  | 'TRANSIENT'
  | 'RATE_LIMITED'
  | 'AUTHORIZATION'
  | 'VALIDATION'
  | 'PERMANENT'
  | 'OUTCOME_UNKNOWN';
export class ActionFailure extends Error {
  constructor(
    readonly kind: FailureKind,
    readonly retryAfterSeconds = 0,
  ) {
    super('Action provider operation failed.');
  }
}
export function failureState(
  kind: FailureKind,
  dispatched: boolean,
  attempts: number,
  deadline: Date,
  now = new Date(),
) {
  if (dispatched) return 'RECONCILIATION_REQUIRED' as const;
  if (
    ['TRANSIENT', 'RATE_LIMITED'].includes(kind) &&
    attempts < 3 &&
    deadline.getTime() > now.getTime() + 5000
  )
    return 'RETRY_SCHEDULED' as const;
  return 'FAILED' as const;
}
