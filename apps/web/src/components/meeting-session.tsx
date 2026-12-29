'use client';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icon';
import { durationLabel } from './meeting-engagement';
import { SurfaceDialog } from './surface-dialog';
import { endMediaSession } from '../lib/admission-api';
import type { components } from '@vaartiva/contracts/business-api';
export type SessionOverview = components['schemas']['SessionOverview'];
export type MediaHeartbeat = components['schemas']['MediaHeartbeat'];

export function CallTime({ origin }: { origin: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const update = () => setNow(performance.now());
    const interval = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const seconds = Math.max(0, Math.floor((now - origin) / 1000));
  return (
    <time className="call-time" dateTime={'PT' + seconds + 'S'} title="Meeting duration">
      <span className="sr-only">Meeting duration </span>
      {durationLabel(seconds)}
    </time>
  );
}

export function EndSessionDialog({
  meetingId,
  sessionId,
  close,
  ended,
}: {
  meetingId: string;
  sessionId: string;
  close: () => void;
  ended: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await endMediaSession(meetingId, sessionId);
      ended(
        result.notesCheckpoint === 'DURABLE_ONLY'
          ? 'Meeting ended. Recent unsynced edits may be missing.'
          : result.alreadyEnded
            ? 'This session had already ended.'
            : 'Meeting ended for everyone.',
      );
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not end the meeting. Retry.');
    }
  }
  return (
    <SurfaceDialog label="End meeting for everyone" busy={busy} onDismiss={close}>
      <h2>End meeting for everyone?</h2>
      <p className="mt-4">
        Everyone will disconnect. Meeting records and authorized work stay available under their
        existing access and retention rules. Future occurrences are unaffected.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        <button type="button" className="secondary-button" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button end-all"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy ? 'Ending…' : 'End meeting for everyone'}
        </button>
      </div>
    </SurfaceDialog>
  );
}

export function DepartureSummary({
  guest,
  ended,
  message,
  title,
  session,
  base,
  returnPath,
  rejoin,
}: {
  guest: boolean;
  ended: boolean;
  message: string;
  title: string;
  session: SessionOverview | null;
  base: string;
  returnPath?: string;
  rejoin: () => void;
}) {
  const root = returnPath?.split('/meetings/')[0];
  const dashboard = guest
    ? '/'
    : root || (session?.rosterWorkspace ? '/workspaces/' + session.rosterWorkspace : '/workspaces');
  const outcomes = guest
    ? undefined
    : returnPath ||
      (session?.rosterWorkspace
        ? dashboard +
          base.replace('/api/business', '') +
          (session.occurrenceId ? '?occurrence=' + session.occurrenceId : '')
        : undefined);
  const [deadline] = useState(() => Date.now() + 60000);
  const [seconds, setSeconds] = useState(60);
  const [eligible, setEligible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const cancelled = useRef(false);
  function navigate(destination: string) {
    cancelled.current = true;
    window.location.replace(destination);
  }
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    const tick = () => {
      if (cancelled.current) return;
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) {
        navigate(dashboard);
      }
    };
    const timer = setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
      window.removeEventListener('focus', tick);
    };
  }, [deadline, dashboard]);
  const path = base + '/media-session/current';
  const sessionId = session?.id;
  useEffect(() => {
    if (ended || !sessionId || checking) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch(path, { cache: 'no-store', signal: abort.signal });
        const ok = response.ok && (await response.json()).sessionId === sessionId;
        if (!abort.signal.aborted) setEligible(ok);
      } catch {
        if (!abort.signal.aborted) setEligible(false);
      }
      if (!abort.signal.aborted) timer = setTimeout(refresh, 4000);
    }
    void refresh();
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [ended, path, sessionId, checking]);
  async function resume() {
    if (checking) return;
    setError('');
    setChecking(true);
    try {
      const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!response.ok || (await response.json()).sessionId !== sessionId) {
        setEligible(false);
        setError('This session is no longer available.');
        return;
      }
      if (cancelled.current) return;
      cancelled.current = true;
      rejoin();
    } catch {
      setError('Could not verify access. Please retry.');
    } finally {
      setChecking(false);
    }
  }
  return (
    <section className="departure-page" aria-label="Meeting summary">
      <div className="departure-content">
        <span className="departure-symbol">
          <Icon name={ended ? 'leave' : 'check'} />
        </span>
        <div className="eyebrow">{title}</div>
        <h2 ref={heading} tabIndex={-1}>
          {ended ? 'The host has ended this meeting.' : 'You left the meeting'}
        </h2>
        {ended && message.includes('unsynced') && <p role="alert">{message}</p>}
        {session?.callStartedAt && (
          <p>
            Call started{' '}
            {new Date(session.callStartedAt).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })}
          </p>
        )}
        <p>Camera and microphone released.</p>
        {guest && (
          <p className="mt-4">
            Plan meetings, share notes and follow up with your team in Vaartiva.
          </p>
        )}
        <div
          className="departure-links"
          onClick={(event) => {
            const link = event.target instanceof Element ? event.target.closest('a') : null;
            if (
              link &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey &&
              event.button === 0
            ) {
              event.preventDefault();
              navigate(link.href);
            }
          }}
        >
          {eligible && !ended && (
            <button className="secondary-button" disabled={checking} onClick={() => void resume()}>
              <Icon name="meetings" />
              {checking ? 'Checking access…' : 'Rejoin meeting'}
            </button>
          )}
          {guest && (
            <a className="primary-button" href="/sign-up">
              Create account
            </a>
          )}
          <a className={guest ? 'secondary-button' : 'primary-button'} href={dashboard}>
            <Icon name="home" />
            {guest ? 'Return home' : 'Return to dashboard'}
          </a>
          {outcomes && (
            <a className="text-button" href={outcomes}>
              Meeting outcomes <Icon name="arrow" />
            </a>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="redirect-status" role="timer">
          Returning to {guest ? 'Vaartiva' : 'your workspace'} in {seconds}{' '}
          {seconds === 1 ? 'second' : 'seconds'}.
        </div>
        <div aria-hidden="true" className="return-line">
          <span style={{ width: (seconds / 60) * 100 + '%' }} />
        </div>
      </div>
    </section>
  );
}
