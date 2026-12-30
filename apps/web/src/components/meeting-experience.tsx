'use client';

import { displayLabel } from '../lib/presentation';
import { playCue } from '../lib/sounds';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  createMeeting,
  formatMeetingId,
  invitationText,
  listMeetingPage,
  type CreatedMeeting,
  type Meeting,
} from '../lib/meeting-api';
import { LiveMeetings, OpenTasks } from './workspace-follow-up';
import { useMeetingRefresh } from './meeting-launch';
import { InvitationEntry } from './invitation-entry';
import { Icon } from './icon';
import { ActivityFeed } from './notification-center';
import { SurfaceDialog } from './surface-dialog';
import { MeetingSchedulePanel, UpcomingMeetings } from './meeting-schedule-panel';

export function MeetingExperience({
  workspaceId,
  workspaceName,
  displayName,
  canCreate,
}: {
  workspaceId: string;
  workspaceName: string;
  displayName: string;
  canCreate: boolean;
}) {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = displayName?.trim().split(/\s+/)[0];
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(true);
  const [panel, setPanel] = useState<'create' | 'join' | 'schedule' | null>(null);
  const open = panel === 'create';
  const [scheduleVersion, refreshSchedule] = useState(0);
  const [reload, retry] = useState(0);
  useMeetingRefresh(() => retry((n) => n + 1));
  const [title, setTitle] = useState('');
  const [requirePasscode, setRequirePasscode] = useState(true);
  const [created, setCreated] = useState<CreatedMeeting | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [manualCopy, setManualCopy] = useState('');
  const submitting = useRef(false);
  const scheduleTrigger = useRef<HTMLButtonElement>(null);
  const openedOnce = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLTextAreaElement>(null);
  const success = useRef<HTMLElement>(null);

  useEffect(() => {
    // Consume the directory shortcut once, only when the create action is available.
    if (canCreate && window.location.hash === '#create-meeting') {
      window.history.replaceState(null, '', '#meetings');
      trigger.current?.click();
    }
  }, [canCreate]);

  useEffect(() => {
    let active = true;
    listMeetingPage(workspaceId, { sort: 'newest', limit: 5 })
      .then(({ meetings: items }) => {
        if (active) {
          setMeetings(items);
          setListError('');
        }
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
  }, [workspaceId, reload]);

  useEffect(() => {
    if (open && !created) nameInput.current?.focus();
    if (open && created) success.current?.focus();
    if (!open && openedOnce.current) trigger.current?.focus();
  }, [open, created]);

  useEffect(() => {
    if (manualCopy) fallback.current?.select();
  }, [manualCopy]);

  function close() {
    setPanel(null);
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
      void playCue('success');
      setCreated(result);
      setMeetings((items) => [result, ...items]);
    } catch (cause) {
      void playCue('attention');
      setError(cause instanceof Error ? cause.message : 'Could not create the meeting. Try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <div id="meetings" className="home-meetings">
      <header className="welcome">
        <div className="welcome-copy">
          <time dateTime={now.toISOString()}>
            {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </time>
          <h1>
            <span className="sr-only">{workspaceName} · </span>
            {greeting}
            {firstName && (
              <>
                , <em>{firstName}</em>
              </>
            )}
          </h1>
        </div>
        <div className="quick-actions">
          {canCreate && (
            <button
              id="create-meeting"
              ref={trigger}
              className="primary-button"
              type="button"
              disabled={busy || open || panel === 'schedule'}
              onClick={() => {
                openedOnce.current = true;
                setPanel('create');
              }}
            >
              <Icon name="meetings" />
              Create meeting
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={open || panel === 'schedule'}
            aria-expanded={panel === 'join'}
            onClick={() => setPanel(panel === 'join' ? null : 'join')}
          >
            <Icon name="link" />
            Join meeting
          </button>
          {canCreate && (
            <button
              type="button"
              className="secondary-button"
              ref={scheduleTrigger}
              disabled={open || panel === 'schedule'}
              aria-expanded={panel === 'schedule'}
              onClick={() => setPanel('schedule')}
            >
              <Icon name="calendar" />
              Schedule
            </button>
          )}
        </div>
      </header>

      {panel === 'join' && (
        <section className="join-invite">
          <h2>Join with an invitation</h2>
          <InvitationEntry />
        </section>
      )}
      {!canCreate && (
        <p className="mt-4 text-sm text-muted-foreground">
          Only workspace owners and organization admins can create meetings.
        </p>
      )}
      {open && (
        <SurfaceDialog
          busy={busy}
          label={created ? 'Meeting invitation' : 'Create meeting'}
          onDismiss={close}
        >
          <h2>{created ? 'Your invitation' : 'Create meeting'}</h2>
          {!created && (
            <form className="settings-card form-stack" onSubmit={(event) => void submit(event)}>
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
          {created && (
            <section
              ref={success}
              tabIndex={-1}
              className="settings-card space-y-4"
              aria-label="Meeting invitation"
            >
              <p className="form-success" role="status">
                Meeting created: {created.title}
              </p>
              <p className="text-sm text-muted-foreground">
                Save these details now. The invitation link and passcode cannot be retrieved after
                you close this view.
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
              <Link
                target="_blank"
                rel="noopener noreferrer"
                title="Open meeting details in a new tab"
                href={'/workspaces/' + workspaceId + '/meetings/' + created.id}
                className="primary-button"
              >
                Open meeting
              </Link>
              <button type="button" className="text-button" onClick={close}>
                Done
              </button>
            </section>
          )}
        </SurfaceDialog>
      )}
      {canCreate && panel === 'schedule' && (
        <MeetingSchedulePanel
          mode="create"
          workspaceId={workspaceId}
          onClose={() => {
            setPanel(null);
            requestAnimationFrame(() => scheduleTrigger.current?.focus());
          }}
          onCreated={(meeting) => {
            refreshSchedule((value) => value + 1);
            setMeetings((items) => [meeting, ...items]);
            setCreated(meeting);
            openedOnce.current = true;
            setPanel('create');
          }}
        />
      )}

      <div className="day-overview">
        <LiveMeetings workspaceId={workspaceId} refresh={reload} recent={meetings} />
        <UpcomingMeetings
          key={scheduleVersion}
          refresh={reload}
          workspaceId={workspaceId}
          hidden={false}
        />
      </div>
      <aside className="day-plan" aria-label="Tasks and activity">
        <OpenTasks workspaceId={workspaceId} refresh={reload} />
        <ActivityFeed workspaceId={workspaceId} />
      </aside>
      <section className="recent-list">
        <div className="flex items-center flex-wrap gap-2 justify-between">
          <h2>
            {meetings.length && meetings.every((m) => m.status === 'IN_PROGRESS')
              ? 'Meeting history'
              : 'Recent meetings'}
          </h2>
          <Link className="text-button" href={'/workspaces/' + workspaceId + '/meetings'}>
            Browse meetings
            <Icon name="arrow" />
          </Link>
        </div>
        {loading && (
          <div className="loading-lines" role="status">
            <p>Loading meetings…</p>
            <span />
            <span />
            <span />
          </div>
        )}
        {listError && (
          <p className="form-error mt-6" role="alert">
            {listError}{' '}
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setListError('');
                retry((v) => v + 1);
              }}
            >
              Retry
            </button>
          </p>
        )}
        {!loading &&
          !listError &&
          (meetings.length && meetings.every((m) => m.status === 'IN_PROGRESS') ? (
            <p className="muted mt-4">Completed meetings will appear here.</p>
          ) : meetings.length ? (
            <ul className="meeting-list">
              {meetings
                .filter((m) => m.status !== 'IN_PROGRESS')
                .slice(0, 5)
                .map((meeting) => (
                  <li key={meeting.id} data-state={meeting.status}>
                    <Link
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open meeting details in a new tab"
                      href={'/workspaces/' + workspaceId + '/meetings/' + meeting.id}
                    >
                      <span className="meeting-symbol">
                        <Icon
                          name={
                            meeting.status === 'ENDED'
                              ? 'notes'
                              : meeting.status === 'SCHEDULED'
                                ? 'calendar'
                                : 'meetings'
                          }
                        />
                      </span>
                      <span className="grow">
                        <strong>{meeting.title}</strong>
                        <small>
                          {meeting.organizerName && meeting.organizerName + ' · '}
                          <time dateTime={meeting.createdAt}>
                            {new Date(meeting.createdAt).toLocaleDateString(undefined, {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </time>
                        </small>
                      </span>
                      <span className="muted">
                        {meeting.status === 'SCHEDULED' && meeting.meetingType === 'INSTANT'
                          ? 'Not started'
                          : displayLabel(meeting.status)}
                      </span>
                      <Icon name="external" />
                    </Link>
                  </li>
                ))}
            </ul>
          ) : (
            <div className="empty-copy">
              <Icon name="meetings" />
              <strong>No meetings yet.</strong>
              <p>
                {canCreate
                  ? 'Create a meeting or schedule one for later.'
                  : 'Use a meeting invitation from your host.'}
              </p>
            </div>
          ))}
      </section>
    </div>
  );
}
