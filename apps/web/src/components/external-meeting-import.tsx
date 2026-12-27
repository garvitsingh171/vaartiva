'use client';
import { ProviderMark } from './provider-connections';
import { useEffect, useState, useRef } from 'react';
import type { ConnectionView, ProposalView } from '@vaartiva/contracts/connectors';
import type {
  ExternalMeetingRef,
  ExternalArtifactRef,
  ExternalCapabilityStatus,
  ProviderGate,
} from '@vaartiva/contracts/integration-lifecycle';
import { businessRequest } from '../lib/account-api';
import { ActionApproval } from './integration-management';
import { ActionExecutionHistory } from './action-execution-history';
import { DriveImportStatus } from './drive-import-status';
export function ExternalMeetingImport({
  workspaceId,
  connections,
}: {
  workspaceId: string;
  connections: ConnectionView[];
}) {
  const base = `/api/business/workspaces/${encodeURIComponent(workspaceId)}`;
  const [capabilities, setCapabilities] = useState<ExternalCapabilityStatus[]>([]),
    [gate, setGate] = useState<ProviderGate | null>(null),
    [connection, setConnection] = useState(''),
    [space, setSpace] = useState(''),
    [resolvedSpace, setResolvedSpace] = useState(''),
    [occurrence, setOccurrence] = useState(''),
    [artifact, setArtifact] = useState(''),
    [scope, setScope] = useState('');
  const [meetings, setMeetings] = useState<ExternalMeetingRef[]>([]),
    [artifacts, setArtifacts] = useState<ExternalArtifactRef[]>([]),
    [next, setNext] = useState<string | null>(null),
    [scopes, setScopes] = useState<{ id: string }[]>([]),
    [proposal, setProposal] = useState<ProposalView | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const request = useRef<string | null>(null),
    epoch = useRef(0);
  useEffect(() => {
    const c = new AbortController();
    void businessRequest<{ adapters: ExternalCapabilityStatus[]; zoomGate: ProviderGate }>(
      `${base}/integration-activity/external-capabilities`,
      { signal: c.signal },
    )
      .then((v) => {
        if (!c.signal.aborted) {
          setCapabilities(v.adapters);
          setGate(v.zoomGate);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setError(e instanceof Error ? e.message : 'External capability status unavailable.');
      });
    return () => c.abort();
  }, [base]);
  useEffect(() => {
    const c = new AbortController();
    void businessRequest<{
      scopes: { id: string; visibility: string; permissions: { canWrite: boolean } }[];
    }>(`${base}/knowledge/scopes`, { signal: c.signal })
      .then((v) => {
        if (!c.signal.aborted)
          setScopes(v.scopes.filter((s) => s.visibility === 'PRIVATE' && s.permissions.canWrite));
      })
      .catch(() => {});
    return () => c.abort();
  }, [base]);
  const selected = connections.find((c) => c.id === connection),
    chosen = artifacts.find((a) => a.id === artifact);
  function reset() {
    epoch.current++;
    request.current = null;
    setOccurrence('');
    setArtifact('');
    setMeetings([]);
    setArtifacts([]);
    setNext(null);
    setProposal(null);
  }
  async function act(fn: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'External meeting operation unavailable.');
    } finally {
      setBusy(false);
    }
  }
  async function discover(more = false) {
    const generation = epoch.current,
      url = new URL(
        `${location.origin}${base}/integration-activity/external-meetings/${encodeURIComponent(connection)}`,
      );
    url.searchParams.set('spaceId', resolvedSpace || space);
    if (occurrence) url.searchParams.set('occurrenceId', occurrence);
    if (more && next) url.searchParams.set('pageToken', next);
    if (occurrence) {
      const v = await businessRequest<{ items: ExternalArtifactRef[]; nextPage: string | null }>(
        url.pathname + url.search,
      );
      if (generation !== epoch.current) return;
      setArtifacts((previous) => (more ? [...previous, ...v.items] : v.items));
      setNext(v.nextPage);
    } else {
      const v = await businessRequest<{ items: ExternalMeetingRef[]; nextPage: string | null }>(
        url.pathname + url.search,
      );
      if (generation !== epoch.current) return;
      setMeetings((previous) => (more ? [...previous, ...v.items] : v.items));
      setResolvedSpace(v.items[0]?.spaceId || space);
      setNext(v.nextPage);
    }
  }
  async function propose() {
    if (!request.current) request.current = crypto.randomUUID();
    const v = await businessRequest<ProposalView>(`${base}/integration-activity/external-imports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        connectionId: connection,
        requestId: request.current,
        spaceId: resolvedSpace,
        occurrenceId: occurrence,
        artifactId: artifact,
        scopeId: scope,
      }),
    });
    setProposal(v);
  }
  return (
    <section className="form-stack integration-lifecycle" aria-label="External meeting artifacts">
      <h3>External meeting artifacts</h3>
      <p>
        Meet metadata access is separate from Google sign-in, Calendar and Drive. Real transcript
        and recording processing requires independently approved consent, purpose and retention
        policies.
      </p>
      {capabilities.map((c) => (
        <p key={c.adapterId}>
          {c.adapterId}: discovery {c.discovery}; artifact import {c.artifactImport}; live media{' '}
          {c.liveMedia}.
        </p>
      ))}
      {gate && (
        <p>
          <ProviderMark id="zoom-rtms" /> Zoom RTMS: {gate.status}. No real media connection is
          implemented. Required: {gate.missing.join(', ')}.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <label>
        Google Meet connection
        <select
          value={connection}
          disabled={busy}
          onChange={(e) => {
            reset();
            setConnection(e.target.value);
            setResolvedSpace('');
          }}
        >
          <option value="">Select a separate Meet connection</option>
          {connections
            .filter((c) => c.connectorId === 'google-meet' && c.status === 'CONNECTED')
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.providerAccount} ({c.simulation ? 'Synthetic' : 'Real metadata only'})
              </option>
            ))}
        </select>
      </label>
      {selected && (
        <>
          <label>
            Explicit Meet space resource
            <input
              value={space}
              placeholder="spaces/provider-space-id"
              disabled={busy}
              onChange={(e) => {
                reset();
                setResolvedSpace('');
                setSpace(e.target.value);
              }}
            />
          </label>
          <button
            type="button"
            disabled={busy || !space}
            onClick={() => void act(() => discover())}
          >
            Discover completed meetings
          </button>
          <label>
            External meeting occurrence
            <select
              value={occurrence}
              disabled={busy}
              onChange={(e) => {
                epoch.current++;
                request.current = null;
                setOccurrence(e.target.value);
                setArtifact('');
                setArtifacts([]);
                setNext(null);
                setProposal(null);
              }}
            >
              <option value="">Select a completed occurrence</option>
              {meetings.map((m) => (
                <option key={m.occurrenceId} value={m.occurrenceId}>
                  {m.title} · {m.endTime}
                </option>
              ))}
            </select>
          </label>
          {occurrence && (
            <button type="button" disabled={busy} onClick={() => void act(() => discover())}>
              Discover selected meeting artifacts
            </button>
          )}
          {artifacts.length > 0 && (
            <label>
              External artifact
              <select
                aria-label="External artifact"
                value={artifact}
                disabled={busy}
                onChange={(e) => {
                  request.current = null;
                  setArtifact(e.target.value);
                  setProposal(null);
                }}
              >
                <option value="">Select one artifact</option>
                {artifacts.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    disabled={a.state !== 'AVAILABLE' || a.importEligibility === 'UNSUPPORTED'}
                  >
                    {a.kind}: {a.id} ({a.state}; {a.importEligibility})
                  </option>
                ))}
              </select>
            </label>
          )}
          {next && (
            <button type="button" disabled={busy} onClick={() => void act(() => discover(true))}>
              Load more external resources
            </button>
          )}
          <label>
            External artifact private scope
            <select
              value={scope}
              disabled={busy}
              onChange={(e) => {
                request.current = null;
                setScope(e.target.value);
                setProposal(null);
              }}
            >
              <option value="">Select owner-private storage</option>
              {scopes.map((s) => (
                <option key={s.id} value={s.id}>
                  Private scope {s.id}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const v = await businessRequest<{ id: string }>(`${base}/knowledge/scopes`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ visibility: 'PRIVATE' }),
                });
                setScopes((previous) => [...previous, v]);
                setScope(v.id);
              })
            }
          >
            Create private artifact scope
          </button>
          <p>
            {selected.simulation
              ? 'Synthetic fixtures only. Import approval does not claim real participant consent.'
              : 'Real imports are blocked pending consent-purpose and retention approvals.'}{' '}
            Recordings are unsupported. Imported text is quarantined until existing scanning and
            extraction succeed.
          </p>
          <button
            type="button"
            disabled={
              busy ||
              !selected.simulation ||
              !chosen ||
              chosen.importEligibility !== 'SYNTHETIC_ONLY' ||
              !scope
            }
            onClick={() => void act(propose)}
          >
            Review synthetic artifact import
          </button>
        </>
      )}
      {proposal && (
        <>
          <ActionApproval
            proposal={proposal}
            supported={Boolean(selected?.simulation)}
            busy={busy}
            decide={(decision) =>
              void act(async () => {
                await businessRequest(`${base}/action-proposals/${proposal.id}/decision`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ decision, digest: proposal.digest }),
                });
                const current = await businessRequest<{ proposals: ProposalView[] }>(
                  `${base}/action-proposals`,
                );
                setProposal(current.proposals.find((p) => p.id === proposal.id) ?? null);
              })
            }
          />
          <ActionExecutionHistory workspaceId={workspaceId} proposalId={proposal.id} />
          <DriveImportStatus workspaceId={workspaceId} proposalId={proposal.id} />
        </>
      )}
    </section>
  );
}
