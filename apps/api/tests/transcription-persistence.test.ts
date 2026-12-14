import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { captureEvent } from '../src/modules/meeting/transcription-persistence.js';

test('finalized capture contracts reject partials, invalid ranges, unbounded text and untrusted metadata', () => {
  const e = {
    eventId: randomUUID(),
    kind: 'FINAL',
    final: true,
    startedAt: '2026-12-14T10:00:00.000Z',
    endedAt: '2026-12-14T10:00:00.001Z',
    text: 'Synthetic speech 🙂',
    language: 'en-IN',
  };
  assert.deepEqual(captureEvent(e), e);
  assert.equal(captureEvent({ ...e, confidence: 0.93 }).kind, 'FINAL');
  for (const change of [
    { final: false },
    { startedAt: null },
    { endedAt: e.startedAt },
    { endedAt: '2026-02-30T10:00:00.000Z' },
    { text: 'x'.repeat(8001) },
    { text: '\u0000' },
    { speakerId: randomUUID() },
    { language: 'secret key with spaces' },
    { text: ' ' },
    { confidence: -0.1 },
    { confidence: 1.1 },
    { confidence: Number.NaN },
    { confidence: true },
  ])
    assert.throws(() => captureEvent({ ...e, ...change }));
});
test('gaps permit explicitly unknown boundaries and carry no speech or arbitrary diagnostics', () => {
  const e = {
    eventId: randomUUID(),
    kind: 'GAP',
    reason: 'WORKER_INTERRUPTED',
    startedAt: null,
    endedAt: null,
  };
  assert.deepEqual(captureEvent(e), e);
  for (const change of [
    { reason: 'silence' },
    { text: 'private speech' },
    { startedAt: '2026-12-14T10:00:00.000Z' },
    { error: 'provider secret' },
    { confidence: 0.93 },
  ])
    assert.throws(() => captureEvent({ ...e, ...change }));
});

test('retrieval cursors preserve PostgreSQL microseconds independently of millisecond speech timestamps', async () => {
  const { transcriptCursorTimestamp } = await import(
    '../src/modules/meeting/transcription-persistence.js'
  );
  for (const value of ['2026-12-14T10:00:00.123456Z', '2026-12-14T10:00:00.123456+00:00'])
    assert.equal(transcriptCursorTimestamp(value), value);
  for (const value of ['2026-02-30T10:00:00.123456Z', '2026-12-14T10:00:00.1234567Z', 'not-a-date'])
    assert.throws(() => transcriptCursorTimestamp(value));
});
