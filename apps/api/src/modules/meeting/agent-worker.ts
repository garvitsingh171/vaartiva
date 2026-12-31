import { pinnedAgentConfiguration } from '@vaartiva/contracts/agent-configurations';
import { createHash } from 'node:crypto';
import { Ajv } from 'ajv';
import { agentSchemas } from '@vaartiva/contracts/agents';
import { Prisma, type AgentExecution } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { signWorkerToken, workerConfig } from '../../integrations/ai-worker/client.js';
import type { AgentSource } from './agent-context.js';
const validators = Object.fromEntries(
  Object.entries(agentSchemas).map(([id, schema]) => [
    id,
    new Ajv({ strict: false }).compile(schema),
  ]),
);
export function validateAgentResult(agent: string, value: unknown, sources: AgentSource[]) {
  const validate = validators[agent];
  if (!validate || !validate(value))
    throw new AppError(502, 'INVALID_OUTPUT', 'Invalid structured agent output.');
  const allowed = new Set(sources.map((s) => s.reference));
  function visit(v: unknown): void {
    if (Array.isArray(v)) {
      for (const c of v) visit(c);
      return;
    }
    if (v && typeof v === 'object')
      for (const [key, c] of Object.entries(v)) {
        if (
          key === 'evidence' &&
          (!Array.isArray(c) || !c.length || c.some((r) => !allowed.has(r)))
        )
          throw new AppError(502, 'INVALID_EVIDENCE', 'Invalid agent evidence.');
        visit(c);
      }
  }
  visit(value);
  if (
    agent === 'knowledge-specialist' &&
    value &&
    typeof value === 'object' &&
    'status' in value &&
    'claims' in value &&
    Array.isArray(value.claims) &&
    (value.status === 'answered') !== Boolean(value.claims.length)
  )
    throw new AppError(502, 'INVALID_OUTPUT', 'Knowledge status disagrees with evidence claims.');
  return value as Prisma.InputJsonValue;
}
export async function invokeAgent(row: AgentExecution, sources: AgentSource[]) {
  const configuration = pinnedAgentConfiguration(row.usage, row.agentId, row.version);
  const body = JSON.stringify({
    request: {
      execution_id: row.id,
      correlation_id: row.id,
      agent_id: row.agentId,
      version: row.version,
      workspace_id: row.workspaceId,
      meeting_id: row.meetingId,
      occurrence_id: row.occurrenceId,
      audience: row.audience,
      purpose: row.purpose,
      payload: { question: row.question },
    },
    sources,
    configuration_id: configuration.configurationId,
    configuration_version: configuration.configurationVersion,
    attempt: row.attempts,
    ...(row.ownershipGeneration
      ? {
          ownership_generation: row.ownershipGeneration,
          checkpoint: { schemaVersion: 1, stage: 'INVOKING', generation: row.ownershipGeneration },
          agent_instance_id: row.agentInstanceId,
          destination: row.destination,
        }
      : {}),
    expires_at: Math.min(row.deadline.getTime() / 1000, Date.now() / 1000 + 30),
  });
  const c = workerConfig(),
    token = await signWorkerToken(
      c,
      createHash('sha256').update(body).digest('hex'),
      'agents:execute',
    );
  const response = await fetch(`${c.url}/internal/agents/execute`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(32000),
  });
  const pieces: Uint8Array[] = [];
  let size = 0;
  if (!response.body) throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Worker unavailable.');
  for await (const piece of response.body) {
    size += piece.length;
    if (size > 64000) throw new AppError(502, 'INVALID_OUTPUT', 'Worker output exceeds limits.');
    pieces.push(piece);
  }
  const result: unknown = JSON.parse(Buffer.concat(pieces).toString('utf8'));
  if (!response.ok) {
    const detail =
      result && typeof result === 'object' && 'detail' in result ? result.detail : null;
    const permanent = new Set([
      'INVALID_OUTPUT',
      'INVALID_EVIDENCE',
      'EXECUTION_DENIED',
      'CANCELLED',
      'TIMED_OUT',
      'CONTEXT_BUDGET_EXCEEDED',
      'OUTPUT_BUDGET_EXCEEDED',
      'PROCESSING_DISABLED',
      'UNSUPPORTED_AGENT_VERSION',
      'INPUT_LIMIT',
      'DUPLICATE_DISPATCH',
      'INVALID_INPUT',
    ]);
    if (typeof detail === 'string' && permanent.has(detail))
      throw new AppError(422, detail, 'Agent execution rejected.');
    if (response.status === 401 || response.status === 403)
      throw new AppError(403, 'EXECUTION_DENIED', 'Agent execution rejected.');
    throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Agent inference unavailable.');
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !('execution_id' in result) ||
    result.execution_id !== row.id ||
    !('version' in result) ||
    result.version !== row.version ||
    !('output' in result) ||
    !('simulation' in result) ||
    result.simulation !== (configuration.providerId === 'mock-local') ||
    (configuration.providerId === 'openai' && !('configuration' in result))
  )
    throw new AppError(502, 'INVALID_OUTPUT', 'Worker binding mismatch.');
  const usage =
    'usage' in result && result.usage && typeof result.usage === 'object' ? result.usage : {};
  const normalized: Record<string, number | null> = {};
  for (const key of ['input_tokens', 'output_tokens']) {
    const value = Reflect.get(usage, key);
    if (
      value !== undefined &&
      value !== null &&
      (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1000000)
    )
      throw new AppError(502, 'INVALID_OUTPUT', 'Invalid usage metadata.');
    normalized[key] = typeof value === 'number' ? value : null;
  }
  if ('configuration' in result) {
    try {
      const actual = pinnedAgentConfiguration(
        { configuration: result.configuration },
        row.agentId,
        row.version,
      );
      if (actual !== configuration) throw new Error('Provider changed');
    } catch {
      throw new AppError(502, 'INVALID_OUTPUT', 'Worker configuration mismatch.');
    }
  }
  return {
    output: result.output,
    usage: {
      ...normalized,
      configuration,
      provenanceSource: 'configuration' in result ? 'WORKER_CONFIRMED' : 'API_PINNED_LEGACY_WORKER',
    },
  };
}

export async function cancelAgentWorker(id: string) {
  const c = workerConfig(),
    body = JSON.stringify({ execution_id: id });
  const token = await signWorkerToken(
    c,
    createHash('sha256').update(body).digest('hex'),
    'agents:execute',
  );
  const result = await fetch(`${c.url}/internal/agents/cancel`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(1000),
  });
  if (!result.ok) throw Error('Cancellation unavailable');
}
