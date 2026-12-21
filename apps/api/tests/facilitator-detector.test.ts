import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { validFacilitatorSnapshot } from '@vaartiva/contracts/facilitator';
import {
  detectFacilitatorEvents,
  type FacilitatorSource,
} from '../src/modules/meeting/facilitator-detector.js';
const now = Date.parse('2026-12-21T12:00:00Z');
const scope = {
  workspaceId: randomUUID(),
  meetingId: randomUUID(),
  occurrenceId: null,
  recipientId: randomUUID(),
  active: true,
};
const source: FacilitatorSource = {
  id: randomUUID(),
  ...scope,
  title: 'Synthetic budget proposal',
  kind: 'decision',
  status: 'PROPOSED',
  revision: 1,
  updatedAt: new Date(now - 5000),
  origin: 'human',
};
const detect = (sources: FacilitatorSource[], time = now) =>
  detectFacilitatorEvents(scope, sources, time);
test('facts classify proposals without confirming them; strict contract agrees', () => {
  const suggestions = detect([
    source,
    { ...source, id: randomUUID(), kind: 'agenda', status: 'IN_PROGRESS' },
  ]);
  assert.deepEqual(
    suggestions.map((s) => s.category),
    ['unresolved_decision', 'agenda_attention'],
  );
  const wire = {
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId,
    occurrenceId: scope.occurrenceId,
    recipientId: scope.recipientId,
    enabled: true,
    suggestions,
    proactiveSpeech: false,
    keywordActivation: false,
  };
  assert.equal(validFacilitatorSnapshot(wire), true);
  const spec = parse(
    readFileSync(
      new URL('../../../packages/contracts/openapi/business-api.yaml', import.meta.url),
      'utf8',
    ),
  );
  const schema = spec.components.schemas.FacilitatorSnapshot;
  const validate = new Ajv2020({ strict: false, validateFormats: false }).compile({
    ...schema,
    properties: {
      ...schema.properties,
      suggestions: {
        ...schema.properties.suggestions,
        items: spec.components.schemas.FacilitatorSuggestion,
      },
    },
  });
  assert.equal(validate(wire), true, JSON.stringify(validate.errors));
  assert.equal(validFacilitatorSnapshot({ ...wire, proactiveSpeech: true }), false);
  assert.equal(
    validFacilitatorSnapshot({ ...wire, suggestions: [...suggestions, suggestions[0]] }),
    false,
  );
  assert.equal(
    validFacilitatorSnapshot({
      ...wire,
      suggestions: [{ ...suggestions[0], recipientId: randomUUID() }],
    }),
    false,
  );
});
test('strict consumer rejects audience expansion, invented actions and malformed source bindings', () => {
  const s = detect([source])[0]!;
  const wire = {
    workspaceId: scope.workspaceId,
    meetingId: scope.meetingId,
    occurrenceId: null,
    recipientId: scope.recipientId,
    enabled: true,
    suggestions: [s],
    proactiveSpeech: false,
    keywordActivation: false,
  };
  for (const change of [
    { audience: 'public' },
    { actions: ['accept'] },
    { provenance: 'model' },
    { source: { ...s.source, id: 'invalid' } },
    { priority: 0.99 },
    { expiresAt: s.detectedAt },
    { type: 'facilitator.suggestion.v2' },
    { title: 'x'.repeat(201) },
    { privatePrompt: 'untrusted' },
  ])
    assert.equal(validFacilitatorSnapshot({ ...wire, suggestions: [{ ...s, ...change }] }), false);
  assert.equal(
    validFacilitatorSnapshot({ ...wire, suggestions: [{ ...s, title: '😀'.repeat(200) }] }),
    true,
  );
  assert.equal(validFacilitatorSnapshot({ ...wire, enabled: false }), false);
});
test('synthetic bounded projection measurement (not a production load claim)', (t) => {
  const sources = Array.from({ length: 100 }, () => ({ ...source, id: randomUUID() }));
  const started = performance.now();
  let emitted = 0;
  for (let i = 0; i < 1000; i++) emitted += detect(sources).length;
  assert.equal(emitted, 2000);
  t.diagnostic(
    `1000 projections of 100 synthetic sources: ${(performance.now() - started).toFixed(2)} ms; zero provider calls.`,
  );
});
test('current-state reconciliation suppresses replay and stale revisions in either order', () => {
  const completed = { ...source, revision: 2, status: 'ACCEPTED' };
  assert.equal(detect([source, source]).length, 1);
  assert.deepEqual(detect([completed, source]), []);
  assert.deepEqual(detect([source, completed]), []);
  const agent = { ...source, revision: 3, origin: 'agent' as const };
  assert.deepEqual(detect([agent, source]), []);
  assert.deepEqual(detect([source, agent]), []);
  assert.deepEqual(detect([source, { ...source, status: 'ACCEPTED' }]), []);
  assert.deepEqual(detect([]), []); // deletion/invalidation
});
test('scope, source origin, closed meetings, expiry and debounce fail closed', () => {
  for (const change of [
    { origin: 'agent' as const },
    { origin: 'unknown' as const },
    { workspaceId: randomUUID() },
    { meetingId: randomUUID() },
    { occurrenceId: randomUUID() },
    { revision: 0 },
    { updatedAt: new Date(now + 1) },
    { updatedAt: new Date(now - 900000) },
    { updatedAt: new Date(now - 1000) },
    { updatedAt: new Date(NaN) },
    { kind: 'agenda' as const, status: 'PENDING' },
  ])
    assert.deepEqual(detect([{ ...source, ...change }]), []);
  assert.deepEqual(detectFacilitatorEvents({ ...scope, active: false }, [source], now), []);
});
test('priority and category limits bound resource use without provider calls', () => {
  const sources = Array.from({ length: 100 }, (_, i) => ({
    ...source,
    id: randomUUID(),
    ...(i % 2 ? { kind: 'agenda' as const, status: 'IN_PROGRESS' } : {}),
  }));
  assert.equal(detect(sources).length, 4);
  assert.equal(detect([...sources, source]).length, 0);
  assert.deepEqual(
    detect(sources).map((s) => s.id),
    detect(sources.reverse()).map((s) => s.id),
  );
});
