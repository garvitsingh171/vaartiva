import type { ActionExecutionStatus, ActionResult, ProposalEnvelope } from './connectors.js';

export type SyncStatus =
  | 'IDLE'
  | 'QUEUED'
  | 'RUNNING'
  | 'RETRY_SCHEDULED'
  | 'FAILED'
  | 'INVALIDATED'
  | 'CANCELLED';
export interface SyncScopeView {
  id: string;
  connectionId: string;
  connectorId: string;
  resourceType: 'issues' | 'events' | 'lifecycle';
  resourceId: string;
  status: SyncStatus;
  generation: number;
  attempts: number;
  pages: number;
  lastSuccessAt: string | null;
  errorCode: string | null;
  recordCount: number;
  pendingEvents: number;
  simulation: boolean;
  canSynchronize: boolean;
}
export interface IntegrationHealth {
  connectionId: string;
  availability:
    | 'ACTIVE'
    | 'REAUTHORIZATION_REQUIRED'
    | 'REVOKED'
    | 'CAPABILITY_DISABLED'
    | 'CONFIGURATION_REQUIRED';
  realExecution: 'DISABLED' | 'OPERATOR_APPROVAL_REQUIRED';
  synchronization: 'SUPPORTED' | 'UNAVAILABLE';
  scopes: SyncScopeView[];
}
export interface ActionHistoryItem {
  proposalId: string;
  title: string;
  connectorId: string;
  origin: string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'INVALIDATED';
  executionStatus: ActionExecutionStatus | null;
  executionId: string | null;
  createdAt: string;
  completedAt: string | null;
  errorCode: string | null;
  result: ActionResult | null;
  sourceAvailable: boolean;
}
export interface HistoryPage {
  items: ActionHistoryItem[];
  nextCursor: string | null;
}
export interface ActionHistoryDetail {
  item: ActionHistoryItem;
  envelope: ProposalEnvelope | null;
  digest: string | null;
}
export interface IntegrationAuditItem {
  id: string;
  action: string;
  targetId: string | null;
  occurredAt: string;
  category: 'OWN_ACTIVITY' | 'SECURITY';
}
export type ExternalProvider = 'google-meet' | 'zoom-rtms';
export interface ExternalMeetingRef {
  schemaVersion: 1;
  provider: ExternalProvider;
  connectionId: string;
  spaceId: string;
  occurrenceId: string;
  title: string;
  startTime: string;
  endTime: string;
}
export interface ExternalParticipantRef {
  provider: ExternalProvider;
  occurrenceId: string;
  participantId: string;
  displayName: string | null;
  // Provider identity never implies a Vaartiva user or consent.
  vaartivaUserId: null;
}
export interface ExternalArtifactRef {
  schemaVersion: 1;
  provider: ExternalProvider;
  connectionId: string;
  occurrenceId: string;
  id: string;
  kind: 'transcript' | 'recording';
  revision: string;
  state: 'AVAILABLE' | 'PENDING' | 'UNSUPPORTED';
  importEligibility: 'SYNTHETIC_ONLY' | 'CONSENT_POLICY_REQUIRED' | 'UNSUPPORTED';
}
export interface ExternalCapabilityStatus {
  adapterId: ExternalProvider;
  version: '1.0.0';
  simulation: boolean;
  discovery: 'ENABLED' | 'DISABLED';
  artifactImport: 'SYNTHETIC_ONLY' | 'POLICY_REQUIRED' | 'UNSUPPORTED';
  liveMedia: 'UNSUPPORTED' | 'APPROVAL_REQUIRED';
  approvalRequirements: string[];
}
export interface ProviderGate {
  provider: 'zoom-rtms';
  allowed: false;
  status: 'DISABLED' | 'APPROVAL_REQUIRED' | 'IMPLEMENTATION_REQUIRED';
  missing: string[];
  realDispatchImplemented: false;
}
