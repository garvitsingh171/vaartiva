'use client';
import { ActionExecutionHistory } from './action-execution-history';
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
  const [resources, setResources] = useState<
      { id: string | number; name?: string; fullName?: string; timezone?: string }[]
    >([]),
    [destination, setDestination] = useState('');
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [start, setStart] = useState(''),
    [end, setEnd] = useState(''),
    [zone, setZone] = useState(''),
    [attendees, setAttendees] = useState(''),
    [updates, setUpdates] = useState(''),
    [location, setLocation] = useState('');
  const [priority, setPriority] = useState('MEDIUM'),
    [dueAt, setDueAt] = useState(''),
    [assignee, setAssignee] = useState('');
  const current = connections.find((c) => c.id === selected);
  useEffect(() => {
    const c = new AbortController();
    if (current && ['github', 'google-calendar'].includes(current.connectorId))
      businessRequest<{
        items: { id: string | number; name?: string; fullName?: string; timezone?: string }[];
        nextPage: string | null;
      }>(`${base}/integrations/${current.id}/resources`, { signal: c.signal })
        .then((result) => {
          if (!c.signal.aborted) {
            setResources(result.items);
            setNextPage(result.nextPage);
            setDestination('');
          }
        })
        .catch((e) => {
          if (!c.signal.aborted) {
            setResources([]);
            setError(e instanceof Error ? e.message : 'Cannot discover resources.');
          }
        });
    return () => c.abort();
  }, [base, current]);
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
            (c.scopes.includes('notes:draft') ||
              ['vaartiva-tasks', 'github', 'google-calendar'].includes(c.connectorId)),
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
  useEffect(() => {
    if (current?.connectorId !== 'vaartiva-tasks') return;
    const c = new AbortController();
    businessRequest<{ members: { id: string; name: string }[] }>(`${base}/tasks`, {
      signal: c.signal,
    })
      .then((result) => {
        if (!c.signal.aborted) setMembers(result.members);
      })
      .catch(() => {
        if (!c.signal.aborted) setMembers([]);
      });
    return () => c.abort();
  }, [base, current]);
  async function moreDestinations() {
    if (!current || !nextPage) return;
    setBusy(true);
    setError('');
    try {
      const key = current.connectorId === 'github' ? 'page' : 'pageToken';
      const result = await businessRequest<{ items: typeof resources; nextPage: string | null }>(
        `${base}/integrations/${current.id}/resources?${key}=${encodeURIComponent(nextPage)}`,
      );
      setResources((previous) => [
        ...previous,
        ...result.items.filter((item) => !previous.some((old) => old.id === item.id)),
      ]);
      setNextPage(result.nextPage);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Destinations unavailable.');
    } finally {
      setBusy(false);
    }
  }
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
      if (current?.connectorId === 'synthetic-notes')
        setProposal(
          await post<ProposalView>('/action-proposals', {
            connectionId: selected,
            executionId,
            candidateIndex,
            requestId: requestId.current,
          }),
        );
      else {
        const capabilityId =
          current?.connectorId === 'vaartiva-tasks'
            ? 'tasks.create'
            : current?.connectorId === 'github'
              ? 'issues.create'
              : 'events.create';
        const parameters =
          capabilityId === 'tasks.create'
            ? {
                priority,
                dueAt: dueAt || null,
                assigneeMembershipId: assignee || null,
                meetingId: null,
                occurrenceId: null,
              }
            : capabilityId === 'issues.create'
              ? { repositoryId: Number(destination) }
              : {
                  calendarId: destination,
                  start,
                  end,
                  timezone: zone,
                  attendees: attendees ? attendees.split(',').map((e) => e.trim()) : [],
                  location,
                  sendUpdates: updates,
                };
        setProposal(
          await post<ProposalView>('/action-proposals/from-candidate', {
            connectionId: selected,
            executionId,
            candidateIndex,
            requestId: requestId.current,
            capabilityId,
            parameters,
          }),
        );
      }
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
        Choose an exact action and destination for this advisory candidate. Approval may queue an
        authorized action; confirmed execution is shown separately.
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
          {current?.connectorId === 'vaartiva-tasks' && (
            <div>
              <p>
                Destination: workspace task board. Assignees and due dates are explicit choices;
                leave them empty for no assignment or deadline.
              </p>
              <label>
                Priority
                <select
                  value={priority}
                  onChange={(e) => {
                    setPriority(e.target.value);
                    requestId.current = null;
                  }}
                >
                  {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Due timestamp with timezone (optional)
                <input
                  value={dueAt}
                  onChange={(e) => {
                    setDueAt(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                Assignee (optional)
                <select
                  value={assignee}
                  onChange={(e) => {
                    setAssignee(e.target.value);
                    requestId.current = null;
                  }}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {['github', 'google-calendar'].includes(current?.connectorId ?? '') && (
            <label>
              Explicit destination
              <select
                value={destination}
                onChange={(e) => {
                  setDestination(e.target.value);
                  requestId.current = null;
                }}
              >
                <option value="">Select a permitted destination</option>
                {resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fullName ?? r.name ?? r.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {nextPage && ['github', 'google-calendar'].includes(current?.connectorId ?? '') && (
            <button type="button" disabled={busy} onClick={() => void moreDestinations()}>
              Load more permitted destinations
            </button>
          )}
          {current?.connectorId === 'google-calendar' && (
            <div>
              <label>
                Start timestamp with UTC offset
                <input
                  value={start}
                  placeholder="2027-04-06T09:00:00+05:30"
                  onChange={(e) => {
                    setStart(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                End timestamp with UTC offset
                <input
                  value={end}
                  onChange={(e) => {
                    setEnd(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                IANA timezone
                <input
                  value={zone}
                  placeholder="Asia/Kolkata"
                  onChange={(e) => {
                    setZone(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                Attendee emails, comma separated (optional)
                <input
                  value={attendees}
                  onChange={(e) => {
                    setAttendees(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                Location (optional)
                <input
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    requestId.current = null;
                  }}
                />
              </label>
              <label>
                Invitation notification choice
                <select
                  value={updates}
                  onChange={(e) => {
                    setUpdates(e.target.value);
                    requestId.current = null;
                  }}
                >
                  <option value="">Choose notifications</option>
                  <option value="all">All attendees</option>
                  <option value="externalOnly">Non-Google attendees</option>
                  <option value="none">No requested invitation notifications</option>
                </select>
              </label>
              <p>
                Availability is not checked. Provider system emails may still occur, and delivery is
                not verified. Recurrence and conference creation are unsupported.
              </p>
            </div>
          )}
          <button type="button" disabled={busy || !selected} onClick={() => void propose()}>
            {current?.connectorId === 'synthetic-notes'
              ? 'Review proposed synthetic note'
              : 'Review exact action proposal'}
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
      {proposal?.status === 'APPROVED' && proposal.envelope.connectorId !== 'synthetic-notes' && (
        <ActionExecutionHistory workspaceId={workspaceId} proposalId={proposal.id} />
      )}
    </section>
  );
}
