import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  approveProviderTrial,
  previewProviderTrial,
  runProviderTrial,
} from '../../scripts/configure-provider-acceptance.mjs';
import { discoveryFixture } from './discovery-fixture.mjs';

function plan(overrides = {}) {
  return {
    capability: 'text',
    projectId: 'proj_fictional',
    budgetMicroUsd: 1_000_000,
    inputRate: 250_000,
    outputRate: 750_000,
    pricingRef: 'test-price-v1',
    expiresAt: new Date(Date.now() + 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...overrides,
  };
}

test('Global preview enforces scope, rates, expiry and the dollar cap', async () => {
  const config = plan();
  const preview = await previewProviderTrial(config);
  assert.equal(preview.region, 'global');
  assert.equal(preview.maxRequests, 1);
  assert.equal(preview.reservedMicroUsd, 262_596);
  assert.equal((await previewProviderTrial(config)).planHash, preview.planHash);
  await assert.rejects(previewProviderTrial({ ...config, transcript: 'anything' }), /exactly/);
  await assert.rejects(previewProviderTrial({ ...config, budgetMicroUsd: 1_000_001 }), /cap/);
  await assert.rejects(previewProviderTrial({ ...config, inputRate: 1 }), /floors/);
  await assert.rejects(previewProviderTrial({ ...config, budgetMicroUsd: 262_595 }), /cover/);
  await assert.rejects(
    previewProviderTrial({ ...config, expiresAt: '2020-01-01T00:00:00Z' }),
    /expiry/,
  );
});

test(
  'Global approval fences runtime roles, replay, revocation and competing executions',
  { timeout: 45000 },
  async (t) => {
    const f = await discoveryFixture(t);
    const config = plan();
    const reviewed = await previewProviderTrial(config);
    const approve = (ref = randomUUID()) =>
      approveProviderTrial(f.owner, config, ref, reviewed.planHash);
    await assert.rejects(
      approveProviderTrial(f.owner, config, randomUUID(), 'invalid'),
      /preview hash/,
    );
    const ref = randomUUID();
    const { trialId } = await approve(ref);
    await assert.rejects(approve(ref), { code: '23505' });
    await assert.rejects(f.as(0, (tx) => tx.$queryRaw`SELECT * FROM provider_acceptance_trials`));
    let requests = 0;
    const prepare = async () => async (envelope) => {
      requests += 1;
      assert.equal(envelope.fixtureHash, reviewed.fixtureHash);
      assert.equal(envelope.projectId, config.projectId);
      return { passed: true, inputTokens: 23, outputTokens: 2 };
    };
    const attempts = await Promise.allSettled([
      runProviderTrial(f.owner, trialId, prepare),
      runProviderTrial(f.owner, trialId, prepare),
    ]);
    assert.equal(requests, 1);
    assert.equal(attempts.filter((attempt) => attempt.status === 'rejected').length, 1);
    assert.equal(attempts.find((attempt) => attempt.status === 'fulfilled').value.status, 'PASSED');

    const uncertain = await approve();
    const failed = await runProviderTrial(f.owner, uncertain.trialId, async () => async () => {
      throw new Error('possible provider charge');
    });
    assert.equal(failed.status, 'UNCERTAIN');
    assert.equal(failed.estimatedMicroUsd, null);
    assert.equal(failed.reservedMicroUsd, reviewed.reservedMicroUsd);
    await assert.rejects(runProviderTrial(f.owner, uncertain.trialId, prepare), /attempted/);

    const revoked = await approve();
    await f.owner.query('UPDATE provider_acceptance_trials SET revoked_at=now() WHERE id=$1', [
      revoked.trialId,
    ]);
    await assert.rejects(runProviderTrial(f.owner, revoked.trialId, prepare), /unavailable/);
    const expiring = await approve();
    await f.owner.query(
      "UPDATE provider_acceptance_trials SET expires_at=clock_timestamp()+interval '5 seconds' WHERE id=$1",
      [expiring.trialId],
    );
    await assert.rejects(runProviderTrial(f.owner, expiring.trialId, prepare), /expiry/);
    assert.equal(requests, 1);
  },
);
