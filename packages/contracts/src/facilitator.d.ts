export interface FacilitatorSuggestion {
  id: string;
  type: 'facilitator.suggestion.v1';
  schemaVersion: 1;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  recipientId: string;
  audience: 'private';
  category: 'agenda_attention' | 'unresolved_decision';
  priority: 1 | 2;
  title: string;
  recommendation: string;
  source: { kind: 'agenda' | 'decision'; id: string; revision: number };
  detectedAt: string;
  expiresAt: string;
  provenance: 'structured_rule';
  status: 'available';
  actions: ['acknowledge', 'dismiss'];
}
export interface FacilitatorSnapshot {
  enabled: boolean;
  workspaceId: string;
  meetingId: string;
  occurrenceId: string | null;
  recipientId: string;
  suggestions: FacilitatorSuggestion[];
  proactiveSpeech: false;
  keywordActivation: false;
}
export declare function validFacilitatorSnapshot(value: unknown): value is FacilitatorSnapshot;
