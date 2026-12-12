import { afterEach, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MeetingExperience } from '../src/components/meeting-experience.tsx';
import { MeetingDirectory } from '../src/components/meeting-directory.tsx';
import { MeetingDetail } from '../src/components/meeting-detail.tsx';
import {
  createMeeting,
  createScheduledMeeting,
  previewSchedule,
  upcomingOccurrences,
  formatMeetingId,
  invitationText,
  listMeetings,
  listMeetingPage,
  getMeetingDetails,
  getMeetingAgenda,
  meetingAgendaEventsUrl,
  getMeetingNotesAccess,
  getGuestMeetingAgenda,
  getGuestMeetingNotesAccess,
  guestMeetingAgendaEventsUrl,
  addAgendaItem,
  reorderAgendaItems,
} from '../src/lib/meeting-api.ts';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('schedule preview is read only and creation sends the original wall time and zone', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return Response.json(
      path.includes('schedule-preview')
        ? {
            timezone: 'Asia/Kolkata',
            occurrences: [{ startsAt: '2026-12-14T04:30:00Z', endsAt: '2026-12-14T05:00:00Z' }],
          }
        : {
            id: 'scheduled',
            invitation: {
              joinUrl: 'https://example.test/join#meeting=mi_fictional',
              passcode: null,
            },
          },
    );
  };
  const schedule = {
    localDate: '2026-12-14',
    localTime: '10:00',
    timezone: 'Asia/Kolkata',
    durationMinutes: 30,
    recurrence: {
      frequency: 'WEEKLY',
      interval: 1,
      daysOfWeek: ['MO'],
      end: { type: 'COUNT', count: 8 },
    },
  };
  const preview = await previewSchedule(schedule);
  expect(preview.occurrences[0].startsAt).toBe('2026-12-14T04:30:00Z');
  const created = await createScheduledMeeting(
    'workspace-id',
    'Weekly sync',
    false,
    schedule,
    'Team agenda',
  );
  expect(created.id).toBe('scheduled');
  expect(calls[0].path).toBe('/api/business/meetings/schedule-preview');
  expect(calls[1].path).toBe('/api/business/workspaces/workspace-id/meetings');
  expect(JSON.parse(calls[1].init.body).schedule).toEqual(schedule);
  expect(JSON.parse(calls[1].init.body).description).toBe('Team agenda');
  expect(
    calls.every(
      (call) => call.init.credentials === 'same-origin' && call.init.cache === 'no-store',
    ),
  ).toBe(true);
});

test('upcoming occurrences use the authorized workspace route', async () => {
  let path;
  globalThis.fetch = async (requested) => {
    path = requested;
    return Response.json({ occurrences: [], nextCursor: null });
  };
  expect((await upcomingOccurrences('workspace-id')).occurrences).toEqual([]);
  expect(path).toBe('/api/business/workspaces/workspace-id/meetings/upcoming');
});

test('meeting API sends the selected workspace and security setting without browser persistence', async () => {
  const calls = [];
  const created = {
    id: 'meeting-internal',
    title: 'Planning',
    meetingId: '000000000007',
    requiresPasscode: true,
    invitation: { joinUrl: 'https://example.test/join/mi_fake', passcode: '000007' },
  };
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    if (init.method === 'POST') return Response.json(created, { status: 201 });
    return Response.json({
      meetings: [{ id: created.id, title: created.title, meetingId: created.meetingId }],
      nextCursor: null,
    });
  };
  const result = await createMeeting('workspace-id', 'Planning', true);
  expect(result).toEqual(created);
  expect(calls[0].path).toBe('/api/business/workspaces/workspace-id/meetings');
  expect(JSON.parse(calls[0].init.body)).toEqual({ title: 'Planning', requirePasscode: true });
  expect(calls[0].init.cache).toBe('no-store');
  expect(calls[0].init.credentials).toBe('same-origin');
  expect((await listMeetings('workspace-id'))[0].id).toBe(created.id);
  expect(formatMeetingId(result.meetingId)).toBe('000 000 000 007');
  expect(invitationText(result)).toContain('Passcode: 000007');
});

test('failed meeting creation does not fabricate invitation details', async () => {
  globalThis.fetch = async () =>
    Response.json(
      { error: { code: 'FORBIDDEN', message: 'Meeting creation is unavailable.' } },
      { status: 403 },
    );
  await expect(createMeeting('workspace-id', 'Planning', false)).rejects.toThrow(
    'Meeting creation is unavailable.',
  );
});

test('agenda API keeps recurring scope and expected revisions on the same-origin business client', async () => {
  const calls = [];
  globalThis.fetch = async (path, init = {}) => {
    calls.push({ path, init });
    return Response.json({ agendaId: 'agenda', revision: 2, items: [] });
  };
  await getMeetingAgenda('meeting', 'occurrence');
  await addAgendaItem('meeting', 'occurrence', 'Review', null, 15);
  await reorderAgendaItems('meeting', 'occurrence', ['item-a', 'item-b'], 2);
  expect(calls[0].path).toBe('/api/business/meetings/meeting/agenda?occurrenceId=occurrence');
  expect(JSON.parse(calls[1].init.body)).toEqual({
    title: 'Review',
    description: null,
    estimatedMinutes: 15,
    occurrenceId: 'occurrence',
  });
  expect(JSON.parse(calls[2].init.body)).toEqual({
    itemIds: ['item-a', 'item-b'],
    expectedRevision: 2,
    occurrenceId: 'occurrence',
  });
  expect(
    calls.every(
      (call) => call.init.credentials === 'same-origin' && call.init.cache === 'no-store',
    ),
  ).toBe(true);
  expect(meetingAgendaEventsUrl('meeting', 'occurrence')).toBe(
    '/api/business/meetings/meeting/agenda/events?occurrenceId=occurrence',
  );
});

test('meeting notes access requests occurrence-scoped API grants without caching', async () => {
  const calls = [];
  globalThis.fetch = async (path, init = {}) => {
    calls.push({ path, init });
    return Response.json({ documentId: 'document', grant: 'scoped', readOnly: false });
  };
  await getMeetingNotesAccess('meeting', 'occurrence');
  expect(calls[0].path).toBe('/api/business/meetings/meeting/notes?occurrenceId=occurrence');
  expect(calls[0].init.credentials).toBe('same-origin');
  expect(calls[0].init.cache).toBe('no-store');
});

test('admitted guest work uses the guest-session endpoints without exposing meeting IDs', async () => {
  const calls = [];
  globalThis.fetch = async (path, init = {}) => {
    calls.push({ path, init });
    return Response.json({ agendaId: null, revision: 0, readOnly: true, items: [] });
  };
  await getGuestMeetingAgenda();
  await getGuestMeetingNotesAccess();
  expect(calls.map((call) => call.path)).toEqual([
    '/api/business/guest/agenda',
    '/api/business/guest/notes',
  ]);
  expect(guestMeetingAgendaEventsUrl).toBe('/api/business/guest/agenda/events');
  expect(
    calls.every(
      (call) => call.init.credentials === 'same-origin' && call.init.cache === 'no-store',
    ),
  ).toBe(true);
});

test('workspace meeting entry point respects the server supplied role in its initial view', () => {
  const allowed = renderToStaticMarkup(
    createElement(MeetingExperience, {
      workspaceId: 'a',
      workspaceName: 'Personal',
      canCreate: true,
    }),
  );
  expect(allowed).toContain('Create meeting');
  expect(allowed).toContain('Loading meetings');
  const restricted = renderToStaticMarkup(
    createElement(MeetingExperience, { workspaceId: 'a', workspaceName: 'Team', canCreate: false }),
  );
  expect(restricted).not.toContain('Create meeting');
  expect(restricted).toContain('Only workspace owners');
});

test('meeting discovery uses bounded backend filters and renders accessible loading states', async () => {
  const paths = [];
  globalThis.fetch = async (path) => {
    paths.push(path);
    return Response.json({ meetings: [], nextCursor: null });
  };
  await listMeetingPage('workspace-id', {
    search: 'Planning',
    scope: 'upcoming',
    sort: 'oldest',
    limit: 20,
  });
  expect(paths[0]).toContain('/api/business/workspaces/workspace-id/meetings?');
  expect(paths[0]).toContain('search=Planning');
  expect(paths[0]).toContain('scope=upcoming');
  const list = renderToStaticMarkup(
    createElement(MeetingDirectory, { workspaceId: 'workspace-id' }),
  );
  expect(list).toContain('Search by name');
  expect(list).toContain('Loading meetings');
  const detail = renderToStaticMarkup(
    createElement(MeetingDetail, {
      workspaceId: 'workspace-id',
      meetingId: 'meeting-id',
      returnQuery: '?scope=upcoming',
    }),
  );
  expect(detail).toContain('Loading meeting');
  expect(detail).toContain('/workspaces/workspace-id/meetings?scope=upcoming');
  await getMeetingDetails('meeting-id');
  expect(paths[1]).toBe('/api/business/meetings/meeting-id');
});
