'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { listMeetingPage, type Meeting } from '../lib/meeting-api';
import { getWorkspace } from '../lib/workspace-api';

type Scope = 'all' | 'upcoming' | 'active' | 'previous';
type Sort = 'newest' | 'oldest';

export function MeetingDirectory({
  workspaceId,
  initial = { search: '', scope: 'all', sort: 'newest', cursor: null },
}: {
  workspaceId: string;
  initial?: { search: string; scope: Scope; sort: Sort; cursor: string | null };
}) {
  const [workspaceName, setWorkspaceName] = useState('Workspace');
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
        if (active) setWorkspaceName(workspace.name);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Workspace unavailable.');
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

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
  }, [workspaceId, debouncedSearch, scope, sort, cursor]);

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
    <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
      <Link className="brand" href="/workspaces">
        vaarti<span>va</span>
      </Link>
      <nav className="mt-7 flex flex-wrap gap-4 text-sm" aria-label="Meeting navigation">
        <Link href={`/workspaces/${workspaceId}`}>← {workspaceName}</Link>
        <Link href={`/workspaces/${workspaceId}#meetings`}>Create meeting</Link>
      </nav>
      <div className="mt-8">
        <h1 className="text-3xl font-semibold">Meetings</h1>
        <p className="mt-2 text-muted-foreground">
          Find meetings you can access in {workspaceName}.
        </p>
      </div>
      <div className="settings-card mt-7 grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px_150px]">
        <label className="form-stack">
          Search by name
          <input
            value={search}
            maxLength={120}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </label>
        <label className="form-stack">
          Show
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
          Sort
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as Sort);
              resetPage();
            }}
          >
            <option value="newest">Newest created</option>
            <option value="oldest">Oldest created</option>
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
          {error}
        </p>
      )}
      {!loading &&
        !error &&
        (meetings.length ? (
          <ul className="mt-7 space-y-3">
            {meetings.map((meeting) => (
              <li key={meeting.id} className="rounded-xl border border-border bg-surface p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Link
                      className="text-lg font-semibold underline-offset-4 hover:underline"
                      href={`/workspaces/${workspaceId}/meetings/${meeting.id}${returnQuery}`}
                    >
                      {meeting.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {meeting.meetingType.toLowerCase()} ·{' '}
                      {meeting.status.toLowerCase().replace('_', ' ')} ·{' '}
                      {meeting.myRole.toLowerCase().replace('_', ' ')}
                    </p>
                    {meeting.organizerName && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Organized by {meeting.organizerName}
                      </p>
                    )}
                    {meeting.description && (
                      <p className="mt-2 line-clamp-2 text-sm">{meeting.description}</p>
                    )}
                    {meeting.scheduledAt && (
                      <p className="mt-2 text-sm">
                        Next scheduled: {new Date(meeting.scheduledAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-7 text-muted-foreground">
            {debouncedSearch ? 'No meetings match this search.' : 'No meetings in this view.'}
          </p>
        ))}
      {!loading && !error && (
        <div className="mt-6 flex gap-3">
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
    </main>
  );
}
