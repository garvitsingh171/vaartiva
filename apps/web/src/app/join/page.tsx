'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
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
  const [invitationStatus, setInvitationStatus] = useState('');
  const [name, setName] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [meetingUnavailable, setMeetingUnavailable] = useState(false);
  const meetingLinkSeen = useRef(false);
  useEffect(() => {
    let active = true;
    const meetingToken = new URLSearchParams(window.location.hash.slice(1)).get('meeting');
    if (meetingToken && /^mi_[A-Za-z0-9_-]{43}$/.test(meetingToken)) {
      meetingLinkSeen.current = true;
      window.history.replaceState(null, '', '/join');
      queueMicrotask(() => {
        if (active) setMeetingUnavailable(true);
      });
      return () => {
        active = false;
      };
    }
    if (meetingLinkSeen.current) {
      queueMicrotask(() => {
        if (active) setMeetingUnavailable(true);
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
    if (!guestId || guestStatus !== 'PENDING') return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let interval = 3000;
    async function poll() {
      try {
        const current = await getGuestAdmission();
        if (!active) return;
        setSession(current);
        interval = 3000;
        if (current.status === 'PENDING') timer = setTimeout(poll, interval);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Could not check admission.');
        interval = Math.min(interval * 2, 30000);
        timer = setTimeout(poll, interval);
      }
    }
    timer = setTimeout(poll, interval);
    return () => {
      active = false;
      clearTimeout(timer);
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
        {meetingUnavailable ? 'Meeting invitation' : 'Join as a guest'}
      </h1>
      {meetingUnavailable && (
        <p className="mt-4" role="status">
          Meeting joining is not available yet. Keep your invitation details and ask the host for an
          update.
        </p>
      )}
      {meetingTitle && <p className="mt-3 text-muted-foreground">Meeting: {meetingTitle}</p>}
      {!session && invitationStatus === 'VALID' && (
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
      )}
      {session && (
        <div className="settings-card mt-6" role="status" aria-live="polite">
          <p className="font-semibold">{session.displayName}</p>
          {session.status === 'PENDING' && (
            <p className="mt-3">Waiting for a meeting host to admit you…</p>
          )}
          {session.status === 'ADMITTED' && (
            <p className="mt-3">You have been admitted. Meeting media is not available yet.</p>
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
