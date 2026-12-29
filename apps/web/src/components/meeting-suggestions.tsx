'use client';
import { useEffect, useRef, useState } from 'react';
import {
  validFacilitatorSnapshot,
  type FacilitatorSnapshot,
} from '@vaartiva/contracts/facilitator';
import { playCue } from '../lib/sounds';
import { businessRequest } from '../lib/account-api';
import { subscribeArtifactEvents } from '../lib/artifact-events';
import { meetingAgendaEventsUrl } from '../lib/meeting-api';

/** Informational current-state reminders. Dismissal never mutates a meeting. */
export function MeetingSuggestions({
  meetingId,
  occurrenceId,
}: {
  meetingId: string;
  occurrenceId?: string;
}) {
  const [snapshot, setSnapshot] = useState<FacilitatorSnapshot | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [retry, setRetry] = useState(0);
  const previous = useRef<Set<string> | null>(null);
  const recipient = useRef<string | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>, eventTimer: ReturnType<typeof setTimeout>;
    let running = false,
      dirty = false;
    let epoch = 0;
    async function sync() {
      if (abort.signal.aborted) return;
      if (running) {
        dirty = true;
        return;
      }
      running = true;
      const admittedEpoch = epoch;
      try {
        const query = new URLSearchParams(occurrenceId ? { occurrenceId } : {});
        const result = await businessRequest<unknown>(
          `/api/business/meetings/${meetingId}/facilitator?${query}`,
          { signal: abort.signal },
        );
        if (
          !validFacilitatorSnapshot(result) ||
          result.meetingId !== meetingId ||
          result.occurrenceId !== (occurrenceId ?? null)
        )
          throw new Error('Invalid reminder snapshot');
        if (!abort.signal.aborted && admittedEpoch === epoch) {
          if (recipient.current !== result.recipientId) {
            previous.current = null;
            recipient.current = result.recipientId;
          }
          const now = Date.now();
          const suggestions = result.suggestions.filter((s) => Date.parse(s.expiresAt) > now);
          const arrival = suggestions.find((s) => !previous.current?.has(s.id));
          if (result.enabled && previous.current && arrival) void playCue('reminder', arrival.id);
          previous.current = new Set(suggestions.map((s) => s.id));
          setSnapshot({ ...result, suggestions });
          setError('');
        }
      } catch {
        if (!abort.signal.aborted && admittedEpoch === epoch) {
          setSnapshot(null);
          setError('Reminders unavailable. Reconnect or retry to verify current access.');
        }
      } finally {
        running = false;
        if (!abort.signal.aborted) {
          clearTimeout(timer);
          timer = setTimeout(
            () => {
              dirty = false;
              void sync();
            },
            dirty ? 2000 : 5000,
          );
        }
      }
    }
    const refresh = () => {
      clearTimeout(eventTimer);
      eventTimer = setTimeout(() => void sync(), 2000);
    };
    const clear = () => {
      epoch++;
      dirty = true;
      setSnapshot(null);
      refresh();
    };
    void sync();
    const unsubscribe = subscribeArtifactEvents(
      meetingAgendaEventsUrl(meetingId, occurrenceId),
      refresh,
    );
    window.addEventListener('offline', clear);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', clear);
    return () => {
      abort.abort();
      clearTimeout(timer);
      clearTimeout(eventTimer);
      unsubscribe();
      window.removeEventListener('offline', clear);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', clear);
    };
  }, [meetingId, occurrenceId, retry]);
  async function respond(id: string, action: 'acknowledge' | 'dismiss') {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await businessRequest(`/api/business/meetings/${meetingId}/facilitator/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(occurrenceId ? { occurrenceId } : {}) }),
      });
      setSnapshot((previous) =>
        previous
          ? { ...previous, suggestions: previous.suggestions.filter((s) => s.id !== id) }
          : null,
      );
      setRetry((v) => v + 1);
    } catch (cause) {
      setSnapshot(null);
      setError(
        cause instanceof Error ? cause.message : 'Suggestion action was not confirmed. Retry.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const items = snapshot?.suggestions ?? [];
  return (
    <section className="room-suggestion-panel" aria-label="Meeting suggestions">
      <h3 className="font-semibold">Meeting reminders</h3>
      <p className="text-sm">
        Structured agenda and decision reminders. Review and dismissal are saved for you only.
      </p>
      <p className="text-sm">
        Synthetic facilitation controls are separate. Real microphone keyword listening is disabled.
      </p>
      {!snapshot && !error && <p role="status">Loading reminders…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry reminders
          </button>
        </p>
      )}
      {snapshot && !snapshot.enabled && (
        <p role="status">Reminders are disabled or this meeting scope is inactive.</p>
      )}
      {snapshot?.enabled && !items.length && <p role="status">No current reminders.</p>}
      <ul className="space-y-3">
        {items.map((s) => (
          <li key={s.id} className="rounded-lg border border-border p-3">
            <p className="text-sm">
              {s.source.kind === 'agenda' ? 'Agenda in progress' : 'Decision awaiting review'}
            </p>
            <h4>{s.title}</h4>
            <p>{s.recommendation}</p>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void respond(s.id, 'acknowledge')}
            >
              Mark {s.title.toLowerCase()} reviewed
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void respond(s.id, 'dismiss')}
            >
              Dismiss {s.title.toLowerCase()}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
