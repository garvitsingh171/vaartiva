import { agentDefinitions } from './agents.js';
// Public rules use the existing deterministic facilitation pipeline, never private agent output.
export const publicAgentDefinitions = Object.freeze({
  'agenda-facilitator': Object.freeze({
    name: 'Agenda facilitator',
    version: '1.0.0',
    category: 'agenda_attention',
    capabilities: ['structured_facilitation', 'public_speech'],
  }),
  'decision-facilitator': Object.freeze({
    name: 'Decision facilitator',
    version: '1.0.0',
    category: 'unresolved_decision',
    capabilities: ['structured_facilitation', 'public_speech'],
  }),
});
export function meetingAgentDefinition(id) {
  const definition = Object.hasOwn(publicAgentDefinitions, id)
    ? publicAgentDefinitions[id]
    : Object.hasOwn(agentDefinitions, id)
      ? agentDefinitions[id]
      : null;
  return definition ?? null;
}
export const responseDestinations = Object.freeze([
  'PUBLIC_MEETING_TEXT',
  'PUBLIC_MEETING_SPEECH',
  'PRIVATE_ASSISTANT_TEXT',
  'PRIVATE_WHISPER_TEXT',
]);
export function validCheckpoint(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 3 &&
    value.schemaVersion === 1 &&
    ['ACCEPTED', 'CONTEXT_READY', 'INVOKING', 'RESULT_VALIDATED', 'COMPLETED', 'TERMINAL'].includes(
      value.stage,
    ) &&
    Number.isSafeInteger(value.generation) &&
    value.generation >= 0 &&
    value.generation <= 2
  );
}
const uuid = (v) =>
  typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
export function validMeetingAgentRoster(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    !uuid(value.meetingId) ||
    !uuid(value.workspaceId) ||
    (value.occurrenceId !== null && !uuid(value.occurrenceId)) ||
    !Array.isArray(value.agents) ||
    value.agents.length > 12 ||
    typeof value.enabled !== 'boolean' ||
    typeof value.canManage !== 'boolean'
  )
    return false;
  if (
    Object.keys(value).some(
      (k) =>
        !['enabled', 'canManage', 'workspaceId', 'meetingId', 'occurrenceId', 'agents'].includes(k),
    )
  )
    return false;
  const ids = new Set();
  return value.agents.every((a) => {
    if (
      !a ||
      !uuid(a.id) ||
      ids.has(a.id) ||
      !Object.hasOwn(publicAgentDefinitions, a.definitionId) ||
      a.definitionVersion !== '1.0.0' ||
      a.visibility !== 'PUBLIC' ||
      !['AVAILABLE', 'EXECUTING', 'SPEAKING', 'STOPPED', 'DISCONNECTED', 'FAILED'].includes(
        a.status,
      ) ||
      a.name !== publicAgentDefinitions[a.definitionId].name ||
      !Number.isSafeInteger(a.revision) ||
      a.revision < 1 ||
      a.transport !== 'shared_public_publisher'
    )
      return false;
    if (
      Object.keys(a).some(
        (k) =>
          ![
            'id',
            'definitionId',
            'definitionVersion',
            'name',
            'visibility',
            'status',
            'revision',
            'transport',
          ].includes(k),
      )
    )
      return false;
    ids.add(a.id);
    return true;
  });
}
