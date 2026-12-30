'use client';
import { Icon } from './icon';
import { useState } from 'react';
import { SurfaceDialog } from './surface-dialog';
import type { ConnectionView, ConnectorDefinition } from '@vaartiva/contracts/connectors';
import { businessRequest } from '../lib/account-api';
const brands = new Set([
  'github',
  'google-calendar',
  'google-drive',
  'google-meet',
  'gmail',
  'zoom-rtms',
  'slack',
  'jira',
  'notion',
]);
export function ProviderMark({ id }: { id: string }) {
  return brands.has(id) ? (
    <span aria-hidden="true" className="provider-logo" data-brand={id} />
  ) : (
    <span className="provider-fallback">
      <Icon name={id === 'vaartiva-tasks' ? 'work' : 'integrations'} />
    </span>
  );
}
function setupMessage(d: ConnectorDefinition) {
  switch (d.setupIssue) {
    case 'CREDENTIALS_REQUIRED':
      return 'Provider credentials are missing. Contact your administrator.';
    case 'KEY_STORE_REQUIRED':
      return 'Secure credential storage is unavailable.';
    case 'OPERATOR_APPROVAL_REQUIRED':
      return 'The deployment needs operator approval to connect real accounts.';
    default:
      return 'Disabled by operator configuration.';
  }
}
function availability(d: ConnectorDefinition, accounts: ConnectionView[]) {
  if (d.setupIssue) return 'Setup required';
  if (!d.enabled) return 'Disabled';
  accounts = accounts.filter((a) => a.simulation === d.simulation);
  const current = accounts.filter(
    (a) => a.status === 'CONNECTED' && (!a.expiresAt || Date.parse(a.expiresAt) > Date.now()),
  );
  if (current.length && d.simulation) return 'Simulated account';
  if (current.length) return 'Connected';
  if (accounts.some((a) => a.status === 'CONNECTED')) return 'Refresh required';
  if (accounts.some((a) => a.status === 'REAUTHORIZATION_REQUIRED')) return 'Renew access';
  return d.simulation ? 'Simulation' : 'Available';
}
export function ProviderConnections({
  workspaceId,
  definitions,
  connections,
  onComplete,
}: {
  workspaceId: string;
  definitions: ConnectorDefinition[];
  connections: ConnectionView[];
  onComplete: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('');
  const providers = definitions.filter((d) => d.id !== 'synthetic-notes');
  const detail = providers.find((d) => d.id === selected);
  const stateOf = (d: ConnectorDefinition) =>
    availability(
      d,
      connections.filter((c) => c.connectorId === d.id),
    );
  const visible = providers.filter(
    (d) =>
      (!filter || stateOf(d) === filter) &&
      d.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  function close() {
    setSelected('');
    setAttempt(null);
    setError('');
    setInstallation('');
    setRepositories('');
  }
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [installation, setInstallation] = useState(''),
    [repositories, setRepositories] = useState('');
  const [attempt, setAttempt] = useState<{
      connectorId: string;
      attemptId: string;
      state: string;
      permissions: string[];
    } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function post<T>(path: string, body: object): Promise<T> {
    return businessRequest<T>(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function connect(d: ConnectorDefinition) {
    setBusy(true);
    setError('');
    try {
      if (d.id === 'vaartiva-tasks') {
        await post('/integrations/internal-tasks', {});
        await onComplete();
        close();
        return;
      }
      const input =
        d.id === 'github'
          ? {
              installationId: d.simulation ? 11 : Number(installation),
              repositoryIds: d.simulation
                ? [101]
                : repositories.split(',').map((v) => Number(v.trim())),
            }
          : {};
      const a = await post<{
        attemptId: string;
        state: string;
        permissions: string[];
        authorizationUrl: string | null;
      }>(`/integrations/providers/${d.id}/authorize`, input);
      if (a.authorizationUrl) {
        const target = new URL(a.authorizationUrl);
        if (
          ![
            'https://github.com',
            'https://accounts.google.com',
            'https://api.notion.com',
            'https://slack.com',
            'https://auth.atlassian.com',
          ].includes(target.origin)
        )
          throw new Error('Unrecognized authorization destination.');
        window.location.assign(target.toString());
      } else setAttempt({ ...a, connectorId: d.id });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Connection is unavailable.');
    } finally {
      setBusy(false);
    }
  }
  async function complete(denied = false) {
    if (!attempt) return;
    setBusy(true);
    setError('');
    try {
      const grant = denied
        ? {}
        : await post<{ code: string }>(`/integrations/providers/${attempt.connectorId}/grant`, {
            attemptId: attempt.attemptId,
            state: attempt.state,
          });
      await post(`/integrations/providers/${attempt.connectorId}/callback`, {
        state: attempt.state,
        ...grant,
        ...(denied ? { denied: true } : {}),
      });
      setAttempt(null);
      await onComplete();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authorization failed. Start a new attempt.');
      setAttempt(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="provider-catalog" aria-label="Action integrations" aria-busy={busy}>
      <div className="provider-tools">
        <h3>App directory</h3>
        <label>
          <span className="sr-only">Search integrations</span>
          <input
            type="search"
            placeholder="Search integrations"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          <span className="sr-only">Filter by availability</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All statuses</option>
            {[...new Set([...providers.map(stateOf), filter])].filter(Boolean).map((state) => (
              <option key={state}>{state}</option>
            ))}
          </select>
        </label>
      </div>
      {providers.some((d) => d.enabled && d.simulation) && (
        <p>
          Simulations use test data. They cannot send messages, publish changes or import from real
          accounts.
        </p>
      )}
      {!visible.length && (
        <p className="empty-copy" role="status">
          {providers.length
            ? 'No apps match these filters.'
            : 'No apps are listed for this workspace.'}
          {!!providers.length && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setFilter('');
                setQuery('');
              }}
            >
              Clear filters
            </button>
          )}
        </p>
      )}
      <div className="provider-grid">
        {visible.map((d) => {
          const state = stateOf(d);
          const canStart = d.enabled && state !== 'Connected' && state !== 'Simulated account';
          return (
            <article key={d.id} className="provider-card" aria-label={d.name}>
              <div className="provider-head">
                <ProviderMark id={d.id} />
                <span className="connection-state" data-enabled={d.enabled}>
                  {state}
                </span>
              </div>
              <h4>{d.name}</h4>
              <p>{d.description}</p>
              {!d.enabled && <p>{setupMessage(d)}</p>}
              {state === 'Renew access' && d.simulation && <p>Simulation only</p>}
              <button
                type="button"
                className={canStart ? 'secondary-button' : 'text-button'}
                aria-haspopup="dialog"
                onClick={() => setSelected(d.id)}
              >
                {canStart ? 'Connect ' + d.name : 'View ' + d.name + ' details'}{' '}
                <Icon name="arrow" />
              </button>
            </article>
          );
        })}
      </div>
      {detail && (
        <SurfaceDialog
          variant="dialog"
          label={detail.name + ' permissions'}
          busy={busy}
          onDismiss={() => {
            if (attempt) void complete(true);
            else close();
          }}
        >
          <div className="form-stack">
            <ProviderMark id={detail.id} />
            <h2>{detail.name}</h2>
            <p>
              {stateOf(detail)} · {detail.description}
            </p>
            <p>
              {!detail.enabled
                ? setupMessage(detail)
                : detail.id === 'vaartiva-tasks'
                  ? 'Creates real internal tasks after exact human approval.'
                  : detail.simulation
                    ? 'Simulation only. No real account or external publication, message, draft or import.'
                    : 'Requires approved operator configuration and separate provider authorization.'}
            </p>
            <h3>Permissions and actions</h3>
            {detail.capabilities.map((c, i) => (
              <div key={c.id ?? i}>
                <strong>
                  {c.sideEffect === 'read'
                    ? 'Read access'
                    : c.approval === 'owner'
                      ? 'Owner approval required'
                      : 'Action'}{' '}
                  · {c.description}
                </strong>
                {!!c.requiredScopes?.length && <p>{c.requiredScopes.join(', ')}</p>}
              </div>
            ))}
            <p>
              Consequential actions always require approval. Review proposals in Approvals and check
              execution in Activity.
            </p>
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            {detail.enabled && !attempt && (
              <form
                className="form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void connect(detail);
                }}
              >
                {detail.id === 'github' && !detail.simulation && (
                  <>
                    <label>
                      Installation ID to verify
                      <input
                        value={installation}
                        required
                        pattern="[1-9][0-9]*"
                        onChange={(e) => setInstallation(e.target.value)}
                        inputMode="numeric"
                      />
                    </label>
                    <label>
                      Explicit repository IDs, separated by commas
                      <input
                        value={repositories}
                        required
                        pattern="[1-9][0-9]*(, *[1-9][0-9]*)*"
                        onChange={(e) => setRepositories(e.target.value)}
                      />
                    </label>
                  </>
                )}
                {!(detail.id === 'vaartiva-tasks' && stateOf(detail) === 'Connected') && (
                  <button className="primary-button" type="submit" disabled={busy}>
                    {busy
                      ? 'Connecting…'
                      : detail.simulation
                        ? 'Start simulation'
                        : detail.id === 'vaartiva-tasks'
                          ? 'Enable internal tasks'
                          : 'Continue to authorization'}
                  </button>
                )}
              </form>
            )}
            {attempt && (
              <div role="group" aria-label="Confirm simulated provider authorization">
                <p>
                  Authorize the synthetic {attempt.connectorId} fixture with{' '}
                  {attempt.permissions.join(', ')}? No external account is contacted.
                </p>
                <button type="button" disabled={busy} onClick={() => void complete()}>
                  Allow simulated provider
                </button>
                <button type="button" disabled={busy} onClick={() => void complete(true)}>
                  Cancel provider authorization
                </button>
              </div>
            )}
          </div>
        </SurfaceDialog>
      )}
    </section>
  );
}
