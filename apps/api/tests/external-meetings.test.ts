import test from 'node:test';
import assert from 'node:assert/strict';
import { providerRuntime } from '../src/modules/integration/provider-runtime.js';
import {
  externalCapabilityStatus,
  SyntheticExternalSession,
  zoomProviderGate,
} from '../src/modules/integration/external-meetings.js';
import { connectorRegistry } from '../src/modules/integration/reference.js';
import { GoogleMeetAdapter, meetName } from '../src/modules/integration/google-meet.js';
import type { ExternalParticipantRef } from '@vaartiva/contracts/integration-lifecycle';
test('external adapters resolve pinned capabilities and separate Google Meet scopes, space/occurrence identities and artifact access', async () => {
  const before = {
    CONNECTORS_ENABLED: process.env.CONNECTORS_ENABLED,
    EXTERNAL_MEETINGS_ENABLED: process.env.EXTERNAL_MEETINGS_ENABLED,
  };
  Object.assign(process.env, { CONNECTORS_ENABLED: 'true', EXTERNAL_MEETINGS_ENABLED: 'true' });
  try {
    const runtime = await providerRuntime(
        'http://app.test',
        '00000000-0000-4000-8000-000000000001',
      ),
      adapter = runtime.meet!;
    assert.ok(connectorRegistry().resolve('google-meet', '1.0.0'));
    assert.equal(externalCapabilityStatus('google-meet').artifactImport, 'SYNTHETIC_ONLY');
    assert.throws(() => externalCapabilityStatus('google-meet', '2.0.0'));
    assert.throws(() => connectorRegistry().resolve('zoom-rtms', '1.0.0'));
    const secret = await adapter.exchange('synthetic', 'verifier', AbortSignal.timeout(5000));
    assert.equal(
      secret.scopes.some((v) => v.includes('drive') || v.includes('calendar')),
      false,
    );
    assert.ok(
      adapter.authorizationUrl('state', 'challenge').includes('code_challenge_method=S256'),
    );
    const meetings = await adapter.completed(
      secret,
      'connection',
      'spaces/synthetic-space',
      undefined,
      AbortSignal.timeout(5000),
    );
    assert.equal(meetings.items[0]!.occurrenceId, 'conferenceRecords/synthetic-occurrence');
    const artifacts = await adapter.artifacts(
      secret,
      'connection',
      meetings.items[0]!.occurrenceId,
      undefined,
      AbortSignal.timeout(5000),
    );
    assert.equal(artifacts.items[0]!.importEligibility, 'SYNTHETIC_ONLY');
    const recordings = await adapter.artifacts(
      secret,
      'connection',
      meetings.items[0]!.occurrenceId,
      artifacts.nextPage!,
      AbortSignal.timeout(5000),
    );
    assert.equal(recordings.items[0]!.state, 'UNSUPPORTED');
    const bytes = await adapter.transcript(secret, artifacts.items[0]!, AbortSignal.timeout(5000));
    assert.match(bytes.toString(), /Synthetic authorized post-meeting evidence/);
    const live = new GoogleMeetAdapter(
      'google-meet',
      {
        mode: 'live',
        fetch: async () => {
          throw new Error('must not dispatch');
        },
      },
      { clientId: 'unused', clientSecret: 'unused', redirectUri: 'http://app.test' },
    );
    await assert.rejects(live.transcript(secret, artifacts.items[0]!, AbortSignal.timeout(5000)));
    await assert.rejects(
      adapter.occurrence(
        secret,
        'connection',
        meetings.items[0]!.occurrenceId,
        'spaces/unrelated',
        AbortSignal.timeout(5000),
      ),
    );
    assert.throws(() => meetName('https://evil.invalid', 'space'));
    assert.throws(() => meetName('spaces/x" OR true', 'space'));
  } finally {
    for (const [k, v] of Object.entries(before))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
});
test('Zoom provider gate cannot activate real transport even with apparent configuration and all feature flags', () => {
  const old = process.env.ZOOM_RTMS_ENABLED;
  process.env.ZOOM_RTMS_ENABLED = 'true';
  try {
    const missing = zoomProviderGate();
    assert.equal(missing.allowed, false);
    assert.ok(missing.missing.includes('CONSENT_POLICY_REQUIRED'));
    assert.ok(missing.missing.includes('REGION_NOT_APPROVED'));
    const configured = zoomProviderGate({
      providerApproval: 'synthetic-review',
      applicationId: 'synthetic-app',
      authenticationReference: 'synthetic-auth',
      region: 'approved-test-region',
      approvedRegions: ['approved-test-region'],
      purposes: ['external_transcription'],
      consentReference: 'synthetic-policy',
      retentionReference: 'synthetic-retention',
      budgetReference: 'synthetic-budget',
      ownerApproval: 'synthetic-approval',
    });
    assert.equal(configured.allowed, false);
    assert.equal(configured.realDispatchImplemented, false);
    assert.equal(configured.status, 'IMPLEMENTATION_REQUIRED');
  } finally {
    if (old === undefined) delete process.env.ZOOM_RTMS_ENABLED;
    else process.env.ZOOM_RTMS_ENABLED = old;
  }
});
test('synthetic external session validates identity, consent, duplicate delivery, bounded backpressure and revocation without media', () => {
  const session = new SyntheticExternalSession(
    'external-occurrence',
    'synthetic-external-import-v1',
  );
  session.start();
  const participant: ExternalParticipantRef = {
    provider: 'zoom-rtms',
    occurrenceId: 'external-occurrence',
    participantId: 'external-person',
    displayName: 'Synthetic participant',
    vaartivaUserId: null,
  };
  const track = {
    id: 'track',
    participant,
    kind: 'audio' as const,
    consentReference: 'synthetic-consent',
    sampleRate: 16000 as const,
    channels: 1 as const,
  };
  assert.equal(session.event('one', track), 'accepted');
  assert.equal(session.event('one', track), 'duplicate');
  assert.throws(() => session.event('two', { ...track, consentReference: null }));
  assert.throws(() =>
    session.event('two', { ...track, participant: { ...participant, occurrenceId: 'other' } }),
  );
  assert.deepEqual(session.drain(), ['one']);
  for (let i = 0; i < 32; i++) session.event(String(i), track);
  assert.throws(() => session.event('overflow', track));
  assert.equal(session.status, 'FAILED');
  session.cancel();
  assert.equal(session.status, 'CANCELLED');
  assert.throws(() => session.event('after-revoke', track));
  const normal = new SyntheticExternalSession('other', 'synthetic-external-import-v1');
  normal.start();
  normal.stop();
  assert.equal(normal.status, 'STOPPED');
});
