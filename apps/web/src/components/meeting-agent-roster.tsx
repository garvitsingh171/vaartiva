'use client';
import { useEffect, useRef, useState } from 'react';
import {
  publicAgentDefinitions,
  validMeetingAgentRoster,
  type MeetingAgentRoster,
} from '@vaartiva/contracts/meeting-agents';
import { validFacilitatorSnapshot } from '@vaartiva/contracts/facilitator';
import { businessRequest } from '../lib/account-api';
export function MeetingAgentRosterPanel({
  meetingId,
  occurrenceId,
}: {
  meetingId: string;
  occurrenceId?: string;
}) {
  const [state, setState] = useState<MeetingAgentRoster | null>(null),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const base = `/api/business/meetings/${meetingId}/agents`;
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const value = await businessRequest<unknown>(
          `${base}?${new URLSearchParams(occurrenceId ? { occurrenceId } : {})}`,
          { signal: abort.signal },
        );
        if (
          !validMeetingAgentRoster(value) ||
          value.meetingId !== meetingId ||
          value.occurrenceId !== (occurrenceId ?? null)
        )
          throw Error('Invalid agent roster');
        if (!abort.signal.aborted) {
          setState(value);
          setError('');
        }
      } catch {
        if (!abort.signal.aborted) {
          setState(null);
          setError('AI roster unavailable. Retry to verify access.');
        }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void sync(), 5000);
      }
    }
    void sync();
    const refresh = () => {
      setState(null);
      setRetry((v) => v + 1);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('offline', refresh);
    };
  }, [base, meetingId, occurrenceId, retry]);
  async function command(path: string, method: string, body: object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await businessRequest(base + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setRetry((v) => v + 1);
    } catch {
      setError('AI participation change was not confirmed. Refresh and retry.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function register(definitionId: string) {
    return command('', 'POST', {
      definitionId,
      version: '1.0.0',
      visibility: 'PUBLIC',
      occurrenceId,
    });
  }
  async function speak(instanceId: string, definitionId: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const snapshot = await businessRequest<unknown>(
        `/api/business/meetings/${meetingId}/facilitator?${new URLSearchParams(occurrenceId ? { occurrenceId } : {})}`,
      );
      if (
        !validFacilitatorSnapshot(snapshot) ||
        snapshot.meetingId !== meetingId ||
        snapshot.occurrenceId !== (occurrenceId ?? null)
      )
        throw Error('Invalid snapshot');
      const suggestion = snapshot.suggestions.find(
        (s) => s.category === publicAgentDefinitions[definitionId]?.category,
      );
      if (!suggestion) throw Error('No current eligible reminder is available for this agent.');
      const status = await businessRequest<{
        session: { sessionId: string; occurrenceId: string | null } | null;
      }>(`/api/business/meetings/${meetingId}/assistant`);
      if (!status.session || status.session.occurrenceId !== (occurrenceId ?? null))
        throw Error('Assistant session unavailable.');
      await businessRequest(`${base}/instances/${instanceId}/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: status.session.sessionId,
          suggestionId: suggestion.id,
          requestId: crypto.randomUUID(),
        }),
      });
      setRetry((v) => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Spoken reminder was not confirmed.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section aria-label="Meeting AI agents" className="mt-3 space-y-2">
      <h4>Meeting AI agents</h4>
      <p className="text-sm">
        AI agents use Vaartiva’s shared public voice. Private specialists and background work are
        excluded from this roster.
      </p>
      {!state && !error && <p role="status">Loading AI roster…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={() => setRetry((v) => v + 1)}>
            Retry AI roster
          </button>
        </p>
      )}
      {state && !state.enabled && (
        <p role="status">Multi-agent execution is off. Synthetic local mode is required.</p>
      )}
      <ul>
        {state?.agents.map((a) => (
          <li key={a.id}>
            <strong>{a.name} · AI</strong> · {a.status.toLowerCase()} · shared voice
            {state.canManage && (
              <button
                type="button"
                className="text-button"
                disabled={busy || (!state.enabled && a.status === 'STOPPED')}
                onClick={() =>
                  void command(`/instances/${a.id}`, 'PUT', {
                    occurrenceId,
                    expectedRevision: a.revision,
                    enabled: a.status === 'STOPPED',
                  })
                }
              >
                {a.status === 'STOPPED' ? 'Enable' : 'Stop'} {a.name}
              </button>
            )}
            {state.canManage && state.enabled && a.status === 'AVAILABLE' && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void speak(a.id, a.definitionId)}
              >
                Request eligible spoken reminder from {a.name}
              </button>
            )}
          </li>
        ))}
      </ul>
      {state?.canManage && !state.agents.some((a) => a.definitionId === 'agenda-facilitator') && (
        <button
          type="button"
          className="text-button"
          disabled={busy || !state.enabled}
          onClick={() => void register('agenda-facilitator')}
        >
          Add Agenda facilitator
        </button>
      )}
      {state?.canManage && !state.agents.some((a) => a.definitionId === 'decision-facilitator') && (
        <button
          type="button"
          className="text-button"
          disabled={busy || !state.enabled}
          onClick={() => void register('decision-facilitator')}
        >
          Add Decision facilitator
        </button>
      )}
      {state?.agents.length === 0 && <p>No public AI agents registered.</p>}
    </section>
  );
}
