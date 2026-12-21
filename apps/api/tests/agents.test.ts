import { validateAgentResult } from '../src/modules/meeting/agent-worker.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { agentId, agentConfiguration } from '../src/modules/meeting/agent-execution.service.js';

const source = {
  reference: 'source-0',
  text: 'Synthetic source',
  evidence: {
    type: 'DOCUMENT_VERSION' as const,
    documentId: '00000000-0000-4000-8000-000000000001',
    citation: {
      versionId: '00000000-0000-4000-8000-000000000002',
      runId: '00000000-0000-4000-8000-000000000003',
      block: 0,
      start: 0,
      end: 16,
    },
  },
};
const valid = {
  status: 'answered',
  claims: [{ text: 'Synthetic claim', evidence: ['source-0'] }],
  limitations: [],
};
test('agent contracts validate evidence and reject provider-controlled fields', () => {
  assert.equal(validateAgentResult('knowledge-specialist', valid, [source]), valid);
  for (const invalid of [
    { ...valid, status: 'approved' },
    { ...valid, claims: [{ text: 'Fabricated reference', evidence: ['source-1'] }] },
    { ...valid, claims: [{ text: 'x'.repeat(2001), evidence: ['source-0'] }] },
    { ...valid, tool: 'shell' },
    { ...valid, claims: [{ text: 'No evidence', evidence: [] }] },
  ])
    assert.throws(() => validateAgentResult('knowledge-specialist', invalid, [source]));
  assert.throws(() => agentId('__proto__'));
  assert.throws(() => agentId('external-agent'));
});
test('decision schema cannot approve, assign owners, deadlines or fabricate classifications', () => {
  const candidate = {
    title: 'Synthetic topic',
    classification: 'disputed',
    problem: 'Conflicting options',
    proposed_decision: null,
    alternatives: [],
    rationale: 'Disagreement',
    risks: [],
    assumptions: [],
    open_questions: [],
    evidence: ['source-0'],
    owner: null,
    approval: 'unconfirmed',
  };
  validateAgentResult('decision-analyst', { candidates: [candidate], limitations: [] }, [source]);
  for (const change of [
    { classification: 'confirmed' },
    { approval: 'approved' },
    { owner: 'invented' },
    { deadline: 'tomorrow' },
  ])
    assert.throws(() =>
      validateAgentResult(
        'decision-analyst',
        { candidates: [{ ...candidate, ...change }], limitations: [] },
        [source],
      ),
    );
});
test('production activation remains denied even with opt-in flags', () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    AGENTS_ENABLED: process.env.AGENTS_ENABLED,
    ASSISTANT_PROVIDER: process.env.ASSISTANT_PROVIDER,
  };
  try {
    Object.assign(process.env, {
      NODE_ENV: 'production',
      AGENTS_ENABLED: 'true',
      ASSISTANT_PROVIDER: 'mock',
    });
    assert.throws(() => agentConfiguration());
  } finally {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});
