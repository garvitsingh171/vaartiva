'use client';
import { useState, useEffect, useRef } from 'react';
import { listMembers, type Member } from '../lib/access-api';
import { businessRequest } from '../lib/account-api';
import type { MeetingDetails } from '../lib/meeting-api';
import { Icon } from './icon';

type LinkState = {
  id: string;
  recipient: string | null;
  expiresAt: string;
  revokedAt: string | null;
  delivery: string;
  awaitingRequest: boolean;
};
// Delivery, admission and live attendance are separate. Only hosts can load this group.
export function InvitedPeople({ meetingId, revision }: { meetingId: string; revision: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Invited by email</summary>
      {open && <InvitationRecipients key={revision} meetingId={meetingId} />}
    </details>
  );
}
function InvitationRecipients({ meetingId }: { meetingId: string }) {
  const [links, setLinks] = useState<LinkState[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await businessRequest<{ links: LinkState[] }>(
          '/api/business/meetings/' + encodeURIComponent(meetingId) + '/access-links',
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setLinks(result.links);
        timer = setTimeout(refresh, 15000);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [meetingId]);
  if (failed) return <p role="alert">Could not verify invitations. Reopen to retry.</p>;
  if (!links) return <p role="status">Checking invitations…</p>;
  const recipients = links.filter((item) => item.awaitingRequest && item.recipient);
  return (
    <>
      <h3>Invited — not joined · {recipients.length}</h3>
      <p>
        Active email invitations with no request to join this occurrence.
        {links.length === 100 && ' Only the latest 100 links are shown.'}
      </p>
      {recipients.length > 0 && (
        <ul>
          {recipients.map((link) => (
            <li key={link.id} className="person-row break-all">
              {link.recipient}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
export function MeetingLinks({ meeting }: { meeting: MeetingDetails }) {
  const path = '/api/business/meetings/' + meeting.id + '/access-links';
  const [links, setLinks] = useState<LinkState[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [emails, setEmails] = useState('');
  const [url, setUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const next = Math.min(
      ...links
        .filter((l) => !l.revokedAt)
        .map((l) => Date.parse(l.expiresAt))
        .filter((t) => t > now),
    );
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, next - Date.now()));
    return () => clearTimeout(timer);
  }, [links, now]);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{ links: LinkState[] }>(path, { signal: abort.signal })
      .then((page) => {
        if (!abort.signal.aborted) setLinks(page.links);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Could not refresh meeting invitations.');
      });
    return () => abort.abort();
  }, [path, revision]);
  useEffect(() => {
    let current = true;
    listMembers(meeting.workspaceId)
      .then((page) => {
        if (current) setMembers(page.members.filter((m) => m.email));
      })
      .catch(() => {
        if (current) setMembers([]);
      });
    return () => {
      current = false;
    };
  }, [meeting.workspaceId]);
  async function change(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check your connection and retry.');
    } finally {
      refresh((n) => n + 1);
      lock.current = false;
      setBusy(false);
    }
  }
  const issue = (email?: string, replaceId?: string) =>
    businessRequest<{ id: string; url?: string; delivery?: string }>(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, replaceId }),
    });
  const addresses = [
    ...new Set(
      emails
        .split(/[,;\n]/)
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  const term = emails
    .split(/[,;\n]/)
    .at(-1)
    ?.trim()
    .toLowerCase();
  const matches = term
    ? members
        .filter(
          (m) =>
            [m.email, m.displayName].some((x) => x?.toLowerCase().includes(term)) &&
            !addresses.includes(m.email ?? ''),
        )
        .slice(0, 5)
    : [];
  return (
    <section className="meeting-links settings-card" aria-label="Meeting invitations">
      <h2>
        <Icon name="members" /> Invite people
      </h2>
      <p>
        Each person must sign in with the invited address and request admission. Links expire after
        24 hours.{' '}
        {meeting.requiresPasscode ? 'Send the passcode separately.' : 'No passcode required.'}
      </p>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void change(async () => {
            if (
              !addresses.length ||
              addresses.length > 10 ||
              addresses.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            )
              throw Error('Enter up to ten valid email addresses.');
            let accepted = 0;
            for (const [index, address] of addresses.entries()) {
              const result = await issue(address);
              if (result.delivery === 'ACCEPTED') accepted++;
              setEmails(addresses.slice(index + 1).join(', '));
            }
            setNotice(
              accepted +
                ' of ' +
                addresses.length +
                ' accepted for sending. Check the invitation list for any failures.',
            );
          });
        }}
      >
        <label>
          Search members or enter email addresses
          <textarea
            rows={2}
            placeholder="name@example.com, another@example.com"
            disabled={busy}
            value={emails}
            onChange={(e) => setEmails(e.target.value)}
          />
        </label>
        {matches.map((m) => (
          <button
            key={m.membershipId}
            className="text-button"
            type="button"
            onClick={() =>
              setEmails([...emails.split(/[,;\n]/).slice(0, -1), m.email, ''].join(', '))
            }
          >
            {m.displayName} · {m.email}
          </button>
        ))}
        <button className="primary-button" disabled={busy || !addresses.length}>
          <Icon name="send" />
          {busy ? 'Working…' : 'Send invitations'}
        </button>
      </form>
      <h3>Share meeting link</h3>
      <p>For registered accounts. The passcode and waiting room still apply where required.</p>
      <button
        className="secondary-button"
        disabled={busy}
        onClick={() =>
          void change(async () => {
            const link = await issue();
            setUrl(link.url ?? '');
            setNotice('Link created. Copy it before closing this panel.');
          })
        }
      >
        <Icon name="link" />
        Create meeting link
      </button>
      {url && (
        <label>
          Meeting link
          <input value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
          <button
            className="text-button"
            type="button"
            onClick={() =>
              void Promise.resolve()
                .then(() => navigator.clipboard.writeText(url))
                .then(() => setNotice('Meeting link copied.'))
                .catch(() => setError('Select the link and copy it manually.'))
            }
          >
            Copy meeting link
          </button>
        </label>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <h3>Invitations and links</h3>
      <p>Revoking a link blocks new requests. Manage admitted people in Participants.</p>
      <ul>
        {links.map((link) => {
          const active = !link.revokedAt && Date.parse(link.expiresAt) > now;
          const email = link.recipient;
          return (
            <li key={link.id}>
              <strong>{email ?? 'Registered meeting link'}</strong>
              <p>
                {link.revokedAt
                  ? 'Revoked'
                  : !active
                    ? 'Expired'
                    : !email
                      ? 'Active'
                      : link.delivery === 'ACCEPTED'
                        ? 'Accepted for sending'
                        : link.delivery === 'FAILED'
                          ? 'Sending failed'
                          : 'Sending unconfirmed'}{' '}
                · {new Date(link.expiresAt).toLocaleString()}
              </p>
              {active && email && (
                <button
                  disabled={busy}
                  className="text-button"
                  onClick={() =>
                    void change(async () => {
                      const r = await issue(email, link.id);
                      setNotice(
                        r.delivery === 'ACCEPTED'
                          ? 'Replacement accepted for sending.'
                          : 'Replacement could not be sent.',
                      );
                    })
                  }
                >
                  Resend
                </button>
              )}
              {active && (
                <button
                  disabled={busy}
                  className="text-button"
                  onClick={() =>
                    void change(async () => {
                      await businessRequest(path + '/' + link.id, { method: 'DELETE' });
                      setUrl('');
                      setNotice('Link revoked.');
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
