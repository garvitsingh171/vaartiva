export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface ConnectorCapability {
  id: string;
  version: '1.0.0';
  description: string;
  inputSchema: object;
  outputSchema: object;
  requiredScopes: readonly string[];
  agentCapability: string;
  purpose: string;
  sideEffect: 'read' | 'draft' | 'create' | 'modify' | 'delete' | 'communicate';
  approval: 'none' | 'owner';
  execution: 'read-only' | 'proposal-only' | 'approval-gated';
  risk: 'low' | 'consequential';
}
export interface ConnectorDefinition {
  id: string;
  version: '1.0.0';
  name: string;
  description: string;
  authentication:
    | 'oauth2-pkce'
    | 'oauth2-authorization-code'
    | 'synthetic'
    | 'github-app'
    | 'internal';
  ownership: readonly ['user'];
  enabled: boolean;
  setupIssue?: 'OPERATOR_APPROVAL_REQUIRED' | 'CREDENTIALS_REQUIRED' | 'KEY_STORE_REQUIRED';
  simulation: boolean;
  capabilities: readonly ConnectorCapability[];
}
export interface ConnectionView {
  id: string;
  connectorId: string;
  connectorVersion: string;
  providerAccount: string;
  status: 'CONNECTED' | 'REAUTHORIZATION_REQUIRED' | 'REVOKED';
  scopes: string[];
  authorizationRevision: number;
  simulation: boolean;
  expiresAt?: string | null;
  availableCapabilities?: string[];
}
export interface ProposalEnvelope {
  schemaVersion: 1;
  id: string;
  workspaceId: string;
  requesterId: string;
  connectionId: string;
  providerAccount: string;
  authorizationRevision: number;
  connectorId: string;
  connectorVersion: string;
  capabilityId: string;
  capabilityVersion: string;
  agentId: string;
  agentVersion: string;
  executionId: string | null;
  source?: {
    kind: 'notes' | 'summary' | 'task' | 'drive' | 'external-artifact';
    id: string;
    revision: string;
    scopeId?: string;
    spaceId?: string;
    occurrenceId?: string;
    policyReference?: string;
  };
  purpose: string;
  approval: 'owner';
  sideEffect: ConnectorCapability['sideEffect'];
  risk: ConnectorCapability['risk'];
  requiredScopes: readonly string[];
  audience: 'private';
  payload: Json;
  createdAt: string;
  expiresAt: string;
}
export interface ProposalView {
  id: string;
  envelope: ProposalEnvelope;
  digest: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'INVALIDATED';
  executed: false;
}

export interface ActionResult {
  resourceId: string;
  url: string | null;
  summary: string;
  simulation: boolean;
}
export type ActionExecutionStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'RETRY_SCHEDULED'
  | 'RECONCILIATION_REQUIRED';
export interface ActionExecutionView {
  id: string;
  proposalId: string | null;
  status: ActionExecutionStatus;
  attempts: number;
  generation: number;
  dispatched: boolean;
  result: ActionResult | null;
  errorCode: string | null;
  reconciliationRequired: boolean;
  simulation: boolean;
  createdAt: string;
  completedAt: string | null;
  deadline: string;
}
