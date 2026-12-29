'use client';
import type { MeetingDetails, Occurrence } from '../lib/meeting-api';
import { TranscriptIndexingControls } from './transcript-indexing';
import { MeetingPolls } from './meeting-polls';
import { TaskBoard } from './task-board';
import { MeetingWork } from './meeting-work';
import { MeetingAgenda } from './meeting-agenda';
import { MeetingDecisions } from './meeting-decisions';
import { WorkspaceFiles } from './workspace-files';
import { MeetingWhiteboard } from './meeting-whiteboard';
import { MeetingNotes } from './meeting-notes';
export function WorkspaceMeetingWork({
  meeting,
  live = false,
  occurrence,
  occurrenceId,
  transcriptTarget,
}: {
  live?: boolean;
  meeting: MeetingDetails;
  occurrenceId?: string;
  occurrence?: Occurrence;
  transcriptTarget?: { sessionId: string; segmentId: string; revision: number };
}) {
  const workspaceId = meeting.workspaceId;
  return (
    <MeetingWork
      meetingId={meeting.id}
      workspaceId={workspaceId}
      transcriptTarget={transcriptTarget?.segmentId}
    >
      {{
        Agenda: (
          <MeetingAgenda
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
            canManage={
              (meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
              (meeting.status === 'SCHEDULED' || meeting.status === 'IN_PROGRESS') &&
              occurrence?.status !== 'CANCELLED'
            }
          />
        ),
        Notes: <MeetingNotes meetingId={meeting.id} occurrenceId={occurrenceId} />,
        Decisions: (
          <MeetingDecisions
            key={`${meeting.id}:${occurrenceId ?? 'meeting'}`}
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
          />
        ),
        Tasks: (
          <TaskBoard
            key={`tasks:${meeting.id}:${occurrenceId ?? 'meeting'}`}
            workspaceId={workspaceId}
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
          />
        ),
        Files: (
          <WorkspaceFiles
            key={`files:${meeting.id}:${occurrenceId ?? 'meeting'}`}
            workspaceId={workspaceId}
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
          />
        ),
        Polls: !live && (
          <MeetingPolls
            workspaceId={workspaceId}
            key={`polls:${meeting.id}:${occurrenceId ?? 'meeting'}`}
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
          />
        ),
        Whiteboard: <MeetingWhiteboard meetingId={meeting.id} occurrenceId={occurrenceId} />,
        Transcript: (
          <TranscriptIndexingControls
            transcriptTarget={transcriptTarget}
            workspaceId={workspaceId}
            meetingId={meeting.id}
            occurrenceId={occurrenceId}
          />
        ),
      }}
    </MeetingWork>
  );
}
