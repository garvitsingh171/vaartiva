import { test, expect } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ConsentChoiceButtons,
  TranscriptionConsent,
} from '../src/components/transcription-consent.tsx';
test('consent hydration is unknown and no grant is preselected or inferred from attendance', () => {
  const html = renderToStaticMarkup(createElement(TranscriptionConsent, { meetingId: 'm' }));
  expect(html).toContain('Loading authoritative consent');
  expect(html).toContain('Joining, microphone access and recording permission do not grant');
  expect(html).not.toContain('checked');
  expect(html).not.toContain('Server confirmed');
});
test('explicit consent actions distinguish decline, grant and revocation with keyboard buttons', () => {
  const render = (decision) =>
    renderToStaticMarkup(
      createElement(ConsentChoiceButtons, {
        decision,
        label: 'transcription',
        busy: false,
        canGrant: true,
        onDecision: () => {},
      }),
    );
  expect(render('UNKNOWN')).toContain('I agree to transcription');
  expect(render('UNKNOWN')).toContain('Decline transcription');
  expect(render('GRANTED')).toContain('Revoke transcription consent');
  expect(render('GRANTED')).not.toContain('I agree');
  expect(render('DENIED')).not.toContain('Revoke');
  const pending = renderToStaticMarkup(
    createElement(ConsentChoiceButtons, {
      decision: 'GRANTED',
      label: 'transcription',
      busy: true,
      canGrant: false,
      onDecision: () => {},
    }),
  );
  expect(pending).toContain('disabled');
});
