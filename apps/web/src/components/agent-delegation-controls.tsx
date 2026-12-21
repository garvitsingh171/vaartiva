'use client';
import { useEffect, useState, useRef } from 'react';
import { businessRequest } from '../lib/account-api';
type Grant = {
  id: string;
  agentInstanceId: string;
  capability: string;
  expiresAt: string;
  revokedAt: string | null;
};
const capabilities: Record<string, string> = {
  'knowledge-specialist': 'knowledge_retrieval',
  'decision-analyst': 'structured_analysis',
};
export function AgentDelegationControls({
  meetingId,
  occurrenceId,
  agentId,
  onSelect,
}: {
  meetingId: string;
  occurrenceId?: string;
  agentId: string;
  onSelect: (id: string | undefined) => void;
}) {
  const [grants, setGrants] = useState<Grant[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const lock = useRef(false);
  const base = `/api/business/meetings/${meetingId}/agents`;
  useEffect(() => {
    const abort = new AbortController();
    onSelect(undefined);
    businessRequest<{ grants: Grant[] }>(
      `${base}/delegations?${new URLSearchParams(occurrenceId ? { occurrenceId } : {})}`,
      { signal: abort.signal },
    )
      .then((v) => {
        if (!Array.isArray(v.grants) || v.grants.length > 30) throw Error('Invalid grants');
        if (!abort.signal.aborted) setGrants(v.grants);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setGrants([]);
          setError('Delegation history unavailable.');
        }
      });
    return () => {
      abort.abort();
      onSelect(undefined);
    };
  }, [base, occurrenceId, agentId, retry, onSelect]);
  async function change(id?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (id) {
        await businessRequest(`${base}/delegations/${id}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId }),
        });
        onSelect(undefined);
        setRetry((v) => v + 1);
      } else {
        const a = await businessRequest<{ id: string }>(base, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            definitionId: agentId,
            version: '1.0.0',
            visibility: 'PRIVATE',
            occurrenceId,
          }),
        });
        const d = await businessRequest<{ id: string }>(`${base}/delegations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            agentInstanceId: a.id,
            capability: capabilities[agentId],
            expiresAt: new Date(Date.now() + 15 * 60000).toISOString(),
            occurrenceId,
          }),
        });
        onSelect(d.id);
        setGrants((v) =>
          [
            {
              id: d.id,
              agentInstanceId: a.id,
              capability: capabilities[agentId]!,
              expiresAt: new Date(Date.now() + 15 * 60000).toISOString(),
              revokedAt: null,
            },
            ...v,
          ].slice(0, 30),
        );
      }
    } catch {
      setError('Delegation change was not confirmed. Check local availability and retry.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section aria-label="Read-only representative permission">
      <p>
        Explicit permission allows this pinned AI agent to produce private document-backed drafts
        for you for 15 minutes. It grants no unattended attendance, votes, approvals, commitments,
        external messages or subdelegation.
      </p>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="text-button" disabled={busy} onClick={() => void change()}>
        Grant and use read-only representative
      </button>
      <button type="button" className="text-button" onClick={() => onSelect(undefined)}>
        Use personal assistant without delegation
      </button>
      <ul>
        {grants.map((g) => (
          <li key={g.id}>
            {g.capability} · expires {new Date(g.expiresAt).toLocaleTimeString()}
            {!g.revokedAt && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void change(g.id)}
              >
                Revoke representative permission
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
