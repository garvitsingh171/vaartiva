'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  createMeeting,
  formatMeetingId,
  invitationText,
  listMeetings,
  type CreatedMeeting,
  type Meeting,
} from '../lib/meeting-api';
import { MeetingSchedulePanel } from './meeting-schedule-panel';

export function MeetingExperience({
  workspaceId,
  workspaceName,
  canCreate,
}: {
  workspaceId: string;
  workspaceName: string;
  canCreate: boolean;
}) {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [requirePasscode, setRequirePasscode] = useState(true);
  const [created, setCreated] = useState<CreatedMeeting | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [manualCopy, setManualCopy] = useState('');
  const submitting = useRef(false);
  const openedOnce = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const success = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    listMeetings(workspaceId)
      .then((items) => {
        if (active) setMeetings(items);
      })
      .catch((cause: unknown) => {
        if (active)
          setListError(cause instanceof Error ? cause.message : 'Could not load meetings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (open && !created) nameInput.current?.focus();
    if (open && created) success.current?.focus();
    if (!open && openedOnce.current) trigger.current?.focus();
  }, [open, created]);

  useEffect(() => {
    if (manualCopy) fallback.current?.select();
  }, [manualCopy]);

  function close() {
    setOpen(false);
    setCreated(null);
    setManualCopy('');
    setCopyStatus('');
    setError('');
    setTitle('');
    setRequirePasscode(true);
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setManualCopy('');
      setCopyStatus(`${label} copied.`);
    } catch {
      setManualCopy(value);
      setCopyStatus('Clipboard unavailable. Select and copy the text below.');
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const cleaned = title.trim();
    if (!cleaned || Array.from(cleaned).length > 200) {
      setError('Enter a meeting name of 1 to 200 characters.');
      return;
    }
    if (!workspaceId) {
      setError('Select a workspace before creating a meeting.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await createMeeting(workspaceId, cleaned, requirePasscode);
      setCreated(result);
      setMeetings((items) => [result, ...items]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the meeting. Try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      id="meetings"
      className="settings-card mt-8"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open && !busy) close();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Meetings</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Create and manage meetings in {workspaceName}.
          </p>
        </div>
        <Link className="text-button" href={`/workspaces/${workspaceId}/meetings`}>
          Browse meetings
        </Link>
        {canCreate && !open && (
          <button
            ref={trigger}
            type="button"
            className="primary-button"
            onClick={() => {
              openedOnce.current = true;
              setOpen(true);
            }}
          >
            Create meeting
          </button>
        )}
      </div>
      {!canCreate && (
        <p className="mt-4 text-sm text-muted-foreground">
          Only workspace owners and organization admins can create meetings.
        </p>
      )}
      {open && !created && (
        <form className="form-stack mt-6" onSubmit={(event) => void submit(event)}>
          <p className="text-sm text-muted-foreground">Workspace: {workspaceName}</p>
          <label htmlFor="meeting-title">
            Meeting name
            <input
              ref={nameInput}
              id="meeting-title"
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="meeting-passcode-option" htmlFor="meeting-passcode">
            <input
              id="meeting-passcode"
              type="checkbox"
              checked={requirePasscode}
              onChange={(event) => setRequirePasscode(event.target.checked)}
            />
            Require a system-generated passcode
          </label>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" className="primary-button" disabled={busy}>
              {busy ? 'Creating…' : 'Create meeting'}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {open && created && (
        <section
          ref={success}
          tabIndex={-1}
          className="mt-6 space-y-4"
          aria-label="Meeting invitation"
        >
          <p className="form-success" role="status">
            Meeting created: {created.title}
          </p>
          <p className="text-sm text-muted-foreground">
            Save these details now. The invitation link and passcode cannot be retrieved after you
            close this view.
          </p>
          <div>
            <p className="text-sm text-muted-foreground">Meeting ID</p>
            <p className="font-semibold">
              {created.meetingId ? formatMeetingId(created.meetingId) : 'Unavailable'}
            </p>
            <button
              className="text-button"
              type="button"
              onClick={() => void copy('Meeting ID', created.meetingId ?? '')}
            >
              Copy meeting ID
            </button>
          </div>
          <div>
            <label className="text-sm text-muted-foreground" htmlFor="meeting-join-url">
              Invitation link
            </label>
            <input
              id="meeting-join-url"
              className="mt-1 w-full rounded-lg border border-border bg-surface p-3"
              readOnly
              value={created.invitation.joinUrl}
              onFocus={(event) => event.target.select()}
            />
            <button
              className="text-button mt-2"
              type="button"
              onClick={() => void copy('Invitation link', created.invitation.joinUrl)}
            >
              Copy link
            </button>
          </div>
          <div>
            <p className="text-sm text-muted-foreground">Passcode</p>
            <p className="font-semibold">{created.invitation.passcode ?? 'Not required'}</p>
            {created.invitation.passcode && (
              <button
                className="text-button"
                type="button"
                onClick={() => void copy('Passcode', created.invitation.passcode!)}
              >
                Copy passcode
              </button>
            )}
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void copy('Complete invitation', invitationText(created))}
          >
            Copy complete invitation
          </button>
          {copyStatus && (
            <p role="status" aria-live="polite">
              {copyStatus}
            </p>
          )}
          {manualCopy && (
            <textarea
              ref={fallback}
              aria-label="Text to copy manually"
              className="w-full rounded-lg border border-border bg-surface p-3"
              rows={4}
              readOnly
              value={manualCopy}
              onFocus={(event) => event.target.select()}
            />
          )}
          <button type="button" className="text-button" onClick={close}>
            Done
          </button>
        </section>
      )}
      {loading && (
        <p className="mt-6" role="status">
          Loading meetings…
        </p>
      )}
      {listError && (
        <p className="form-error mt-6" role="alert">
          {listError}
        </p>
      )}
      {!loading &&
        !listError &&
        !open &&
        (meetings.length ? (
          <ul className="mt-6 space-y-3">
            {meetings.map((meeting) => (
              <li key={meeting.id} className="rounded-lg border border-border p-4">
                <Link
                  className="font-semibold hover:underline"
                  href={`/workspaces/${workspaceId}/meetings/${meeting.id}`}
                >
                  {meeting.title}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {meeting.status.toLowerCase()} ·{' '}
                  {meeting.meetingId ? formatMeetingId(meeting.meetingId) : 'Legacy meeting'}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-6 text-muted-foreground">No meetings yet.</p>
        ))}
      <MeetingSchedulePanel
        workspaceId={workspaceId}
        canCreate={canCreate}
        onCreated={(meeting) => {
          setMeetings((items) => [meeting, ...items]);
          setCreated(meeting);
          setOpen(true);
        }}
      />
    </div>
  );
}
