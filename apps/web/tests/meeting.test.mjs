import { afterEach, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MeetingExperience } from '../src/components/meeting-experience.tsx';
import {
  createMeeting,
  formatMeetingId,
  invitationText,
  listMeetings,
} from '../src/lib/meeting-api.ts';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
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
