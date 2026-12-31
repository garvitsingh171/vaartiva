import type { components } from '@vaartiva/contracts/business-api';

type Interaction = components['schemas']['PublicAiInteraction'];
const terminal = new Set(['COMPLETED', 'CANCELLED', 'FAILED', 'TIMED_OUT']);

/** API polling delivers complete authorized windows, not deltas. Missing rows and
 * redaction remove cached content, including when a source restriction leaves the
 * turn version unchanged. No browser persistence or cancelled replay exists. */
export function reconcileAssistantSnapshot(
  previous: Interaction[],
  incoming: Interaction[],
  meetingId: string,
  sessionId: string,
): Interaction[] {
  if (incoming.length > 200) throw new Error('Assistant history window exceeded');
  const known = new Map(previous.map((i) => [i.id, i]));
  const seen = new Set<string>();
  return incoming.map((item) => {
    if (
      seen.has(item.id) ||
      (item.meetingId && item.meetingId !== meetingId) ||
      (item.sessionId && item.sessionId !== sessionId) ||
      (item.schemaVersion !== undefined && item.schemaVersion !== 1)
    )
      throw new Error('Assistant snapshot scope invalid');
    seen.add(item.id);
    const old = known.get(item.id);
    if (!old) return item;
    // Access loss always clears content; terminal outcomes stay stable.
    if (item.response === null && item.sources.length === 0)
      return {
        ...item,
        status: terminal.has(old.status) && !terminal.has(item.status) ? old.status : item.status,
      };
    if (old.generation && item.generation !== old.generation) return old;
    if (terminal.has(old.status) && !terminal.has(item.status)) return old;
    if (old.version && item.version) {
      if (!/^[1-9][0-9]{0,18}$/.test(item.version)) throw new Error('Invalid assistant revision');
      if (BigInt(item.version) < BigInt(old.version)) return old;
    }
    if (old.status === 'CANCELLED' && item.response !== old.response) return old;
    return item;
  });
}

export function assistantStatus(item: Interaction): string {
  if (item.status === 'CANCELLED')
    return item.failureCode === 'INTERRUPTED' ? 'Interrupted' : 'Cancelled';
  if (item.status === 'TIMED_OUT') return 'Response timed out. Retry with a new question request.';
  if (item.status === 'FAILED' && item.failureCode === 'BUDGET_EXHAUSTED')
    return 'The approved assistant spending limit has been reached.';
  if (item.status === 'FAILED')
    return item.failureCode === 'CONTEXT_UNAVAILABLE'
      ? 'Context is no longer available. Refresh permissions before retrying.'
      : 'Response unavailable. You can retry with a new request.';
  if (item.status === 'QUEUED') return 'Queued';
  if (item.status === 'GENERATING')
    return item.audioState === 'SPEAKING'
      ? 'Responding and publishing AI audio…'
      : item.executionStage === 'CONTEXT'
        ? 'Preparing context…'
        : item.response
          ? 'Responding…'
          : 'Thinking…';
  if (item.status === 'SPEAKING')
    return item.audioState === 'SPEAKING' ? 'Publishing AI audio…' : 'Preparing AI audio…';
  return 'Completed';
}
