'use client';
import { playCue } from '../lib/sounds';
import { useCallback, useEffect, useRef, useState } from 'react';
import { actOnGuest, listMeetingGuests, type Guest } from '../lib/access-api';
import {
  decideRegisteredAdmission,
  hostAdmissionEventsUrl,
  listRegisteredAdmissions,
} from '../lib/admission-api';
import { BusinessRequestError } from '../lib/account-api';
import { MeetingAvatar, RoomEmpty } from './room-elements';
import { Icon } from './icon';

type Request = {
  key: string;
  id: string;
  name: string;
  kind: 'Guest' | 'Member';
  requested: string;
};
type Queue = { requests: Request[]; guests: Guest[] };
export function useWaitingRoom(meetingId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Queue | null>(null);
  const [failure, setFailure] = useState('');
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [arrival, setArrival] = useState(false);
  const locked = useRef(false);
  const previous = useRef<Set<string> | null>(null);
  const refresh = useRef<() => void>(() => {});
  const dismiss = useCallback(() => setArrival(false), []);
  // Clear the last authorized snapshot before rendering a different subscription.
  const scope = enabled ? meetingId : null;
  const [subscription, setSubscription] = useState(scope);
  if (subscription !== scope) {
    setSubscription(scope);
    setSnapshot(null);
    setConnected(false);
    setArrival(false);
    setNotice('');
    setError('');
  }
  useEffect(() => {
    if (!enabled) return;
    let active = true,
      reading = false,
      again = false;
    previous.current = null;
    let revision = 0;
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      const current = revision;
      try {
        const [{ guests }, { admissions }] = await Promise.all([
          listMeetingGuests(meetingId),
          listRegisteredAdmissions(meetingId),
        ]);
        if (!active || current !== revision) return;
        const requests: Request[] = [
          ...guests
            .filter((g) => g.status === 'PENDING')
            .map((g) => ({
              key: 'guest:' + g.id,
              id: g.id,
              name: g.displayName,
              kind: 'Guest' as const,
              requested: g.createdAt,
            })),
          ...admissions
            .filter((a) => a.status === 'PENDING')
            .map((a) => ({
              key: 'member:' + a.id,
              id: a.id,
              name: a.displayName,
              kind: 'Member' as const,
              requested: a.requestedAt,
            })),
        ].sort((a, b) => a.requested.localeCompare(b.requested));
        const arrival = requests.find((r) => !previous.current?.has(r.key));
        if (arrival) {
          setArrival(true);
          if (previous.current) void playCue('request', arrival.id);
        }
        if (!requests.length) setArrival(false);
        previous.current = new Set(requests.map((r) => r.key));
        const next = { requests, guests };
        setSnapshot((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
        setFailure('');
      } catch (cause) {
        if (active) {
          setSnapshot(null);
          setArrival(false);
          setFailure(
            cause instanceof BusinessRequestError && [403, 404].includes(cause.status)
              ? 'Waiting room access unavailable.'
              : 'Could not refresh the waiting room.',
          );
        }
      } finally {
        reading = false;
        if (active && again) {
          again = false;
          void read();
        }
      }
    };
    refresh.current = () => {
      revision++;
      void read();
    };
    void read();
    const events = new EventSource(hostAdmissionEventsUrl(meetingId));
    events.onopen = () => {
      if (active) {
        setConnected(true);
        void read();
      }
    };
    events.onmessage = () => {
      if (active) void read();
    };
    events.onerror = () => {
      if (active) setConnected(false);
    };
    const timer = setInterval(() => void read(), 5000);
    return () => {
      active = false;
      refresh.current = () => {};
      events.close();
      clearInterval(timer);
    };
  }, [enabled, meetingId]);
  async function decide(item: Request, action: 'admit' | 'deny') {
    if (!enabled || locked.current) return;
    locked.current = true;
    setPending(item.key + action);
    setError('');
    setNotice('');
    try {
      if (item.kind === 'Guest') await actOnGuest(meetingId, item.id, action);
      else await decideRegisteredAdmission(meetingId, item.id, action);
      setNotice(
        action === 'admit'
          ? 'Admission approved. The participant can now connect.'
          : 'Request denied.',
      );
      setSnapshot(
        (old) => old && { ...old, requests: old.requests.filter((r) => r.key !== item.key) },
      );
    } catch (cause) {
      setError(
        cause instanceof BusinessRequestError && [404, 409].includes(cause.status)
          ? 'This request changed or another moderator handled it. Refreshing the list.'
          : cause instanceof Error
            ? cause.message
            : 'Could not decide this request.',
      );
    } finally {
      refresh.current();
      setPending('');
      locked.current = false;
    }
  }
  return {
    snapshot: enabled ? snapshot : null,
    connected,
    notice,
    error,
    failure,
    pending,
    decide,
    arrival,
    dismiss,
    reload: () => refresh.current(),
  };
}

type AdmissionQueue = ReturnType<typeof useWaitingRoom>;
function DecisionButtons({
  queue,
  item,
  disabled = false,
}: {
  queue: AdmissionQueue;
  item: Request;
  disabled?: boolean;
}) {
  return (
    <>
      {(['admit', 'deny'] as const).map((action) => (
        <button
          key={action}
          type="button"
          className={action === 'admit' ? 'primary-button' : 'secondary-button'}
          disabled={disabled || !!queue.pending}
          onClick={() => void queue.decide(item, action)}
        >
          {action === 'admit' && <Icon name="check" />}
          {queue.pending === item.key + action
            ? action === 'admit'
              ? 'Admitting…'
              : 'Denying…'
            : action === 'admit'
              ? 'Admit'
              : 'Deny'}
        </button>
      ))}
    </>
  );
}

export function WaitingNotification({ queue, open }: { queue: AdmissionQueue; open: () => void }) {
  const requests = queue.snapshot?.requests;
  const item = requests?.[0];
  if (!queue.arrival || !requests || !item)
    return queue.error ? <p role="alert">{queue.error}</p> : null;
  return (
    <div className="queue-toast">
      <MeetingAvatar name={item.name} />
      <span role="status">
        <strong>{item.name}</strong> is waiting to join
        {requests.length > 1 ? ' · ' + (requests.length - 1) + ' more' : ''}
      </span>
      <DecisionButtons key={item.key} queue={queue} item={item} />
      <button type="button" className="text-button" onClick={open}>
        Review requests
      </button>
      <button
        type="button"
        className="text-button"
        aria-label="Dismiss waiting notification"
        onClick={queue.dismiss}
      >
        <Icon name="close" />
      </button>
      {queue.error && <p role="alert">{queue.error}</p>}
    </div>
  );
}

export function WaitingRoom({
  queue,
  disabled = false,
  onRevoke,
}: {
  queue: ReturnType<typeof useWaitingRoom>;
  disabled?: boolean;
  onRevoke?: (id: string, name: string) => void;
}) {
  const { snapshot, notice, error, failure, pending, connected } = queue;
  return (
    <section className="waiting-list" aria-label="Waiting room">
      {failure ? (
        <p role="alert" className="form-error">
          {failure}{' '}
          <button className="text-button" onClick={queue.reload}>
            Retry
          </button>
        </p>
      ) : !snapshot ? (
        <p role="status">Checking requests…</p>
      ) : (
        <>
          <p role="status">
            {snapshot.requests.length} pending{' '}
            {snapshot.requests.length === 1 ? 'request' : 'requests'} ·{' '}
            {connected ? 'Live updates' : 'Checking automatically'}
          </p>
          {!snapshot.requests.length && <RoomEmpty icon="clock" title="No one is waiting." />}
          <ul>
            {snapshot.requests.map((item) => (
              <li key={item.key}>
                <MeetingAvatar name={item.name} />
                <div className="request-name">
                  <strong>{item.name}</strong>
                  <p>
                    {item.kind} · Waiting since{' '}
                    <time dateTime={item.requested}>
                      {new Date(item.requested).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <DecisionButtons queue={queue} item={item} disabled={disabled} />
                  {item.kind === 'Guest' && onRevoke && (
                    <button
                      type="button"
                      disabled={disabled || !!pending}
                      className="text-button"
                      onClick={() => onRevoke(item.id, item.name)}
                    >
                      Revoke access
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </section>
  );
}
