import { randomUUID } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { credentialStore, type SealedCredential } from './credentials.js';
import {
  withIntegration,
  context,
  connection,
  audit,
  json,
  conflict,
} from './integration-context.js';
import {
  referenceLifecycle,
  providerOperation,
  validateCredential,
  ConnectorProviderError,
  type ConnectorCredential,
  type ConnectorLifecycleAdapter,
} from './reference.js';

/** Claim/perform/CAS: no provider call holds a database lock; revocation always wins. */
export async function refreshConnection(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  adapter: ConnectorLifecycleAdapter = referenceLifecycle,
) {
  if (!adapter.refresh)
    throw new AppError(409, 'REAUTHORIZATION_REQUIRED', 'Reconnect this integration.');
  const lease = randomUUID(),
    store = credentialStore();
  const claimed = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const c = await connection(tx, p, w, id, true);
    if (c.connectorId !== 'synthetic-notes') throw conflict();
    if (c.refreshUntil && c.refreshUntil.getTime() > Date.now())
      throw new AppError(409, 'REFRESH_IN_PROGRESS', 'Refresh is already in progress.');
    await tx.integrationConnection.update({
      where: { id },
      data: { refreshLease: lease, refreshUntil: new Date(Date.now() + 30000) },
    });
    return c;
  });
  try {
    const previous = store.open(
      claimed.credential as unknown as SealedCredential,
      context(w, p, id, claimed.credentialVersion),
    ) as ConnectorCredential;
    const raw = await providerOperation((signal) => adapter.refresh!(previous, signal));
    const next = validateCredential(
      { ...raw, refreshToken: raw.refreshToken ?? previous.refreshToken },
      claimed.scopes,
    );
    // Scope escalation requires a separate authorization, never a refresh side effect.
    if (next.scopes.some((s) => !claimed.scopes.includes(s)))
      throw new ConnectorProviderError('INVALID_RESPONSE');
    await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const changed = await tx.integrationConnection.updateMany({
        where: {
          id,
          status: 'CONNECTED',
          refreshLease: lease,
          refreshUntil: { gt: new Date() },
          credentialVersion: claimed.credentialVersion,
          authorizationRevision: claimed.authorizationRevision,
        },
        data: {
          credential: json(store.seal(next, context(w, p, id, claimed.credentialVersion + 1))),
          credentialVersion: { increment: 1 },
          expiresAt: new Date(next.expiresAt),
          refreshLease: null,
          refreshUntil: null,
        },
      });
      if (changed.count !== 1) throw conflict();
      await audit(tx, p, w, 'connector.refreshed', id);
    });
    return { refreshed: true };
  } catch (error) {
    await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const permanent =
        error instanceof ConnectorProviderError && error.reason === 'REAUTHORIZATION_REQUIRED';
      const changed = await tx.integrationConnection.updateMany({
        where: {
          id,
          status: 'CONNECTED',
          refreshLease: lease,
          credentialVersion: claimed.credentialVersion,
        },
        data: {
          refreshLease: null,
          refreshUntil: null,
          ...(permanent
            ? { status: 'REAUTHORIZATION_REQUIRED', authorizationRevision: { increment: 1 } }
            : {}),
        },
      });
      if (changed.count)
        await audit(
          tx,
          p,
          w,
          permanent ? 'connector.reauthorization_required' : 'connector.refresh_failed',
          id,
        );
    });
    if (error instanceof AppError) throw error;
    throw new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Integration refresh failed. Reconnect if authorization has expired.',
    );
  }
}
/** Prepared owner-authorized rotation; plaintext stays in this operation only. */
export async function rotateConnectionCredential(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
) {
  const store = credentialStore();
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const c = await connection(tx, p, w, id, true);
    if (c.refreshUntil && c.refreshUntil.getTime() > Date.now()) throw conflict();
    const value = store.open(
      c.credential as unknown as SealedCredential,
      context(w, p, id, c.credentialVersion, 'credential', c.connectorId),
    );
    await tx.integrationConnection.update({
      where: { id },
      data: {
        credential: json(
          store.seal(
            value as object,
            context(w, p, id, c.credentialVersion + 1, 'credential', c.connectorId),
          ),
        ),
        credentialVersion: { increment: 1 },
      },
    });
    await audit(tx, p, w, 'connector.credential_rotated', id);
    return { rotated: true };
  });
}
