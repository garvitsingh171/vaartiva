'use client';
import { useState } from 'react';
import type { ConnectorDefinition } from '@vaartiva/contracts/connectors';
import { businessRequest } from '../lib/account-api';
export function ProviderConnections({
  workspaceId,
  definitions,
  onComplete,
}: {
  workspaceId: string;
  definitions: ConnectorDefinition[];
  onComplete: () => Promise<void>;
}) {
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
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Authorization failed. Start a new attempt.');
      setAttempt(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Action integrations" aria-busy={busy}>
      <h3>Task and external action connections</h3>
      {error && <p role="alert">{error}</p>}
      {definitions
        .filter((d) => d.id !== 'synthetic-notes')
        .map((d) => (
          <article key={d.id}>
            <h4>{d.name}</h4>
            <p>{d.description}</p>
            <p>
              {d.id === 'vaartiva-tasks'
                ? 'Creates real internal tasks after exact human approval.'
                : d.simulation
                  ? 'Simulation only. No real account or external publication, message, draft or import.'
                  : 'Requires approved operator configuration and separate provider authorization.'}
            </p>
            {d.id === 'github' && !d.simulation && (
              <>
                <label>
                  Installation ID to verify
                  <input
                    value={installation}
                    onChange={(e) => setInstallation(e.target.value)}
                    inputMode="numeric"
                  />
                </label>
                <label>
                  Explicit repository IDs
                  <input value={repositories} onChange={(e) => setRepositories(e.target.value)} />
                </label>
              </>
            )}
            <p>
              Permissions:{' '}
              {d.capabilities
                .filter((c) => c.sideEffect === 'read')
                .map((c) => c.description)
                .join('; ')}
              . Consequential actions always require approval.
            </p>
            {d.enabled ? (
              <button
                type="button"
                disabled={busy || attempt !== null}
                onClick={() => void connect(d)}
              >
                Connect {d.name}
              </button>
            ) : (
              <p>Disabled by operator configuration.</p>
            )}
          </article>
        ))}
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
    </section>
  );
}
