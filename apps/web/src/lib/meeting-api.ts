import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest } from './account-api';

export type Meeting = components['schemas']['Meeting'];
export type CreatedMeeting = Meeting & {
  invitation: { joinUrl: string; passcode: string | null };
};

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
