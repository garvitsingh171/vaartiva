'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  actOnGuest,
  createGuestInvitation,
  listGuestInvitations,
  listMeetingGuests,
  revokeGuestInvitation,
  type Guest,
  type GuestInvitation,
} from '../../../../lib/access-api';

export default function MeetingGuestsPage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  return <MeetingGuestsExperience key={meetingId} meetingId={meetingId} />;
}

function MeetingGuestsExperience({ meetingId }: { meetingId: string }) {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [invitations, setInvitations] = useState<GuestInvitation[]>([]);
  const [newUrl, setNewUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function refresh() {
    const [guestPage, invitationPage] = await Promise.all([
      listMeetingGuests(meetingId),
      listGuestInvitations(meetingId),
    ]);
    setGuests(guestPage.guests);
    setInvitations(invitationPage.invitations);
  }
  useEffect(() => {
    let active = true;
    const load = async () => {
      const [guestPage, invitationPage] = await Promise.all([
        listMeetingGuests(meetingId),
        listGuestInvitations(meetingId),
      ]);
      if (active) {
        setGuests(guestPage.guests);
        setInvitations(invitationPage.invitations);
      }
    };
    void load().catch((cause: unknown) => {
      if (active)
        setError(cause instanceof Error ? cause.message : 'Could not load meeting guests.');
    });
    const timer = setInterval(() => {
      void load().catch(() => undefined);
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [meetingId]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
      <Link className="brand" href="/">
        vaarti<span>va</span>
      </Link>
      <h1 className="mt-10 text-3xl font-semibold">Meeting guest access</h1>
      <p className="mt-2 text-muted-foreground">
        Invitation links can be used once. Send each guest a separate link.
      </p>
      {error && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="form-success mt-5" role="status">
          {notice}
        </p>
      )}
      <section className="settings-card mt-8">
        <h2 className="text-xl font-semibold">Invite a guest</h2>
        <button
          className="primary-button mt-4"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const invitation = await createGuestInvitation(meetingId);
              setNewUrl(invitation.url ?? '');
              await refresh();
              setNotice('One-time guest link created. Copy it now.');
            })
          }
        >
          Create guest link
        </button>
        {newUrl && (
          <div className="form-stack mt-5">
            <label htmlFor="guest-link">New guest link</label>
            <input
              id="guest-link"
              readOnly
              value={newUrl}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              className="text-button"
              onClick={() =>
                void navigator.clipboard
                  .writeText(newUrl)
                  .then(() => setNotice('Link copied.'))
                  .catch(() =>
                    setError('Could not copy link. Select the link and copy it manually.'),
                  )
              }
            >
              Copy link
            </button>
          </div>
        )}
        <h3 className="mt-8 font-semibold">Links</h3>
        <ul className="mt-3 space-y-3">
          {invitations.map((invitation) => (
            <li
              key={invitation.id}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm"
            >
              <span>
                {invitation.status} · Expires {new Date(invitation.expiresAt).toLocaleString()}
              </span>
              {invitation.status === 'PENDING' && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await revokeGuestInvitation(meetingId, invitation.id);
                      await refresh();
                      setNotice('Link revoked.');
                    })
                  }
                >
                  Revoke link
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="settings-card mt-8">
        <h2 className="text-xl font-semibold">Guest requests</h2>
        <ul className="mt-4 space-y-3">
          {guests.map((guest) => (
            <li
              key={guest.id}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
            >
              <div>
                <strong>{guest.displayName}</strong>
                <p className="text-sm">{guest.status.toLowerCase()}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                {guest.status === 'PENDING' && (
                  <>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await actOnGuest(meetingId, guest.id, 'admit');
                          await refresh();
                          setNotice('Guest admitted.');
                        })
                      }
                    >
                      Admit
                    </button>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await actOnGuest(meetingId, guest.id, 'deny');
                          await refresh();
                          setNotice('Guest denied.');
                        })
                      }
                    >
                      Deny
                    </button>
                  </>
                )}
                {(guest.status === 'PENDING' || guest.status === 'ADMITTED') && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await actOnGuest(meetingId, guest.id, 'revoke');
                        await refresh();
                        setNotice('Guest access revoked.');
                      })
                    }
                  >
                    Revoke access
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {!guests.length && <p className="mt-4 text-muted-foreground">No guest requests yet.</p>}
      </section>
    </main>
  );
}
