'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import LocalDevicePreview from '../../components/local-device-preview';
import MeetingMediaConnection from '../../components/meeting-media-connection';
import { MeetingAgenda } from '../../components/meeting-agenda';
import { MeetingDecisions } from '../../components/meeting-decisions';
import { MeetingWhiteboard } from '../../components/meeting-whiteboard';
import { MeetingNotes } from '../../components/meeting-notes';
import { admissionNeedsRefresh } from '../../lib/admission-api';
import RegisteredMeetingJoin from '../../components/registered-meeting-join';
import {
  getGuestAdmission,
  inspectGuestInvitation,
  redeemGuestInvitation,
  signOutGuest,
  type Guest,
} from '../../lib/access-api';
import {
  clearGuestInvitationToken,
  readGuestInvitationToken,
} from '../../lib/guest-invitation-token';

type Session = { guestId: string; meetingId: string; displayName: string; status: Guest['status'] };
export default function GuestJoinPage() {
  const [token, setToken] = useState('');
  const [meetingTitle, setMeetingTitle] = useState('');
  const [nextOccurrence, setNextOccurrence] = useState<{
    startsAt: string;
    endsAt: string;
    timezone: string;
  } | null>(null);
  const [invitationStatus, setInvitationStatus] = useState('');
  const [name, setName] = useState('');
  const [session, setSession] = useState<Session | null>(null);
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
  const [meetingUnavailable, setMeetingUnavailable] = useState(false);
  const [registeredToken, setRegisteredToken] = useState('');
  const [recovery, setRecovery] = useState<{ meetingId: string; admissionId: string } | null>(null);
  const meetingLinkSeen = useRef('');
  useEffect(() => {
    let active = true;
    const meetingToken = new URLSearchParams(window.location.hash.slice(1)).get('meeting');
    if (meetingToken && !/^mi_[A-Za-z0-9_-]{43}$/.test(meetingToken)) {
      window.history.replaceState(null, '', '/join');
      queueMicrotask(() => {
        if (active) setMeetingUnavailable(true);
      });
      return () => {
        active = false;
      };
    }
    if (meetingToken && /^mi_[A-Za-z0-9_-]{43}$/.test(meetingToken)) {
      meetingLinkSeen.current = meetingToken;
      window.history.replaceState(null, '', '/join');
      queueMicrotask(() => {
        if (active) setRegisteredToken(meetingToken);
      });
      return () => {
        active = false;
      };
    }
    if (meetingLinkSeen.current) {
      queueMicrotask(() => {
        if (active) setRegisteredToken(meetingLinkSeen.current);
      });
      return () => {
        active = false;
      };
    }
    const params = new URLSearchParams(window.location.search);
    const recoveredMeetingId = params.get('meetingId');
    const recoveredAdmissionId = params.get('admissionId');
    if (recoveredMeetingId && recoveredAdmissionId) {
      queueMicrotask(() => {
        if (active)
          setRecovery({ meetingId: recoveredMeetingId, admissionId: recoveredAdmissionId });
      });
      return () => {
        active = false;
      };
    }
    const found = readGuestInvitationToken(window.location.hash, sessionStorage);
    window.history.replaceState(null, '', '/join');
    if (found) {
      queueMicrotask(() => {
        if (active) setToken(found);
      });
      void inspectGuestInvitation(found)
        .then((result) => {
          if (!active) return;
          setInvitationStatus(result.status);
          setMeetingTitle(result.meetingTitle ?? '');
          setNextOccurrence(result.nextOccurrence ?? null);
          if (result.status !== 'VALID') clearGuestInvitationToken(sessionStorage);
        })
        .catch((cause: unknown) => {
          if (active)
            setError(cause instanceof Error ? cause.message : 'Could not inspect invitation.');
        });
    } else {
      void getGuestAdmission()
        .then((result) => {
          if (active) setSession(result);
        })
        .catch(() => {
          if (active) setError('Open your guest invitation link again.');
        });
    }
    return () => {
      active = false;
    };
  }, []);
  const guestId = session?.guestId;
  const guestStatus = session?.status;
  useEffect(() => {
    if (!guestId || !admissionNeedsRefresh(guestStatus)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let interval = 3000;
    let inFlight = false;
    async function poll() {
      clearTimeout(timer);
      if (inFlight) return;
      inFlight = true;
      try {
        const current = await getGuestAdmission();
        if (!active) return;
        setSession(current);
        interval = 3000;
        if (admissionNeedsRefresh(current.status)) timer = setTimeout(poll, interval);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Could not check admission.');
        interval = Math.min(interval * 2, 30000);
        timer = setTimeout(poll, interval);
      } finally {
        inFlight = false;
      }
    }
    timer = setTimeout(poll, interval);
    const events = new EventSource('/api/business/guest/admission/events');
    events.onmessage = () => {
      void poll();
    };
    events.onopen = () => {
      void poll();
    };
    return () => {
      active = false;
      clearTimeout(timer);
      events.close();
    };
  }, [guestId, guestStatus]);
  async function requestAdmission(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await redeemGuestInvitation(token, name.trim());
      clearGuestInvitationToken(sessionStorage);
      setToken('');
      setSession({
        guestId: result.id,
        meetingId: '',
        displayName: result.displayName,
        status: result.status,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not request admission.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-xl px-5 py-12 sm:px-8">
      <Link href="/" className="brand">
        vaarti<span>va</span>
      </Link>
      <h1 className="mt-10 text-3xl font-semibold">
        {registeredToken || recovery
          ? 'Join meeting'
          : meetingUnavailable
            ? 'Meeting invitation'
            : 'Join as a guest'}
      </h1>
      {(registeredToken || recovery) && (
        <RegisteredMeetingJoin token={registeredToken} recovery={recovery ?? undefined} />
      )}
      {meetingUnavailable && (
        <p className="mt-4" role="status">
          This meeting invitation is invalid. Ask the host for a new link.
        </p>
      )}
      {meetingTitle && <p className="mt-3 text-muted-foreground">Meeting: {meetingTitle}</p>}
      {nextOccurrence && (
        <p className="mt-2 text-sm text-muted-foreground">
          Next occurrence: {new Date(nextOccurrence.startsAt).toLocaleString()} in your timezone.
          Organizer timezone: {nextOccurrence.timezone}.
        </p>
      )}
      {!session && invitationStatus === 'VALID' && (
        <>
          <LocalDevicePreview onPreferenceChange={preference} />
          <form
            className="form-stack settings-card mt-6"
            onSubmit={(event) => void requestAdmission(event)}
          >
            <label htmlFor="guest-name">Your display name</label>
            <input
              id="guest-name"
              autoComplete="name"
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <button className="primary-button" disabled={busy}>
              {busy ? 'Requesting…' : 'Request admission'}
            </button>
          </form>
        </>
      )}
      {session && (
        <>
          <div className="settings-card mt-6" role="status" aria-live="polite">
            <p className="font-semibold">{session.displayName}</p>
            {session.status === 'PENDING' && (
              <p className="mt-3">Waiting for a meeting host to admit you…</p>
            )}
            {session.status === 'ADMITTED' && (
              <p className="mt-3">
                You have been admitted. You can connect when the host starts the meeting.
              </p>
            )}
            {session.status === 'DENIED' && <p className="mt-3">The host declined your request.</p>}
            {session.status === 'REVOKED' && <p className="mt-3">Your guest access was revoked.</p>}
            {session.status === 'EXPIRED' && (
              <p className="mt-3">Your guest access has expired or the meeting has ended.</p>
            )}
            <button
              className="text-button mt-5"
              onClick={() =>
                void signOutGuest()
                  .then(() => {
                    setSession(null);
                    setError('Signed out. Open a new invitation to request access again.');
                  })
                  .catch((cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : 'Could not sign out.'),
                  )
              }
            >
              Sign out
            </button>
          </div>
          {session.meetingId && (
            <MeetingMediaConnection
              credentialPath={`/api/business/guest/meetings/${encodeURIComponent(session.meetingId)}/media-token`}
              meetingId={session.meetingId}
              title={meetingTitle || 'Meeting'}
              initialMedia={initialMedia}
              active={session.status === 'ADMITTED'}
            />
          )}
          {session.status === 'ADMITTED' && session.meetingId && (
            <>
              <MeetingAgenda meetingId={session.meetingId} canManage={false} guest />
              <MeetingDecisions key={session.meetingId} meetingId={session.meetingId} guest />
              <MeetingWhiteboard
                meetingId={session.meetingId}
                guestId={session.guestId}
                guestName={session.displayName}
              />
              <MeetingNotes
                meetingId={session.meetingId}
                guestId={session.guestId}
                guestName={session.displayName}
              />
            </>
          )}
          {session.status === 'PENDING' && <LocalDevicePreview onPreferenceChange={preference} />}
        </>
      )}
      {!session && invitationStatus && invitationStatus !== 'VALID' && (
        <p className="mt-6">This guest invitation is {invitationStatus.toLowerCase()}.</p>
      )}
      {error && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
