export type PollStatus = 'DRAFT' | 'OPEN' | 'CLOSED' | 'CANCELED';
export const pollStatuses: readonly PollStatus[];
export const pollTransitions: Record<PollStatus, readonly PollStatus[]>;
export interface PollResults {
  ballotCount: number;
  selectionCount: number;
  options: { optionId: string; count: number }[];
}
export interface Poll {
  id: string;
  question: string;
  description: string | null;
  status: PollStatus;
  revision: number;
  selectionMode: 'SINGLE' | 'MULTIPLE';
  anonymous: boolean;
  resultVisibility: 'AFTER_CLOSE' | 'HOST_ONLY';
  minSelections: number;
  maxSelections: number;
  closesAt: string | null;
  openedAt: string | null;
  closedAt: string | null;
  options: { id: string; label: string; position: number }[];
  myVote: { optionIds: string[]; submittedAt: string } | null;
  results: PollResults | null;
  capabilities: { manage: boolean; vote: boolean };
}
export interface PollPage {
  polls: Poll[];
  nextOffset: number | null;
  capabilities: { create: boolean };
}

export interface NamedBallotPage {
  ballots: { membershipId: string; name: string; submittedAt: string; optionIds: string[] }[];
  nextOffset: number | null;
}
