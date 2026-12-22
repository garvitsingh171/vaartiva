import type { EvidenceReference } from './knowledge.js';
export interface PrivateAssistantMessage {
  destination?: 'PRIVATE_ASSISTANT_TEXT' | 'PRIVATE_WHISPER_TEXT';
  representation?: string | null;
  id: string;
  question: string;
  createdAt: string;
  status:
    | 'QUEUED'
    | 'PROCESSING'
    | 'COMPLETED'
    | 'FAILED'
    | 'CANCELLED'
    | 'TIMED_OUT'
    | 'INVALIDATED';
  response: {
    claims?: { text: string; evidence: string[] }[];
    candidates?: {
      title: string;
      problem: string;
      proposed_decision: string | null;
      evidence: string[];
    }[];
    limitations: string[];
  } | null;
  sources: { reference: string; evidence: EvidenceReference }[];
  agentId: string | null;
  executionId?: string | null;
  simulation: boolean;
}
export interface PrivateAssistantSnapshot {
  id: string;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  ownerId: string;
  audience: 'private';
  messages: PrivateAssistantMessage[];
}
export declare function validPrivateSnapshot(v: unknown): v is PrivateAssistantSnapshot;
