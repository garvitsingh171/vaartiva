import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import tokens from '@vaartiva/design-tokens/tokens.json';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceShell } from '../src/components/workspace-shell.tsx';
import { MeetingWork } from '../src/components/meeting-work.tsx';
import { NotificationCenter } from '../src/components/notification-center.tsx';
import {
  MeetingSchedulePanel,
  UpcomingMeetings,
} from '../src/components/meeting-schedule-panel.tsx';
import { meetingSummary } from '../src/lib/meeting-api.ts';
import { invitationPath } from '../src/lib/invitation-link.ts';

test('meeting labels distinguish a recurring series from the current meeting status', () => {
  expect(meetingSummary({ meetingType: 'RECURRING', status: 'IN_PROGRESS' })).toBe(
    'Recurring meeting · in progress',
  );
  expect(meetingSummary({ meetingType: 'SCHEDULED', status: 'SCHEDULED' })).toBe(
    'Scheduled meeting',
  );
});

test('invitation entry only forwards intact, same-site guest and registered fragments', () => {
  const origin = 'https://workspace.example.test';
  const suffix = 'a'.repeat(43);
  for (const fragment of ['token=gi_' + suffix, 'meeting=mi_' + suffix]) {
    const path = '/join#' + fragment;
    expect(invitationPath(origin + path, origin)).toBe(path);
    for (const invalid of [
      'https://other.example.test' + path,
      'https://person@workspace.example.test' + path,
      origin + '/join?' + fragment,
      origin + '/join?next=elsewhere#' + fragment,
      origin + path + '&token=another',
      origin + path.slice(0, -1),
      origin + '/other#' + fragment,
      'javascript:void(0)',
    ])
      expect(invitationPath(invalid, origin)).toBeNull();
  }
});

test('workspace links reflect personal scope and use distinct workspace and account settings', () => {
  const current = { id: 'mine', name: 'My space', role: 'OWNER', type: 'PERSONAL' };
  const render = (space) =>
    renderToStaticMarkup(
      createElement(WorkspaceShell, { current: space, workspaces: [space], view: 'knowledge' }),
    );
  const personal = render(current);
  expect(personal).not.toContain('/mine/members');
  expect(personal).toContain('aria-current="page"');
  expect(personal).toContain('/workspaces/mine?view=knowledge');
  expect(personal).toContain('/workspaces/mine/settings');
  expect(personal).not.toContain('/workspaces/mine/settings?view=integrations');
  expect(personal).toContain('href="/settings"');
  expect(render({ ...current, type: 'ORGANIZATION' })).toContain('/mine/members');
});

test('unknown inbox and schedule data do not report zero or empty results', () => {
  expect(renderToStaticMarkup(createElement(NotificationCenter))).not.toContain('0 unread');
  const html = renderToStaticMarkup(
    createElement(UpcomingMeetings, { workspaceId: 'a', hidden: false }),
  );
  expect(html).toContain('Loading schedule');
  expect(html).not.toContain('No upcoming');
  expect(html).not.toContain('Schedule a meeting');
});

test('meeting work keeps live editors mounted and selects authorized transcript deep links', () => {
  const markup = renderToStaticMarkup(
    createElement(
      MeetingWork,
      { transcriptTarget: 'segment' },
      { Agenda: 'Agenda body', Transcript: 'Transcript body' },
    ),
  );
  expect(markup).toContain('hidden="">Agenda body');
  expect(markup).toContain('<div>Transcript body');
  expect(markup).not.toContain('Whiteboard');
});

test('occurrence edits use organizer time, keep recurrence separate and exclude creation fields', () => {
  const markup = renderToStaticMarkup(
    createElement(MeetingSchedulePanel, {
      mode: 'edit',
      meeting: {
        id: 'meeting',
        title: 'Critique',
        schedule: {
          timezone: 'Asia/Kolkata',
          durationMinutes: 45,
          recurrence: { frequency: 'WEEKLY', interval: 1, end: { type: 'COUNT', count: 4 } },
        },
      },
      occurrence: { id: 'occurrence', startsAt: '2026-01-05T04:30:00Z', version: 2 },
    }),
  );
  expect(markup).toContain('value="10:00"');
  expect(markup).toContain('Edit Critique');
  expect(markup).toContain('Cancel occurrence');
  expect(markup).toContain('Cancel series');
  expect(markup).not.toContain('Require passcode');
  expect(markup).not.toContain('Schedule meeting');
});

test('the web adapter matches both canonical themes and layout dimensions', () => {
  const css = readFileSync(
    new URL(import.meta.resolve('@vaartiva/design-tokens/tokens.css')),
    'utf8',
  );
  const kebab = (name) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
  for (const [theme, { color }] of Object.entries(tokens.semantic)) {
    const declarations = css.split(`[data-theme="${theme}"] {`)[1].split('}')[0];
    for (const [group, entries] of Object.entries(color)) {
      const prefix = group === 'interface' ? '' : (group === 'background' ? 'bg' : group) + '-';
      for (const [key, token] of Object.entries(entries)) {
        const property = '--v-' + prefix + kebab(key);
        expect(group === 'media' ? css : declarations).toContain(
          property + ': ' + token.$value + ';',
        );
      }
    }
  }
  for (const [key, token] of Object.entries(tokens.scale.layout))
    expect(css).toContain('--v-layout-' + key + ': ' + token.$value + ';');
});
