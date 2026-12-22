'use client';
import { useEffect, useState, useRef } from 'react';
import type {
  ConnectionView,
  ConnectorDefinition,
  ProposalView,
} from '@vaartiva/contracts/connectors';
import { businessRequest } from '../lib/account-api';
import { ActionApproval } from './integration-management';

/** Explicit human selection turns a validated advisory candidate into a proposal.
 * No credential, approval policy, agent version or action payload is browser authority. */
export function AgentActionProposal({
  workspaceId,
  executionId,
  candidateIndex,
}: {
  workspaceId: string;
  executionId: string;
  candidateIndex: number;
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [connections, setConnections] = useState<ConnectionView[]>([]),
    [selected, setSelected] = useState('');
  const [proposal, setProposal] = useState<ProposalView | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const requestId = useRef<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    businessRequest<{ connectors: ConnectorDefinition[]; connections: ConnectionView[] }>(
      `${base}/integrations`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        const enabled = result.connectors.filter((c) => c.enabled).map((c) => c.id);
        const available = result.connections.filter(
          (c) =>
            c.status === 'CONNECTED' &&
            enabled.includes(c.connectorId) &&
            c.scopes.includes('notes:draft'),
        );
        setConnections(available);
        setSelected(available[0]?.id ?? '');
      })
      .catch(() => {
        if (!controller.signal.aborted) setConnections([]);
      });
    return () => controller.abort();
  }, [base]);
  useEffect(() => {
    if (!proposal) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (document.hidden) return;
      businessRequest<{ proposals: ProposalView[] }>(`${base}/action-proposals`, {
        signal: controller.signal,
      })
        .then((result) => {
          if (controller.signal.aborted) return;
          const row = result.proposals.find((p) => p.id === proposal.id);
          if (row) setProposal(row);
          else {
            setProposal(null);
            setError('This proposal is no longer accessible.');
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setProposal(null);
            setError('Refresh integration settings before reviewing.');
          }
        });
    }, 10000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [base, proposal]);
  async function post<T>(path: string, body: object) {
    return businessRequest<T>(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function propose() {
    setBusy(true);
    setError('');
    requestId.current ??= crypto.randomUUID();
    try {
      setProposal(
        await post<ProposalView>('/action-proposals', {
          connectionId: selected,
          executionId,
          candidateIndex,
          requestId: requestId.current,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the proposal.');
    } finally {
      setBusy(false);
    }
  }
  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (!proposal) return;
    setBusy(true);
    setError('');
    try {
      await post(`/action-proposals/${proposal.id}/decision`, {
        decision,
        digest: proposal.digest,
      });
      const result = await businessRequest<{ proposals: ProposalView[] }>(
        `${base}/action-proposals`,
      );
      setProposal(result.proposals.find((p) => p.id === proposal.id) ?? null);
    } catch (e) {
      setProposal(null);
      setError(
        e instanceof Error ? e.message : 'The proposal changed. Refresh integration settings.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (!connections.length && !error) return null;
  return (
    <section aria-label="Propose connector action" aria-busy={busy}>
      <h2>Review an action proposal</h2>
      <p>
        Propose a synthetic note from this advisory candidate. Approval records a decision; no
        external action executes.
      </p>
      {error && <p role="alert">{error}</p>}
      {!proposal && (
        <>
          <label>
            Private connection
            <select
              value={selected}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                requestId.current = null;
              }}
            >
              {connections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.providerAccount}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy || !selected} onClick={() => void propose()}>
            Review proposed synthetic note
          </button>
        </>
      )}
      {proposal && (
        <ActionApproval
          supported
          proposal={proposal}
          busy={busy}
          decide={(decision) => void decide(decision)}
        />
      )}
    </section>
  );
}
