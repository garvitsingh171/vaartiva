import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma } from '../../database/generated/prisma/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { authorize } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import type { CredentialContext } from './credentials.js';
import { connectorRegistry } from './reference.js';
export const missing = () => new AppError(404, 'NOT_FOUND', 'Integration resource unavailable.');
export const conflict = () =>
  new AppError(
    409,
    'CONFLICT',
    'Integration authorization or proposal has changed. Refresh and try again.',
  );
export const json = (v: object) => v as unknown as Prisma.InputJsonValue;
export function withIntegration<T>(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  action: 'integration.manage' | 'connector.propose' | 'connector.approve',
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal: p, workspaceId: w },
    async (tx) => {
      // Prisma's timestamp parameters are interpreted in the session timezone.
      // Pin this security-sensitive lifecycle to UTC, independently of host configuration.
      await tx.$queryRaw`SELECT set_config('TimeZone','UTC',true)`;
      await tx.$queryRaw`SELECT id FROM vaartiva_lock_workspace(${w}::uuid)`;
      const m = await findActiveWorkspaceMembership(tx, p.userId, w);
      authorize(
        {
          action,
          principal: p,
          workspaceId: w,
          ownerId: p.userId,
          membership: m ? { userId: m.userId, active: true } : null,
        },
        missing(),
      );
      return fn(tx);
    },
  );
}
export function context(
  w: string,
  p: AuthPrincipal,
  id: string,
  revision: number,
  purpose: CredentialContext['purpose'] = 'credential',
  connectorId = 'synthetic-notes',
): CredentialContext {
  return {
    workspaceId: w,
    ownerId: p.userId,
    connectionId: id,
    connectorId,
    revision,
    purpose,
  };
}
export function audit(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  action: string,
  id: string,
) {
  return recordAccessChange(tx, {
    workspaceId: w,
    actorUserId: p.userId,
    action,
    targetType: 'connector',
    targetId: id,
  });
}
export async function connection(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  allowExpired = false,
) {
  const c = await tx.integrationConnection.findFirst({
    where: { id, workspaceId: w, ownerId: p.userId },
  });
  if (!c) throw missing();
  const definition = connectorRegistry().resolve(c.connectorId, c.connectorVersion);
  if (
    c.connectorId !== 'synthetic-notes' &&
    (c.providerMetadata as { simulation?: boolean }).simulation !== definition.simulation
  )
    throw conflict();
  if (
    c.status !== 'CONNECTED' ||
    (!allowExpired && c.expiresAt && c.expiresAt.getTime() <= Date.now())
  )
    throw conflict();
  return c;
}
