'use client';

import { displayLabel } from '../lib/presentation';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { listMeetingPage, meetingSummary, type Meeting } from '../lib/meeting-api';
import { Icon } from './icon';
import { useMeetingRefresh } from './meeting-launch';
import { WorkspaceShell } from './workspace-shell';
import { getWorkspace, type Workspace } from '../lib/workspace-api';

type Scope = 'all' | 'upcoming' | 'active' | 'previous';
type Sort = 'newest' | 'oldest';

export function MeetingDirectory({
  workspaceId,
  initial = { search: '', scope: 'all', sort: 'newest', cursor: null },
}: {
  workspaceId: string;
  initial?: { search: string; scope: Scope; sort: Sort; cursor: string | null };
}) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [search, setSearch] = useState(initial.search);
  const [debouncedSearch, setDebouncedSearch] = useState(initial.search);
  const [scope, setScope] = useState<Scope>(initial.scope);
  const [sort, setSort] = useState<Sort>(initial.sort);
  const [cursor, setCursor] = useState<string | null>(initial.cursor);
  const [history, setHistory] = useState<(string | null)[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useMeetingRefresh(() => setRetry((n) => n + 1));
  const requestSequence = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextSearch = search.trim();
      if (nextSearch === debouncedSearch) return;
      requestSequence.current++;
      setLoading(true);
      setError('');
      setCursor(null);
      setHistory([]);
      setDebouncedSearch(nextSearch);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  useEffect(() => {
    let active = true;
    getWorkspace(workspaceId)
      .then((workspace) => {
        if (active) setWorkspace(workspace);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Workspace unavailable.');
      });
    return () => {
      active = false;
    };
  }, [workspaceId, retry]);

  useEffect(() => {
    let active = true;
    const sequence = ++requestSequence.current;
    const query = new URLSearchParams();
    if (debouncedSearch) query.set('search', debouncedSearch);
    if (scope !== 'all') query.set('scope', scope);
    if (sort !== 'newest') query.set('sort', sort);
    if (cursor) query.set('cursor', cursor);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query.size ? `?${query}` : ''}`,
    );
    listMeetingPage(workspaceId, {
      search: debouncedSearch,
      scope,
      sort,
      cursor: cursor ?? undefined,
      limit: 20,
    })
      .then((page) => {
        if (!active || sequence !== requestSequence.current) return;
        setMeetings(page.meetings);
        setNextCursor(page.nextCursor);
      })
      .catch((cause: unknown) => {
        if (active && sequence === requestSequence.current)
          setError(cause instanceof Error ? cause.message : 'Could not load meetings.');
      })
      .finally(() => {
        if (active && sequence === requestSequence.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, debouncedSearch, scope, sort, cursor, retry]);

  function resetPage() {
    requestSequence.current++;
    setLoading(true);
    setError('');
    setCursor(null);
    setHistory([]);
  }
  const returnParams = new URLSearchParams();
  if (debouncedSearch) returnParams.set('search', debouncedSearch);
  if (scope !== 'all') returnParams.set('scope', scope);
  if (sort !== 'newest') returnParams.set('sort', sort);
  if (cursor) returnParams.set('cursor', cursor);
  const returnQuery = returnParams.size ? `?${returnParams}` : '';

  return (
    <WorkspaceShell current={workspace} view="meetings">
      <div className="page-heading">
        <h1>Meetings</h1>
        {(workspace?.role === 'OWNER' ||
          (workspace?.type === 'ORGANIZATION' && workspace.role === 'ADMIN')) && (
          <Link className="primary-button" href={'/workspaces/' + workspaceId + '#create-meeting'}>
            <Icon name="plus" />
            Create meeting
          </Link>
        )}
      </div>
      <div className="directory-tools">
        <label className="form-stack">
          <span className="sr-only">Search by name</span>
          <Icon name="search" />
          <input
            type="search"
            placeholder="Search meetings"
            value={search}
            maxLength={120}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </label>
        <label className="form-stack">
          <span className="sr-only">Show</span>
          <select
            value={scope}
            onChange={(event) => {
              setScope(event.target.value as Scope);
              resetPage();
            }}
          >
            <option value="all">All accessible</option>
            <option value="upcoming">Upcoming</option>
            <option value="active">Active</option>
            <option value="previous">Previous</option>
          </select>
        </label>
        <label className="form-stack">
          <span className="sr-only">Sort by creation</span>
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as Sort);
              resetPage();
            }}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
      </div>
      {loading && (
        <p className="mt-7" role="status">
          Loading meetings…
        </p>
      )}
      {error && (
        <p className="form-error mt-7" role="alert">
          {error}{' '}
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setError('');
              setRetry((value) => value + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {!loading &&
        !error &&
        (meetings.length ? (
          <ul className="directory-list">
            {meetings.map((meeting) => (
              <li key={meeting.id} className="directory-row" data-state={meeting.status}>
                <span className="meeting-symbol">
                  <Icon
                    name={
                      meeting.status === 'ENDED'
                        ? 'notes'
                        : meeting.status === 'IN_PROGRESS'
                          ? 'meetings'
                          : 'calendar'
                    }
                  />
                </span>
                <div>
                  <Link
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open meeting details in a new tab"
                    href={`/workspaces/${workspaceId}/meetings/${meeting.id}${returnQuery}`}
                  >
                    {meeting.title}
                  </Link>
                  <small>
                    {displayLabel(meeting.myRole)}
                    {meeting.organizerName && ' · Organized by ' + meeting.organizerName}
                  </small>
                  {meeting.description && (
                    <p className="mt-1 line-clamp-2 text-sm">{meeting.description}</p>
                  )}
                </div>
                <div>
                  <small>
                    {meeting.scheduledAt
                      ? meeting.status === 'SCHEDULED'
                        ? 'Next scheduled'
                        : 'Scheduled for'
                      : 'Created'}
                  </small>
                  <time dateTime={meeting.scheduledAt ?? meeting.createdAt}>
                    {new Date(meeting.scheduledAt ?? meeting.createdAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZoneName: 'short',
                    })}
                  </time>
                </div>
                <span className="meeting-status">
                  {meeting.status === 'IN_PROGRESS' && meeting.hasConnections === false
                    ? 'Open · No active connections'
                    : meetingSummary(meeting)}
                </span>
                <Icon name="arrow" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty-copy">
            <Icon name="search" />
            {debouncedSearch ? 'No meetings match this search.' : 'No meetings in this view.'}
            <span>
              {debouncedSearch
                ? 'Try another name or clear the search.'
                : 'Check All accessible for meetings in other states.'}
            </span>
          </p>
        ))}
      {!loading && !error && (cursor || nextCursor) && (
        <div className="mt-6 flex gap-3 justify-end">
          {cursor && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                requestSequence.current++;
                setLoading(true);
                setError('');
                setCursor(history.at(-1) ?? null);
                setHistory((items) => items.slice(0, -1));
              }}
            >
              Previous
            </button>
          )}
          {nextCursor && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                requestSequence.current++;
                setLoading(true);
                setError('');
                setHistory((items) => [...items, cursor]);
                setCursor(nextCursor);
              }}
            >
              Next
            </button>
          )}
        </div>
      )}
    </WorkspaceShell>
  );
}
