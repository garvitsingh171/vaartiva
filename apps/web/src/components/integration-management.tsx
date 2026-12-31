'use client';
import { ExternalMeetingImport } from './external-meeting-import';
import { IntegrationActivity } from './integration-activity';
import { ProductivityActions } from './productivity-actions';
import { SurfaceDialog } from './surface-dialog';
import { ProviderMark, ProviderConnections } from './provider-connections';
import { ActionExecutionHistory } from './action-execution-history';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ConnectionView,
  ConnectorDefinition,
  ProposalView,
} from '@vaartiva/contracts/connectors';
import { businessRequest } from '../lib/account-api';

export function IntegrationManagement({ workspaceId }: { workspaceId: string }) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [connections, setConnections] = useState<ConnectionView[]>([]);
  const [connectors, setConnectors] = useState<ConnectorDefinition[]>([]);
  const [proposals, setProposals] = useState<ProposalView[]>([]);
  const sections = [
    'Connections',
    'Approvals',
    'Productivity',
    'Activity',
    'External meetings',
  ] as const;
  const [view, setView] = useState<(typeof sections)[number]>('Connections');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState<{ attemptId: string; state: string } | null>(null);
  const [revoke, setRevoke] = useState<ConnectionView | null>(null);
  const generation = useRef(0);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const current = ++generation.current;
      const [a, b] = await Promise.all([
        businessRequest<{ connectors: ConnectorDefinition[]; connections: ConnectionView[] }>(
          `${base}/integrations`,
          { signal },
        ),
        businessRequest<{ proposals: ProposalView[] }>(`${base}/action-proposals`, { signal }),
      ]);
      if (signal?.aborted || current !== generation.current) return;
      setLoadError('');
      setConnections(a.connections);
      setConnectors(a.connectors);
      setProposals(b.proposals);
      setLoading(false);
    },
    [base],
  );
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () =>
      load(controller.signal).catch((e) => {
        if (!controller.signal.aborted) {
          setConnections([]);
          setProposals([]);
          setAttempt(null);
          setConnectors([]);
          setRevoke(null);
          setLoadError(e instanceof Error ? e.message : 'Could not load integrations.');
          setLoading(false);
        }
      });
    void refresh();
    const interval = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [load]);
  async function post<T>(path: string, body: object): Promise<T> {
    return businessRequest<T>(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function act(fn?: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      if (fn) await fn();
      await load();
    } catch (e) {
      setConnections([]);
      setProposals([]);
      setAttempt(null);
      setError(e instanceof Error ? e.message : 'The operation failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="integration-settings"
      aria-labelledby="integration-heading"
      aria-busy={loading || busy}
    >
      <h2 id="integration-heading" className="sr-only">
        Connections and action approvals
      </h2>
      <div role="group" aria-label="Integration sections" className="view-options">
        {sections.map((section) => (
          <button
            className="text-button"
            key={section}
            type="button"
            aria-pressed={view === section}
            onClick={() => setView(section)}
          >
            {section}
          </button>
        ))}
      </div>
      <div className="integration-overview">
        <p>
          Only you can use your connections in this workspace. Review every proposed action in
          Approvals.
        </p>
        {loading && <p role="status">Loading integrations…</p>}
        {(error || loadError) && (
          <p className="form-error" role="alert">
            {error || loadError}
          </p>
        )}
        <button type="button" disabled={busy} onClick={() => void act()}>
          Refresh status
        </button>
      </div>
      <div hidden={view !== 'Connections'} className="integration-group">
        {!loading && !loadError && (
          <ProviderConnections
            workspaceId={workspaceId}
            definitions={connectors}
            connections={connections}
            onComplete={() => load()}
          />
        )}
        <h3>Your accounts</h3>
        {connectors
          .filter((c) => c.id === 'synthetic-notes')
          .map((c) => (
            <article key={c.id}>
              <h3>{c.name}</h3>
              <p>{c.description}</p>
              <p>{c.enabled ? 'Available for local simulation' : 'Disabled'}</p>
              <p>Permissions: read synthetic notes and propose synthetic drafts.</p>
              {c.enabled && (
                <button
                  type="button"
                  disabled={busy || attempt !== null}
                  onClick={() =>
                    void act(async () => setAttempt(await post('/integrations/authorize', {})))
                  }
                >
                  Connect synthetic fixture
                </button>
              )}
            </article>
          ))}
        {attempt && (
          <div role="group" aria-label="Synthetic authorization confirmation">
            <p>
              This connects a synthetic local account. No external provider is contacted. Allow read
              access and draft proposals?
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const { code } = await post<{ code: string }>('/integrations/grant', attempt);
                  await post('/integrations/callback', { ...attempt, decision: 'allow', code });
                  setAttempt(null);
                })
              }
            >
              Allow synthetic connection
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await post('/integrations/callback', { ...attempt, decision: 'deny' });
                  setAttempt(null);
                })
              }
            >
              Cancel authorization
            </button>
          </div>
        )}
        {!loading && !error && !loadError && connections.length === 0 && <p>No connections.</p>}
        {connections.map((c) => (
          <article key={c.id}>
            <h4 className="provider-account">
              <ProviderMark id={c.connectorId} />
              {c.providerAccount}
            </h4>
            <p>
              {c.simulation ? 'Simulation · ' : ''}Status:{' '}
              {c.simulation && c.status === 'CONNECTED' ? 'Simulated account' : c.status}
            </p>
            <p>Granted permissions: {c.scopes.join(', ')}</p>
            {c.expiresAt && (
              <p>Access token expires at {c.expiresAt}. Refresh access when needed.</p>
            )}
            {c.status === 'REAUTHORIZATION_REQUIRED' && (
              <p>Authorization must be renewed. Connect a new account to continue.</p>
            )}
            {c.status === 'CONNECTED' && c.connectorId !== 'vaartiva-tasks' && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    post(
                      `/integrations/${c.id}/${['github', 'google-calendar', 'google-meet', 'notion', 'google-drive', 'slack', 'jira', 'gmail'].includes(c.connectorId) ? 'provider-refresh' : 'refresh'}`,
                      {},
                    ),
                  )
                }
              >
                Refresh access for {c.providerAccount}
              </button>
            )}
            {c.status !== 'REVOKED' && (
              <button type="button" disabled={busy} onClick={() => setRevoke(c)}>
                Disconnect {c.providerAccount}
              </button>
            )}
          </article>
        ))}
        {revoke && (
          <SurfaceDialog
            label="Confirm disconnection"
            busy={busy}
            onDismiss={() => setRevoke(null)}
          >
            <h2>Disconnect account</h2>
            <p>
              Disconnect {revoke.providerAccount}? This blocks future access and invalidates pending
              proposals. Reconnecting creates a new connection. Local access stops immediately.
              Provider revocation has a separate outcome and cannot undo previously dispatched
              actions.
            </p>
            {revoke.connectorId === 'github' && (
              <p>
                GitHub authorization revocation also removes other user tokens for this GitHub App.
                It does not uninstall the app or delete existing issues.
              </p>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await post(
                    `/integrations/${revoke.id}/${['github', 'google-calendar', 'google-meet', 'notion', 'google-drive', 'slack', 'jira', 'gmail'].includes(revoke.connectorId) ? 'provider-revoke' : 'revoke'}`,
                    {},
                  );
                  setRevoke(null);
                })
              }
            >
              Confirm disconnection
            </button>
            <button type="button" disabled={busy} onClick={() => setRevoke(null)}>
              Keep connection
            </button>
            {error && <p role="alert">{error}</p>}
          </SurfaceDialog>
        )}
      </div>
      <div hidden={view !== 'Approvals'} className="integration-group">
        <h3>Your private action proposals</h3>
        {!loading && !error && !loadError && proposals.length === 0 && (
          <p>No action proposals to review.</p>
        )}
        {proposals.map((p) => (
          <ActionApproval
            key={p.id}
            supported={connectors.some(
              (c) =>
                c.enabled &&
                c.id === p.envelope.connectorId &&
                c.version === p.envelope.connectorVersion &&
                c.capabilities.some(
                  (cap) =>
                    cap.id === p.envelope.capabilityId &&
                    cap.version === p.envelope.capabilityVersion &&
                    cap.approval === 'owner',
                ),
            )}
            proposal={p}
            busy={busy}
            decide={(decision) =>
              void act(() =>
                post(`/action-proposals/${p.id}/decision`, { digest: p.digest, decision }),
              )
            }
          />
        ))}
      </div>
      <div hidden={view !== 'Productivity'} className="integration-group">
        {' '}
        <ProductivityActions
          workspaceId={workspaceId}
          connections={connections.filter((c) =>
            connectors.some((d) => d.id === c.connectorId && d.enabled),
          )}
        />
      </div>
      <div hidden={view !== 'Activity'} className="integration-group">
        <IntegrationActivity workspaceId={workspaceId} connections={connections} />
        {connectors.some((d) => d.capabilities.some((c) => c.execution === 'approval-gated')) && (
          <ActionExecutionHistory workspaceId={workspaceId} proposals={proposals} />
        )}
      </div>
      <div hidden={view !== 'External meetings'} className="integration-group">
        <ExternalMeetingImport workspaceId={workspaceId} connections={connections} />
      </div>
    </section>
  );
}
export function ActionApproval({
  proposal: p,
  supported,
  busy,
  decide,
}: {
  proposal: ProposalView;
  supported: boolean;
  busy: boolean;
  decide: (decision: 'APPROVED' | 'REJECTED') => void;
}) {
  const e = p.envelope;
  const slot =
    e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload)
      ? e.payload.availability
      : undefined;
  return (
    <article className="form-stack" aria-label={`Action proposal ${p.id}`}>
      <h3>
        {e.capabilityId} — {e.providerAccount}
      </h3>
      <p>
        Review requested by you, informed by {e.agentId} ({e.agentVersion}) for {e.purpose}. Private
        approval by the connection owner.
      </p>
      <p>
        Proposed effect: {e.sideEffect ?? 'See action details'}. Risk: {e.risk ?? 'Requires review'}
        .
      </p>
      {e.requiredScopes && <p>Required permissions: {e.requiredScopes.join(', ')}</p>}
      <p>
        Connector: {e.connectorId} ({e.connectorVersion}). Expires: {e.expiresAt}
      </p>
      {e.connectorId === 'google-calendar' && (
        <p role="status">
          {slot === 'BUSY'
            ? 'This time overlaps an event on the selected calendar.'
            : slot === 'FREE'
              ? 'The selected calendar was free when this proposal was prepared.'
              : 'Calendar availability could not be verified.'}{' '}
          Attendee calendars were not checked.
        </p>
      )}
      <details open>
        <summary>Exact action details</summary>
        <pre className="whitespace-pre-wrap break-all">{JSON.stringify(e.payload, null, 2)}</pre>
      </details>
      <p>
        {e.connectorId === 'synthetic-notes'
          ? `Status: ${p.status}. External action has not executed.`
          : `Approval status: ${p.status}. See execution history for the action outcome.`}
      </p>
      {!supported && <p>Capability unavailable. Refresh status before reviewing.</p>}
      {p.status === 'PENDING' && supported && (
        <div>
          <button type="button" disabled={busy} onClick={() => decide('APPROVED')}>
            Approve exact proposal
          </button>
          <button type="button" disabled={busy} onClick={() => decide('REJECTED')}>
            Reject proposal
          </button>
        </div>
      )}
    </article>
  );
}
