const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identifier = (v) => typeof v === 'string' && uuid.test(v);
const exact = (v, keys) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((k) => Object.hasOwn(v, k));
const time = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v));
const text = (v, max) => typeof v === 'string' && v.length > 0 && Array.from(v).length <= max;
export function validFacilitatorSnapshot(v) {
  if (
    !exact(v, [
      'enabled',
      'workspaceId',
      'meetingId',
      'occurrenceId',
      'recipientId',
      'suggestions',
      'proactiveSpeech',
      'keywordActivation',
    ]) ||
    typeof v.enabled !== 'boolean' ||
    !identifier(v.workspaceId) ||
    !identifier(v.meetingId) ||
    !identifier(v.recipientId) ||
    (v.occurrenceId !== null && !identifier(v.occurrenceId)) ||
    v.proactiveSpeech !== false ||
    v.keywordActivation !== false ||
    !Array.isArray(v.suggestions) ||
    v.suggestions.length > 4 ||
    (!v.enabled && v.suggestions.length)
  )
    return false;
  const seen = new Set();
  return v.suggestions.every((s) => {
    if (
      !exact(s, [
        'id',
        'type',
        'schemaVersion',
        'workspaceId',
        'meetingId',
        'occurrenceId',
        'recipientId',
        'audience',
        'category',
        'priority',
        'title',
        'recommendation',
        'source',
        'detectedAt',
        'expiresAt',
        'provenance',
        'status',
        'actions',
      ]) ||
      !identifier(s.id) ||
      seen.has(s.id) ||
      s.type !== 'facilitator.suggestion.v1' ||
      s.schemaVersion !== 1 ||
      s.workspaceId !== v.workspaceId ||
      s.meetingId !== v.meetingId ||
      s.occurrenceId !== v.occurrenceId ||
      s.recipientId !== v.recipientId ||
      s.audience !== 'private' ||
      s.provenance !== 'structured_rule' ||
      s.status !== 'available' ||
      !text(s.title, 200) ||
      !text(s.recommendation, 500) ||
      !exact(s.source, ['kind', 'id', 'revision']) ||
      !identifier(s.source.id) ||
      !Number.isSafeInteger(s.source.revision) ||
      s.source.revision < 1 ||
      !time(s.detectedAt) ||
      !time(s.expiresAt) ||
      Date.parse(s.expiresAt) <= Date.parse(s.detectedAt) ||
      !Array.isArray(s.actions) ||
      s.actions.length !== 2 ||
      s.actions[0] !== 'acknowledge' ||
      s.actions[1] !== 'dismiss'
    )
      return false;
    seen.add(s.id);
    return (
      (s.category === 'agenda_attention' && s.source.kind === 'agenda' && s.priority === 1) ||
      (s.category === 'unresolved_decision' && s.source.kind === 'decision' && s.priority === 2)
    );
  });
}
