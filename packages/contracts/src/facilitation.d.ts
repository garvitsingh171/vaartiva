export type FacilitationPurpose = 'PROACTIVE_FACILITATION' | 'KEYWORD_ACTIVATION';
export interface FacilitationStatus {
  keywordPhrases: string[];
  sessionId: string;
  meetingId: string;
  workspaceId: string;
  policyVersion: string;
  notice: string;
  revision: number;
  proactiveEnabled: boolean;
  keywordEnabled: boolean;
  proactiveAllowed: boolean;
  keywordAllowed: boolean;
  canManage: boolean;
  ended: boolean;
  available: boolean;
  localOnly: boolean;
  consents: Record<
    FacilitationPurpose,
    { decision: 'GRANTED' | 'DENIED' | 'WITHDRAWN' | 'UNKNOWN'; revision: string }
  >;
}
export declare function validFacilitationStatus(v: unknown): v is FacilitationStatus;
