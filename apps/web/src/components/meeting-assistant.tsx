'use client';
import { useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest } from '../lib/account-api';
import { MeetingCaptions } from './meeting-captions';
import { AskVaartiva } from './ask-vaartiva';
import { PrivateAssistant } from './private-assistant';
import { FacilitationControls } from './facilitation-controls';

type Status = components['schemas']['AssistantStatus'];
export function MeetingAssistant({
  meetingId,
  names,
  onIdentity,
}: {
  meetingId: string;
  names: Readonly<Record<string, string>>;
  onIdentity: (identity: string | null) => void;
}) {
  const base = `/api/business/meetings/${meetingId}/assistant`;
  const [privateOpen, setPrivateOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const lock = useRef(false),
    pending = useRef<{ id: string; enabled: boolean } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const result = await businessRequest<Status>(base, { signal: abort.signal });
        if (!abort.signal.aborted) {
          setStatus(result);
          setError('');
          onIdentity(
            ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(result.session?.state ?? '')
              ? (result.session?.identity ?? null)
              : null,
          );
        }
      } catch {
        if (!abort.signal.aborted) {
          setStatus(null);
          onIdentity(null);
          setError('Meeting assistant state unavailable. Retry to verify access.');
        }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void sync(), 2000);
      }
    }
    void sync();
    const refresh = () => {
      abort.abort();
      clearTimeout(timer);
      setRetry((v) => v + 1);
    };
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [base, retry, onIdentity]);
  async function participation(enabled: boolean) {
    const s = status?.session;
    if (lock.current || !s) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const command =
      pending.current?.enabled === enabled && s.state !== 'UNAVAILABLE'
        ? pending.current
        : { id: crypto.randomUUID(), enabled };
    pending.current = command;
    try {
      await businessRequest(base, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s.sessionId, requestId: command.id, enabled }),
      });
      pending.current = null;
      setRetry((v) => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Assistant request failed. Retry.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const s = status?.session;
  return (
    <section className="mt-3 min-w-0" aria-label="Meeting AI and captions">
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry assistant state
          </button>
        </p>
      )}
      {!status && !error && <p role="status">Loading meeting assistant state…</p>}
      {status && !s && <p>No media session is available.</p>}
      {s && (
        <>
          <p className="text-sm" role="status">
            Vaartiva AI ·{' '}
            {['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
              ? s.state === 'SPEAKING'
                ? 'Speaking explicit response'
                : s.state === 'PROCESSING'
                  ? 'Processing explicit request'
                  : 'Connected'
              : s.state === 'REQUESTED' || s.state === 'DISPATCHING'
                ? 'Joining (connection not yet confirmed)'
                : s.state === 'UNAVAILABLE' || s.state === 'FAILED'
                  ? 'Unavailable'
                  : s.state === 'STOPPING'
                    ? 'Stopping · media removal pending'
                    : s.state === 'STOPPED'
                      ? 'Stopped'
                      : 'Not present'}
            . AI listening is off.
          </p>
          {s.providerId === 'mock-local' && (
            <p>Local test mode. Spoken replies use silent test audio.</p>
          )}
          {s.canManage && !s.ended && (
            <div className="mt-2 flex flex-wrap gap-3">
              <button
                className="text-button"
                disabled={
                  busy ||
                  !status.available ||
                  s.state === 'STOPPING' ||
                  ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
                }
                onClick={() => void participation(true)}
              >
                Add Vaartiva AI
              </button>
              <button
                className="text-button"
                disabled={busy || ['ABSENT', 'STOPPED'].includes(s.state)}
                onClick={() => void participation(false)}
              >
                Remove Vaartiva AI
              </button>
            </div>
          )}
          <MeetingCaptions
            key={s.sessionId}
            meetingId={meetingId}
            sessionId={s.sessionId}
            names={names}
            ended={s.ended}
            startedAt={s.startedAt}
          />
          <FacilitationControls
            key={`facilitation:${s.sessionId}`}
            meetingId={meetingId}
            sessionId={s.sessionId}
          />
          <details className="mt-3" onToggle={(event) => setPrivateOpen(event.currentTarget.open)}>
            <summary className="cursor-pointer font-semibold">
              Private personal assistant · only you
            </summary>
            {privateOpen && (
              <PrivateAssistant
                key={`${s.workspaceId}:${meetingId}:${s.occurrenceId ?? 'meeting'}`}
                workspaceId={s.workspaceId}
                meetingId={meetingId}
                occurrenceId={s.occurrenceId ?? undefined}
              />
            )}
          </details>
          <details className="mt-3">
            <summary className="cursor-pointer font-semibold">
              Ask Vaartiva · public meeting questions
            </summary>
            <AskVaartiva
              key={s.sessionId}
              meetingId={meetingId}
              sessionId={s.sessionId}
              workspaceId={s.workspaceId}
              available={
                status.available && ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
              }
              ended={s.ended}
              voiceAvailable={status.voiceAvailable}
            />
          </details>
        </>
      )}
    </section>
  );
}
