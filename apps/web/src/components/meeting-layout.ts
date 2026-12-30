import type { RoomParticipant, RoomTrack } from '@vaartiva/contracts';

export type AdmittedParticipant = { identity: string; name: string; role: string };

export function engagementParticipantRows(
  admitted: AdmittedParticipant[],
  connected: Record<string, RoomParticipant>,
  raisedIdentities: ReadonlySet<string>,
  localIdentity: string | null,
  query: string,
) {
  const search = query.trim().toLocaleLowerCase();
  const byIdentity = new Map(admitted.map((item) => [item.identity, item]));
  for (const person of Object.values(connected)) {
    if (!byIdentity.has(person.identity) && /^(r|a|g)_/.test(person.identity))
      byIdentity.set(person.identity, {
        identity: person.identity,
        name: person.name,
        role: person.identity.startsWith('g_') ? 'GUEST' : 'PARTICIPANT',
      });
  }
  return Array.from(byIdentity.values())
    .filter((item) => item.name.toLocaleLowerCase().includes(search))
    .map((item) => ({
      ...item,
      connected: !!connected[item.identity],
      speaking: !!connected[item.identity]?.speaking,
      hand: raisedIdentities.has(item.identity),
      local: localIdentity === item.identity,
    }));
}

export function orderedParticipants(participants: RoomParticipant[]) {
  return [...participants].sort((a, b) =>
    a.local === b.local ? a.identity.localeCompare(b.identity) : a.local ? -1 : 1,
  );
}

export function gridColumns(count: number, width: number, height: number) {
  if (count < 2) return 1;
  const max = Math.min(count, width < 560 ? 2 : 4);
  let best = 1;
  let highest = -1;
  for (let columns = 1; columns <= max; columns++) {
    const rows = Math.ceil(count / columns);
    const w = (width - 9 * (columns - 1)) / columns;
    const h = (height - 9 * (rows - 1)) / rows;
    if (w < 145 || h < 120) continue;
    // Prefer a nearly filled page and an aspect ratio close to a landscape camera.
    const score = count / (rows * columns) / (1 + Math.abs(Math.log(w / h / 1.45)));
    if (score > highest) {
      highest = score;
      best = columns;
    }
  }
  return best;
}

// Page changes affect rendering only. Audio and participant authorization remain room-wide.
export function participantPage<T extends { identity: string }>(
  all: T[],
  width: number,
  height: number,
  page: number,
  pin: string | null,
  presenting: boolean,
) {
  const pinned =
    !presenting && all.length > 1 ? all.find((item) => item.identity === pin) : undefined;
  const others = pinned ? all.filter((item) => item !== pinned) : all;
  const portrait = width < 650;
  const headedHeight = height - 54;
  const columns = Math.max(1, Math.min(width < 560 ? 2 : 4, Math.floor((width + 9) / 164)));
  const rows = Math.max(1, Math.min(4, Math.floor((headedHeight + 9) / 150)));
  const capacity = presenting
    ? 16
    : pinned
      ? Math.max(1, Math.min(4, portrait ? columns : rows))
      : columns * rows;
  const pageCount = Math.max(1, Math.ceil(others.length / capacity));
  const currentPage = Math.min(pageCount - 1, Math.max(0, page));
  const slice = others.slice(currentPage * capacity, (currentPage + 1) * capacity);
  const visibleParticipants = pinned ? [pinned, ...slice] : slice;
  const n = gridColumns(visibleParticipants.length, width, pageCount > 1 ? headedHeight : height);
  const grid = presenting
    ? undefined
    : pinned
      ? {
          gridTemplateColumns: portrait
            ? 'repeat(' + slice.length + ', minmax(0,1fr))'
            : 'minmax(0,1fr) clamp(160px,24%,275px)',
          gridTemplateRows: portrait
            ? 'minmax(150px,1fr) minmax(128px,26%)'
            : 'repeat(' + slice.length + ',minmax(132px,1fr))',
        }
      : { gridTemplateColumns: 'repeat(' + n * 2 + ',minmax(0,1fr))' };
  function position(index: number) {
    if (presenting) return;
    if (pinned)
      return index === 0
        ? { gridColumn: portrait ? '1 / -1' : '1', gridRow: portrait ? '1' : '1 / -1' }
        : undefined;
    // Half-column steps center a partial final row without stretching its cameras.
    const remaining = visibleParticipants.length - index;
    const start = index % n === 0 && remaining < n ? n - remaining + 1 : undefined;
    return { gridColumn: start ? start + ' / span 2' : 'span 2' };
  }
  return { currentPage, pageCount, visibleParticipants, grid, position, pinned };
}

export function availablePresentations(tracks: RoomTrack[]) {
  return tracks
    .filter((track) => track.source === 'screen_share' && track.subscribed && !track.muted)
    .sort(
      (a, b) =>
        a.participantIdentity.localeCompare(b.participantIdentity) || a.sid.localeCompare(b.sid),
    );
}

export function selectedPresentation(tracks: RoomTrack[], selectedSid: string) {
  const available = availablePresentations(tracks);
  return available.find((track) => track.sid === selectedSid) ?? available[0] ?? null;
}
