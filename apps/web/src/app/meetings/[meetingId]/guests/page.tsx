'use client';

import Link from 'next/link';
import MeetingMediaConnection from '../../../../components/meeting-media-connection';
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
import {
  decideRegisteredAdmission,
  endMediaSession,
  hostAdmissionEventsUrl,
  listRegisteredAdmissions,
  startMediaSession,
  type HostAdmission,
} from '../../../../lib/admission-api';

export default function MeetingGuestsPage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  return <MeetingGuestsExperience key={meetingId} meetingId={meetingId} />;
}

function MeetingGuestsExperience({ meetingId }: { meetingId: string }) {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [admissions, setAdmissions] = useState<HostAdmission[]>([]);
  const [actingId, setActingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [invitations, setInvitations] = useState<GuestInvitation[]>([]);
  const [newUrl, setNewUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function refresh() {
    const [guestPage, invitationPage, admissionPage] = await Promise.all([
      listMeetingGuests(meetingId),
      listGuestInvitations(meetingId),
      listRegisteredAdmissions(meetingId),
    ]);
    setGuests(guestPage.guests);
    setInvitations(invitationPage.invitations);
    setAdmissions(admissionPage.admissions);
    setLoading(false);
  }
  useEffect(() => {
    let active = true;
    const load = async () => {
      const [guestPage, invitationPage, admissionPage] = await Promise.all([
        listMeetingGuests(meetingId),
        listGuestInvitations(meetingId),
        listRegisteredAdmissions(meetingId),
      ]);
      if (active) {
        setGuests(guestPage.guests);
        setInvitations(invitationPage.invitations);
        setAdmissions(admissionPage.admissions);
        setLoading(false);
      }
    };
    void load().catch((cause: unknown) => {
      if (active)
        setError(cause instanceof Error ? cause.message : 'Could not load meeting guests.');
    });
    const events = new EventSource(hostAdmissionEventsUrl(meetingId));
    events.onopen = () => {
      if (active) {
        setConnected(true);
        void load().catch(() => undefined);
      }
    };
    events.onmessage = () => {
      void load().catch(() => undefined);
    };
    events.onerror = () => {
      if (active) setConnected(false);
    };
    const timer = setInterval(() => {
      void load().catch(() => undefined);
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      events.close();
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
      <div className="mt-5 flex flex-wrap gap-3">
        <button
          className="text-button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await startMediaSession(meetingId);
              setNotice(`Media session ${result.status.toLowerCase()}.`);
            })
          }
        >
          Start meeting media
        </button>
        <button
          className="text-button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const result = await endMediaSession(meetingId);
              setNotice(
                result.notesCheckpoint === 'DURABLE_ONLY'
                  ? 'Meeting ended. Some recent notes may not have reached the server.'
                  : 'Meeting ended.',
              );
            })
          }
        >
          End meeting media
        </button>
      </div>
      <MeetingMediaConnection
        credentialPath={`/api/business/meetings/${encodeURIComponent(meetingId)}/media-token`}
        meetingId={meetingId}
        active
      />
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
      <section className="settings-card mt-8" aria-label="Waiting room">
        <h2 className="text-xl font-semibold">Waiting room</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {loading
            ? 'Loading requests…'
            : `${admissions.length + guests.filter((item) => item.status === 'PENDING').length} pending request(s)`}{' '}
          · {connected ? 'Live updates connected' : 'Reconnecting; checking automatically'}
        </p>
        <ul className="mt-4 space-y-3">
          {admissions.map((admission) => (
            <li
              key={admission.id}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
            >
              <div>
                <strong>
                  <span
                    aria-hidden="true"
                    className="mr-2 inline-flex size-8 items-center justify-center rounded-full bg-muted"
                  >
                    {admission.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  {admission.displayName}
                </strong>
                <p className="text-sm text-muted-foreground">
                  Registered participant · Requested{' '}
                  {new Date(admission.requestedAt).toLocaleString()}
                </p>
              </div>
              <div className="flex gap-3">
                {(['admit', 'deny'] as const).map((action) => (
                  <button
                    key={action}
                    className="text-button"
                    disabled={actingId === admission.id || busy}
                    onClick={() =>
                      void (async () => {
                        setActingId(admission.id);
                        setError('');
                        try {
                          await decideRegisteredAdmission(meetingId, admission.id, action);
                          await refresh();
                          setNotice(
                            action === 'admit' ? 'Participant admitted.' : 'Participant denied.',
                          );
                        } catch (cause) {
                          await refresh().catch(() => undefined);
                          setError(
                            cause instanceof Error ? cause.message : 'Could not decide request.',
                          );
                        } finally {
                          setActingId(null);
                        }
                      })()
                    }
                  >
                    {action === 'admit' ? 'Admit' : 'Deny'}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
        {!loading && !admissions.length && !guests.some((item) => item.status === 'PENDING') && (
          <p className="mt-4 text-muted-foreground">No one is waiting.</p>
        )}
      </section>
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
