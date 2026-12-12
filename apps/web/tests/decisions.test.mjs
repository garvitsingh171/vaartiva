import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DecisionCard, MeetingDecisions } from '../src/components/meeting-decisions.tsx';
import { decisionTransitions } from '@vaartiva/contracts';
const decision = {
  id: 'decision',
  title: 'Use PostgreSQL',
  description: 'Durable records',
  rationale: 'Recovery matters',
  status: 'PROPOSED',
  revision: 1,
  creatorMembershipId: 'member',
  ownerMembershipId: null,
  owner: null,
  agendaItem: null,
  agendaItemId: null,
  finalizedById: null,
  decidedAt: null,
  archivedAt: null,
  createdAt: '2026-12-12T00:00:00Z',
  updatedAt: '2026-12-12T00:00:00Z',
};
test('decision cards present status, safe text, owner and contextual actions', () => {
  const html = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: { ...decision, title: '<script>unsafe</script>' },
      canManage: true,
    }),
  );
  expect(html).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
  expect(html).toContain('Proposed');
  expect(html).toContain('Owner: Unassigned');
  expect(html).toContain('Rationale');
  expect(html).toContain('Accept');
  expect(html).toContain('Reject');
});
test('read-only and final decisions expose only supported actions', () => {
  const readonly = renderToStaticMarkup(
    createElement(DecisionCard, { decision, canManage: false }),
  );
  expect(readonly).not.toContain('<button');
  const final = renderToStaticMarkup(
    createElement(DecisionCard, {
      decision: { ...decision, status: 'ACCEPTED' },
      canManage: true,
      busy: true,
    }),
  );
  expect(final).toContain('Accepted');
  expect(final).toContain('Supersede');
  expect(final).not.toContain('Edit decision');
  expect(final).toContain('disabled');
  expect(decisionTransitions.ACCEPTED).toEqual(['SUPERSEDED']);
});
test('register starts in accessible loading state, never a false empty register', () => {
  const html = renderToStaticMarkup(createElement(MeetingDecisions, { meetingId: 'meeting' }));
  expect(html).toContain('Loading decisions');
  expect(html).toContain('Search decisions');
  expect(html).not.toContain('No decisions yet');
});
