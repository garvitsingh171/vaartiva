'use client';

import Link from 'next/link';
import { WorkspaceMeetingWork } from './workspace-meeting-work';
import { MeetingLaunch } from './meeting-launch';
import { MeetingMetadataEditor } from './meeting-metadata-editor';
import { useEffect, useRef, useState } from 'react';
import {
  formatMeetingId,
  meetingSummary,
  getMeetingDetails,
  getMeetingOccurrence,
  startMeetingSession,
  type MeetingDetails,
  type Occurrence,
} from '../lib/meeting-api';
import { getWorkspace } from '../lib/workspace-api';
import dynamic from 'next/dynamic';

const MeetingSchedulePanel = dynamic(
  () => import('./meeting-schedule-panel').then((m) => m.MeetingSchedulePanel),
  { loading: () => <p role="status">Loading schedule…</p> },
);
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
  const [editing, setEditing] = useState(false);
  const [revision, reload] = useState(0);
  const manage = useRef<HTMLButtonElement>(null);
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
        if (revision) setActionStatus('Schedule updated.');
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (revision) setActionStatus('Schedule updated. Reload to see current details.');
        setError(cause instanceof Error ? cause.message : 'Could not load meeting.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, meetingId, occurrenceId, revision]);

  async function start() {
    if (busy) return;
    setBusy(true);
    setActionStatus('');
    try {
      await startMeetingSession(meetingId);
      setMeeting(await getMeetingDetails(meetingId));
      setActionStatus('Meeting started. Choose Join meeting to check your devices.');
    } catch (cause) {
      setActionStatus(cause instanceof Error ? cause.message : 'Could not start this meeting.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="meeting-page meeting-detail">
      <div className="meeting-path">
        <Link className="brand" aria-label="Vaartiva" href={'/workspaces/' + workspaceId}>
          vaarti<span>va</span>
        </Link>
        <nav className="meeting-crumbs" aria-label="Meeting navigation">
          <Link href={'/workspaces/' + workspaceId}>{workspaceName}</Link>
          <span aria-hidden="true">/</span>
          <Link href={listUrl}>Meetings</Link>
        </nav>
      </div>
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
          <div className="meeting-heading">
            <header>
              <p className="text-sm text-muted-foreground">{meetingSummary(meeting)}</p>
              <h1>{meeting.title}</h1>
              {meeting.description && (
                <p className="mt-4 whitespace-pre-wrap">{meeting.description}</p>
              )}
            </header>

            <section
              className="mt-3 flex flex-wrap items-center gap-3"
              aria-label="Meeting actions"
            >
              {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                meeting.status === 'IN_PROGRESS' &&
                (!occurrence || occurrence.status === 'SCHEDULED') && (
                  <MeetingLaunch meetingId={meetingId} occurrenceId={occurrenceId} />
                )}
              {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                meeting.status === 'SCHEDULED' && (
                  <MeetingMetadataEditor
                    meeting={meeting}
                    onSaved={(updated) => {
                      setMeeting({
                        ...meeting,
                        title: updated.title,
                        description: updated.description,
                        version: updated.version,
                        updatedAt: updated.updatedAt,
                      });
                      setActionStatus('Meeting information updated.');
                    }}
                  />
                )}
              {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                meeting.status === 'SCHEDULED' && (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy || editing}
                    onClick={() => void start()}
                  >
                    {busy ? 'Starting…' : 'Start meeting'}
                  </button>
                )}
              {meeting.schedule &&
                occurrence?.status === 'SCHEDULED' &&
                (meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                (meeting.status === 'SCHEDULED' || meeting.status === 'IN_PROGRESS') && (
                  <button
                    className="secondary-button"
                    type="button"
                    ref={manage}
                    disabled={editing || busy}
                    onClick={() => setEditing(true)}
                  >
                    Manage occurrence
                  </button>
                )}
              {(meeting.myRole === 'HOST' || meeting.myRole === 'CO_HOST') &&
                (meeting.status === 'SCHEDULED' || meeting.status === 'IN_PROGRESS') && (
                  <Link className="text-button" href={'/meetings/' + meetingId + '/guests'}>
                    Guests &amp; waiting room
                  </Link>
                )}
            </section>
          </div>
          {editing && meeting.schedule && occurrence && (
            <MeetingSchedulePanel
              mode="edit"
              meeting={{ id: meeting.id, title: meeting.title, schedule: meeting.schedule }}
              occurrence={occurrence}
              onClose={() => {
                setEditing(false);
                requestAnimationFrame(() => manage.current?.focus());
              }}
              onUpdated={() => {
                setEditing(false);
                setError('');
                setActionStatus('Schedule updated. Refreshing meeting details…');
                reload((v) => v + 1);
              }}
            />
          )}
          {actionStatus && (
            <p className="mt-4" role="status">
              {actionStatus}
            </p>
          )}

          <details
            className="meeting-info settings-card"
            open={Boolean(meeting.schedule && !occurrenceId)}
          >
            <summary>Meeting details &amp; schedule</summary>
            <div className="meeting-data">
              <section className="settings-card mt-7" aria-label="Meeting overview">
                <dl className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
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
                    <dd>
                      {meeting.requiresPasscode ? 'Required with invitation' : 'Not required'}
                    </dd>
                  </div>
                </dl>
              </section>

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
                    Next scheduled: {new Date(meeting.scheduledAt).toLocaleString()} in your
                    timezone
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
                      {occurrence.status.toLowerCase()} · Original local date{' '}
                      {occurrence.recurrenceKey}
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
            </div>
            <p className="mt-4 text-sm muted">
              Use the original invitation to join or share. Secret links and passcodes are only
              shown at creation.
            </p>
          </details>
          {meeting.schedule && !occurrenceId ? (
            <p className="settings-card mt-5">
              Choose a scheduled occurrence above to view its agenda, notes, and decisions.
            </p>
          ) : (
            <WorkspaceMeetingWork
              meeting={meeting}
              occurrenceId={occurrenceId}
              occurrence={occurrence ?? undefined}
              transcriptTarget={transcriptTarget}
            />
          )}
        </>
      )}
    </main>
  );
}
