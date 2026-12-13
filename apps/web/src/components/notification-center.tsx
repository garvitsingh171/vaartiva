'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { businessRequest } from '../lib/account-api';
import { subscribeArtifactEvents } from '../lib/artifact-events';

type Activity = {
  id: string;
  eventType: string;
  workspaceId: string;
  meetingId: string | null;
  resourceType: string;
  resourceId: string;
  createdAt: string;
};
type Notification = { id: string; readAt: string | null; activity: Activity };
type Inbox = { notifications: Notification[]; unreadCount: number; nextCursor: string | null };
const labels: Record<string, string> = {
  'task.assigned': 'A task was assigned to you',
  'task.status_changed': 'A task status changed',
  'file.commented': 'A comment was added to your file',
  'user.mentioned': 'You were mentioned in a comment',
  'file.shared': 'A file was shared',
  'poll.opened': 'A poll opened',
  'poll.closed': 'A poll closed',
  'decision.changed': 'A decision changed',
  'agenda.changed': 'The agenda changed',
  'workspace.membership_changed': 'Workspace membership changed',
  'workspace.invited': 'You have a workspace invitation',
  'meeting.invited': 'You have a meeting invitation',
  'knowledge.shared': 'Knowledge was shared with you',
  'knowledge.published': 'Knowledge was published',
  'publication.review_requested': 'A publication is ready for review',
  'publication.approved': 'A publication was approved',
  'publication.rejected': 'A publication was rejected',
  'publication.withdrawn': 'A publication was withdrawn',
};
export const activityLabel = (event: Activity) =>
  labels[event.eventType] ?? 'Collaboration activity';
export const activityHref = (event: Activity) =>
  event.meetingId
    ? `/workspaces/${event.workspaceId}/meetings/${event.meetingId}`
    : `/workspaces/${event.workspaceId}`;
export function NotificationCenter() {
  const trigger = useRef<HTMLButtonElement | null>(null),
    panel = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false),
    [data, setData] = useState<Inbox | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [connected, setConnected] = useState(true);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);
  const refresh = useCallback(async () => {
    try {
      const value = await businessRequest<Inbox>('/api/business/me/notifications');
      setData(value);
      setError('');
      setConnected(true);
    } catch {
      setError('Could not load notifications.');
      setConnected(false);
    }
  }, []);
  useEffect(() => {
    const startup = setTimeout(() => void refresh(), 0);
    const unsubscribe = subscribeArtifactEvents(
      '/api/business/me/notifications/events',
      () => void refresh(),
    );
    const online = () => void refresh();
    window.addEventListener('online', online);
    const timer = setInterval(online, 30000);
    return () => {
      clearTimeout(startup);
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener('online', online);
    };
  }, [refresh]);
  async function mark(ids?: string[]) {
    setBusy(true);
    try {
      await businessRequest('/api/business/me/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ids ? { ids } : { all: true }),
      });
      await refresh();
    } catch {
      setError('Could not update notifications.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        ref={trigger}
        type="button"
        className="text-button"
        aria-expanded={open}
        aria-controls="notification-inbox"
        aria-label={`Notifications, ${data?.unreadCount ?? 0} unread`}
        onClick={() => setOpen(!open)}
      >
        🔔 Notifications {data ? `(${data.unreadCount})` : ''}
      </button>
      {open && (
        <section
          ref={panel}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              trigger.current?.focus();
            }
          }}
          id="notification-inbox"
          aria-label="Notifications"
          className="settings-card absolute right-4 z-50 mt-3 max-h-[70vh] w-[min(26rem,90vw)] overflow-auto"
        >
          <h2 className="text-xl font-semibold">Notifications</h2>
          {!connected && <p role="status">Reconnecting…</p>}
          {error && (
            <p role="alert">
              {error} <button onClick={() => void refresh()}>Retry</button>
            </p>
          )}
          {!data && !error && <p role="status">Loading…</p>}
          {data && (
            <>
              <button
                className="text-button"
                disabled={busy || !data.unreadCount}
                onClick={() => void mark()}
              >
                Mark all as read
              </button>
              {!data.notifications.length && <p>No notifications.</p>}
              <ul>
                {data.notifications.map((n) => (
                  <li
                    key={n.id}
                    className={`border-b border-border py-3 ${n.readAt ? '' : 'font-semibold'}`}
                  >
                    <Link
                      href={activityHref(n.activity)}
                      onClick={() => {
                        void mark([n.id]);
                        setOpen(false);
                      }}
                    >
                      {activityLabel(n.activity)}
                    </Link>
                    <time
                      className="block text-xs text-muted-foreground"
                      dateTime={n.activity.createdAt}
                    >
                      {new Date(n.activity.createdAt).toLocaleString()}
                    </time>
                    {!n.readAt && (
                      <button
                        disabled={busy}
                        className="text-button text-sm"
                        onClick={() => void mark([n.id])}
                      >
                        Mark as read
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {data.nextCursor && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const page = await businessRequest<Inbox>(
                        `/api/business/me/notifications?cursor=${encodeURIComponent(data.nextCursor!)}`,
                      );
                      setData({
                        ...page,
                        notifications: [...data.notifications, ...page.notifications],
                      });
                    } catch {
                      setError('Could not load more notifications.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Load more
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
export function ActivityFeed({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<{ activities: Activity[]; nextCursor: string | null } | null>(
      null,
    ),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = () =>
      businessRequest<{ activities: Activity[]; nextCursor: string | null }>(
        `/api/business/workspaces/${workspaceId}/activity`,
      )
        .then((value) => {
          if (active) {
            setData(value);
            setError('');
          }
        })
        .catch(() => {
          if (active) setError('Could not load activity.');
        });
    const startup = setTimeout(() => void refresh(), 0);
    const unsubscribe = subscribeArtifactEvents(
      '/api/business/me/notifications/events',
      () => void refresh(),
    );
    const online = () => void refresh();
    window.addEventListener('online', online);
    const timer = setInterval(online, 30000);
    return () => {
      active = false;
      clearTimeout(startup);
      clearInterval(timer);
      unsubscribe();
      window.removeEventListener('online', online);
    };
  }, [workspaceId]);
  return (
    <section className="settings-card mt-8" aria-label="Workspace activity">
      <h2 className="text-xl font-semibold">Activity</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading activity…</p>}
      {data && !data.activities.length && <p>No activity yet.</p>}
      <ul>
        {data?.activities.map((a) => (
          <li className="py-2" key={a.id}>
            <Link href={activityHref(a)}>{activityLabel(a)}</Link>
            <time className="ml-3 text-xs text-muted-foreground" dateTime={a.createdAt}>
              {new Date(a.createdAt).toLocaleString()}
            </time>
          </li>
        ))}
      </ul>
      {data?.nextCursor && (
        <button
          className="text-button"
          onClick={async () => {
            try {
              const page = await businessRequest<{
                activities: Activity[];
                nextCursor: string | null;
              }>(
                `/api/business/workspaces/${workspaceId}/activity?cursor=${encodeURIComponent(data.nextCursor!)}`,
              );
              setData({ ...page, activities: [...data.activities, ...page.activities] });
            } catch {
              setError('Could not load more activity.');
            }
          }}
        >
          Load more activity
        </button>
      )}
    </section>
  );
}
