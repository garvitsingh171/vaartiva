'use client';
import { useEffect, useState } from 'react';
import type { TranscriptSegmentView } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
export function TranscriptView({
  workspaceId,
  meetingId,
  sessionId,
  occurrenceId,
  target,
}: {
  workspaceId: string;
  meetingId: string;
  sessionId: string | null;
  occurrenceId?: string;
  target?: { sessionId: string; segmentId: string; revision: number };
}) {
  const base = `/api/business/workspaces/${workspaceId}/knowledge`;
  const [segments, setSegments] = useState<TranscriptSegmentView[]>([]),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(''),
    [source, setSource] = useState(''),
    [busy, setBusy] = useState(false),
    [chosen, setChosen] = useState<Record<string, number>>(
      target ? { [target.segmentId]: target.revision } : {},
    );
  const effectiveSession = target?.sessionId ?? sessionId;
  const targetFilter = target ? `&segmentId=${encodeURIComponent(target.segmentId)}` : '';
  useEffect(() => {
    if (!effectiveSession) return;
    const abort = new AbortController();
    businessRequest<{ segments: TranscriptSegmentView[]; nextOffset: number | null }>(
      `${base}/meetings/${meetingId}/transcripts?sessionId=${encodeURIComponent(effectiveSession)}${targetFilter}`,
      { signal: abort.signal },
    )
      .then((p) => {
        if (!abort.signal.aborted) {
          setSegments(p.segments);
          setNext(p.nextOffset);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setSegments([]);
          setError('Transcript unavailable. Refresh to check current access.');
        }
      });
    return () => abort.abort();
  }, [base, meetingId, effectiveSession, targetFilter]);
  async function load(offset = 0) {
    if (!effectiveSession) return;
    setBusy(true);
    setError('');
    setSource('');
    try {
      const p = await businessRequest<{
        segments: TranscriptSegmentView[];
        nextOffset: number | null;
      }>(
        `${base}/meetings/${meetingId}/transcripts?sessionId=${encodeURIComponent(effectiveSession)}&offset=${offset}${targetFilter}`,
      );
      setSegments((old) => (offset ? [...old, ...p.segments] : p.segments));
      setNext(p.nextOffset);
    } catch {
      setSegments([]);
      setError('Transcript unavailable. Refresh to check current access.');
    } finally {
      setBusy(false);
    }
  }
  async function preview(s: TranscriptSegmentView) {
    setSource('');
    setBusy(true);
    setError('');
    try {
      const revision = s.revisions.find((r) => r.revision === (chosen[s.segmentId] ?? s.revision));
      if (!revision?.runId) throw Error('Unavailable revision');
      const page = await businessRequest<{
        blocks: { index: number; text: string }[];
        nextOffset: number | null;
      }>(`${base}/documents/${s.documentId}/versions/${revision.versionId}/content`);
      setSource(page.blocks.map((b) => b.text).join('\n\n'));
    } catch {
      setSource('');
      setError('This exact transcript revision is unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details open={Boolean(target)} className="mt-4" aria-label="Transcript revisions">
      <summary className="cursor-pointer font-semibold">Finalized transcript knowledge</summary>
      <p className="mt-2 text-sm">
        Only consented, scanned and retained text appears here. Live speech capture must be provided
        separately.
      </p>
      {error && (
        <p role="alert" className="form-error mt-3">
          {error}
        </p>
      )}
      {!effectiveSession ? (
        <p className="mt-3">No transcript session is available.</p>
      ) : (
        <>
          <button className="text-button mt-3" disabled={busy} onClick={() => void load()}>
            Refresh transcript
          </button>
          {!segments.length && !error && <p className="mt-3">No available finalized segments.</p>}
          <ul>
            {segments
              .filter((s) => s.occurrenceId === (occurrenceId ?? null))
              .map((s) => (
                <li key={s.segmentId} id={`transcript-${s.segmentId}`} className="mt-4">
                  <p className="text-sm">
                    {new Date(s.startedAt).toLocaleString()} –{' '}
                    {new Date(s.endedAt).toLocaleTimeString()} · retained until{' '}
                    {new Date(s.retainUntil).toLocaleString()}
                  </p>
                  <label className="form-stack mt-2">
                    Transcript revision
                    <select
                      aria-label="Transcript revision"
                      disabled={busy}
                      value={chosen[s.segmentId] ?? s.revision}
                      onChange={(e) => {
                        setSource('');
                        setChosen((old) => ({ ...old, [s.segmentId]: Number(e.target.value) }));
                      }}
                    >
                      {chosen[s.segmentId] &&
                        !s.revisions.some((r) => r.revision === chosen[s.segmentId]) && (
                          <option value={chosen[s.segmentId]}>
                            Revision {chosen[s.segmentId]} unavailable
                          </option>
                        )}
                      {s.revisions.map((r) => (
                        <option key={r.revision} value={r.revision}>
                          Revision {r.revision}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="text-button mt-2"
                    disabled={busy}
                    onClick={() => void preview(s)}
                  >
                    View exact transcript text
                  </button>
                </li>
              ))}
          </ul>
          {next !== null && (
            <button className="text-button mt-3" disabled={busy} onClick={() => void load(next)}>
              Load more transcript segments
            </button>
          )}
        </>
      )}
      {source && (
        <blockquote className="mt-4 whitespace-pre-wrap break-words text-sm">{source}</blockquote>
      )}
    </details>
  );
}
