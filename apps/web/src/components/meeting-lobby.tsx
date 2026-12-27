'use client';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { getMeetingDetails, getMeetingOccurrence, type MeetingDetails } from '../lib/meeting-api';
import { getWorkspace } from '../lib/workspace-api';
import MeetingMediaConnection from './meeting-media-connection';
import { Icon } from './icon';

const WorkspaceMeetingWork = dynamic(
  () => import('./workspace-meeting-work').then((m) => m.WorkspaceMeetingWork),
  { loading: () => <p role="status">Opening meeting work…</p> },
);
export function MeetingLobby({
  meetingId,
  occurrenceId,
}: {
  meetingId: string;
  occurrenceId?: string;
}) {
  const [info, setInfo] = useState<{ meeting: MeetingDetails; workspace: string } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    async function load() {
      const meeting = await getMeetingDetails(meetingId);
      if (meeting.id !== meetingId) throw new Error('Meeting unavailable.');
      if (meeting.status !== 'IN_PROGRESS') throw new Error('This meeting is not in progress.');
      if (!['HOST', 'CO_HOST'].includes(meeting.myRole))
        throw new Error(
          'Open your invitation to request admission or resume your existing admission.',
        );
      const [space, occurrence] = await Promise.all([
        getWorkspace(meeting.workspaceId),
        occurrenceId ? getMeetingOccurrence(meetingId, occurrenceId) : null,
      ]);
      if (occurrence && occurrence.status !== 'SCHEDULED')
        throw new Error('This occurrence is not in progress.');
      if (current) setInfo({ meeting, workspace: space.name });
    }
    void load().catch((cause) => {
      if (current) setError(cause instanceof Error ? cause.message : 'Meeting unavailable.');
    });
    return () => {
      current = false;
    };
  }, [attempt, meetingId, occurrenceId]);
  const root = info ? '/workspaces/' + encodeURIComponent(info.meeting.workspaceId) : '/workspaces';
  const back = info
    ? root +
      '/meetings/' +
      encodeURIComponent(meetingId) +
      (occurrenceId ? '?occurrence=' + encodeURIComponent(occurrenceId) : '')
    : root;
  return (
    <main className="lobby-page">
      {info && <h1 className="sr-only">Join {info.meeting.title}</h1>}
      <header className="lobby-bar">
        <Link className="brand" href={root} aria-label="Vaartiva">
          vaarti<span>va</span>
        </Link>
        <Link className="secondary-button" href={back}>
          <Icon name="close" />
          Cancel
        </Link>
      </header>
      {!info && !error && <p role="status">Checking meeting access…</p>}
      {error && (
        <div className="empty-copy">
          <h1>Unable to join</h1>
          <p role="alert">{error}</p>
          <button
            className="secondary-button"
            onClick={() => {
              setError('');
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}
      {info && (
        <MeetingMediaConnection
          active
          meetingId={meetingId}
          title={info.meeting.title}
          workspaceName={info.workspace}
          workspaceWork={
            !info.meeting.schedule || occurrenceId ? (
              <WorkspaceMeetingWork meeting={info.meeting} occurrenceId={occurrenceId} />
            ) : undefined
          }
          occurrenceId={occurrenceId}
          returnPath={back}
          credentialPath={
            '/api/business/meetings/' + encodeURIComponent(meetingId) + '/media-token'
          }
        />
      )}
    </main>
  );
}
