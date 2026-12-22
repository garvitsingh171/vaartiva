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
  execution: 'read-only' | 'proposal-only';
  risk: 'low' | 'consequential';
}
export interface ConnectorDefinition {
  id: string;
  version: '1.0.0';
  name: string;
  description: string;
  authentication: 'oauth2-pkce' | 'synthetic';
  ownership: readonly ['user'];
  enabled: boolean;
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
  executionId: string;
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
