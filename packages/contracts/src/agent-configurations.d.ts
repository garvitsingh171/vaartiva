export interface AgentConfigurationProvenance {
  readonly configurationId: string;
  readonly configurationVersion: string;
  readonly configurationHash: string;
  readonly modelConfigurationId: string;
  readonly modelConfigurationVersion: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly modelRevision: string | null;
  readonly region: string;
  readonly promptId: string;
  readonly promptVersion: string;
  readonly promptHash: string;
  readonly outputSchemaVersion: string;
  readonly outputSchemaHash: string;
  readonly contextVersion: string;
  readonly agentId: string;
  readonly agentVersion: string;
}
export const agentConfigurations: Readonly<{
  schemaVersion: number;
  openai: Readonly<Record<string, AgentConfigurationProvenance>>;
  defaults: Readonly<Record<string, AgentConfigurationProvenance>>;
  promotion: 'BLOCKED';
}>;
export function defaultAgentConfiguration(
  agent: string,
  version: string,
  provider?: 'openai' | 'mock-local',
): AgentConfigurationProvenance;
export function pinnedAgentConfiguration(
  usage: unknown,
  agent: string,
  version: string,
): AgentConfigurationProvenance;
