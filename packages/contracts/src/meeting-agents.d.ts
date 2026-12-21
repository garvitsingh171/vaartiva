export type ResponseDestination =
  | 'PUBLIC_MEETING_TEXT'
  | 'PUBLIC_MEETING_SPEECH'
  | 'PRIVATE_ASSISTANT_TEXT'
  | 'PRIVATE_WHISPER_TEXT';
export interface AgentCheckpoint {
  schemaVersion: 1;
  stage: 'ACCEPTED' | 'CONTEXT_READY' | 'INVOKING' | 'RESULT_VALIDATED' | 'COMPLETED' | 'TERMINAL';
  generation: number;
}
export interface PublicAgentDefinition {
  name: string;
  version: string;
  category: 'agenda_attention' | 'unresolved_decision';
  capabilities: readonly string[];
}
export const publicAgentDefinitions: Readonly<Record<string, PublicAgentDefinition>>;
export function meetingAgentDefinition(
  id: string,
): { name: string; version: string; capabilities: readonly string[] } | null;
export const responseDestinations: readonly ResponseDestination[];
export function validCheckpoint(v: unknown): v is AgentCheckpoint;
export interface MeetingAgentRoster {
  enabled: boolean;
  canManage: boolean;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  agents: {
    id: string;
    definitionId: string;
    definitionVersion: string;
    name: string;
    visibility: 'PUBLIC';
    status: string;
    revision: number;
    transport: 'shared_public_publisher';
  }[];
}
export function validMeetingAgentRoster(v: unknown): v is MeetingAgentRoster;
