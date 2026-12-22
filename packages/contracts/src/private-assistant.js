const uuid = (v) =>
  typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) =>
  obj(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const txt = (v, n) => typeof v === 'string' && Array.from(v).length <= n;
export function validPrivateSnapshot(v) {
  if (
    !exact(v, [
      'id',
      'workspaceId',
      'meetingId',
      'occurrenceId',
      'ownerId',
      'audience',
      'messages',
    ]) ||
    !uuid(v.id) ||
    !uuid(v.workspaceId) ||
    !uuid(v.meetingId) ||
    !uuid(v.ownerId) ||
    (v.occurrenceId !== null && !uuid(v.occurrenceId)) ||
    v.audience !== 'private' ||
    !Array.isArray(v.messages) ||
    v.messages.length > 20
  )
    return false;
  const seen = new Set();
  return v.messages.every((m) => {
    if (
      !exact(m, [
        'id',
        'question',
        'createdAt',
        'status',
        'response',
        'sources',
        'agentId',
        'simulation',
        ...['destination', 'representation', 'executionId'].filter((k) => Object.hasOwn(m, k)),
      ]) ||
      (m.destination !== undefined &&
        !['PRIVATE_ASSISTANT_TEXT', 'PRIVATE_WHISPER_TEXT'].includes(m.destination)) ||
      (m.representation !== undefined &&
        m.representation !== null &&
        m.representation !== 'AI representative for you (read-only)') ||
      (m.executionId !== undefined && m.executionId !== null && !uuid(m.executionId)) ||
      !uuid(m.id) ||
      seen.has(m.id) ||
      !txt(m.question, 2000) ||
      !m.question ||
      typeof m.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(m.createdAt)) ||
      ![
        'QUEUED',
        'PROCESSING',
        'COMPLETED',
        'FAILED',
        'CANCELLED',
        'TIMED_OUT',
        'INVALIDATED',
      ].includes(m.status) ||
      typeof m.simulation !== 'boolean' ||
      ![null, 'knowledge-specialist', 'decision-analyst'].includes(m.agentId) ||
      !Array.isArray(m.sources) ||
      m.sources.length > 4
    )
      return false;
    seen.add(m.id);
    const refs = new Set();
    for (const s of m.sources) {
      if (
        !exact(s, ['reference', 'evidence']) ||
        !/^source-[0-3]$/.test(s.reference) ||
        refs.has(s.reference) ||
        !exact(s.evidence, ['type', 'documentId', 'citation']) ||
        s.evidence.type !== 'DOCUMENT_VERSION' ||
        !uuid(s.evidence.documentId)
      )
        return false;
      const c = s.evidence.citation;
      if (
        !exact(c, ['versionId', 'runId', 'block', 'start', 'end']) ||
        !uuid(c.versionId) ||
        !uuid(c.runId) ||
        ![c.block, c.start, c.end].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        c.end <= c.start
      )
        return false;
      refs.add(s.reference);
    }
    if (m.status !== 'COMPLETED') return m.response === null && m.sources.length === 0;
    const r = m.response;
    if (
      !obj(r) ||
      !Array.isArray(r.limitations) ||
      r.limitations.length > 8 ||
      r.limitations.some((s) => !txt(s, 2000))
    )
      return false;
    const evidence = (x) =>
      Array.isArray(x) && x.length > 0 && x.length <= 4 && x.every((ref) => refs.has(ref));
    if (m.agentId === 'knowledge-specialist')
      return (
        exact(r, ['status', 'claims', 'limitations']) &&
        ['answered', 'insufficient_context'].includes(r.status) &&
        Array.isArray(r.claims) &&
        r.claims.length <= 12 &&
        (r.status === 'answered') === Boolean(r.claims.length) &&
        r.claims.every(
          (c) => exact(c, ['text', 'evidence']) && txt(c.text, 2000) && evidence(c.evidence),
        )
      );
    if (
      m.agentId !== 'decision-analyst' ||
      !exact(r, ['candidates', 'limitations']) ||
      !Array.isArray(r.candidates) ||
      r.candidates.length > 8
    )
      return false;
    return r.candidates.every(
      (c) =>
        exact(c, [
          'title',
          'classification',
          'problem',
          'proposed_decision',
          'alternatives',
          'rationale',
          'risks',
          'assumptions',
          'open_questions',
          'evidence',
          'owner',
          'approval',
        ]) &&
        txt(c.title, 200) &&
        txt(c.problem, 2000) &&
        (c.proposed_decision === null || txt(c.proposed_decision, 2000)) &&
        txt(c.rationale, 2000) &&
        ['topic', 'proposal', 'recommendation', 'disputed', 'unresolved'].includes(
          c.classification,
        ) &&
        c.owner === null &&
        c.approval === 'unconfirmed' &&
        evidence(c.evidence) &&
        ['alternatives', 'risks', 'assumptions', 'open_questions'].every(
          (k) => Array.isArray(c[k]) && c[k].length <= 8 && c[k].every((s) => txt(s, 2000)),
        ),
    );
  });
}
