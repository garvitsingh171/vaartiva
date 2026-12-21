/** Current-state rules only. No inference, event-body processing or mutable cache. */
import type { FacilitatorSuggestion } from '@vaartiva/contracts/facilitator';

export interface FacilitatorSource {
  id: string;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  kind: 'agenda' | 'decision';
  status: string;
  title: string;
  revision: number;
  updatedAt: Date;
  origin: 'human' | 'agent' | 'unknown';
}
export interface FacilitatorScope {
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  recipientId: string;
  active: boolean;
}
export const facilitatorLimits = Object.freeze({
  maxSources: 100,
  maxSuggestions: 4,
  perCategory: 2,
  settleMs: 2000,
  lifetimeMs: 15 * 60000,
});

export function detectFacilitatorEvents(
  scope: FacilitatorScope,
  sources: readonly FacilitatorSource[],
  now: number,
  timing: { settleMs: number; lifetimeMs: number } = facilitatorLimits,
): FacilitatorSuggestion[] {
  if (!scope.active || !Number.isFinite(now) || sources.length > facilitatorLimits.maxSources)
    return [];
  // Only newest authoritative revisions survive; notification order is irrelevant.
  const latest = new Map<string, FacilitatorSource>();
  for (const s of sources) {
    if (
      s.workspaceId !== scope.workspaceId ||
      s.meetingId !== scope.meetingId ||
      s.occurrenceId !== scope.occurrenceId ||
      !Number.isSafeInteger(s.revision) ||
      s.revision < 1 ||
      !Number.isFinite(s.updatedAt.getTime())
    )
      continue;
    const old = latest.get(s.id);
    if (
      old &&
      s.revision === old.revision &&
      s.updatedAt.getTime() === old.updatedAt.getTime() &&
      (s.status !== old.status ||
        s.kind !== old.kind ||
        s.title !== old.title ||
        s.origin !== old.origin)
    ) {
      latest.set(s.id, { ...s, origin: 'unknown' });
    } else if (
      !old ||
      s.revision > old.revision ||
      (s.revision === old.revision && s.updatedAt > old.updatedAt)
    )
      latest.set(s.id, s);
  }
  const candidates: FacilitatorSuggestion[] = [];
  for (const s of latest.values()) {
    if (s.origin !== 'human' || !s.title.trim() || Array.from(s.title).length > 200) continue;
    const age = now - s.updatedAt.getTime();
    if (age < timing.settleMs || age >= timing.lifetimeMs) continue;
    const category =
      s.kind === 'agenda' && s.status === 'IN_PROGRESS'
        ? 'agenda_attention'
        : s.kind === 'decision' && ['PROPOSED', 'DEFERRED'].includes(s.status)
          ? 'unresolved_decision'
          : null;
    if (!category) continue;
    candidates.push({
      id: s.id,
      type: 'facilitator.suggestion.v1',
      schemaVersion: 1,
      workspaceId: scope.workspaceId,
      meetingId: scope.meetingId,
      occurrenceId: scope.occurrenceId,
      recipientId: scope.recipientId,
      audience: 'private',
      category,
      priority: category === 'unresolved_decision' ? 2 : 1,
      title: s.title,
      recommendation:
        category === 'unresolved_decision'
          ? 'Review this proposed or deferred decision in the decision register. It is not confirmed.'
          : 'Review the current agenda item before moving on.',
      source: { kind: s.kind, id: s.id, revision: s.revision },
      detectedAt: new Date(now).toISOString(),
      expiresAt: new Date(s.updatedAt.getTime() + timing.lifetimeMs).toISOString(),
      provenance: 'structured_rule',
      status: 'available',
      actions: ['acknowledge', 'dismiss'],
    });
  }
  const counts = new Map<string, number>();
  return candidates
    .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
    .filter((s) => {
      const n = counts.get(s.category) ?? 0;
      counts.set(s.category, n + 1);
      return n < facilitatorLimits.perCategory;
    })
    .slice(0, facilitatorLimits.maxSuggestions);
}
