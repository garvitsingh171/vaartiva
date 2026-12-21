'use client';

import { useCallback, useEffect, useState } from 'react';
import LocalDevicePreview from './local-device-preview';
import MeetingMediaConnection from './meeting-media-connection';
import { MeetingAgenda } from './meeting-agenda';
import { MeetingDecisions } from './meeting-decisions';
import { MeetingWhiteboard } from './meeting-whiteboard';
import { MeetingNotes } from './meeting-notes';
import {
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
  const [passcode, setPasscode] = useState('');
  const [meetingId, setMeetingId] = useState(recoverMeetingId ?? '');
  const [title, setTitle] = useState('');
  const [nextOccurrence, setNextOccurrence] = useState<{
    startsAt: string;
    endsAt: string;
    timezone: string;
  } | null>(null);
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
            setMeetingId(result.meetingId);
            setTitle(result.title);
            setNextOccurrence(result.nextOccurrence);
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
  }, [token, recoverMeetingId, recoverAdmissionId]);
  const admissionId = admission?.id;
  const status = admission?.status;
  useEffect(() => {
    if (!admissionId || !meetingId || !admissionNeedsRefresh(status)) return;
    let active = true;
    const refresh = () => {
      void getRegisteredAdmission(meetingId, admissionId)
        .then((row) => {
          if (active) {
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
      setMeetingId(result.meetingId);
      setTitle(result.title);
      setNextOccurrence(result.nextOccurrence);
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
      {title && <p className="mt-3 text-muted-foreground">Meeting: {title}</p>}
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
      {meetingId && token && !admission && (
        <>
          <LocalDevicePreview onPreferenceChange={preference} />
          <button className="primary-button mt-6" disabled={busy} onClick={() => void request()}>
            {busy ? 'Requesting…' : 'Request to join'}
          </button>
        </>
      )}
      {admission && (
        <div className="settings-card mt-6" role="status" aria-live="polite">
          {status === 'PENDING' && (
            <>
              <p>Waiting for a meeting host to admit you…</p>
              <p className="mt-2 text-sm text-muted-foreground">
                Updates:{' '}
                {connection === 'connected'
                  ? 'connected'
                  : 'reconnecting; checking status automatically'}
              </p>
              <button className="text-button mt-4" disabled={busy} onClick={() => void withdraw()}>
                Withdraw request
              </button>
            </>
          )}
          {status === 'ADMITTED' && (
            <p>You have been admitted. You can connect when the host starts the meeting.</p>
          )}
          {status === 'DENIED' && <p>The host declined your request.</p>}
          {status === 'REVOKED' && <p>Your access was revoked.</p>}
          {status === 'CANCELLED' && <p>You withdrew your request.</p>}
          {status === 'EXPIRED' && <p>Your request expired or the meeting ended.</p>}
        </div>
      )}
      {admission && status === 'ADMITTED' && (
        <>
          <MeetingAgenda
            meetingId={admission.meetingId}
            occurrenceId={admission.occurrenceId ?? undefined}
            canManage={false}
          />
          <MeetingDecisions
            key={`${admission.meetingId}:${admission.occurrenceId ?? 'meeting'}`}
            meetingId={admission.meetingId}
            occurrenceId={admission.occurrenceId ?? undefined}
          />
          <MeetingWhiteboard
            meetingId={admission.meetingId}
            occurrenceId={admission.occurrenceId ?? undefined}
          />
          <MeetingNotes
            meetingId={admission.meetingId}
            occurrenceId={admission.occurrenceId ?? undefined}
          />
        </>
      )}
      {status === 'PENDING' && <LocalDevicePreview onPreferenceChange={preference} />}
      {admission && (
        <MeetingMediaConnection
          credentialPath={`/api/business/meetings/${encodeURIComponent(admission.meetingId)}/media-token`}
          meetingId={admission.meetingId}
          title={title || 'Meeting'}
          occurrenceId={admission.occurrenceId ?? undefined}
          initialMedia={initialMedia}
          active={status === 'ADMITTED'}
        />
      )}
      {error && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
