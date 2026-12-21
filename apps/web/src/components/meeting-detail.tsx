'use client';

import Link from 'next/link';
import { TranscriptIndexingControls } from './transcript-indexing';
import { useEffect, useState } from 'react';
import {
  formatMeetingId,
  getMeetingDetails,
  getMeetingOccurrence,
  startMeetingSession,
  type MeetingDetails,
  type Occurrence,
} from '../lib/meeting-api';
import { getWorkspace } from '../lib/workspace-api';
import MeetingMediaConnection from './meeting-media-connection';
import { MeetingPolls } from './meeting-polls';
import { TaskBoard } from './task-board';
import { MeetingAgenda } from './meeting-agenda';
import { MeetingDecisions } from './meeting-decisions';
import { WorkspaceFiles } from './workspace-files';
import { MeetingWhiteboard } from './meeting-whiteboard';
import { MeetingNotes } from './meeting-notes';

export function MeetingDetail({
  workspaceId,
  meetingId,
  occurrenceId,
  returnQuery,
  transcriptTarget,
}: {
  workspaceId: string;
  meetingId: string;
  occurrenceId?: string;
  returnQuery: string;
  transcriptTarget?: { sessionId: string; segmentId: string; revision: number };
}) {
  const [workspaceName, setWorkspaceName] = useState('Workspace');
  const [meeting, setMeeting] = useState<MeetingDetails | null>(null);
  const [occurrence, setOccurrence] = useState<Occurrence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionStatus, setActionStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const listUrl = `/workspaces/${workspaceId}/meetings${returnQuery}`;

  useEffect(() => {
    let active = true;
    Promise.all([
      getWorkspace(workspaceId),
      getMeetingDetails(meetingId),
      occurrenceId ? getMeetingOccurrence(meetingId, occurrenceId) : Promise.resolve(null),
    ])
      .then(([workspace, details, selected]) => {
        if (!active) return;
        if (details.workspaceId !== workspace.id) throw new Error('Meeting not found.');
        setWorkspaceName(workspace.name);
        setMeeting(details);
        setOccurrence(selected);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load meeting.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, meetingId, occurrenceId]);

  async function start() {
    if (busy) return;
    setBusy(true);
    setActionStatus('');
    try {
      await startMeetingSession(meetingId);
      setMeeting(await getMeetingDetails(meetingId));
      setActionStatus('Meeting session started. Use the invitation link to join.');
    } catch (cause) {
      setActionStatus(cause instanceof Error ? cause.message : 'Could not start this meeting.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
      <Link className="brand" href="/workspaces">
        vaarti<span>va</span>
      </Link>
      <nav className="mt-7 flex flex-wrap gap-4 text-sm" aria-label="Meeting navigation">
        <Link href={listUrl}>← All meetings</Link>
        <Link href={`/workspaces/${workspaceId}`}>{workspaceName}</Link>
      </nav>
      {loading && (
        <p className="mt-8" role="status">
          Loading meeting…
        </p>
      )}
      {error && (
        <p className="form-error mt-8" role="alert">
          {error}
        </p>
      )}
      {!loading && meeting && (
        <>
          <header className="mt-8">
            <p className="text-sm text-muted-foreground">
              {meeting.meetingType.toLowerCase()} meeting ·{' '}
              {meeting.status.toLowerCase().replace('_', ' ')}
            </p>
            <h1 className="mt-2 text-3xl font-semibold">{meeting.title}</h1>
            {meeting.description && (
              <p className="mt-4 whitespace-pre-wrap">{meeting.description}</p>
            )}
          </header>
          <section className="settings-card mt-7" aria-label="Meeting overview">
            <h2 className="text-xl font-semibold">Overview</h2>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-muted-foreground">Workspace</dt>
                <dd>{workspaceName}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Your role</dt>
                <dd>{meeting.myRole.toLowerCase().replace('_', ' ')}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Organizer</dt>
                <dd>{meeting.organizerName ?? 'Unavailable'}</dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Meeting ID</dt>
                <dd>
                  {meeting.meetingId
                    ? formatMeetingId(meeting.meetingId)
                    : 'Unavailable for historical meeting'}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-muted-foreground">Passcode</dt>
                <dd>{meeting.requiresPasscode ? 'Required with invitation' : 'Not required'}</dd>
              </div>
            </dl>
          </section>
          {meeting.schedule && !occurrenceId ? (
            <p className="settings-card mt-5">
              Choose an occurrence below to view its agenda, notes, and decisions.
            </p>
          ) : (
            <>
              <TranscriptIndexingControls
                transcriptTarget={transcriptTarget}
                workspaceId={workspaceId}
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
              />
              <MeetingAgenda
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
                canManage={
                  (meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                  (meeting.status === 'SCHEDULED' || meeting.status === 'IN_PROGRESS') &&
                  occurrence?.status !== 'CANCELLED'
                }
              />
              <MeetingPolls
                workspaceId={workspaceId}
                key={`polls:${meeting.id}:${occurrenceId ?? 'meeting'}`}
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
              />
              <TaskBoard
                key={`tasks:${meeting.id}:${occurrenceId ?? 'meeting'}`}
                workspaceId={workspaceId}
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
              />
              <WorkspaceFiles
                key={`files:${meeting.id}:${occurrenceId ?? 'meeting'}`}
                workspaceId={workspaceId}
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
              />
              <MeetingWhiteboard meetingId={meeting.id} occurrenceId={occurrenceId} />
              <MeetingNotes meetingId={meeting.id} occurrenceId={occurrenceId} />
              <MeetingDecisions
                key={`${meeting.id}:${occurrenceId ?? 'meeting'}`}
                meetingId={meeting.id}
                occurrenceId={occurrenceId}
              />
            </>
          )}
          <section className="settings-card mt-5" aria-label="Meeting schedule">
            <h2 className="text-xl font-semibold">Schedule</h2>
            {meeting.schedule ? (
              <>
                <p className="mt-3">Organizer timezone: {meeting.schedule.timezone}</p>
                <p className="mt-1">Duration: {meeting.schedule.durationMinutes} minutes</p>
                <p className="mt-1">
                  {meeting.schedule.recurrence
                    ? `${meeting.schedule.recurrence.frequency.toLowerCase()} recurrence`
                    : 'One-time meeting'}
                </p>
              </>
            ) : (
              <p className="mt-3 text-muted-foreground">
                Instant meeting or legacy scheduled time.
              </p>
            )}
            {meeting.scheduledAt && (
              <p className="mt-3">
                Next scheduled: {new Date(meeting.scheduledAt).toLocaleString()} in your timezone
              </p>
            )}
            {occurrence && (
              <div className="mt-5 rounded-lg border border-border p-4">
                <h3 className="font-semibold">Selected occurrence</h3>
                <p className="mt-2">
                  {new Date(occurrence.startsAt).toLocaleString()} –{' '}
                  {new Date(occurrence.endsAt).toLocaleString()}
                </p>
                <p className="text-sm text-muted-foreground">
                  {occurrence.status.toLowerCase()} · Original local date {occurrence.recurrenceKey}
                </p>
              </div>
            )}
            {meeting.occurrences && meeting.occurrences.length > 0 && (
              <ul className="mt-5 space-y-2" aria-label="Meeting occurrences">
                {meeting.occurrences
                  .filter((item) => item.status === 'SCHEDULED')
                  .slice(0, 8)
                  .map((item) => (
                    <li key={item.id}>
                      <Link
                        className="underline-offset-4 hover:underline"
                        href={`/workspaces/${workspaceId}/meetings/${meetingId}?occurrence=${item.id}${returnQuery ? `&${returnQuery.slice(1)}` : ''}`}
                      >
                        {new Date(item.startsAt).toLocaleString()} · {item.status.toLowerCase()}
                      </Link>
                    </li>
                  ))}
              </ul>
            )}
          </section>
          <section className="mt-6 flex flex-wrap items-center gap-3" aria-label="Meeting actions">
            {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
              meeting.status === 'SCHEDULED' && (
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void start()}
                >
                  {busy ? 'Starting…' : 'Start meeting'}
                </button>
              )}
            {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') && (
              <Link className="secondary-button" href={`/workspaces/${workspaceId}#meetings`}>
                Manage in workspace
              </Link>
            )}
            <Link className="text-button" href={listUrl}>
              Back to meetings
            </Link>
          </section>
          {actionStatus && (
            <p className="mt-4" role="status">
              {actionStatus}
            </p>
          )}
          <p className="mt-6 text-sm text-muted-foreground">
            Joining and sharing use the invitation provided when this meeting was created. Meeting
            details do not reveal its secret link or passcode.
          </p>
          {meeting.status === 'IN_PROGRESS' &&
            (meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') && (
              <MeetingMediaConnection
                credentialPath={`/api/business/meetings/${encodeURIComponent(meeting.id)}/media-token`}
                meetingId={meeting.id}
                title={meeting.title}
                occurrenceId={occurrenceId}
                active
              />
            )}
        </>
      )}
    </main>
  );
}
