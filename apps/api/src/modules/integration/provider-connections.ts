import type { ProductivityId } from './productivity-contracts.js';
import {
  isProductivity,
  productivityIds,
  type ProductivitySecret,
} from './productivity-contracts.js';
import { revokeConnection, connectionView } from './integration.service.js';
import { providerVoid } from './provider-http.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { credentialStore, type SealedCredential } from './credentials.js';
import {
  withIntegration,
  context,
  audit,
  json,
  connection,
  conflict,
  missing,
} from './integration-context.js';
import { connectorRegistry } from './reference.js';
import { calendarScopes } from './action-definitions.js';
import { positiveId, record, page } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
import type { GitHubSecret } from './github.js';
import type { CalendarSecret } from './calendar.js';
import type { ProviderRuntime } from './provider-runtime.js';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
function effectiveExpiry(value: GitHubSecret | CalendarSecret) {
  const expires = Date.parse(value.expiresAt);
  const user =
    'userExpiresAt' in value && value.userExpiresAt ? Date.parse(value.userExpiresAt) : expires;
  if (!Number.isFinite(expires) || !Number.isFinite(user) || Math.min(expires, user) <= Date.now())
    throw new ActionFailure('AUTHORIZATION');
  return new Date(Math.min(expires, user));
}
export async function initiateProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectorId: string,
  runtime: ProviderRuntime,
  selection?: { installationId: number; repositoryIds: number[] },
) {
  const definition = connectorRegistry().resolve(connectorId, '1.0.0');
  if (
    !['github', 'google-calendar', 'google-meet', ...productivityIds].includes(connectorId) ||
    definition.simulation !== (runtime.transport.mode === 'mock')
  )
    throw conflict();
  if (
    connectorId === 'github' &&
    (!selection ||
      !Number.isSafeInteger(selection.installationId) ||
      selection.installationId < 1 ||
      !selection.repositoryIds.length ||
      selection.repositoryIds.length > 100 ||
      selection.repositoryIds.some((id) => !Number.isSafeInteger(id) || id < 1))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Select an installation and repository IDs to verify.');
  const id = randomUUID(),
    state = randomBytes(32).toString('base64url'),
    verifier = randomBytes(32).toString('base64url'),
    challenge = createHash('sha256').update(verifier).digest('base64url'),
    redirect = runtime.redirect(connectorId, w);
  const authorizationUrl = definition.simulation
    ? null
    : connectorId === 'github'
      ? runtime.github.authorizationUrl(state, challenge)
      : isProductivity(connectorId) || connectorId === 'google-meet'
        ? oauthAdapter(runtime, connectorId).authorizationUrl(state, challenge)
        : runtime.calendar.authorizationUrl(state, challenge);
  const sealed = credentialStore().seal(
    { verifier, selection },
    context(w, p, id, 1, 'oauth', connectorId),
  );
  await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    if (
      (await tx.integrationAuthorizationAttempt.count({
        where: {
          workspaceId: w,
          ownerId: p.userId,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      })) >= 5
    )
      throw new AppError(429, 'RATE_LIMITED', 'Too many active authorizations.');
    await tx.integrationAuthorizationAttempt.create({
      data: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        connectorId,
        connectorVersion: '1.0.0',
        redirectUri: redirect,
        stateHash: hash(state),
        challenge,
        sealed: json(sealed),
        expiresAt: new Date(Date.now() + 300000),
      },
    });
    await audit(tx, p, w, 'connector.authorization.started', id);
  });
  return {
    attemptId: id,
    state,
    simulation: definition.simulation,
    authorizationUrl,
    permissions:
      connectorId === 'github'
        ? ['metadata:read', 'issues:write']
        : isProductivity(connectorId) || connectorId === 'google-meet'
          ? [...oauthAdapter(runtime, connectorId).scopes]
          : calendarScopes,
  };
}
export async function grantProviderCode(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  state: string,
  runtime: ProviderRuntime,
) {
  if (runtime.transport.mode !== 'mock')
    throw new AppError(403, 'FORBIDDEN', 'Synthetic authorization is unavailable.');
  const code = randomBytes(32).toString('base64url');
  await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const n = await tx.integrationAuthorizationAttempt.updateMany({
      where: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        stateHash: hash(state),
        connectorId: { in: ['github', 'google-calendar', 'google-meet', ...productivityIds] },
        consumedAt: null,
        codeHash: null,
        expiresAt: { gt: new Date() },
      },
      data: { codeHash: hash(code) },
    });
    if (n.count !== 1) throw conflict();
  });
  return { code };
}
export async function completeProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectorId: string,
  state: string,
  code: string | undefined,
  runtime: ProviderRuntime,
  denied = false,
) {
  connectorRegistry().resolve(connectorId, '1.0.0');
  const attempt = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const a = await tx.integrationAuthorizationAttempt.findFirst({
      where: {
        workspaceId: w,
        ownerId: p.userId,
        sessionId: p.sessionId,
        connectorId,
        stateHash: hash(state),
        consumedAt: null,
        expiresAt: { gt: new Date() },
        redirectUri: runtime.redirect(connectorId, w),
      },
    });
    if (
      !a ||
      (!denied && (!code || (runtime.transport.mode === 'mock' && a.codeHash !== hash(code))))
    )
      throw conflict();
    const n = await tx.integrationAuthorizationAttempt.updateMany({
      where: { id: a.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (n.count !== 1) throw conflict();
    await audit(
      tx,
      p,
      w,
      denied ? 'connector.authorization.denied' : 'connector.authorization.claimed',
      a.id,
    );
    return a;
  });
  if (denied) return { connection: null, denied: true };
  const secret = record(
    credentialStore().open(
      attempt.sealed as unknown as SealedCredential,
      context(w, p, attempt.id, 1, 'oauth', connectorId),
    ),
  );
  if (
    typeof secret.verifier !== 'string' ||
    createHash('sha256').update(secret.verifier).digest('base64url') !== attempt.challenge
  )
    throw conflict();
  const signal = AbortSignal.timeout(15000);
  try {
    let value: GitHubSecret | CalendarSecret | ProductivitySecret,
      account: string,
      metadata: object;
    if (connectorId === 'github') {
      const selection = record(secret.selection),
        repoIds = selection.repositoryIds;
      if (!Array.isArray(repoIds)) throw conflict();
      const token = await runtime.github.exchange(code!, secret.verifier, signal);
      const installation = await runtime.github.verifyInstallation(
        token.userAccessToken,
        positiveId(selection.installationId),
        repoIds.map(positiveId),
        signal,
      );
      value = { ...installation, ...token };
      account = (await runtime.github.installations(token.userAccessToken, signal)).find(
        (i) => i.id === installation.installationId,
      )!.account;
      metadata = {
        installationId: installation.installationId,
        repositoryIds: installation.repositoryIds,
        simulation: runtime.transport.mode === 'mock',
      };
    } else if (connectorId === 'google-calendar') {
      value = await runtime.calendar.exchange(code!, secret.verifier, signal);
      account = 'Google Calendar account';
      metadata = { simulation: runtime.transport.mode === 'mock' };
    } else if (isProductivity(connectorId) || connectorId === 'google-meet') {
      const external = await oauthAdapter(runtime, connectorId).exchange(
        code!,
        secret.verifier,
        signal,
      );
      value = external;
      account = external.accountName;
      metadata = { simulation: runtime.transport.mode === 'mock', accountId: external.accountId };
    } else throw conflict();
    const id = randomUUID();
    const c = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const c = await tx.integrationConnection.create({
        data: {
          id,
          workspaceId: w,
          ownerId: p.userId,
          connectorId,
          connectorVersion: '1.0.0',
          providerAccount: account,
          providerMetadata: json(metadata),
          scopes: value.scopes,
          status: 'CONNECTED',
          expiresAt: effectiveExpiry(value),
          credential: json(
            credentialStore().seal(
              { ...value, connectorId },
              context(w, p, id, 1, 'credential', connectorId),
            ),
          ),
        },
      });
      await audit(tx, p, w, 'connector.connected', id);
      return c;
    });
    return {
      connection: connectionView(c),
      denied: false,
    };
  } catch {
    await withIntegration(db, p, w, 'integration.manage', (tx) =>
      audit(tx, p, w, 'connector.authorization.failed', attempt.id),
    );
    throw new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Connection authorization failed. Start a new attempt.',
    );
  }
}
function oauthAdapter(runtime: ProviderRuntime, id: string) {
  return id === 'google-meet' ? runtime.meet! : runtime.productivity![id as ProductivityId];
}
export async function connectInternalTasks(db: PrismaClient, p: AuthPrincipal, w: string) {
  connectorRegistry().resolve('vaartiva-tasks', '1.0.0');
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const old = await tx.integrationConnection.findFirst({
      where: {
        workspaceId: w,
        ownerId: p.userId,
        connectorId: 'vaartiva-tasks',
        status: 'CONNECTED',
      },
    });
    if (old) return { id: old.id };
    const id = randomUUID();
    await tx.integrationConnection.create({
      data: {
        id,
        workspaceId: w,
        ownerId: p.userId,
        connectorId: 'vaartiva-tasks',
        connectorVersion: '1.0.0',
        providerAccount: 'Vaartiva workspace task board',
        providerMetadata: { simulation: false },
        scopes: [],
        status: 'CONNECTED',
        credential: json(
          credentialStore().seal(
            { kind: 'internal' },
            context(w, p, id, 1, 'credential', 'vaartiva-tasks'),
          ),
        ),
      },
    });
    await audit(tx, p, w, 'connector.connected', id);
    return { id };
  });
}
export async function providerCredential(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
) {
  const initial = await withIntegration(db, p, w, 'integration.manage', (tx) =>
    connection(tx, p, w, id, true),
  );
  const metadata = record(initial.providerMetadata);
  if (
    !['github', 'google-calendar', 'google-meet', ...productivityIds].includes(
      initial.connectorId,
    ) ||
    metadata.simulation !== (runtime.transport.mode === 'mock')
  )
    throw conflict();
  if (initial.expiresAt && initial.expiresAt.getTime() < Date.now() + 60000)
    await refreshProvider(db, p, w, id, runtime);
  return withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const c = await connection(tx, p, w, id);
    if (!c.credential) throw missing();
    const secret = record(
      credentialStore().open(
        c.credential as unknown as SealedCredential,
        context(w, p, id, c.credentialVersion, 'credential', c.connectorId),
      ),
    );
    return { connection: c, secret };
  });
}
export async function refreshProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
) {
  const lease = randomUUID();
  const c = await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const c = await connection(tx, p, w, id, true);
    if (
      !['github', 'google-calendar', 'google-meet', ...productivityIds].includes(c.connectorId) ||
      record(c.providerMetadata).simulation !== (runtime.transport.mode === 'mock')
    )
      throw conflict();
    if (c.refreshUntil && c.refreshUntil.getTime() > Date.now()) throw conflict();
    await tx.integrationConnection.update({
      where: { id },
      data: { refreshLease: lease, refreshUntil: new Date(Date.now() + 30000) },
    });
    return c;
  });
  try {
    const secret = record(
        credentialStore().open(
          c.credential as unknown as SealedCredential,
          context(w, p, id, c.credentialVersion, 'credential', c.connectorId),
        ),
      ),
      signal = AbortSignal.timeout(15000);
    const next =
      c.connectorId === 'github'
        ? await runtime.github.refresh(secret as unknown as GitHubSecret, signal)
        : isProductivity(c.connectorId) || c.connectorId === 'google-meet'
          ? await oauthAdapter(runtime, c.connectorId).refresh(
              secret as unknown as ProductivitySecret,
              signal,
            )
          : await runtime.calendar.refresh(secret as unknown as CalendarSecret, signal);
    await withIntegration(db, p, w, 'integration.manage', async (tx) => {
      const changed = await tx.integrationConnection.updateMany({
        where: {
          id,
          status: 'CONNECTED',
          credentialVersion: c.credentialVersion,
          authorizationRevision: c.authorizationRevision,
          refreshLease: lease,
          refreshUntil: { gt: new Date() },
        },
        data: {
          credential: json(
            credentialStore().seal(
              {
                ...next,
                connectorId: c.connectorId,
                refreshToken: next.refreshToken ?? secret.refreshToken,
              },
              context(w, p, id, c.credentialVersion + 1, 'credential', c.connectorId),
            ),
          ),
          credentialVersion: { increment: 1 },
          expiresAt: effectiveExpiry(next),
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
      const permanent = error instanceof ActionFailure && error.kind === 'AUTHORIZATION';
      await tx.integrationConnection.updateMany({
        where: { id, status: 'CONNECTED', refreshLease: lease },
        data: {
          refreshLease: null,
          refreshUntil: null,
          ...(permanent
            ? { status: 'REAUTHORIZATION_REQUIRED', authorizationRevision: { increment: 1 } }
            : {}),
        },
      });
      await audit(tx, p, w, 'connector.refresh_failed', id);
    });
    throw new AppError(
      503,
      'PROVIDER_UNAVAILABLE',
      'Refresh failed. Reconnect if authorization was revoked.',
    );
  }
}
export async function discoverProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
  input: {
    repositoryId?: number;
    page?: number;
    pageToken?: string;
    cursor?: string;
    siteId?: string;
    projectId?: string;
    issueTypeId?: string;
  } = {},
) {
  const { connection: c, secret } = await providerCredential(db, p, w, id, runtime),
    signal = AbortSignal.timeout(15000);
  if (c.connectorId === 'google-meet')
    throw new AppError(400, 'BAD_REQUEST', 'Select an explicit external meeting space.');
  const result = isProductivity(c.connectorId)
    ? await runtime.productivity![c.connectorId].discover(
        secret as unknown as ProductivitySecret,
        input,
        signal,
      )
    : c.connectorId === 'github'
      ? input.repositoryId === undefined
        ? await runtime.github.repositories(
            secret as unknown as GitHubSecret,
            signal,
            page(input.page),
          )
        : await runtime.github.discoverIssues(
            secret as unknown as GitHubSecret,
            positiveId(input.repositoryId),
            signal,
            page(input.page),
          )
      : await runtime.calendar.calendars(
          secret as unknown as CalendarSecret,
          signal,
          input.pageToken,
        );
  // Do not disclose a late response after local revocation or membership loss.
  await withIntegration(db, p, w, 'integration.manage', async (tx) => {
    const current = await connection(tx, p, w, id);
    if (current.authorizationRevision !== c.authorizationRevision) throw conflict();
    await audit(tx, p, w, 'connector.read', id);
  });
  return {
    ...result,
    untrusted: true,
    audience: 'private',
    simulation: runtime.transport.mode === 'mock',
  };
}

export async function revokeProvider(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  id: string,
  runtime: ProviderRuntime,
) {
  return revokeConnection(db, p, w, id, {
    mechanism: 'oauth2-pkce',
    exchange: async () => {
      throw new ActionFailure('AUTHORIZATION');
    },
    revoke: async (value, signal) => {
      const c = record(value);
      if (runtime.transport.mode === 'mock') return;
      if (isProductivity(String(c.connectorId)) || c.connectorId === 'google-meet') {
        await oauthAdapter(runtime, String(c.connectorId)).revoke(
          c as unknown as ProductivitySecret,
          signal,
        );
        return;
      }
      if (typeof c.installationId === 'number')
        await runtime.github.revoke(c as unknown as GitHubSecret, signal);
      else
        await providerVoid(runtime.transport, 'https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: String(c.refreshToken ?? c.accessToken) }),
          signal,
        });
    },
  });
}

/** Server-side read capability bridge. External text remains private untrusted data;
 * this does not publish it into a meeting or grant the agent mutation authority. */
export async function readProviderCapability(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  connectionId: string,
  executionId: string,
  capabilityId: string,
  input: Record<string, unknown>,
  runtime: ProviderRuntime,
) {
  const { revalidateAgentSources } = await import('../meeting/agent-context.js');
  const { requireAgentAuthority } = await import('../meeting/meeting-agents.service.js');
  const { authorizeConnectorAgent } = await import('./registry.js');
  const execution = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    tx.agentExecution.findFirst({
      where: {
        id: executionId,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        audience: 'private',
        delegationId: null,
      },
    }),
  );
  if (!execution) throw missing();
  const check = async () => {
    await revalidateAgentSources(db, p, execution);
    return withIntegration(db, p, w, 'connector.propose', async (tx) => {
      const c = await connection(tx, p, w, connectionId, true),
        registry = connectorRegistry();
      const cap = registry.capability(c.connectorId, c.connectorVersion, capabilityId);
      await requireAgentAuthority(tx, execution.agentInstanceId, execution.delegationId);
      authorizeConnectorAgent(execution.agentId, execution.version, execution.purpose, cap);
      const [current] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT vaartiva_connector_execution_current(${execution.id}::uuid) AS ok`;
      if (
        !current?.ok ||
        cap.sideEffect !== 'read' ||
        cap.execution !== 'read-only' ||
        !cap.requiredScopes.every((s) => c.scopes.includes(s))
      )
        throw conflict();
      registry.validate(c.connectorId, cap.id, 'input', input);
      return c;
    });
  };
  const c = await check();
  if (c.connectorId === 'google-meet') {
    if (
      typeof input.spaceId !== 'string' ||
      !['meetings.list', 'artifacts.list'].includes(capabilityId) ||
      (capabilityId === 'artifacts.list' && typeof input.occurrenceId !== 'string')
    )
      throw conflict();
    const { externalMeetingDiscovery } = await import('./external-meeting.service.js');
    const result = await externalMeetingDiscovery(
      db,
      p,
      w,
      connectionId,
      input.spaceId,
      capabilityId === 'artifacts.list' ? (input.occurrenceId as string) : undefined,
      input.pageToken as string | undefined,
      runtime,
    );
    const current = await check();
    if (current.authorizationRevision !== c.authorizationRevision) throw conflict();
    connectorRegistry().validate(c.connectorId, capabilityId, 'output', {
      items: result.items,
      nextPage: result.nextPage,
    });
    return { ...result, audience: 'private' as const };
  }
  if (isProductivity(c.connectorId)) {
    const { secret } = await providerCredential(db, p, w, connectionId, runtime),
      adapter = runtime.productivity![c.connectorId];
    const required: Record<string, string[]> = {
      'projects.list': ['siteId'],
      'issue-types.list': ['siteId', 'projectId'],
      'fields.list': ['siteId', 'projectId', 'issueTypeId'],
      'issues.read': ['siteId', 'projectId', 'issueId'],
      'files.get': ['fileId'],
    };
    if ((required[capabilityId] ?? []).some((key) => typeof input[key] !== 'string'))
      throw conflict();
    const result = await adapter.discover(
      secret as unknown as ProductivitySecret,
      input,
      AbortSignal.timeout(15000),
    );
    const current = await check();
    if (current.authorizationRevision !== c.authorizationRevision) throw conflict();
    connectorRegistry().validate(c.connectorId, capabilityId, 'output', result);
    return {
      ...result,
      untrusted: true,
      audience: 'private',
      simulation: runtime.transport.mode === 'mock',
    };
  }
  let parameters: { repositoryId?: number; page?: number; pageToken?: string };
  if (c.connectorId === 'github' && capabilityId === 'repositories.list')
    parameters = { page: input.page as number | undefined };
  else if (c.connectorId === 'github' && capabilityId === 'issues.list')
    parameters = {
      repositoryId: input.repositoryId as number,
      page: input.page as number | undefined,
    };
  else if (c.connectorId === 'google-calendar' && capabilityId === 'calendars.list')
    parameters = { pageToken: input.pageToken as string | undefined };
  else throw conflict();
  const result = await discoverProvider(db, p, w, connectionId, runtime, parameters);
  const current = await check();
  if (current.authorizationRevision !== c.authorizationRevision) throw conflict();
  connectorRegistry().validate(c.connectorId, capabilityId, 'output', {
    items: result.items,
    nextPage: result.nextPage,
  });
  return result;
}
