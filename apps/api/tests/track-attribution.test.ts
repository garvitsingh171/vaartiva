import assert from 'node:assert/strict';
import test from 'node:test';
import { ParticipantInfo, TrackInfo, TrackType, TrackSource } from 'livekit-server-sdk';
import { randomUUID } from 'node:crypto';
import { microphonePublications } from '../src/modules/meeting/transcription.service.js';

test('SDK snapshots admit only attributed microphone publications, without trusting names or active speakers', () => {
  const p = new ParticipantInfo({
    identity: `r_${randomUUID()}`,
    sid: 'PA_test',
    name: 'Anything',
    metadata: JSON.stringify({
      vaartivaConnectionId: randomUUID(),
      vaartivaConnectionRevision: '1',
    }),
    tracks: [
      new TrackInfo({ sid: 'TR_mic', type: TrackType.AUDIO, source: TrackSource.MICROPHONE }),
      new TrackInfo({
        sid: 'TR_screen',
        type: TrackType.AUDIO,
        source: TrackSource.SCREEN_SHARE_AUDIO,
      }),
      new TrackInfo({ sid: 'TR_video', type: TrackType.VIDEO, source: TrackSource.CAMERA }),
    ],
  });
  assert.equal(microphonePublications([p]).length, 1);
  assert.equal(microphonePublications([p])[0]?.trackSid, 'TR_mic');
  p.identity = 'ai_assistant';
  assert.deepEqual(microphonePublications([p]), []);
  p.identity = `g_${randomUUID()}`;
  p.metadata = 'malformed';
  assert.deepEqual(microphonePublications([p]), []);
  p.metadata = '{}';
  assert.deepEqual(microphonePublications([p]), []);
  assert.throws(() => microphonePublications(Array(13).fill(p)));
});
