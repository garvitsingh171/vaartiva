'use client';

import { playCue } from '../../lib/sounds';
import { InvitationEntry } from '../../components/invitation-entry';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/icon';
import LocalDevicePreview from '../../components/local-device-preview';
import MeetingMediaConnection from '../../components/meeting-media-connection';
import { MeetingWork } from '../../components/meeting-work';
import { MeetingAgenda } from '../../components/meeting-agenda';
import { MeetingDecisions } from '../../components/meeting-decisions';
import { MeetingWhiteboard } from '../../components/meeting-whiteboard';
import { MeetingNotes } from '../../components/meeting-notes';
import { BusinessRequestError } from '../../lib/account-api';
import { admissionNeedsRefresh, waitingMessage, type WaitingState } from '../../lib/admission-api';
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

type Session = {
  room?: WaitingState | null;
  guestId: string;
  meetingId: string;
  displayName: string;
  status: Guest['status'];
};
export default function GuestJoinPage() {
  const [token, setToken] = useState('');
  const [meetingTitle, setMeetingTitle] = useState('');
  const [nextOccurrence, setNextOccurrence] = useState<{
    startsAt: string;
    endsAt: string;
    timezone: string;
  } | null>(null);
  const [invitationStatus, setInvitationStatus] = useState('');
  const [checking, setChecking] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [name, setName] = useState('');
  const validName =
    Boolean(name.trim()) &&
    Array.from(name.trim()).length <= 100 &&
    !/[\p{Cc}]/u.test(name.trim()) &&
    /[^\p{Cf}\s]/u.test(name);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
  const [meetingUnavailable, setMeetingUnavailable] = useState(false);
  const [registeredToken, setRegisteredToken] = useState('');
  const [recovery, setRecovery] = useState<{ meetingId: string; admissionId: string } | null>(null);
  const invalidLinkSeen = useRef(false);
  const meetingLinkSeen = useRef('');
  useEffect(() => {
    let active = true;
    const meetingToken = new URLSearchParams(window.location.hash.slice(1)).get('meeting');
    if (invalidLinkSeen.current || (meetingToken && !/^mi_[A-Za-z0-9_-]{43}$/.test(meetingToken))) {
      invalidLinkSeen.current = true;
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
      void fetch('/me', { cache: 'no-store' })
        .then(async (response) => {
          if (!active) return;
          if (response.ok) {
            setRegisteredToken(found);
            setToken('');
            return;
          }
          if (response.status !== 401)
            throw new Error('Could not verify your identity. Refresh before joining.');
          return inspectGuestInvitation(found);
        })
        .then((result) => {
          if (!active || !result) return;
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
        if (
          guestStatus === 'PENDING' &&
          current.guestId === guestId &&
          current.status === 'ADMITTED'
        )
          void playCue('admitted', current.guestId);
        setChecking(false);
        setSession((previous) =>
          previous?.guestId === guestId && current.guestId === guestId ? current : null,
        );
        interval = 3000;
        if (admissionNeedsRefresh(current.status)) timer = setTimeout(poll, interval);
      } catch (cause) {
        if (!active) return;
        if (cause instanceof BusinessRequestError && [401, 403].includes(cause.status)) {
          setChecking(false);
          setSession((previous) =>
            previous && previous.guestId === guestId
              ? { ...previous, status: 'EXPIRED' }
              : previous,
          );
          return;
        }
        setChecking(true);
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
    if (busy || !validName) return;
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
  async function endSession() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signOutGuest();
      setCancelled(session?.status === 'PENDING');
      setSession(null);
      setInvitationStatus('');
      setMeetingTitle('');
      setNextOccurrence(null);
      setChecking(false);
      if (session?.status !== 'PENDING')
        setError('Signed out. Open a new invitation to request access again.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign out. Retry.');
    } finally {
      setBusy(false);
    }
  }
  const waiting = session?.status === 'PENDING';
  return (
    <main className="meeting-page join-page" data-waiting={waiting}>
      <Link href={registeredToken || recovery ? '/workspaces' : '/'} className="brand">
        vaarti<span>va</span>
      </Link>
      <h1 className={waiting || (!session && invitationStatus === 'VALID') ? 'sr-only' : 'mt-5'}>
        {registeredToken || recovery
          ? 'Join meeting'
          : meetingUnavailable
            ? 'Meeting invitation'
            : cancelled
              ? 'Request cancelled'
              : session?.status === 'ADMITTED'
                ? 'Ready to join'
                : session && !waiting
                  ? 'Guest access'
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
      {cancelled && (
        <p role="status">
          You left the waiting room. Ask the host for a new invitation to join again.
        </p>
      )}

      {nextOccurrence && !session && (
        <p className="mt-2 text-sm text-muted-foreground">
          Next occurrence: {new Date(nextOccurrence.startsAt).toLocaleString()} in your timezone.
          Organizer timezone: {nextOccurrence.timezone}.
        </p>
      )}
      {((!session && invitationStatus === 'VALID') || waiting) && (
        <LocalDevicePreview
          speaker={speaker}
          onSpeaker={setSpeaker}
          onPreferenceChange={preference}
          previewName={session?.displayName ?? name.trim()}
          showJoiningAs={waiting}
          heading={waiting ? 'Waiting to join' : meetingTitle || 'Join as a guest'}
          workspaceName={waiting ? meetingTitle || session?.room?.title : 'Guest access'}
          status={
            waiting ? (
              <div className="waiting-status" role="status">
                <Icon name="clock" />
                {checking
                  ? 'Connection interrupted. Checking your request again…'
                  : waitingMessage(session?.room)}
              </div>
            ) : undefined
          }
        >
          {waiting ? (
            <button
              type="button"
              className="secondary-button cancel-admission"
              disabled={busy}
              onClick={() => void endSession()}
            >
              {busy ? 'Cancelling…' : 'Cancel request'}
            </button>
          ) : (
            <form
              className="form-stack settings-card mt-6"
              onSubmit={(event) => void requestAdmission(event)}
            >
              <p>
                Joining as a guest ·{' '}
                <Link className="text-button" href="/sign-in">
                  Sign in
                </Link>
              </p>
              <label htmlFor="guest-name">Your display name</label>
              <input
                id="guest-name"
                autoComplete="name"
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <p className="small">A host will review your request before you can join.</p>
              <button className="primary-button" disabled={busy || !validName}>
                {busy ? 'Requesting…' : 'Request admission'}
              </button>
            </form>
          )}
        </LocalDevicePreview>
      )}
      {session && !waiting && (
        <>
          <div className="guest-outcome" role="status">
            <p className="font-semibold">{session.displayName}</p>
            {session.status === 'ADMITTED' && (
              <p className="mt-3">
                <Icon name="check" /> Admission granted.{' '}
                {session.room?.status === 'SCHEDULED'
                  ? 'Waiting for the meeting to start.'
                  : 'Join when you’re ready.'}
              </p>
            )}
            {session.status === 'DENIED' && <p className="mt-3">The host declined your request.</p>}
            {session.status === 'REVOKED' && <p className="mt-3">Your guest access was revoked.</p>}
            {session.status === 'EXPIRED' && (
              <p className="mt-3">Your guest access has expired or the meeting has ended.</p>
            )}
            <button className="text-button" disabled={busy} onClick={() => void endSession()}>
              Sign out
            </button>
          </div>
          {session.meetingId && session.room?.status !== 'SCHEDULED' && (
            <MeetingMediaConnection
              credentialPath={`/api/business/guest/meetings/${encodeURIComponent(session.meetingId)}/media-token`}
              meetingId={session.meetingId}
              title={meetingTitle || session.room?.title || 'Meeting'}
              previewName={session.displayName}
              initialSpeaker={speaker}
              initialMedia={initialMedia}
              active={session.status === 'ADMITTED'}
            >
              <MeetingWork>
                {{
                  Agenda: <MeetingAgenda meetingId={session.meetingId} canManage={false} guest />,
                  Notes: (
                    <MeetingNotes
                      meetingId={session.meetingId}
                      guestId={session.guestId}
                      guestName={session.displayName}
                    />
                  ),
                  Decisions: (
                    <MeetingDecisions key={session.meetingId} meetingId={session.meetingId} guest />
                  ),
                  Whiteboard: (
                    <MeetingWhiteboard
                      meetingId={session.meetingId}
                      guestId={session.guestId}
                      guestName={session.displayName}
                    />
                  ),
                }}
              </MeetingWork>
            </MeetingMediaConnection>
          )}
        </>
      )}
      {!session && invitationStatus && invitationStatus !== 'VALID' && (
        <p className="mt-6">This guest invitation is {invitationStatus.toLowerCase()}.</p>
      )}
      {!session &&
        !registeredToken &&
        !recovery &&
        (!token || invitationStatus !== 'VALID') &&
        (error || cancelled || meetingUnavailable || invitationStatus) && (
          <section className="settings-card">
            <InvitationEntry />
          </section>
        )}
      {error && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}
