import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { ConnectionView } from '@vaartiva/contracts/connectors';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma, type IntegrationConnection } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import {
  connectorRegistry,
  referenceLifecycle,
  referenceRedirectUri,
  providerOperation,
  validateCredential,
  type ConnectorLifecycleAdapter,
} from './reference.js';
import { credentialStore, type SealedCredential } from './credentials.js';
import { withIntegration, context, audit, json, missing, conflict } from './integration-context.js';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
export function connectionView(c: IntegrationConnection): ConnectionView {
  return {
    id: c.id,
    connectorId: c.connectorId,
    connectorVersion: c.connectorVersion,
    providerAccount: c.providerAccount,
    scopes: c.scopes,
    status: c.status as ConnectionView['status'],
    authorizationRevision: c.authorizationRevision,
    expiresAt: c.expiresAt?.toISOString() ?? null,
    availableCapabilities:
      c.status === 'CONNECTED' && (!c.expiresAt || c.expiresAt.getTime() > Date.now())
        ? connectorRegistry()
            .list()
            .filter((d) => d.enabled && d.id === c.connectorId && d.version === c.connectorVersion)
            .flatMap((d) =>
              d.capabilities
                .filter((cap) => cap.requiredScopes.every((s) => c.scopes.includes(s)))
                .map((cap) => cap.id),
            )
        : [],
    simulation:
      typeof (c.providerMetadata as Record<string, unknown>)?.simulation === 'boolean'
        ? Boolean((c.providerMetadata as Record<string, unknown>).simulation)
        : true,
  };
}
export async function listConnections(db: PrismaClient, p: AuthPrincipal, w: string) {
  return withIntegration(db, p, w, 'integration.manage', async (tx) => ({
    connectors: connectorRegistry().list(),
    connections: (
      await tx.integrationConnection.findMany({
        where: { workspaceId: w, ownerId: p.userId },
        take: 100,
        orderBy: { createdAt: 'desc' },
      })
    ).map(connectionView),
  }));
}
export async function initiateConnection(db: PrismaClient, p: AuthPrincipal, w: string) {
  connectorRegistry().resolve('synthetic-notes', '1.0.0');
  const store = credentialStore(),
    id = randomUUID(),
    state = randomBytes(32).toString('base64url'),
    verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const pending = await tx.integrationAuthorizationAttempt.count({
      where: { ownerId: p.userId, workspaceId: w, consumedAt: null, expiresAt: { gt: new Date() } },
    });
    if (pending >= 5)
      throw new AppError(429, 'RATE_LIMITED', 'Too many pending connection attempts.');
    await tx.integrationAuthorizationAttempt.create({
      data: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        stateHash: hash(state),
        challenge,
        sealed: json(store.seal({ verifier }, context(w, p, id, 1, 'oauth'))),
        expiresAt: new Date(Date.now() + 300000),
      },
    });
    await audit(tx, p, w, 'connector.authorization.started', id);
  });
  // Synthetic browser confirmation only; this is not a real provider authorization URL.
  return {
    attemptId: id,
    state,
    simulation: true as const,
    connectorId: 'synthetic-notes',
    redirectUri: referenceRedirectUri,
    permissions: ['notes:read', 'notes:draft'],
  };
}
export async function grantReferenceCode(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  attemptId: string,
  state: string,
) {
  connectorRegistry().resolve('synthetic-notes', '1.0.0');
  const code = randomBytes(32).toString('base64url');
  await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const changed = await tx.integrationAuthorizationAttempt.updateMany({
      where: {
        id: attemptId,
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        stateHash: hash(state),
        codeHash: null,
        consumedAt: null,
        expiresAt: { gt: new Date() },
        connectorId: 'synthetic-notes',
        redirectUri: referenceRedirectUri,
      },
      data: { codeHash: hash(code) },
    });
    if (changed.count !== 1) throw conflict();
  });
  return { code };
}
export async function completeConnection(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  attemptId: string,
  state: string,
  decision: 'allow' | 'deny',
  code?: string,
  adapter: ConnectorLifecycleAdapter = referenceLifecycle,
) {
  connectorRegistry().resolve('synthetic-notes', '1.0.0');
  const store = credentialStore();
  const attempt = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const row = await tx.integrationAuthorizationAttempt.findFirst({
      where: {
        id: attemptId,
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        stateHash: hash(state),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (
      !row ||
      row.connectorId !== 'synthetic-notes' ||
      row.connectorVersion !== '1.0.0' ||
      row.redirectUri !== referenceRedirectUri
    )
      throw conflict();
    if (decision === 'allow' && (!code || !row.codeHash || hash(code) !== row.codeHash))
      throw conflict();
    const consumed = await tx.integrationAuthorizationAttempt.updateMany({
      where: { id: row.id, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw conflict();
    await audit(
      tx,
      p,
      w,
      decision === 'deny' ? 'connector.authorization.denied' : 'connector.authorization.claimed',
      row.id,
    );
    return row;
  });
  if (decision === 'deny') return { connection: null, denied: true };
  try {
    const secret = store.open(
      attempt.sealed as unknown as SealedCredential,
      context(w, p, attempt.id, 1, 'oauth'),
    );
    if (
      !secret ||
      typeof secret !== 'object' ||
      !('verifier' in secret) ||
      typeof secret.verifier !== 'string'
    )
      throw conflict();
    const verifier = secret.verifier;
    const credential = validateCredential(
      await providerOperation((signal) =>
        adapter.exchange({
          code: code!,
          expectedCodeHash: attempt.codeHash!,
          verifier,
          challenge: attempt.challenge,
          redirectUri: attempt.redirectUri,
          signal,
        }),
      ),
      ['notes:read', 'notes:draft'],
    );
    const result = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const id = randomUUID();
      const c = await tx.integrationConnection.create({
        data: {
          id,
          workspaceId: w,
          ownerId: p.userId,
          connectorId: attempt.connectorId,
          connectorVersion: attempt.connectorVersion,
          providerAccount: 'Synthetic local account',
          scopes: credential.scopes,
          status: 'CONNECTED',
          credential: json(store.seal(credential, context(w, p, id, 1))),
          expiresAt: new Date(credential.expiresAt),
        },
      });
      await audit(tx, p, w, 'connector.connected', id);
      return connectionView(c);
    });
    return { connection: result, denied: false };
  } catch (error) {
    await withIntegration(db, p, w, 'integration.manage', (tx) =>
      audit(tx, p, w, 'connector.authorization.failed', attemptId),
    );
    if (error instanceof AppError) throw error;
    throw new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Integration authorization failed. Start a new connection attempt.',
    );
  }
}
export async function revokeConnection(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  adapter: ConnectorLifecycleAdapter = referenceLifecycle,
) {
  const saved = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const c = await tx.integrationConnection.findFirst({
      where: { id, workspaceId: w, ownerId: p.userId },
    });
    if (!c) throw missing();
    if (c.status === 'REVOKED') return null;
    await tx.integrationConnection.update({
      where: { id },
      data: {
        status: 'REVOKED',
        authorizationRevision: { increment: 1 },
        credential: Prisma.DbNull,
        refreshLease: null,
        refreshUntil: null,
      },
    });
    const invalidated = await tx.connectorActionProposal.updateManyAndReturn({
      where: { connectionId: id, status: 'PENDING' },
      data: { status: 'INVALIDATED', decidedAt: new Date() },
      select: { id: true },
    });
    for (const proposal of invalidated)
      await audit(tx, p, w, 'connector.proposal.invalidated', proposal.id);
    await audit(tx, p, w, 'connector.revoked', id);
    return c;
  });
  let providerRevocation = saved
    ? 'NOT_REQUESTED'
    : (
        await withIntegration(db, p, w, 'integration.manage', (tx) =>
          tx.integrationConnection.findUniqueOrThrow({
            where: { id },
            select: { providerRevocation: true },
          }),
        )
      ).providerRevocation;
  if (
    saved &&
    adapter.revoke &&
    saved.credential &&
    (saved.connectorId === 'synthetic-notes' || adapter !== referenceLifecycle)
  ) {
    providerRevocation = 'FAILED';
    try {
      const c = credentialStore().open(
        saved.credential as unknown as SealedCredential,
        context(w, p, id, saved.credentialVersion, 'credential', saved.connectorId),
      );
      await providerOperation((signal) =>
        adapter.revoke!(c as import('./reference.js').ConnectorCredential, signal),
      );
      providerRevocation = 'CONFIRMED';
    } catch {
      /* Local revocation has committed. Persist the sanitized provider outcome. */
    }
    await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      await tx.integrationConnection.update({ where: { id }, data: { providerRevocation } });
      await audit(
        tx,
        p,
        w,
        providerRevocation === 'CONFIRMED'
          ? 'connector.provider_revoked'
          : 'connector.provider_revocation_failed',
        id,
      );
    });
  }
  const metadata =
    saved?.providerMetadata ??
    (
      await withIntegration(db, p, w, 'integration.manage', (tx) =>
        tx.integrationConnection.findUniqueOrThrow({
          where: { id },
          select: { providerMetadata: true },
        }),
      )
    ).providerMetadata;
  return {
    revoked: true,
    providerRevocation,
    simulation: (metadata as { simulation?: boolean }).simulation !== false,
  };
}
