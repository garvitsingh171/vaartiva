'use client';
import { useEffect, useRef, useState } from 'react';
import type {
  EvidenceResolution,
  MeetingKnowledgeResponse,
  MeetingKnowledgeResult,
} from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
import { listMeetingPage, type Meeting } from '../lib/meeting-api';
export function MeetingKnowledgeSearch({
  workspaceId,
  meetingId,
  openTool,
}: {
  workspaceId: string;
  meetingId?: string;
  openTool?: (key: string) => void;
}) {
  const resources: Record<string, string> = {
    AGENDA: 'Agenda',
    DECISION: 'Decisions',
    TASK: 'Tasks',
    NOTE_REVISION: 'Notes',
    TRANSCRIPT: 'Transcript',
  };
  const base = `/api/business/workspaces/${workspaceId}/knowledge`;
  const [query, setQuery] = useState(''),
    [meetingIds, setMeetingIds] = useState<string[]>([]),
    [meetings, setMeetings] = useState<Meeting[]>([]),
    [cursor, setCursor] = useState<string | null>(null);
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [resourceType, setResourceType] = useState('');
  const [data, setData] = useState<MeetingKnowledgeResponse | null>(null),
    [source, setSource] = useState<EvidenceResolution | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null),
    evidenceController = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    if (!meetingId)
      listMeetingPage(workspaceId, { limit: 20 })
        .then((p) => {
          if (active) {
            setMeetings(p.meetings);
            setCursor(p.nextCursor);
          }
        })
        .catch(() => {
          if (active) setError('Could not load meeting filters. Refresh to retry.');
        });
    return () => {
      active = false;
      controller.current?.abort();
      evidenceController.current?.abort();
    };
  }, [workspaceId, meetingId]);
  function invalidate() {
    controller.current?.abort();
    evidenceController.current?.abort();
    setBusy(false);
    setData(null);
    setSource(null);
  }
  async function search(offset = 0) {
    controller.current?.abort();
    evidenceController.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setSource(null);
    try {
      const page = await businessRequest<MeetingKnowledgeResponse>(`${base}/meeting-search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          offset,
          ...(meetingId ? { meetingIds: [meetingId] } : meetingIds.length ? { meetingIds } : {}),
          ...(from ? { dateFrom: new Date(`${from}T00:00:00.000Z`).toISOString() } : {}),
          ...(to
            ? {
                dateTo: new Date(
                  new Date(`${to}T00:00:00.000Z`).getTime() + 86400000,
                ).toISOString(),
              }
            : {}),
          ...(resourceType ? { resourceTypes: [resourceType] } : {}),
        }),
        signal: abort.signal,
      });
      if (!abort.signal.aborted)
        setData((old) =>
          offset && old ? { ...page, results: [...old.results, ...page.results] } : page,
        );
    } catch (e) {
      if (!abort.signal.aborted)
        setError(e instanceof Error ? e.message : 'Search unavailable. Retry.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  async function evidence(result: MeetingKnowledgeResult) {
    if (!result.evidence) return;
    evidenceController.current?.abort();
    const abort = new AbortController();
    evidenceController.current = abort;
    setSource(null);
    try {
      const response = await businessRequest<{ results: EvidenceResolution[] }>(
        `${base}/evidence/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ references: [result.evidence] }),
          signal: abort.signal,
        },
      );
      if (!abort.signal.aborted) setSource(response.results[0] ?? { available: false });
    } catch {
      if (!abort.signal.aborted) setSource({ available: false });
    }
  }
  return (
    <section
      className="mt-5"
      aria-label={meetingId ? 'Meeting knowledge search' : 'Cross-meeting knowledge search'}
    >
      <h3 className="text-lg font-semibold">
        {meetingId ? 'Search this meeting' : 'Search across your meetings'}
      </h3>
      <p className="mt-2 text-sm">
        Search authorized documents, meeting details, agendas, decisions, tasks and saved notes.
        Finalized transcript text is searchable after consent checks and processing.
      </p>
      <form
        className="form-stack mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label>
          Meeting knowledge query
          <input
            required
            maxLength={512}
            value={query}
            onChange={(e) => {
              invalidate();
              setQuery(e.target.value);
            }}
          />
        </label>
        {!meetingId && (
          <>
            <label>
              Meetings (up to ten)
              <select
                multiple
                value={meetingIds}
                onChange={(e) => {
                  invalidate();
                  const ids = Array.from(e.target.selectedOptions).map((o) => o.value);
                  if (ids.length <= 10) setMeetingIds(ids);
                  else setError('Choose at most ten meetings.');
                }}
              >
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-sm">Leave unselected to search all currently authorized meetings.</p>
          </>
        )}
        {cursor && (
          <button
            type="button"
            className="text-button"
            onClick={async () => {
              try {
                const p = await listMeetingPage(workspaceId, { limit: 20, cursor });
                setMeetings((old) => [...old, ...p.meetings]);
                setCursor(p.nextCursor);
              } catch {
                setError('Could not load more meeting filters.');
              }
            }}
          >
            Load more meeting filters
          </button>
        )}
        <label>
          Meeting date from (UTC)
          <input
            type="date"
            value={from}
            onChange={(e) => {
              invalidate();
              setFrom(e.target.value);
            }}
          />
        </label>
        <label>
          Meeting date through (UTC)
          <input
            type="date"
            value={to}
            onChange={(e) => {
              invalidate();
              setTo(e.target.value);
            }}
          />
        </label>
        <label>
          Resource type
          <select
            value={resourceType}
            onChange={(e) => {
              invalidate();
              setResourceType(e.target.value);
            }}
          >
            <option value="">All supported resources</option>
            {[
              'TRANSCRIPT',
              'DOCUMENT',
              'MEETING',
              'AGENDA',
              'DECISION',
              'TASK',
              'NOTE_REVISION',
            ].map((s) => (
              <option key={s} value={s}>
                {s.toLowerCase().replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <button className="primary-button" disabled={busy}>
          {busy ? 'Searching…' : 'Search meetings'}
        </button>
      </form>
      {error && (
        <p role="alert" className="form-error mt-3">
          {error}
        </p>
      )}
      {data && (
        <>
          {!data.semantic.available && (
            <p role="status" className="mt-3 text-sm">
              Meaning search is unavailable. Authorized name and keyword results are shown.
            </p>
          )}
          {!data.results.length && (
            <p role="status" className="mt-4">
              No matching meeting knowledge.
            </p>
          )}
          <ul className="divide-y divide-border mt-4">
            {data.results.map((r) => (
              <li key={`${r.resourceType}:${r.id}`} className="py-4">
                <h4 className="font-semibold">{r.title}</h4>
                <p className="text-sm mt-1">
                  {r.meetingTitle} · {new Date(r.meetingDate).toLocaleDateString()} ·{' '}
                  {r.resourceType.toLowerCase().replaceAll('_', ' ')}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm">{r.snippet}</p>
                {r.evidence && (
                  <button className="text-button mt-3" onClick={() => void evidence(r)}>
                    View exact evidence
                  </button>
                )}
                {meetingId && openTool && resources[r.resourceType] && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => openTool(resources[r.resourceType]!)}
                  >
                    Open {resources[r.resourceType]}
                  </button>
                )}
                {!meetingId && (
                  <a
                    className="text-button ml-4"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={r.navigation}
                  >
                    Open source
                  </a>
                )}
              </li>
            ))}
          </ul>
          {data.nextOffset !== null && (
            <button
              className="text-button mt-3"
              disabled={busy}
              onClick={() => void search(data.nextOffset!)}
            >
              Load more meeting results
            </button>
          )}
        </>
      )}
      {source && (
        <aside
          className="mt-4 border border-border rounded-lg p-4"
          aria-label="Resolved meeting evidence"
        >
          {source.available ? (
            <>
              <h4 className="font-semibold">{source.title}</h4>
              <blockquote className="mt-2 whitespace-pre-wrap text-sm">{source.text}</blockquote>
            </>
          ) : (
            <p>This source is unavailable. Refresh the search to check current access.</p>
          )}
          <button className="text-button mt-3" onClick={() => setSource(null)}>
            Close evidence
          </button>
        </aside>
      )}
    </section>
  );
}
