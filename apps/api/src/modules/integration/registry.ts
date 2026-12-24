import AjvModule, { type ValidateFunction } from 'ajv';
import { agentDefinitions, type AgentId } from '@vaartiva/contracts/agents';
import type {
  ConnectorDefinition,
  ConnectorCapability,
  Json,
} from '@vaartiva/contracts/connectors';
import { AppError } from '../../middleware/app-error.js';
const Ajv = AjvModule.default;
const invalid = () =>
  new AppError(400, 'BAD_REQUEST', 'Unsupported connector capability or input.');
export type ConnectorProposalBuilder = (
  output: unknown,
  candidateIndex: number,
) => { capabilityId: string; payload: Json };
export class ConnectorRegistry {
  readonly #builders = new Map<string, ConnectorProposalBuilder>();
  readonly #definitions = new Map<string, ConnectorDefinition>();
  readonly #validators = new Map<string, { input: ValidateFunction; output: ValidateFunction }>();
  register(definition: ConnectorDefinition, buildProposal?: ConnectorProposalBuilder) {
    const d = structuredClone(definition);
    if (
      !/^[a-z][a-z0-9-]{1,63}$/.test(d.id) ||
      d.version !== '1.0.0' ||
      this.#definitions.has(d.id) ||
      d.ownership.length !== 1 ||
      d.ownership[0] !== 'user' ||
      !['oauth2-pkce', 'synthetic', 'github-app', 'internal', 'oauth2-authorization-code'].includes(
        d.authentication,
      ) ||
      !d.capabilities.length
    )
      throw invalid();
    const validators = new Map<string, { input: ValidateFunction; output: ValidateFunction }>();
    for (const c of d.capabilities) {
      if (
        !/^[a-z][a-z0-9.-]{1,63}$/.test(c.id) ||
        c.version !== '1.0.0' ||
        validators.has(c.id) ||
        !c.agentCapability ||
        !c.purpose ||
        !['read', 'draft', 'create', 'modify', 'delete', 'communicate'].includes(c.sideEffect) ||
        !['low', 'consequential'].includes(c.risk) ||
        (c.sideEffect !== 'read' &&
          (c.approval !== 'owner' || !['proposal-only', 'approval-gated'].includes(c.execution))) ||
        (c.sideEffect === 'read' && (c.approval !== 'none' || c.execution !== 'read-only'))
      )
        throw invalid();
      for (const schema of [c.inputSchema, c.outputSchema]) {
        if (
          '$async' in schema ||
          !('type' in schema) ||
          schema.type !== 'object' ||
          !('additionalProperties' in schema) ||
          schema.additionalProperties !== false
        )
          throw invalid();
      }
      const ajv = new Ajv({ strict: true, allErrors: false, coerceTypes: false });
      validators.set(c.id, {
        input: ajv.compile(c.inputSchema),
        output: ajv.compile(c.outputSchema),
      });
    }
    this.#definitions.set(d.id, d);
    if (buildProposal) this.#builders.set(d.id, buildProposal);
    for (const [key, value] of validators) this.#validators.set(`${d.id}:${key}`, value);
  }
  buildProposal(id: string, version: string, output: unknown, candidateIndex: number) {
    this.resolve(id, version);
    const builder = this.#builders.get(id);
    if (!builder) throw invalid();
    const action = builder(output, candidateIndex);
    const cap = this.capability(id, version, action.capabilityId);
    if (cap.approval !== 'owner' || !['proposal-only', 'approval-gated'].includes(cap.execution))
      throw invalid();
    this.validate(id, action.capabilityId, 'input', action.payload);
    return action;
  }
  list() {
    return [...this.#definitions.values()].map((d) => structuredClone(d));
  }
  resolve(id: string, version: string) {
    const d = this.#definitions.get(id);
    if (!d || d.version !== version) throw invalid();
    if (!d.enabled) throw new AppError(503, 'CONNECTOR_DISABLED', 'Connector is disabled.');
    return structuredClone(d);
  }
  capability(id: string, version: string, capabilityId: string, capabilityVersion = '1.0.0') {
    const c = this.resolve(id, version).capabilities.find(
      (c) => c.id === capabilityId && c.version === capabilityVersion,
    );
    if (!c) throw invalid();
    return c;
  }
  validate(id: string, capability: string, direction: 'input' | 'output', value: unknown) {
    this.capability(id, '1.0.0', capability);
    if (
      Buffer.byteLength(JSON.stringify(value) ?? '') > 16384 ||
      !this.#validators.get(`${id}:${capability}`)?.[direction](value)
    )
      throw invalid();
  }
}
export function authorizeConnectorAgent(
  agentId: string,
  version: string,
  purpose: string,
  c: ConnectorCapability,
) {
  const agent = Object.hasOwn(agentDefinitions, agentId)
    ? agentDefinitions[agentId as AgentId]
    : undefined;
  if (
    !agent ||
    agent.version !== version ||
    agent.lifecycle !== 'enabled' ||
    agent.purpose !== purpose ||
    purpose !== c.purpose ||
    !agent.capabilities.includes(c.agentCapability)
  )
    throw new AppError(403, 'FORBIDDEN', 'Agent capability is not authorized.');
}
