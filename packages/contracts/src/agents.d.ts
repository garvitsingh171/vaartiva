/** Worker-owned JSON schemas for pinned 1.0.0 agent outputs. */
export const agentSchemas: Record<string, object>;
export type AgentId = 'knowledge-specialist' | 'decision-analyst' | 'meeting-summary';

export interface AgentDefinition {
  agentId: AgentId;
  name: string;
  description: string;
  version: string;
  purpose: 'knowledge' | 'decision_analysis' | 'summary';
  capabilities: readonly string[];
  contextScopes: readonly string[];
  executionMode: 'interactive' | 'background';
  lifecycle: 'enabled' | 'deprecated' | 'disabled';
  timeoutSeconds: number;
  maxInputBytes: number;
  maxOutputBytes: number;
  maxProviderCalls: number;
  inputSchema: object;
  outputSchema: object;
}
export const agentDefinitions: Record<AgentId, AgentDefinition>;
