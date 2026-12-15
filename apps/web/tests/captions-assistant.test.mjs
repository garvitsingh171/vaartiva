import { test, expect } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { orderedTranscript, reconcileCaptions } from '../src/lib/caption-state.ts';
import { TranscriptPane, MeetingCaptions } from '../src/components/meeting-captions.tsx';
import { AskVaartiva } from '../src/components/ask-vaartiva.tsx';
const partial = (id, revision = 1, extra = {}) => ({
  id,
  revision,
  streamId: 'stream-' + id,
  identity: 'r_speaker',
  text: 'revision ' + revision,
  startedAt: '2026-12-14T00:00:00Z',
  endedAt: '2026-12-14T00:00:01Z',
  expiresAt: '2026-12-14T00:01:00Z',
  ...extra,
});
const final = (id, extra = {}) => ({
  id,
  kind: 'FINAL',
  text: 'final words',
  identity: 'r_speaker',
  createdAt: '2026-12-14T00:00:02Z',
  startedAt: '2026-12-14T00:00:00Z',
  endedAt: '2026-12-14T00:00:01Z',
  ...extra,
});
test('partial replacement, final precedence, stale revisions, expiry and simultaneous speakers', () => {
  const now = Date.parse('2026-12-14T00:00:30Z');
  expect(
    reconcileCaptions([partial('a', 3)], [partial('a', 2), partial('b')], [], now).map(
      (p) => p.text,
    ),
  ).toEqual(['revision 3', 'revision 1']);
  expect(
    reconcileCaptions([partial('a')], [partial('a', 4), partial('b')], [final('a')], now).map(
      (p) => p.id,
    ),
  ).toEqual(['b']);
  expect(
    reconcileCaptions([], [partial('expired', 1, { expiresAt: '2026-12-14T00:00:00Z' })], [], now),
  ).toEqual([]);
  expect(orderedTranscript([final('b'), final('a'), final('b')]).map((p) => p.id)).toEqual([
    'a',
    'b',
  ]);
});
test('transcript uses verified identity, honest gaps and escaped text with accessible controls', () => {
  const html = renderToStaticMarkup(
    createElement(TranscriptPane, {
      events: [
        final('a', { text: '<script>unsafe</script>' }),
        final('gap', { kind: 'GAP', text: null, reason: 'CONSENT_REVOKED' }),
      ],
      names: { r_speaker: 'Speaker' },
      origin: '2026-12-14T00:00:00Z',
      more: true,
      loading: false,
      onMore: () => {},
    }),
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('Transcription interrupted');
  expect(html).not.toContain('CONSENT_REVOKED');
  expect(html).toContain('Load earlier transcript');
  expect(html).toContain('Speaker');
});
test('caption visibility is local and Ask disclosure is explicit; unavailable provider disables submission', () => {
  const captions = renderToStaticMarkup(
    createElement(MeetingCaptions, {
      meetingId: 'm',
      sessionId: 's',
      names: {},
      ended: false,
      startedAt: '2026-12-14T00:00:00Z',
    }),
  );
  expect(captions).toContain('Show captions');
  expect(captions).toContain('does not change');
  expect(captions).toContain('Loading authorized transcript');
  const ask = renderToStaticMarkup(
    createElement(AskVaartiva, {
      meetingId: 'm',
      sessionId: 's',
      workspaceId: 'w',
      available: false,
      ended: false,
    }),
  );
  expect(ask).toContain('shared with authorized meeting participants');
  expect(ask).toContain('disabled');
  expect(ask).toContain('Drafts stay on this device');
  expect(ask).toContain('Audio responses are unavailable');
});
