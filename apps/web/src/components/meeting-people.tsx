import type { RoomParticipant, RoomTrack } from '@vaartiva/contracts';
import { useRef, useState } from 'react';
import { Icon } from './icon';
import { MeetingAvatar, RoomStatus, RoomEmpty } from './room-elements';
import type { Hand } from './meeting-engagement';
import { engagementParticipantRows, type AdmittedParticipant } from './meeting-layout';

type Props = {
  admitted: AdmittedParticipant[];
  connected: Record<string, RoomParticipant>;
  local: string;
  ai: string | null;
  hands: Hand[];
  tracks: RoomTrack[];
  microphone: boolean;
  camera: boolean;
  host: boolean;
  ready: boolean;
  busy: boolean;
  pinned: string | null;
  pin?: (id: string) => void;
  lower: (id: string) => void;
  remove: (item: AdmittedParticipant, retry?: boolean) => void;
  retries: AdmittedParticipant[];
  invite?: () => void;
  waitingCount?: number;
  invitations?: React.ReactNode;
  queue?: React.ReactNode;
};
function PersonActions({
  name,
  pin,
  pinned,
  lower,
  remove,
  busy,
}: {
  name: string;
  pin?: () => void;
  pinned: boolean;
  lower?: () => void;
  remove?: () => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!pin && !lower && !remove) return null;
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      className="person-actions"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        aria-label={'Actions for ' + name}
        ref={trigger}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div role="group" aria-label={'Actions for ' + name}>
          {pin && (
            <button
              type="button"
              onClick={() => {
                close();
                pin();
              }}
            >
              <Icon name="pin" />
              {pinned ? 'Unpin' : 'Pin for me'}
            </button>
          )}
          {lower && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                close();
                lower();
              }}
            >
              <Icon name="hand" />
              Lower hand
            </button>
          )}
          {remove && (
            <button
              type="button"
              disabled={busy}
              className="remove-person"
              onClick={() => {
                close();
                remove();
              }}
            >
              <Icon name="leave" />
              Remove
            </button>
          )}
        </div>
      )}
    </div>
  );
}
export function MeetingPeople(p: Props) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const ids = Object.keys(p.connected);
  if (p.ready && ids.some((id) => !seen.has(id))) setSeen(new Set([...seen, ...ids]));
  const handOrder = new Map(p.hands.map((item, i) => [item.identity, i + 1]));
  const all = p.admitted.slice();
  if (p.ai && p.connected[p.ai] && !all.some((item) => item.identity === p.ai))
    all.push({ identity: p.ai, name: 'Vaartiva AI', role: 'AI' });
  const rows = engagementParticipantRows(
    all,
    p.connected,
    new Set(handOrder.keys()),
    p.local,
    query,
  );
  const devices = new Set(
    p.tracks.filter((item) => !item.muted).map((t) => t.participantIdentity + ':' + t.source),
  );
  function row(item: (typeof rows)[number]) {
    const id = item.identity;
    const number = handOrder.get(id);
    const role =
      id === p.ai
        ? 'AI participant'
        : item.role === 'HOST'
          ? 'Host'
          : item.role === 'CO_HOST'
            ? 'Co-host'
            : item.role === 'GUEST' || id.startsWith('g_')
              ? 'Guest'
              : 'Participant';
    const mic = item.local ? p.microphone : devices.has(id + ':microphone');
    const cam = item.local ? p.camera : devices.has(id + ':camera');
    const canRemove = p.host && !item.local && (id.startsWith('a_') || id.startsWith('g_'));
    return (
      <li key={id} className="person-row">
        {number && (
          <span className="queue-number" aria-label={'Queue position ' + number}>
            {number}
          </span>
        )}
        <MeetingAvatar name={item.name} />
        <div className="person-name">
          <strong>
            {item.name}
            {item.local ? ' (you)' : ''}
          </strong>
          <small>
            {role}
            {!item.connected
              ? seen.has(id)
                ? ' · Disconnected'
                : ' · Not connected'
              : !p.ready
                ? ' · Reconnecting'
                : item.speaking
                  ? ' · Speaking'
                  : ''}
          </small>
        </div>
        {number && <RoomStatus icon="hand" label="Hand raised" />}
        {p.ready && item.connected && (
          <>
            <RoomStatus
              icon={mic ? 'mic' : 'micOff'}
              label={mic ? 'Microphone on' : 'Microphone off'}
            />
            {id !== p.ai && (
              <RoomStatus
                icon={cam ? 'meetings' : 'cameraOff'}
                label={cam ? 'Camera on' : 'Camera off'}
              />
            )}
          </>
        )}
        <PersonActions
          name={item.name}
          pinned={id === p.pinned}
          busy={p.busy || !p.ready}
          pin={item.connected && p.pin ? () => p.pin?.(id) : undefined}
          lower={item.hand && (item.local || p.host) ? () => p.lower(id) : undefined}
          remove={canRemove ? () => p.remove(item) : undefined}
        />
      </li>
    );
  }
  const humans = rows.filter((item) => item.identity !== p.ai && item.role !== 'AI');
  const live = humans.filter((item) => item.connected && p.ready);
  const absent = humans.filter((item) => !item.connected);
  const disconnected = absent.filter((item) => seen.has(item.identity));
  const moderators = absent.filter(
    (item) => !seen.has(item.identity) && item.identity.startsWith('r_'),
  );
  const admitted = absent.filter(
    (item) => !seen.has(item.identity) && !item.identity.startsWith('r_'),
  );
  const reconnecting = humans.filter((item) => item.connected && !p.ready);
  const agents = rows.filter(
    (item) => (item.identity === p.ai || item.role === 'AI') && item.connected,
  );
  const raised = live
    .filter((item) => item.hand)
    .sort((a, b) => (handOrder.get(a.identity) ?? 0) - (handOrder.get(b.identity) ?? 0));
  const others = live.filter((item) => !item.hand);
  return (
    <section className="room-people" aria-label="Participants and raised hands">
      {(all.length > 2 || query) && (
        <div className="room-find">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            aria-label="Search participants"
            placeholder="Find someone"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                search.current?.focus();
              }}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      )}
      <div className="people-scroll">
        {p.invite && (
          <button className="secondary-button" onClick={p.invite}>
            <Icon name="link" />
            Invite and share
          </button>
        )}
        {p.host && p.queue && (
          <>
            <h4>Waiting to join {p.waitingCount != null && ' · ' + p.waitingCount}</h4>
            {p.queue}
          </>
        )}
        <h4>In this meeting · {live.length}</h4>
        {raised.length > 0 && (
          <>
            <h4>Raised hands · {raised.length}</h4>
            <ol>{raised.map(row)}</ol>
          </>
        )}
        {others.length > 0 && <ul>{others.map(row)}</ul>}
        {agents.length > 0 && (
          <>
            <h4>AI participants · {agents.length}</h4>
            <ul>{agents.map(row)}</ul>
          </>
        )}
        {reconnecting.length > 0 && (
          <>
            <h4>Reconnecting</h4>
            <ul>{reconnecting.map(row)}</ul>
          </>
        )}
        {p.host && p.invitations}
        {p.host && moderators.length > 0 && (
          <details>
            <summary>Hosts · Not connected · {moderators.length}</summary>
            <ul>{moderators.map(row)}</ul>
          </details>
        )}
        {admitted.length > 0 && (
          <details open>
            <summary>Admitted · Not connected · {admitted.length}</summary>
            <ul>{admitted.map(row)}</ul>
          </details>
        )}
        {disconnected.length > 0 && (
          <details open>
            <summary>Disconnected · {disconnected.length}</summary>
            <ul>{disconnected.map(row)}</ul>
          </details>
        )}
        {!rows.length &&
          (query ? (
            <RoomEmpty icon="search" title="No matching participants">
              Try another name.
            </RoomEmpty>
          ) : (
            <p role="status">Checking participants…</p>
          ))}
        {p.host &&
          p.retries.map((item) => (
            <div key={item.identity} role="status">
              {item.name} · Access revoked{' '}
              <button
                className="text-button"
                disabled={p.busy || !p.ready}
                onClick={() => p.remove(item, true)}
              >
                Retry media removal
              </button>
            </div>
          ))}
      </div>
    </section>
  );
}
