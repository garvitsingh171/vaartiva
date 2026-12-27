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
  waiting: number;
  review: () => void;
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
            : item.role === 'GUEST'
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
              ? ' · Not connected'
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
  const raised = rows
    .filter((item) => item.hand)
    .sort((a, b) => (handOrder.get(a.identity) ?? 0) - (handOrder.get(b.identity) ?? 0));
  const others = rows.filter((item) => !item.hand);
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
        {p.host && p.waiting > 0 && (
          <button type="button" className="queue-link" onClick={p.review}>
            <Icon name="clock" />
            {p.waiting} waiting to join
            <Icon name="arrow" />
          </button>
        )}
        {raised.length > 0 && (
          <>
            <h4>Raised hands · {raised.length}</h4>
            <ol>{raised.map(row)}</ol>
          </>
        )}
        {others.length > 0 && (
          <>
            <h4>In this meeting · {others.length}</h4>
            <ul>{others.map(row)}</ul>
          </>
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
