'use client';

import { useCallback, useEffect, useState } from 'react';
import { accountRequest, type Profile } from '../lib/account-api';
import { clearGuestInvitationToken } from '../lib/guest-invitation-token';
import { Icon } from './icon';
import { playCue } from '../lib/sounds';
import LocalDevicePreview from './local-device-preview';
import MeetingMediaConnection from './meeting-media-connection';
import { MeetingWork } from './meeting-work';
import { MeetingAgenda } from './meeting-agenda';
import { MeetingDecisions } from './meeting-decisions';
import { MeetingWhiteboard } from './meeting-whiteboard';
import { MeetingNotes } from './meeting-notes';
import {
  waitingMessage,
  admissionNeedsRefresh,
  cancelRegisteredAdmission,
  getRegisteredAdmission,
  participantAdmissionEventsUrl,
  requestRegisteredAdmission,
  resolveMeetingInvitation,
  type Admission,
} from '../lib/admission-api';

export default function RegisteredMeetingJoin({
  token,
  recovery,
}: {
  token: string;
  recovery?: { meetingId: string; admissionId: string };
}) {
  const recoverMeetingId = recovery?.meetingId;
  const recoverAdmissionId = recovery?.admissionId;
  const [error, setError] = useState('');
  const [passcode, setPasscode] = useState('');
  const [meetingId, setMeetingId] = useState(recoverMeetingId ?? '');
  const [title, setTitle] = useState('');
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [scheduled, setScheduled] = useState(false);
  useEffect(() => {
    let current = true;
    if (meetingId)
      void accountRequest<Profile>('')
        .then((profile) => {
          if (current) {
            setName(profile.displayName);
            setAvatar(profile.avatarUrl);
          }
        })
        .catch(() => {
          if (current) setError('Could not load your account. Refresh to check your identity.');
        });
    return () => {
      current = false;
    };
  }, [meetingId]);
  const [nextOccurrence, setNextOccurrence] = useState<{
    id: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
  } | null>(null);
  const showInvitation = useCallback(
    (result: Awaited<ReturnType<typeof resolveMeetingInvitation>>) => {
      if (result.direct) {
        // Use the normal lobby for hosts and the reload-safe admission URL for a returning attendee.
        if (token.startsWith('gi_')) clearGuestInvitationToken(sessionStorage);
        window.location.replace(
          result.admissionId
            ? '/join?meetingId=' +
                encodeURIComponent(result.meetingId) +
                '&admissionId=' +
                encodeURIComponent(result.admissionId)
            : '/meet/' + encodeURIComponent(result.meetingId),
        );
        return;
      }
      setMeetingId(result.meetingId);
      setScheduled(result.status === 'SCHEDULED');
      setTitle(result.title);
      setNextOccurrence(result.nextOccurrence);
    },
    [token],
  );
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaker, setSpeaker] = useState('');
  const [initialMedia, setInitialMedia] = useState({
    camera: false,
    microphone: false,
    cameraId: '',
    microphoneId: '',
  });
  const preference = useCallback(
    (kind: 'camera' | 'microphone', enabled: boolean, deviceId: string) => {
      setInitialMedia((old) => ({
        ...old,
        [kind]: enabled,
        [kind === 'camera' ? 'cameraId' : 'microphoneId']: deviceId,
      }));
    },
    [],
  );
  const [connection, setConnection] = useState<'connected' | 'reconnecting'>('reconnecting');
  useEffect(() => {
    let active = true;
    if (recoverMeetingId && recoverAdmissionId) {
      void getRegisteredAdmission(recoverMeetingId, recoverAdmissionId)
        .then((row) => {
          if (active) setAdmission(row);
        })
        .catch((cause: unknown) => {
          if (active)
            setError(cause instanceof Error ? cause.message : 'Could not recover admission.');
        });
    } else if (token) {
      void resolveMeetingInvitation(token, null)
        .then((result) => {
          if (active) {
            showInvitation(result);
          }
        })
        .catch((cause: unknown) => {
          if (active)
            setError(cause instanceof Error ? cause.message : 'Enter the passcode if required.');
        });
    }
    return () => {
      active = false;
    };
  }, [token, recoverMeetingId, recoverAdmissionId, showInvitation]);
  const admissionId = admission?.id;
  const status = admission?.status;
  useEffect(() => {
    if (!admissionId || !meetingId || !admissionNeedsRefresh(status)) return;
    let active = true;
    let checking = false;
    const refresh = () => {
      if (checking) return;
      checking = true;
      void getRegisteredAdmission(meetingId, admissionId)
        .finally(() => {
          checking = false;
        })
        .then((row) => {
          if (active) {
            if (status === 'PENDING' && row.status === 'ADMITTED') void playCue('admitted', row.id);
            setAdmission((old) => (old && old.version > row.version ? old : row));
            setError('');
          }
        })
        .catch((cause: unknown) => {
          if (active)
            setError(cause instanceof Error ? cause.message : 'Could not refresh admission.');
        });
    };
    const events = new EventSource(participantAdmissionEventsUrl(meetingId, admissionId));
    events.onopen = () => {
      if (active) {
        setConnection('connected');
        refresh();
      }
    };
    events.onmessage = (message) => {
      try {
        const update = JSON.parse(message.data) as { meetingId: string; admissionId: string };
        if (update.meetingId === meetingId && update.admissionId === admissionId) refresh();
      } catch {
        refresh();
      }
    };
    events.onerror = () => {
      if (active) setConnection('reconnecting');
    };
    const timer = setInterval(refresh, 5000);
    refresh();
    return () => {
      active = false;
      clearInterval(timer);
      events.close();
    };
  }, [admissionId, meetingId, status]);
  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await resolveMeetingInvitation(token, passcode || null);
      showInvitation(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Meeting invitation unavailable.');
    } finally {
      setBusy(false);
    }
  }
  async function request() {
    setBusy(true);
    setError('');
    try {
      const row = await requestRegisteredAdmission(token, passcode || null);
      setAdmission(row);
      setMeetingId(row.meetingId);
      if (token.startsWith('gi_')) clearGuestInvitationToken(sessionStorage);
      setPasscode('');
      window.history.replaceState(
        null,
        '',
        `/join?meetingId=${encodeURIComponent(row.meetingId)}&admissionId=${encodeURIComponent(row.id)}`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not request admission.');
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    if (!admission) return;
    setBusy(true);
    setError('');
    try {
      setAdmission(await cancelRegisteredAdmission(admission.meetingId, admission.id));
    } catch (cause) {
      try {
        setAdmission(await getRegisteredAdmission(admission.meetingId, admission.id));
      } catch {
        setError(cause instanceof Error ? cause.message : 'Could not withdraw request.');
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {(title || admission?.room?.title) && (
        <p className="join-title">{title || admission?.room?.title}</p>
      )}
      {nextOccurrence && (
        <p className="mt-2 text-sm text-muted-foreground">
          Next occurrence: {new Date(nextOccurrence.startsAt).toLocaleString()} in your timezone.
          Organizer timezone: {nextOccurrence.timezone}.
        </p>
      )}
      {!meetingId && token && (
        <form className="form-stack settings-card mt-6" onSubmit={(event) => void verify(event)}>
          <p>
            Sign in to your Vaartiva account to request admission. Enter a passcode if the meeting
            requires one.
          </p>
          <a href="/sign-in" className="text-button">
            Sign in and reopen the link
          </a>
          <label htmlFor="meeting-passcode">Meeting passcode</label>
          <input
            id="meeting-passcode"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            value={passcode}
            onChange={(event) => setPasscode(event.target.value)}
          />
          <button className="primary-button" disabled={busy}>
            {busy ? 'Checking…' : 'Check invitation'}
          </button>
        </form>
      )}
      {((meetingId && token && !admission) || status === 'PENDING') && (
        <LocalDevicePreview
          previewName={name}
          avatar={avatar}
          speaker={speaker}
          onSpeaker={setSpeaker}
          onPreferenceChange={preference}
          heading={status === 'PENDING' ? 'Waiting to join' : 'Check your devices'}
          status={
            status === 'PENDING' ? (
              <div className="waiting-status" role="status">
                <Icon name="clock" />
                {waitingMessage(admission?.room)}
                {connection !== 'connected' && ' Reconnecting to check admission…'}
              </div>
            ) : scheduled ? (
              <p>This meeting has not started. You can request admission now.</p>
            ) : undefined
          }
        >
          {status === 'PENDING' ? (
            <button
              className="secondary-button cancel-admission"
              disabled={busy}
              onClick={() => void withdraw()}
            >
              Withdraw request
            </button>
          ) : (
            <button className="primary-button mt-6" disabled={busy} onClick={() => void request()}>
              {busy ? 'Requesting…' : 'Request to join'}
            </button>
          )}
        </LocalDevicePreview>
      )}
      {admission && status !== 'PENDING' && (
        <div className="guest-outcome" role="status">
          {status === 'ADMITTED' && (
            <p>
              Admission granted.{' '}
              {admission.room?.status === 'SCHEDULED'
                ? 'Waiting for the host to start the meeting.'
                : 'Join when you’re ready.'}
            </p>
          )}
          {status === 'DENIED' && <p>The host declined your request.</p>}
          {status === 'REVOKED' && <p>Your access was revoked.</p>}
          {status === 'CANCELLED' && <p>You withdrew your request.</p>}
          {status === 'EXPIRED' && <p>Your request expired or the meeting ended.</p>}
        </div>
      )}
      {admission && admission.room?.status !== 'SCHEDULED' && (
        <MeetingMediaConnection
          credentialPath={`/api/business/meetings/${encodeURIComponent(admission.meetingId)}/media-token`}
          meetingId={admission.meetingId}
          title={title || admission.room?.title || 'Meeting'}
          occurrenceId={admission.occurrenceId ?? undefined}
          previewName={name}
          avatar={avatar}
          initialSpeaker={speaker}
          initialMedia={initialMedia}
          active={status === 'ADMITTED'}
        >
          <RegisteredWork
            meetingId={admission.meetingId}
            occurrenceId={admission.occurrenceId ?? undefined}
          />
        </MeetingMediaConnection>
      )}

      {error && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function RegisteredWork({ meetingId, occurrenceId }: { meetingId: string; occurrenceId?: string }) {
  return (
    <MeetingWork>
      {{
        Agenda: (
          <MeetingAgenda
            meetingId={meetingId}
            occurrenceId={occurrenceId ?? undefined}
            canManage={false}
          />
        ),
        Notes: <MeetingNotes meetingId={meetingId} occurrenceId={occurrenceId ?? undefined} />,
        Decisions: (
          <MeetingDecisions
            key={`${meetingId}:${occurrenceId ?? 'meeting'}`}
            meetingId={meetingId}
            occurrenceId={occurrenceId ?? undefined}
          />
        ),
        Whiteboard: (
          <MeetingWhiteboard meetingId={meetingId} occurrenceId={occurrenceId ?? undefined} />
        ),
      }}
    </MeetingWork>
  );
}
