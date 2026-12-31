import manifest from './agent-configurations.json' with { type: 'json' };
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export const agentConfigurations = freeze(manifest);
export function defaultAgentConfiguration(agent, version, provider = 'mock-local') {
  if (!['mock-local', 'openai'].includes(provider)) throw new TypeError('Unsupported provider');
  const profiles =
    provider === 'openai' ? agentConfigurations.openai : agentConfigurations.defaults;
  const value = Object.hasOwn(profiles, agent) ? profiles[agent] : null;
  if (!value || value.agentVersion !== version)
    throw new TypeError('Unsupported pinned agent configuration');
  return value;
}
export function pinnedAgentConfiguration(usage, agent, version) {
  const expected = defaultAgentConfiguration(agent, version, usage?.configuration?.providerId);
  const value =
    usage && typeof usage === 'object' && 'configuration' in usage ? usage.configuration : expected;
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== Object.keys(expected).length ||
    Object.keys(expected).some((k) => value[k] !== expected[k])
  )
    throw new TypeError('Configuration provenance mismatch');
  return expected;
}
