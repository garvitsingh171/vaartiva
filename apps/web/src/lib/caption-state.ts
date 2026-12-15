import type { components } from '@vaartiva/contracts/business-api';
export type FinalCaption = components['schemas']['CaptureStoredEvent'];
export type PartialCaption = components['schemas']['CaptionPartial'];
export function orderedTranscript(events: FinalCaption[]) {
  const unique = new Map(events.map((e) => [e.id, e]));
  return [...unique.values()].sort(
    (a, b) =>
      Date.parse(a.startedAt ?? a.createdAt) - Date.parse(b.startedAt ?? b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
export function reconcileCaptions(
  previous: PartialCaption[],
  incoming: PartialCaption[],
  finals: FinalCaption[],
  now: number,
) {
  const done = new Set(finals.filter((e) => e.kind === 'FINAL').map((e) => e.id));
  const old = new Map(previous.map((p) => [`${p.streamId}:${p.id}`, p]));
  return incoming
    .filter((p) => !done.has(p.id) && Date.parse(p.expiresAt) > now)
    .map((p) => {
      const prior = old.get(`${p.streamId}:${p.id}`);
      return prior && prior.revision > p.revision ? prior : p;
    })
    .slice(-96);
}
export function transcriptTime(time: string | null, origin: string | null) {
  if (!time || !origin) return 'Time unavailable';
  const seconds = Math.max(0, Math.floor((Date.parse(time) - Date.parse(origin)) / 1000));
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}
