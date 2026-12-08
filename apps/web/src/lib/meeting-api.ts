import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest } from './account-api';

export type Meeting = components['schemas']['Meeting'];
export type CreatedMeeting = Meeting & {
  invitation: { joinUrl: string; passcode: string | null };
};
export type Recurrence = {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  daysOfWeek?: string[];
  end: { type: 'COUNT'; count: number } | { type: 'UNTIL'; localDate: string };
};
export type ScheduleInput = {
  localDate: string;
  localTime: string;
  timezone: string;
  durationMinutes: number;
  disambiguation?: 'earlier' | 'later';
  recurrence?: Recurrence;
};
export type Occurrence = {
  id: string;
  meetingId?: string;
  recurrenceKey: string;
  startsAt: string;
  endsAt: string;
  status: string;
  version: number;
  overriddenAt: string | null;
};
export type ScheduledMeeting = Meeting & {
  schedule: ScheduleInput & { id: string; version: number; cancelledAt: string | null };
  occurrences: Occurrence[];
};
export type MeetingDetails = Meeting & {
  schedule?: ScheduledMeeting['schedule'];
  occurrences?: Occurrence[];
};
const meetingPath = (id: string) => `/api/business/meetings/${encodeURIComponent(id)}`;
const mutation = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export function createScheduledMeeting(
  workspaceId: string,
  title: string,
  requirePasscode: boolean,
  schedule: ScheduleInput,
  description?: string,
) {
  return businessRequest<CreatedMeeting>(
    `/api/business/workspaces/${encodeURIComponent(workspaceId)}/meetings`,
    mutation('POST', { title, description, requirePasscode, schedule }),
  );
}
export function previewSchedule(schedule: ScheduleInput) {
  return businessRequest<{
    timezone: string;
    occurrences: { recurrenceKey: string; startsAt: string; endsAt: string }[];
  }>('/api/business/meetings/schedule-preview', mutation('POST', schedule));
}
export function upcomingOccurrences(workspaceId: string) {
  return businessRequest<{
    occurrences: {
      id: string;
      meetingId: string;
      title: string;
      startsAt: string;
      endsAt: string;
      timezone: string;
      recurrenceKey: string;
    }[];
  }>(`/api/business/workspaces/${encodeURIComponent(workspaceId)}/meetings/upcoming`);
}
export function getScheduledMeeting(id: string) {
  return businessRequest<ScheduledMeeting>(meetingPath(id));
}
export function getMeetingDetails(id: string) {
  return businessRequest<MeetingDetails>(meetingPath(id));
}
export function startMeetingSession(id: string) {
  return businessRequest(`${meetingPath(id)}/media-session/start`, mutation('POST', {}));
}
export function listMeetingPage(
  workspaceId: string,
  options: {
    search?: string;
    status?: string;
    scope?: 'all' | 'upcoming' | 'active' | 'previous';
    sort?: 'newest' | 'oldest';
    cursor?: string;
    limit?: number;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options))
    if (value !== undefined && value !== '') query.set(key, String(value));
  return businessRequest<{ meetings: Meeting[]; nextCursor: string | null }>(
    `/api/business/workspaces/${encodeURIComponent(workspaceId)}/meetings?${query}`,
  );
}
export function getMeetingOccurrence(meetingId: string, occurrenceId: string) {
  return businessRequest<Occurrence>(
    `${meetingPath(meetingId)}/occurrences/${encodeURIComponent(occurrenceId)}`,
  );
}
export function updateOccurrence(
  meetingId: string,
  occurrenceId: string,
  expectedVersion: number,
  schedule: ScheduleInput,
) {
  return businessRequest<Occurrence>(
    `${meetingPath(meetingId)}/occurrences/${encodeURIComponent(occurrenceId)}`,
    mutation('PATCH', { expectedVersion, schedule }),
  );
}
export function cancelOccurrence(meetingId: string, occurrenceId: string, expectedVersion: number) {
  return businessRequest<Occurrence>(
    `${meetingPath(meetingId)}/occurrences/${encodeURIComponent(occurrenceId)}`,
    mutation('DELETE', { expectedVersion }),
  );
}
export function updateSeries(meetingId: string, expectedVersion: number, schedule: ScheduleInput) {
  return businessRequest(
    `${meetingPath(meetingId)}/schedule`,
    mutation('PATCH', { expectedVersion, schedule }),
  );
}
export function cancelSeries(meetingId: string, expectedVersion: number) {
  return businessRequest(
    `${meetingPath(meetingId)}/schedule`,
    mutation('DELETE', { expectedVersion }),
  );
}

export function createMeeting(workspaceId: string, title: string, requirePasscode: boolean) {
  return businessRequest<CreatedMeeting>(
    `/api/business/workspaces/${encodeURIComponent(workspaceId)}/meetings`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, requirePasscode }),
    },
  );
}

export async function listMeetings(workspaceId: string): Promise<Meeting[]> {
  const meetings: Meeting[] = [];
  let cursor: string | null = null;
  do {
    const path: string = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/meetings?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const page: components['schemas']['WorkspaceMeetingListResponse'] = await businessRequest(path);
    meetings.push(...page.meetings);
    cursor = page.nextCursor;
  } while (cursor);
  return meetings;
}

export function formatMeetingId(value: string): string {
  return value.replace(/(\d{3})(?=\d)/g, '$1 ').trim();
}

export function invitationText(meeting: CreatedMeeting): string {
  return [
    meeting.title,
    `Meeting ID: ${meeting.meetingId ? formatMeetingId(meeting.meetingId) : ''}`,
    `Invitation: ${meeting.invitation.joinUrl}`,
    ...(meeting.invitation.passcode ? [`Passcode: ${meeting.invitation.passcode}`] : []),
  ].join('\n');
}
