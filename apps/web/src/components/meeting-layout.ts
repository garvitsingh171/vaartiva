import type { RoomParticipant, RoomTrack } from '@vaartiva/contracts';

export function orderedParticipants(participants: RoomParticipant[]) {
  return [...participants].sort((a, b) =>
    a.local === b.local ? a.identity.localeCompare(b.identity) : a.local ? -1 : 1,
  );
}

export function gridColumns(count: number, width: number, height: number) {
  if (count < 2) return 1;
  const max = Math.min(count, width < 500 ? 2 : 4);
  let best = 1;
  let area = 0;
  for (let columns = 1; columns <= max; columns++) {
    const rows = Math.ceil(count / columns);
    const tileWidth = (width - (columns - 1) * 12) / columns;
    const tileHeight = (height - (rows - 1) * 12) / rows;
    const useful = Math.min(tileWidth, tileHeight * (16 / 9));
    const score = useful * Math.min(tileHeight, tileWidth * (9 / 16));
    if (score > area) {
      area = score;
      best = columns;
    }
  }
  return best;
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
