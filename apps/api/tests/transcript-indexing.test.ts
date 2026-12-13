import assert from 'node:assert/strict';
import test from 'node:test';
import { indexingState } from '../src/modules/knowledge/transcript-indexing.js';
import { transcriptProducerConfigured } from '../src/modules/knowledge/transcript-ingestion.js';
test('indexing never infers consent or an implemented producer from a host request', () => {
  const input = {
    requested: true,
    policyAllowed: true,
    sessionEnded: false,
    producerAvailable: transcriptProducerConfigured({}),
    allConsented: true,
    guestOrUnknown: false,
  };
  assert.deepEqual(indexingState(input), {
    state: 'BLOCKED',
    reason: 'TRANSCRIPT_SOURCE_UNAVAILABLE',
  });
  assert.equal(indexingState({ ...input, requested: false }).state, 'DISABLED');
  assert.equal(indexingState({ ...input, sessionEnded: true }).state, 'STOPPED');
  assert.equal(indexingState({ ...input, policyAllowed: false }).reason, 'POLICY_RESTRICTED');
  assert.equal(
    indexingState({ ...input, producerAvailable: true, allConsented: false }).state,
    'AWAITING_CONSENT',
  );
  assert.equal(
    indexingState({ ...input, producerAvailable: true, guestOrUnknown: true }).state,
    'BLOCKED',
  );
});
