'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { businessRequest } from '../lib/account-api';
import type {
  ActionExecutionView as Execution,
  ProposalView,
} from '@vaartiva/contracts/connectors';
export function ActionExecutionHistory({
  workspaceId,
  proposalId,
  proposals = [],
}: {
  workspaceId: string;
  proposalId?: string;
  proposals?: ProposalView[];
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/action-executions`;
  const [rows, setRows] = useState<Execution[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const load = useCallback(
    async (signal?: AbortSignal) => {
      const current = ++generation.current;
      const result = await businessRequest<{ executions: Execution[] }>(base, { signal });
      if (signal?.aborted || current !== generation.current) return;
      setRows(result.executions);
      setLoading(false);
    },
    [base],
  );
  useEffect(() => {
    const c = new AbortController();
    const refresh = () =>
      load(c.signal).catch((e) => {
        if (!c.signal.aborted) {
          setRows([]);
          setError(e instanceof Error ? e.message : 'Execution history is unavailable.');
          setLoading(false);
        }
      });
    void refresh();
    const t = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 5000);
    return () => {
      c.abort();
      clearInterval(t);
    };
  }, [load]);
  async function command(id: string, operation: string) {
    setBusy(true);
    setError('');
    try {
      await businessRequest(`${base}/${id}/${operation}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The action status changed.');
      await load().catch(() => setRows([]));
    } finally {
      setBusy(false);
    }
  }
  const visible = rows.filter((r) => !proposalId || r.proposalId === proposalId);
  return (
    <section aria-label="Action execution history" aria-busy={busy || loading}>
      <h3>Action execution history</h3>
      <p>
        Queued and approved actions are pending work. A confirmed result is required for success.
        Cancellation cannot undo a provider request already accepted.
      </p>
      {loading && <p role="status">Loading execution history…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !visible.length && <p>No executions queued.</p>}
      {visible.map((r) => {
        const proposal = proposals.find((p) => p.id === r.proposalId);
        return (
          <article key={r.id}>
            {proposal && (
              <>
                <h4>
                  {proposal.envelope.connectorId} · {proposal.envelope.capabilityId}
                </h4>
                <p>
                  {proposal.envelope.providerAccount} · Proposal {proposal.status.toLowerCase()}
                </p>
              </>
            )}
            <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString()}</time>
            {r.errorCode && <p className="form-error">Execution issue · {r.errorCode}</p>}
            <p>
              Status: {r.status}. Attempts: {r.attempts}.{' '}
              {r.simulation
                ? 'Synthetic provider simulation.'
                : 'Internal or operator-enabled provider action.'}
            </p>
            {r.result && (
              <>
                <p>{r.result.summary}</p>
                <p>Verified resource: {r.result.resourceId}</p>
                {r.result.url && (
                  <a href={r.result.url} target="_blank" rel="noopener noreferrer">
                    View verified resource
                  </a>
                )}
              </>
            )}
            {r.reconciliationRequired && (
              <p>
                The request may have succeeded. Reconciliation checks the prior operation; it does
                not issue another create request.
              </p>
            )}
            {['QUEUED', 'RETRY_SCHEDULED'].includes(r.status) && (
              <button type="button" disabled={busy} onClick={() => void command(r.id, 'process')}>
                Run approved action
              </button>
            )}
            {r.reconciliationRequired && r.attempts < 3 && (
              <button type="button" disabled={busy} onClick={() => void command(r.id, 'reconcile')}>
                Check provider outcome
              </button>
            )}
            {r.reconciliationRequired && r.attempts >= 3 && (
              <p>
                Attempt budget exhausted. Separately authorized provider inspection is required;
                this action will not create another resource.
              </p>
            )}
            {['QUEUED', 'RUNNING', 'RETRY_SCHEDULED'].includes(r.status) && (
              <button type="button" disabled={busy} onClick={() => void command(r.id, 'cancel')}>
                Cancel execution
              </button>
            )}
          </article>
        );
      })}
    </section>
  );
}
