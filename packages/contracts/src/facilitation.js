export function validFacilitationStatus(v) {
  return (
    v !== null &&
    typeof v === 'object' &&
    ['sessionId', 'meetingId', 'workspaceId'].every(
      (k) =>
        typeof v[k] === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v[k]),
    ) &&
    typeof v.policyVersion === 'string' &&
    v.policyVersion.length <= 100 &&
    typeof v.notice === 'string' &&
    v.notice.length <= 4000 &&
    Number.isSafeInteger(v.revision) &&
    v.revision > 0 &&
    [
      'proactiveEnabled',
      'keywordEnabled',
      'proactiveAllowed',
      'keywordAllowed',
      'canManage',
      'ended',
      'available',
    ].every((k) => typeof v[k] === 'boolean') &&
    (v.localOnly === true || (v.localOnly === false && v.keywordAllowed === false)) &&
    Array.isArray(v.keywordPhrases) &&
    v.keywordPhrases.length > 0 &&
    v.keywordPhrases.length <= 3 &&
    v.keywordPhrases.every((p) => ['hey vaartiva', 'हे वार्तिवा', 'हे वार्टीवा'].includes(p)) &&
    v.consents &&
    ['PROACTIVE_FACILITATION', 'KEYWORD_ACTIVATION'].every(
      (k) =>
        v.consents[k] &&
        ['GRANTED', 'DENIED', 'WITHDRAWN', 'UNKNOWN'].includes(v.consents[k].decision) &&
        /^(0|[1-9][0-9]{0,18})$/.test(v.consents[k].revision),
    )
  );
}
