'use client';
import { useEffect, useState, useCallback } from 'react';
import type { ConnectionView } from '@vaartiva/contracts/connectors';
import type {
  IntegrationHealth,
  HistoryPage,
  ActionHistoryDetail,
  IntegrationAuditItem,
} from '@vaartiva/contracts/integration-lifecycle';
import { businessRequest } from '../lib/account-api';
export function IntegrationActivity({
  workspaceId,
  connections,
}: {
  workspaceId: string;
  connections: ConnectionView[];
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [view, setView] = useState<'connections' | 'history' | 'audit'>('connections'),
    [health, setHealth] = useState<IntegrationHealth[]>([]),
    [history, setHistory] = useState<HistoryPage>({ items: [], nextCursor: null }),
    [audits, setAudits] = useState<IntegrationAuditItem[]>([]),
    [auditCursor, setAuditCursor] = useState<string | null>(null),
    [detail, setDetail] = useState<ActionHistoryDetail | null>(null);
  const [connector, setConnector] = useState(''),
    [status, setStatus] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [security, setSecurity] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [connectionId, setConnectionId] = useState(''),
    [resources, setResources] = useState<{ id: string | number; name: string }[]>([]),
    [resource, setResource] = useState('');
  const filters = new URLSearchParams({
    limit: '20',
    ...(connector ? { connectorId: connector } : {}),
    ...(status ? { executionStatus: status } : {}),
    ...(from ? { from: `${from}T00:00:00.000Z` } : {}),
    ...(to ? { to: `${to}T23:59:59.999Z` } : {}),
  }).toString();
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      if (view === 'connections') {
        const data = await businessRequest<{ connections: IntegrationHealth[] }>(
          `${base}/integration-activity/health`,
          { signal },
        );
        if (!signal?.aborted) setHealth(data.connections);
      } else if (view === 'history') {
        const data = await businessRequest<HistoryPage>(
          `${base}/integration-activity/history?${filters}`,
          { signal },
        );
        if (!signal?.aborted) {
          setHistory(data);
        }
      } else {
        const data = await businessRequest<{
          items: IntegrationAuditItem[];
          nextCursor: string | null;
        }>(`${base}/integration-activity/audit?security=${security}`, { signal });
        if (!signal?.aborted) {
          setAudits(data.items);
          setAuditCursor(data.nextCursor);
        }
      }
    },
    [base, view, filters, security],
  );
  useEffect(() => {
    const c = new AbortController();
    const load = () =>
      refresh(c.signal).catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : 'Integration activity unavailable.');
      });
    void load();
    const interval = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => {
      c.abort();
      clearInterval(interval);
    };
  }, [refresh]);
  useEffect(() => {
    const c = new AbortController();
    if (!connectionId) return () => c.abort();
    const selected = connections.find((v) => v.id === connectionId);
    const load = async () => {
      const data =
        selected?.connectorId === 'slack'
          ? { items: [{ id: 'account', name: 'Current Slack workspace lifecycle' }] }
          : await businessRequest<{ items: { id: string | number; name: string }[] }>(
              `${base}/integrations/${encodeURIComponent(connectionId)}/resources`,
              { signal: c.signal },
            );
      if (!c.signal.aborted) setResources(data.items);
    };
    void load().catch((e) => {
      if (!c.signal.aborted)
        setError(e instanceof Error ? e.message : 'Resource discovery unavailable.');
    });
    return () => c.abort();
  }, [base, connectionId, connections]);
  async function act(fn: () => Promise<unknown>, reload = true) {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (reload) await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Operation unavailable.');
    } finally {
      setBusy(false);
    }
  }
  const post = (path: string, body: object = {}) =>
    businessRequest(`${base}/integration-activity${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  async function moreHistory() {
    const page = await businessRequest<HistoryPage>(
      `${base}/integration-activity/history?${filters}&cursor=${encodeURIComponent(history.nextCursor!)}`,
    );
    setHistory((previous) => ({
      items: [...previous.items, ...page.items],
      nextCursor: page.nextCursor,
    }));
  }
  async function moreAudit() {
    const page = await businessRequest<{
      items: IntegrationAuditItem[];
      nextCursor: string | null;
    }>(
      `${base}/integration-activity/audit?security=${security}&cursor=${encodeURIComponent(auditCursor!)}`,
    );
    setAudits((previous) => [...previous, ...page.items]);
    setAuditCursor(page.nextCursor);
  }
  return (
    <section aria-label="Integration activity" className="form-stack integration-lifecycle">
      <h3>Integration activity</h3>
      <nav aria-label="Integration activity views">
        {(['connections', 'history', 'audit'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
              setError('');
            }}
          >
            {v === 'connections'
              ? 'Connection health'
              : v === 'history'
                ? 'Action history'
                : 'Audit activity'}
          </button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {view === 'connections' && (
        <>
          <p>
            Connections and actions are private to you. Simulation and live availability are
            reported by the server.
          </p>
          {health.length === 0 && <p>No connection health records.</p>}
          {health.map((h) => (
            <article key={h.connectionId}>
              <h4>
                {connections.find((c) => c.id === h.connectionId)?.providerAccount ??
                  h.connectionId}
              </h4>
              <p>
                Connection: {h.availability}. Real execution: {h.realExecution}. Synchronization:{' '}
                {h.synchronization}.
              </p>
              {h.scopes.map((s) => (
                <div key={s.id}>
                  <p>
                    {s.simulation ? 'Synthetic' : 'Real provider'} {s.resourceType}: {s.resourceId}.
                    Status: {s.status}. Last successful sync: {s.lastSuccessAt ?? 'Never'}. Records:{' '}
                    {s.recordCount}. Pending events: {s.pendingEvents}.
                  </p>
                  {s.errorCode && <p>Sync error: {s.errorCode}</p>}
                  {s.canSynchronize && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            post(`/sync-scopes/${s.id}/request`, {
                              resynchronize: ['INVALIDATED', 'FAILED'].includes(s.status),
                            }),
                          )
                        }
                      >
                        {['INVALIDATED', 'FAILED'].includes(s.status)
                          ? 'Authorize bounded resynchronization'
                          : 'Request bounded sync'}
                      </button>
                      {['QUEUED', 'RETRY_SCHEDULED'].includes(s.status) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void act(() => post(`/sync-scopes/${s.id}/process`))}
                        >
                          Process next sync page
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
            </article>
          ))}
          <label>
            Synchronization connection
            <select
              value={connectionId}
              onChange={(e) => {
                setConnectionId(e.target.value);
                setResources([]);
                setResource('');
              }}
            >
              <option value="">Choose a connected provider</option>
              {connections
                .filter(
                  (c) =>
                    c.status === 'CONNECTED' &&
                    ['github', 'google-calendar', 'slack'].includes(c.connectorId),
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.connectorId}: {c.providerAccount}
                  </option>
                ))}
            </select>
          </label>
          {connectionId && (
            <>
              <label>
                Authorized sync resource
                <select value={resource} onChange={(e) => setResource(e.target.value)}>
                  <option value="">Select an explicit resource</option>
                  {resources.map((r) => (
                    <option key={r.id} value={String(r.id)}>
                      {r.name} ({r.id})
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy || !resource}
                onClick={() =>
                  void act(() => post('/sync-scopes', { connectionId, resourceId: resource }))
                }
              >
                Authorize selected sync scope
              </button>
              <p>
                This authorizes only the selected metadata scope. It does not import documents, post
                messages or activate media.
              </p>
            </>
          )}
        </>
      )}
      {view === 'history' && (
        <>
          <label>
            History connector
            <select value={connector} onChange={(e) => setConnector(e.target.value)}>
              <option value="">All your connectors</option>
              {[...new Set(connections.map((c) => c.connectorId))].map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <label>
            Execution status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any execution status</option>
              {[
                'QUEUED',
                'RUNNING',
                'SUCCEEDED',
                'FAILED',
                'CANCELLED',
                'RETRY_SCHEDULED',
                'RECONCILIATION_REQUIRED',
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            From date (UTC)
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To date (UTC)
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          {history.items.length === 0 && <p>No matching actions.</p>}
          <ul>
            {history.items.map((item) => (
              <li key={item.proposalId}>
                <strong>{item.title}</strong>
                <p>
                  {item.connectorId} · {item.origin} · {item.createdAt}
                </p>
                <p>
                  Approval: {item.approvalStatus}. Execution: {item.executionStatus ?? 'Not queued'}
                  .
                </p>
                {item.errorCode && <p>Error: {item.errorCode}</p>}
                {item.executionStatus === 'RECONCILIATION_REQUIRED' && (
                  <p>
                    Delivery is uncertain. Reconciliation is required before considering another
                    operation.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(async () =>
                      setDetail(
                        await businessRequest<ActionHistoryDetail>(
                          `${base}/integration-activity/history/${item.proposalId}`,
                        ),
                      ),
                    )
                  }
                >
                  View action details
                </button>
              </li>
            ))}
          </ul>
          {history.nextCursor && (
            <button type="button" disabled={busy} onClick={() => void act(moreHistory, false)}>
              Load more actions
            </button>
          )}
          {detail && (
            <article aria-label="Selected action details">
              <h4>{detail.item.title}</h4>
              <p>
                Proposal: {detail.item.proposalId}. Completed:{' '}
                {detail.item.completedAt ?? 'Not completed'}.
              </p>
              {detail.item.result && (
                <p>
                  {detail.item.result.summary} Reference: {detail.item.result.resourceId}
                </p>
              )}
              {detail.envelope ? (
                <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {JSON.stringify(detail.envelope.payload, null, 2)}
                </pre>
              ) : (
                <p>
                  Current source authorization is unavailable; content and result references are
                  redacted.
                </p>
              )}
            </article>
          )}
        </>
      )}
      {view === 'audit' && (
        <>
          <label>
            <input
              type="checkbox"
              checked={security}
              onChange={(e) => {
                setSecurity(e.target.checked);
                setAudits([]);
                setError('');
              }}
            />
            Privileged security details (owner/admin)
          </label>
          <p>
            Audit metadata excludes action bodies, recipients, provider secrets and raw event
            payloads.
          </p>
          {audits.length === 0 && <p>No authorized audit records.</p>}
          <ul>
            {audits.map((a) => (
              <li key={a.id}>
                {a.occurredAt} · {a.action}
                {a.targetId ? ` · ${a.targetId}` : ''}
              </li>
            ))}
          </ul>
          {auditCursor && (
            <button type="button" disabled={busy} onClick={() => void act(moreAudit, false)}>
              Load more audit records
            </button>
          )}
        </>
      )}
    </section>
  );
}
