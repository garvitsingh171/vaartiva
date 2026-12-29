'use client';
import { playCue } from '../lib/sounds';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './icon';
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
export function activityHref(event: Activity) {
  const root = '/workspaces/' + event.workspaceId;
  const target = event.eventType?.startsWith('task.')
    ? '#tasks'
    : event.eventType?.startsWith('file.') || event.eventType === 'user.mentioned'
      ? '#files'
      : '';
  if (event.meetingId) return root + '/meetings/' + event.meetingId + target;
  if (target) return root + '?view=collaboration' + target;
  if (event.eventType?.startsWith('knowledge.') || event.eventType?.startsWith('publication.'))
    return root + '?view=knowledge';
  return root;
}
export function NotificationCenter() {
  const trigger = useRef<HTMLButtonElement | null>(null),
    panel = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false),
    [data, setData] = useState<Inbox | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [connected, setConnected] = useState(true);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const dismiss = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);
  const latest = useRef<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const value = await businessRequest<Inbox>('/api/business/me/notifications');
      const first = value.notifications[0];
      if (latest.current !== null && first && !first.readAt && first.id !== latest.current) {
        const kind = first.activity.eventType;
        if (kind === 'task.assigned') void playCue('assigned', first.id);
        else if (kind === 'meeting.reminder') void playCue('reminder', first.id);
        else if (
          [
            'meeting.invited',
            'workspace.invited',
            'user.mentioned',
            'publication.review_requested',
          ].includes(kind)
        )
          void playCue('notification', first.id);
      }
      latest.current = first?.id ?? '';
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
        title="Notifications"
        aria-label={data ? 'Notifications, ' + data.unreadCount + ' unread' : 'Notifications'}
        onClick={() => setOpen(!open)}
      >
        <Icon name="bell" />
        <span className="notification-label">Notifications</span>
        {data && data.unreadCount > 0 && <strong>{data.unreadCount}</strong>}
      </button>
      {open && (
        <section
          ref={panel}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
          id="notification-inbox"
          aria-label="Notifications"
          className="settings-card absolute right-4 z-50 mt-3 max-h-[70vh] w-[min(26rem,90vw)] overflow-auto"
        >
          <div className="flex justify-between items-center">
            <h2>Notifications</h2>
            <button
              className="text-button"
              aria-label="Close notifications"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <Icon name="close" />
            </button>
          </div>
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
                      target={n.activity.meetingId ? '_blank' : undefined}
                      rel="noopener noreferrer"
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
    <section className="activity-feed" aria-label="Workspace activity">
      <h2 className="flex gap-2 items-center">Recent activity</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading activity…</p>}
      {data && !data.activities.length && <p>No activity yet.</p>}
      <ul>
        {data?.activities.map((a) => (
          <li className="py-2" key={a.id}>
            <Icon name={a.meetingId ? 'meetings' : 'activity'} />
            <Link
              target={a.meetingId ? '_blank' : undefined}
              rel="noopener noreferrer"
              href={activityHref(a)}
            >
              {activityLabel(a)}
            </Link>
            <time
              className="text-xs text-muted-foreground"
              dateTime={a.createdAt}
              title={new Date(a.createdAt).toLocaleString()}
            >
              {new Date(a.createdAt).toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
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
