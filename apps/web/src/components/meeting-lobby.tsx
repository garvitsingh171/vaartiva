'use client';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import {
  formatMeetingId,
  getMeetingDetails,
  getMeetingOccurrence,
  type MeetingDetails,
} from '../lib/meeting-api';
import { accountRequest, type Profile } from '../lib/account-api';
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
  const [info, setInfo] = useState<{
    meeting: MeetingDetails;
    workspace: string;
    name: string;
  } | null>(null);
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
      const [space, occurrence, profile] = await Promise.all([
        getWorkspace(meeting.workspaceId),
        occurrenceId ? getMeetingOccurrence(meetingId, occurrenceId) : null,
        accountRequest<Profile>(''),
      ]);
      if (
        occurrence &&
        (occurrence.status !== 'SCHEDULED' ||
          (meeting.session && meeting.session.occurrenceId !== occurrenceId))
      )
        throw new Error('This occurrence is not in progress.');
      if (current) setInfo({ meeting, workspace: space.name, name: profile.displayName });
    }
    void load().catch((cause) => {
      if (current) setError(cause instanceof Error ? cause.message : 'Meeting unavailable.');
    });
    return () => {
      current = false;
    };
  }, [attempt, meetingId, occurrenceId]);
  const root = info ? '/workspaces/' + encodeURIComponent(info.meeting.workspaceId) : '/workspaces';
  const activeOccurrence = occurrenceId ?? info?.meeting.session?.occurrenceId ?? undefined;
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
        {info && (
          <div className="lobby-context">
            <Link href={back}>{info.meeting.title}</Link>
            <span>Device check</span>
          </div>
        )}
        {info && (
          <span className="hub-account">
            <Icon name="user" />
            {info.name}
          </span>
        )}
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
          previewName={info.name}
          workspaceName={info.workspace}
          meetingInfo={
            <div className="mt-4 space-y-2">
              {info.meeting.organizerName && <p>Organized by {info.meeting.organizerName}</p>}
              {info.meeting.meetingId && (
                <p>Meeting ID · {formatMeetingId(info.meeting.meetingId)}</p>
              )}
              {info.meeting.description && (
                <p className="whitespace-pre-wrap">{info.meeting.description}</p>
              )}
            </div>
          }
          workspaceWork={
            !info.meeting.schedule || activeOccurrence ? (
              <WorkspaceMeetingWork live meeting={info.meeting} occurrenceId={activeOccurrence} />
            ) : undefined
          }
          occurrenceId={activeOccurrence}
          returnPath={back}
          credentialPath={
            '/api/business/meetings/' + encodeURIComponent(meetingId) + '/media-token'
          }
        />
      )}
    </main>
  );
}
