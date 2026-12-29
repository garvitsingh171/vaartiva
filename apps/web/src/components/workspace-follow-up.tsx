'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { TaskPage } from '@vaartiva/contracts/tasks';
import { businessRequest } from '../lib/account-api';
import { listMeetingPage, type Meeting } from '../lib/meeting-api';
import { Icon } from './icon';

type Props = { workspaceId: string; refresh: number };

export function LiveMeetings({ workspaceId, refresh, recent }: Props & { recent: Meeting[] }) {
  const [live, setLive] = useState<Meeting[]>([]);
  useEffect(() => {
    let active = true;
    listMeetingPage(workspaceId, { scope: 'active', limit: 3 })
      .then((page) => {
        if (active) setLive(page.meetings.filter((m) => m.status === 'IN_PROGRESS'));
      })
      .catch(() => {
        if (active) setLive([]);
      });
    return () => {
      active = false;
    };
  }, [refresh, workspaceId]);
  const active = [
    ...recent.filter((m) => m.status === 'IN_PROGRESS'),
    ...live.filter((m) => !recent.some((r) => r.id === m.id)),
  ];
  if (!active.length) return null;
  return (
    <section aria-label="In progress" className="live-now">
      {active.map((m) => {
        const host = ['HOST', 'CO_HOST'].includes(m.myRole);
        return (
          <div key={m.id} data-connected={m.hasConnections !== false}>
            <Icon name="meetings" />
            <div>
              <small>
                {m.hasConnections === false ? 'Open · No active connections' : 'In progress'}
              </small>
              <strong>
                <Link
                  href={'/workspaces/' + workspaceId + '/meetings/' + m.id}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open meeting details in a new tab"
                >
                  {m.title}
                </Link>
              </strong>
            </div>
            {host && (
              <Link
                target="_blank"
                rel="noopener noreferrer"
                href={'/workspaces/' + workspaceId + '/meetings/' + m.id}
              >
                Open hub <Icon name="external" />
              </Link>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function OpenTasks({ workspaceId, refresh }: Props) {
  const [pages, setPages] = useState<TaskPage[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    Promise.all(
      ['IN_PROGRESS', 'TODO'].map((status) =>
        businessRequest<TaskPage>(
          '/api/business/workspaces/' + encodeURIComponent(workspaceId) + '/tasks?status=' + status,
          { signal: abort.signal },
        ),
      ),
    )
      .then((data) => {
        if (!abort.signal.aborted) {
          setPages(data);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [workspaceId, refresh]);
  const tasks = pages
    ?.flatMap((page, i) => page.tasks.filter((t) => t.status === (i ? 'TODO' : 'IN_PROGRESS')))
    .slice(0, 4);
  const href = '/workspaces/' + workspaceId + '?view=collaboration#tasks';
  return (
    <section className="follow-up">
      <header>
        <h2>Open tasks</h2>
        <Link href={href}>
          Task board <Icon name="arrow" />
        </Link>
      </header>
      {failed ? (
        <p>Open the board to check current tasks.</p>
      ) : !tasks ? (
        <p role="status">Loading tasks…</p>
      ) : tasks.length ? (
        <ul>
          {tasks.map((t) => (
            <li key={t.id}>
              <Link href={href}>
                <Icon name="work" />
                <strong>{t.title}</strong>
                <small>
                  {t.status === 'TODO' ? 'To do' : 'In progress'}
                  {t.dueAt ? ' · Due ' + new Date(t.dueAt).toLocaleDateString() : ''}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          No open workspace tasks. <Link href={href}>Plan follow-up work</Link>
        </p>
      )}
    </section>
  );
}
