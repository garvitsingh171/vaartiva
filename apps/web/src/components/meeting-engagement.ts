export type Hand = { identity: string; raisedAt: string; order: string; revision: string };
export type RoomMessage = {
  id: string;
  authorIdentity: string;
  body: string;
  sequence: string;
  createdAt: string;
};

export function mergeMessages(previous: RoomMessage[], incoming: RoomMessage[]) {
  const merged = new Map(previous.map((row) => [row.id, row]));
  for (const row of incoming) merged.set(row.id, row);
  return Array.from(merged.values()).sort((a, b) =>
    BigInt(a.sequence) < BigInt(b.sequence) ? -1 : a.sequence === b.sequence ? 0 : 1,
  );
}

export function handArrivals(previous: Hand[] | null, current: Hand[], local: string) {
  if (!previous) return [];
  const prior = new Map(previous.map((item) => [item.identity, item.order]));
  return current.filter(
    (item) => item.identity !== local && prior.get(item.identity) !== item.order,
  );
}

export function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => Array.from(word)[0]?.toLocaleUpperCase())
      .join('') || '•'
  );
}

export function durationLabel(seconds: number) {
  const elapsed = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor(elapsed / 60) % 60;
  return [...(hours ? [hours] : []), minutes, elapsed % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
