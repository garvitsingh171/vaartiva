import { test, expect } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  orderedTranscript,
  ownCaptionDraft,
  reconcileCaptions,
  captureStatusText,
} from '../src/lib/caption-state.ts';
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
test('spoken drafts use only the current viewer’s recent finalized speech', () => {
  const captions = [
    final('foreign', { identity: 'r_other', text: 'Other participant' }),
    final('assistant', { identity: 'ai_room', text: 'Assistant output' }),
    final('own', { text: 'मेरी समय सीमा कब है?' }),
  ];
  const now = Date.parse('2026-12-14T00:00:03Z');
  expect(ownCaptionDraft(captions, 'r_speaker', now)?.text).toBe('मेरी समय सीमा कब है?');
  expect(ownCaptionDraft(captions, 'ai_room', now)).toBeNull();
  expect(ownCaptionDraft(captions, 'r_speaker', now + 12000)).toBeNull();
  expect(ownCaptionDraft([final('gap', { kind: 'GAP' })], 'r_speaker', now)).toBeNull();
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

test('caption status explains blocked, interrupted and active processing in priority order', () => {
  const ready = { providerAvailable: true, requested: true, state: 'AWAITING_ELIGIBILITY' };
  for (const [reason, message] of [
    ['OPERATOR_APPROVAL_REQUIRED', 'expired'],
    ['WORKSPACE_DISABLED', 'workspace settings'],
    ['PROVIDER_NOT_CONFIGURED', 'credentials'],
    ['PARTICIPANT_CONSENT_REQUIRED', 'consent'],
    ['WORKER_UNAVAILABLE', 'unreachable'],
  ])
    expect(captureStatusText({ ...ready, unavailableReasons: [reason] })).toContain(message);
  for (const [captureActivity, message] of [
    ['PROVIDER_BILLING', 'billing'],
    ['PROVIDER_AUTHORIZATION', 'access was denied'],
    ['RECONNECTING', 'Reconnecting'],
    ['PROVIDER_RATE_LIMIT', 'rate limit'],
    ['RETRY_REQUIRED', 'host can retry'],
    ['USAGE_LIMIT', 'usage limit'],
  ])
    expect(captureStatusText({ ...ready, captureActivity })).toContain(message);
  expect(
    captureStatusText({ ...ready, roomConsentReady: false, captureActivity: 'CONNECTING' }),
  ).toContain('whole-room consent');
  expect(captureStatusText({ ...ready, state: 'ACTIVE' })).toContain('Listening');
});
