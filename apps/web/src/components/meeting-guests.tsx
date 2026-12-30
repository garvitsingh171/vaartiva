'use client';

import { displayLabel } from '../lib/presentation';
import Link from 'next/link';
import { MeetingLinks } from './meeting-links';
import { MeetingLaunch } from './meeting-launch';
import { useWaitingRoom, WaitingRoom } from './waiting-room';
import { getMeetingDetails, type MeetingDetails } from '../lib/meeting-api';

import { useEffect, useState } from 'react';
import {
  actOnGuest,
  createGuestInvitation,
  listGuestInvitations,
  revokeGuestInvitation,
  type GuestInvitation,
} from '../lib/access-api';
import { EndSessionDialog } from './meeting-session';
import { startMediaSession } from '../lib/admission-api';

export function MeetingGuestsExperience({
  meetingId,
  embedded = false,
  inCall = false,
}: {
  meetingId: string;
  embedded?: boolean;
  inCall?: boolean;
}) {
  const Container = embedded ? 'div' : 'main';
  const [ending, setEnding] = useState('');
  const [meeting, setMeeting] = useState<MeetingDetails | null>(null);
  const [revision, retry] = useState(0);
  const queue = useWaitingRoom(meetingId, !!meeting && !inCall);
  const guests = queue.snapshot?.guests.filter((g) => g.status !== 'PENDING') ?? [];
  const [invitations, setInvitations] = useState<GuestInvitation[]>([]);
  const [newUrl, setNewUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function refresh() {
    queue.reload();
    const [details, page] = await Promise.all([
      getMeetingDetails(meetingId),
      listGuestInvitations(meetingId),
    ]);
    setInvitations(page.invitations);
    setMeeting(details);
  }
  useEffect(() => {
    let active = true;
    const check = () =>
      Promise.all([getMeetingDetails(meetingId), listGuestInvitations(meetingId)])
        .then(([details, page]) => {
          if (active) {
            setInvitations(page.invitations);
            setMeeting(details);
          }
        })
        .catch((cause) => {
          if (active) {
            setMeeting(null);
            setNewUrl('');
            setInvitations([]);
            setError(cause instanceof Error ? cause.message : 'Unable to check host access.');
          }
        });
    void check();
    window.addEventListener('focus', check);
    return () => {
      window.removeEventListener('focus', check);
      active = false;
    };
  }, [revision, meetingId]);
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
  function revoke(id: string, name: string) {
    void run(async () => {
      if (!window.confirm('Revoke access for ' + name + '?')) return;
      await actOnGuest(meetingId, id, 'revoke');
      await refresh();
      setNotice('Guest access revoked.');
    });
  }
  const home = meeting ? '/workspaces/' + meeting.workspaceId : '/workspaces';
  return (
    <Container className={embedded ? 'guest-console embedded' : 'meeting-page guest-console'}>
      {!embedded && (
        <>
          <header className="meeting-path">
            <Link className="brand" href={home} aria-label="Vaartiva">
              vaarti<span>va</span>
            </Link>
            {meeting && (
              <Link href={home + '/meetings/' + meeting.id} className="secondary-button">
                Meeting details
              </Link>
            )}
          </header>
          <h1>Meeting guest access</h1>
        </>
      )}
      {meeting && <p className="muted mt-2">{meeting.title}</p>}
      {!meeting && error && (
        <button
          className="text-button"
          onClick={() => {
            setError('');
            retry((n) => n + 1);
          }}
        >
          Retry
        </button>
      )}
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
      {!meeting && !error && <p role="status">Checking host access…</p>}
      {meeting && (
        <>
          {!embedded && (
            <div className="guest-controls">
              {meeting.status === 'SCHEDULED' && (
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const result = await startMediaSession(meetingId);
                      await refresh();
                      setNotice(`Media session ${result.status.toLowerCase()}.`);
                    })
                  }
                >
                  Start meeting media
                </button>
              )}
              {meeting.status === 'IN_PROGRESS' && (
                <>
                  <MeetingLaunch meetingId={meetingId} />
                  {meeting.session && (
                    <button
                      type="button"
                      className="text-button end-media"
                      onClick={() => setEnding(meeting.session!.id)}
                    >
                      End meeting for everyone
                    </button>
                  )}
                  {ending && (
                    <EndSessionDialog
                      meetingId={meetingId}
                      sessionId={ending}
                      close={() => setEnding('')}
                      ended={(message) => {
                        setEnding('');
                        setNewUrl('');
                        setNotice(message);
                        retry((n) => n + 1);
                      }}
                    />
                  )}
                </>
              )}{' '}
            </div>
          )}
          <MeetingLinks meeting={meeting} />
          <div className="guest-grid">
            {!inCall && (
              <div>
                <section className="settings-card mt-8">
                  <h2>Waiting room</h2>
                  <WaitingRoom queue={queue} disabled={busy} onRevoke={revoke} />
                </section>
                <section className="settings-card mt-8">
                  <h2 className="text-xl font-semibold">Guest access history</h2>
                  <ul className="mt-4 space-y-3">
                    {guests.map((guest) => (
                      <li
                        key={guest.id}
                        className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
                      >
                        <div>
                          <strong>{guest.displayName}</strong>
                          <p className="text-sm">{displayLabel(guest.status)}</p>
                        </div>
                        <div className="flex flex-wrap gap-3">
                          {guest.status === 'ADMITTED' && (
                            <button
                              className="text-button"
                              disabled={busy || !!queue.pending}
                              onClick={() => revoke(guest.id, guest.displayName)}
                            >
                              Revoke access
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {queue.snapshot && !guests.length && (
                    <p className="mt-4 text-muted-foreground">
                      Admitted guests and past requests will appear here.
                    </p>
                  )}
                </section>
              </div>
            )}
            <section className="settings-card mt-8">
              <h2 className="text-xl font-semibold">Invite a guest</h2>
              <p className="mt-2 text-muted-foreground">
                Guest access requires host approval. Each guest link expires after 24 hours or one
                use. Anonymous guests use the link instead of a passcode. Signed-in users follow
                registered admission rules.
              </p>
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
              {invitations.length > 0 && <h3 className="mt-8 font-semibold">Links</h3>}
              <ul className="mt-3 space-y-3">
                {invitations.map((invitation) => (
                  <li
                    key={invitation.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm"
                  >
                    <span>
                      {invitation.status} · Expires{' '}
                      {new Date(invitation.expiresAt).toLocaleString()}
                    </span>
                    {invitation.status === 'PENDING' && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            if (!window.confirm('Revoke this unused guest link?')) return;
                            await revokeGuestInvitation(meetingId, invitation.id);
                            setNewUrl('');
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
          </div>
        </>
      )}
    </Container>
  );
}
