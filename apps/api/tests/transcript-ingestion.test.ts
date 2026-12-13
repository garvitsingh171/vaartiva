import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import {
  finalizedTranscriptBatch,
  transcriptProducerConfigured,
  authenticateTranscriptProducer,
  verifyTranscriptGrant,
} from '../src/modules/knowledge/transcript-ingestion.js';
const segment = {
  segmentKey: randomUUID(),
  revision: 1,
  speakerMembershipId: randomUUID(),
  startedAt: '2026-12-13T00:00:00.000Z',
  endedAt: '2026-12-13T00:00:01.000Z',
  text: 'बजट 🙂 approved',
  final: true,
};
test('transcript ingress validates finalized attributed immutable revisions and bounded batches', () => {
  assert.deepEqual(finalizedTranscriptBatch({ segments: [segment] }), [segment]);
  for (const value of [
    { segments: [] },
    { segments: Array(17).fill(segment) },
    { segments: [segment, segment] },
    { segments: [{ ...segment, final: false }] },
    { segments: [{ ...segment, text: 'x'.repeat(8001) }] },
    { segments: [{ ...segment, revision: 0 }] },
    { segments: [{ ...segment, speakerMembershipId: 'unknown' }] },
    { segments: [{ ...segment, startedAt: '2026-02-31T00:00:00.000Z' }] },
    { segments: [{ ...segment, endedAt: segment.startedAt }] },
    { segments: [{ ...segment, userId: randomUUID() }] },
  ])
    assert.throws(() => finalizedTranscriptBatch(value));
});
test('transcript producer credentials remain disabled unless independently configured', () => {
  assert.equal(transcriptProducerConfigured({}), false);
  assert.equal(
    transcriptProducerConfigured({
      TRANSCRIPT_PRODUCER_KEY: 'x'.repeat(32),
      TRANSCRIPT_GRANT_SECRET: 'x'.repeat(32),
    }),
    false,
  );
});
test('producer identity cannot replace a short-lived session grant; forged audience and expired grants deny', async () => {
  const key = process.env.TRANSCRIPT_PRODUCER_KEY,
    secret = process.env.TRANSCRIPT_GRANT_SECRET;
  process.env.TRANSCRIPT_PRODUCER_KEY = 'unit-producer-key-independent-32-bytes';
  process.env.TRANSCRIPT_GRANT_SECRET = 'unit-api-only-grant-secret-independent-32';
  try {
    assert.throws(() => authenticateTranscriptProducer('forged'));
    authenticateTranscriptProducer(process.env.TRANSCRIPT_PRODUCER_KEY);
    await assert.rejects(verifyTranscriptGrant(undefined));
    const sign = (aud: string, expires: number) =>
      new SignJWT({
        workspaceId: randomUUID(),
        meetingId: randomUUID(),
        sessionId: randomUUID(),
        userSessionId: randomUUID(),
        revision: 2,
      })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(randomUUID())
        .setIssuer('vaartiva-api')
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime(expires)
        .sign(new TextEncoder().encode(process.env.TRANSCRIPT_GRANT_SECRET));
    const now = Math.floor(Date.now() / 1000);
    await assert.rejects(verifyTranscriptGrant(await sign('wrong-service', now + 60)));
    await assert.rejects(
      verifyTranscriptGrant(await sign('vaartiva-transcript-ingestion', now - 1)),
    );
    const valid = await verifyTranscriptGrant(
      await sign('vaartiva-transcript-ingestion', now + 60),
    );
    assert.equal(valid.revision, 2);
    assert.equal(valid.principal.kind, 'registered');
  } finally {
    if (key === undefined) delete process.env.TRANSCRIPT_PRODUCER_KEY;
    else process.env.TRANSCRIPT_PRODUCER_KEY = key;
    if (secret === undefined) delete process.env.TRANSCRIPT_GRANT_SECRET;
    else process.env.TRANSCRIPT_GRANT_SECRET = secret;
  }
});
