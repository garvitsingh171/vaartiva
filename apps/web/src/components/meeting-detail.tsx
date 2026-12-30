'use client';

import { displayLabel } from '../lib/presentation';
import Link from 'next/link';
import { accountRequest, type Profile } from '../lib/account-api';
import { WorkspaceMeetingWork } from './workspace-meeting-work';
import { MeetingGuestsExperience } from './meeting-guests';
import { SurfaceDialog } from './surface-dialog';
import { EndSessionDialog } from './meeting-session';
import { durationLabel } from './meeting-engagement';
import { Icon } from './icon';
import { MeetingLaunch, useMeetingRefresh } from './meeting-launch';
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
  const [name, setName] = useState('');
  useEffect(() => {
    let active = true;
    void accountRequest<Profile>('')
      .then((p) => {
        if (active) setName(p.displayName);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const [workspaceName, setWorkspaceName] = useState('Workspace');
  const [meeting, setMeeting] = useState<MeetingDetails | null>(null);
  const [occurrence, setOccurrence] = useState<Occurrence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionStatus, setActionStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [ending, setEnding] = useState('');
  const session = occurrence ? occurrence.session : meeting?.session;
  const startedAt =
    session?.callStartedAt ?? session?.startedAt ?? (!occurrence ? meeting?.startedAt : null);
  const endedAt = session?.endedAt ?? (!occurrence ? meeting?.endedAt : null);
  const [attendees, setAttendees] = useState(false);
  const [sync, refresh] = useState(0);
  useMeetingRefresh(() => {
    if (!busy && !editing && !attendees && !ending) refresh((n) => n + 1);
  });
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
        setError('');
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setMeeting(null);
        setAttendees(false);
        setError(cause instanceof Error ? cause.message : 'Could not load meeting.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, meetingId, occurrenceId, revision, sync]);

  async function start() {
    if (busy) return;
    setBusy(true);
    setActionStatus('');
    try {
      await startMeetingSession(meetingId, occurrenceId);
      refresh((v) => v + 1);
      setMeeting(await getMeetingDetails(meetingId));
      setActionStatus('');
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
          <span aria-hidden="true">/</span>
          <strong>Meeting hub</strong>
        </nav>
        {name && (
          <span className="hub-account" title={name}>
            <Icon name="user" />
            {name}
          </span>
        )}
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
              <p className="text-sm text-muted-foreground">
                {busy
                  ? 'Starting meeting…'
                  : ending
                    ? 'Confirm end of meeting'
                    : occurrence && !session
                      ? 'Occurrence · ' + displayLabel(occurrence.status)
                      : occurrence && session?.endedAt
                        ? 'Occurrence · completed'
                        : meetingSummary(meeting)}
              </p>
              <h1>{meeting.title}</h1>
              <div className="hub-attribution">
                <Icon name="user" />
                <span>Organizer · {meeting.organizerName || 'Unavailable'}</span>
                <span aria-hidden="true">/</span>
                <span>
                  Your role ·{' '}
                  {meeting.myRole === 'CO_HOST'
                    ? 'Co-host'
                    : meeting.myRole === 'HOST'
                      ? 'Host'
                      : 'Participant'}
                </span>
              </div>
              {meeting.description && (
                <p className="mt-4 whitespace-pre-wrap">{meeting.description}</p>
              )}
            </header>

            <section
              className="mt-3 flex flex-wrap items-center gap-3"
              aria-label="Meeting actions"
            >
              {meeting.status === 'IN_PROGRESS' &&
                (!occurrence ||
                  (occurrence.status === 'SCHEDULED' &&
                    meeting.session?.occurrenceId === occurrenceId)) && (
                  <>
                    <div className="lifecycle-status" role="status">
                      <Icon name="meetings" />
                      <div>
                        <strong>Meeting is live</strong>
                        <p>
                          {meeting.hasConnections === false ? 'No active connections. ' : ''}Check
                          your devices before connecting.
                        </p>
                      </div>
                    </div>
                    <MeetingLaunch
                      meetingId={meetingId}
                      occurrenceId={occurrenceId ?? meeting.session?.occurrenceId ?? undefined}
                    />
                    {meeting.myRole === 'HOST' && session && !session.endedAt && (
                      <button
                        type="button"
                        className="text-button end-media"
                        onClick={() => setEnding(session.id)}
                      >
                        End meeting for everyone
                      </button>
                    )}
                  </>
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
                meeting.status === 'SCHEDULED' &&
                (!occurrence || occurrence.status === 'SCHEDULED') && (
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
                  <button
                    type="button"
                    className="secondary-button"
                    aria-haspopup="dialog"
                    onClick={() => setAttendees(true)}
                  >
                    <Icon name="members" />
                    Attendees & invitations
                  </button>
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
                setActionStatus('Schedule updated.');
                reload((v) => v + 1);
              }}
            />
          )}
          {actionStatus && (
            <p className="mt-4" role="status">
              {actionStatus}
            </p>
          )}

          {ending && (
            <EndSessionDialog
              meetingId={meetingId}
              sessionId={ending}
              close={() => setEnding('')}
              ended={(message) => {
                setEnding('');
                setActionStatus(message);
                refresh((n) => n + 1);
              }}
            />
          )}
          {attendees && (
            <SurfaceDialog
              variant="wide"
              label="Attendees & invitations"
              onDismiss={() => setAttendees(false)}
            >
              <h2>Attendees &amp; invitations</h2>
              <MeetingGuestsExperience meetingId={meetingId} embedded />
            </SurfaceDialog>
          )}
          <div className="meeting-info" id="overview">
            <div className="meeting-data">
              <section aria-label="Meeting overview">
                <h2>
                  <Icon name="members" />
                  Overview
                </h2>
                <dl className="hub-facts">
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
                  {session?.connectionCount != null && (
                    <div>
                      <dt>Participant connections</dt>
                      <dd title="Distinct identities issued media access during this session">
                        {session.connectionCount}
                      </dd>
                    </div>
                  )}
                </dl>
              </section>

              <section aria-label="Meeting schedule">
                <h2>
                  <Icon name="calendar" />
                  Schedule
                </h2>
                {!occurrence && endedAt && meeting.schedule?.recurrence && (
                  <h3 className="mt-3">Latest session</h3>
                )}
                {startedAt && (
                  <p>
                    {session?.callStartedAt ? 'Call started' : 'Session opened'}{' '}
                    <time dateTime={startedAt}>
                      {new Date(startedAt).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'long',
                      })}
                    </time>
                  </p>
                )}
                {endedAt && (
                  <p>
                    Ended{' '}
                    <time dateTime={endedAt}>
                      {new Date(endedAt).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'long',
                      })}
                    </time>
                  </p>
                )}
                {startedAt && endedAt && (
                  <p>
                    {session?.callStartedAt ? 'Duration' : 'Session duration'}{' '}
                    {durationLabel((Date.parse(endedAt) - Date.parse(startedAt)) / 1000)}
                  </p>
                )}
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
                  !startedAt &&
                  !meeting.scheduledAt && (
                    <p className="mt-3 text-muted-foreground">
                      {meeting.meetingType === 'INSTANT'
                        ? 'No fixed duration'
                        : 'Schedule unavailable'}
                    </p>
                  )
                )}
                {meeting.scheduledAt && (
                  <p className="mt-3">
                    {meeting.status === 'SCHEDULED' ? 'Next scheduled' : 'Scheduled for'}{' '}
                    {new Date(meeting.scheduledAt).toLocaleString()} in your timezone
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
                      {session?.endedAt
                        ? 'completed'
                        : session
                          ? 'in progress'
                          : displayLabel(occurrence.status)}{' '}
                      · Original local date {occurrence.recurrenceKey}
                    </p>
                  </div>
                )}
                {meeting.occurrences && meeting.occurrences.length > 0 && (
                  <details className="purpose-disclosure" open={!occurrence}>
                    <summary>Scheduled occurrences</summary>
                    <ul className="mt-5 space-y-2" aria-label="Meeting occurrences">
                      {meeting.occurrences
                        .filter((item) => item.status !== 'CANCELLED')
                        .slice(0, 8)
                        .map((item) => (
                          <li key={item.id}>
                            <Link
                              className="underline-offset-4 hover:underline"
                              href={`/workspaces/${workspaceId}/meetings/${meetingId}?occurrence=${item.id}${returnQuery ? `&${returnQuery.slice(1)}` : ''}`}
                            >
                              {new Date(item.startsAt).toLocaleString()} ·{' '}
                              {meeting.session?.occurrenceId === item.id
                                ? meeting.session.endedAt
                                  ? 'completed'
                                  : 'in progress'
                                : item.status.toLowerCase()}
                            </Link>
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </section>
            </div>
            {meeting.requiresPasscode && (
              <p className="mt-4 text-sm muted">
                Passcodes are only shown when the invitation is created.
              </p>
            )}
          </div>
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
