import assert from 'node:assert/strict';
import test from 'node:test';
import { agentSources } from '../../dist/modules/meeting/agent-context.js';
import { resolveEvidence } from '../../dist/modules/knowledge/evidence.js';
import { discoveryFixture, seedKnowledge } from './discovery-fixture.mjs';

// Fictional, deterministic, no external generation or embedding provider.
const documents = [
  ['Atlas launch', 'Atlas launch is on 14 March. Ship the tablet client first.'],
  ['Orchid API', 'Orchid retries failed API requests three times.'],
  ['संगम', 'संगम की बैठक मंगलवार को है।'],
  ['Monsoon rollout', 'Monsoon deployment ke liye staging cluster chahiye.'],
  ['Atlas catering', 'Atlas lunch orders close at noon.'],
];
const questions = [
  ['When is Atlas launch?', 0, '14 March'],
  ['Orchid API retries', 1, 'three times'],
  ['संगम की बैठक कब है?', 2, 'मंगलवार'],
  ['Monsoon deployment ke liye kya chahiye?', 3, 'staging cluster'],
  ['Which client ships first?', 0, 'tablet client'],
  ['Atlas lunch orders', 4, 'noon'],
  ['How many retries for Orchid?', 1, 'three times'],
  ['When is the go-live date?', 0, '14 March'],
  ['बरसात के लिए कौन सा वातावरण चाहिए?', 3, 'staging cluster'],
  ['Which client will Atlas ship?', 0, 'tablet client'],
];

test('RAG evaluation on the actual authorized text retrieval and citation path', async (t) => {
  process.env.EMBEDDING_ENABLED = 'false';
  const f = await discoveryFixture(t);
  const shared = [];
  for (const [title, text] of documents)
    shared.push(await seedKnowledge(f, { title, text, visibility: 'ORGANIZATION' }));
  const hidden = [
    await seedKnowledge(f, { title: 'Atlas launch', text: 'Confidential Atlas launch expenses.' }),
    await seedKnowledge(f, {
      title: 'Orchid API',
      text: 'Confidential Orchid API retries.',
      ownerIndex: 2,
    }),
  ];
  const get = (question) =>
    agentSources(f.db, f.users[1], { workspaceId: f.workspaceId }, question);
  let hits = 0,
    reciprocal = 0,
    grounded = 0,
    correct = 0,
    citations = 0;
  for (const [question, expected, answer] of questions) {
    const results = (await get(question)).slice(0, 3);
    const rank =
      results.findIndex((r) => r.evidence.documentId === shared[expected].documentId) + 1;
    if (rank) {
      hits++;
      reciprocal += 1 / rank;
      if (results[rank - 1].text.includes(answer)) grounded++;
    }
    for (const source of results) {
      assert.ok(!hidden.some((d) => d.documentId === source.evidence.documentId));
      const resolved = await resolveEvidence(f.db, f.users[1], f.workspaceId, source.evidence);
      citations++;
      if (resolved.available && resolved.text === source.text) correct++;
    }
  }
  assert.deepEqual(await get('xylophonequartz'), []);
  for (const doc of hidden) {
    const sources = await get(doc === hidden[0] ? 'Atlas launch' : 'Orchid API');
    assert.ok(sources.length > 0 && sources.every((r) => r.evidence.documentId !== doc.documentId));
  }
  console.info(
    JSON.stringify({
      questions: questions.length,
      recallAt3: hits / questions.length,
      mrrAt3: reciprocal / questions.length,
      correct,
      citations,
      answerInEvidence: grounded,
      scopeChecks: 2,
    }),
  );
  assert.ok(hits >= 7);
  assert.equal(grounded, hits);
  assert.equal(correct, citations);
});
