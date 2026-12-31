'use client';
import { MeetingAvatar } from './room-elements';
import { createPortal } from 'react-dom';
import { memo, useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest, BusinessRequestError } from '../lib/account-api';
import {
  captureStatusText,
  orderedTranscript,
  reconcileCaptions,
  ownCaptionDraft,
  transcriptTime,
  type FinalCaption,
  type PartialCaption,
} from '../lib/caption-state';

type SpeakerNames = Readonly<Record<string, string>>;
const speaker = (identity: string, names: SpeakerNames) =>
  names[identity] ?? 'Verified participant (name unavailable)';
export const TranscriptPane = memo(function TranscriptPane({
  events,
  names,
  origin,
  more,
  loading,
  onMore,
}: {
  events: FinalCaption[];
  names: SpeakerNames;
  origin: string | null;
  more: boolean;
  loading: boolean;
  onMore: () => void;
}) {
  const list = useRef<HTMLOListElement>(null),
    following = useRef(true),
    last = useRef('');
  const [newer, setNewer] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().normalize().toLowerCase();
  const matches = query
    ? events.filter(
        (event) =>
          event.kind === 'FINAL' &&
          [event.text, names[event.identity]].some((text) =>
            text?.normalize().toLowerCase().includes(query),
          ),
      )
    : events;
  const newest = matches.at(-1)?.id ?? '';
  useEffect(() => {
    if (last.current !== newest) {
      if (following.current && list.current) list.current.scrollTop = list.current.scrollHeight;
      else if (last.current) setNewer(true);
      last.current = newest;
    }
  }, [newest]);
  return (
    <section aria-label="Meeting transcript" className="mt-3">
      <h3 className="font-semibold">Finalized transcript</h3>
      <p className="text-sm">
        Times use worker audio delivery relative to meeting start; original microphone timing is
        unverified.
      </p>
      <label className="mt-2 block text-sm">
        Search loaded transcript
        <input
          type="search"
          value={search}
          maxLength={160}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Speaker or phrase"
          className="mt-1 w-full rounded-lg border border-border bg-surface p-2"
        />
      </label>
      {query && (
        <p role="status" className="text-sm">
          {matches.length} matching segments in the loaded transcript.
        </p>
      )}
      {more && (
        <button className="text-button" disabled={loading} onClick={onMore}>
          Load earlier transcript
        </button>
      )}
      <ol
        ref={list}
        tabIndex={0}
        aria-label="Finalized segments"
        className="mt-3 max-h-72 space-y-3 overflow-y-auto rounded-lg border border-border p-3"
        onScroll={() => {
          const el = list.current;
          if (el) following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
        }}
      >
        {matches.map((e) => (
          <li key={e.id} className="transcript-segment break-words">
            {e.kind === 'FINAL' && <MeetingAvatar name={names[e.identity] ?? '?'} />}
            <time className="text-sm" dateTime={e.startedAt ?? undefined}>
              {transcriptTime(e.startedAt, origin)}
            </time>{' '}
            {e.kind === 'GAP' ? (
              <p className="text-sm italic">
                {e.reason === 'MEETING_ENDED'
                  ? 'Meeting ended.'
                  : 'Transcription interrupted; some speech is unavailable.'}
              </p>
            ) : (
              <>
                <strong>{speaker(e.identity, names)}</strong>
                <p className="whitespace-pre-wrap">{e.text}</p>
              </>
            )}
          </li>
        ))}
      </ol>
      {newer && (
        <button
          className="text-button mt-2"
          onClick={() => {
            following.current = true;
            setNewer(false);
            if (list.current) list.current.scrollTop = list.current.scrollHeight;
          }}
        >
          New transcript available · Return to live
        </button>
      )}
      {!events.length && !loading && <p>No finalized transcript is available.</p>}
    </section>
  );
});

export function MeetingCaptions({
  captionTarget,
  displayCaptions,
  onCaptions,
  docked = false,
  meetingId,
  sessionId,
  names,
  ended,
  startedAt,
  localIdentity,
  onOwnCaption,
}: {
  captionTarget?: HTMLDivElement | null;
  displayCaptions?: boolean;
  onCaptions?: (enabled: boolean) => void;
  docked?: boolean;
  meetingId: string;
  sessionId: string;
  names: SpeakerNames;
  ended: boolean;
  startedAt: string | null;
  localIdentity?: string;
  onOwnCaption?: (draft: ReturnType<typeof ownCaptionDraft>) => void;
}) {
  const [size, setSize] = useState('1.05rem');
  const [localVisible, setVisible] = useState(false);
  const visible = displayCaptions ?? localVisible;
  const [pane, setPane] = useState(docked),
    [partials, setPartials] = useState<PartialCaption[]>([]),
    [events, setEvents] = useState<FinalCaption[]>([]),
    [pages, setPages] = useState(1),
    [more, setMore] = useState(false),
    [before, setBefore] = useState(''),
    [nextCursor, setNextCursor] = useState(''),
    [liveFinals, setLiveFinals] = useState<FinalCaption[]>([]),
    [historyAvailable, setHistoryAvailable] = useState(ended),
    [loading, setLoading] = useState(true),
    [historyError, setHistoryError] = useState(''),
    [legacy, setLegacy] = useState(false),
    [legacyFinals, setLegacyFinals] = useState<FinalCaption[]>([]),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [capture, setCapture] = useState<components['schemas']['CaptureStatus'] | null>(null);

  const base = `/api/business/meetings/${meetingId}/transcription`;
  useEffect(() => {
    const refresh = () => setRetry((v) => v + 1);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  // A slow or denied history page must not freeze the independently authorized live window.
  useEffect(() => {
    if (ended) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      let restricted = false;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]);
        const [live, status] = await Promise.all([
          businessRequest<{
            partials: PartialCaption[];
            finals?: FinalCaption[];
            historyAvailable: boolean;
          }>(`${base}/captions?sessionId=${sessionId}`, { signal }),
          businessRequest<components['schemas']['CaptureStatus']>(base, { signal }),
        ]);
        if (abort.signal.aborted) return;
        if (status.sessionId && status.sessionId !== sessionId)
          throw new BusinessRequestError('Session changed.', 404);
        setHistoryAvailable(live.historyAvailable ?? true);
        if (live.historyAvailable === false) {
          setEvents([]);
          setLegacyFinals([]);
          setMore(false);
          setHistoryError('');
        }
        setLegacy(!live.finals && live.historyAvailable !== false);
        setCapture(status);
        const finals = live.finals ?? [];
        setLiveFinals(finals);
        onOwnCaption?.(
          status.state === 'ACTIVE' && status.myDecision === 'GRANTED'
            ? ownCaptionDraft(finals, localIdentity ?? '', Date.now())
            : null,
        );
        setPartials((previous) => reconcileCaptions(previous, live.partials, finals, Date.now()));
        setError('');
      } catch (cause) {
        if (abort.signal.aborted) return;
        restricted =
          cause instanceof BusinessRequestError && [401, 403, 404].includes(cause.status);
        setError(
          restricted
            ? 'Live captions are unavailable for this account in this meeting. A host must have authorization and whole-room consent to start transcription.'
            : 'Caption connection unavailable. Reconnecting to verify access.',
        );
        setCapture(null);
        setHistoryAvailable(false);
        setEvents([]);
        setLegacyFinals([]);
        setMore(false);
        setHistoryError('');
        setLegacy(false);
        setLiveFinals([]);
        onOwnCaption?.(null);
        setPartials([]);
      } finally {
        if (!abort.signal.aborted) {
          setLoading(false);
          timer = setTimeout(() => void sync(), restricted ? 15000 : 2000);
        }
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
      onOwnCaption?.(null);
    };
  }, [base, sessionId, ended, retry, localIdentity, onOwnCaption]);

  const canReadHistory = ended || historyAvailable;
  useEffect(() => {
    if (!canReadHistory || (!pane && !legacy)) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      let restricted = false;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
        const load = (cursor: string) =>
          businessRequest<{ events: FinalCaption[] }>(
            `${base}/events?sessionId=${sessionId}${cursor}`,
            { signal },
          );
        const collected: FinalCaption[] = [];
        let cursor = pane ? before : '',
          hasMore = false;
        for (let i = 0; i < (pane ? pages : 1); i++) {
          const page = await load(cursor);
          collected.push(...page.events);
          const last = page.events.at(-1);
          hasMore = page.events.length === 50;
          if (!last || !hasMore) break;
          cursor = `&beforeTime=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`;
        }
        const latest = legacy && before && pane ? (await load('')).events : collected.slice(0, 50);
        if (abort.signal.aborted) return;
        setMore(hasMore);
        setNextCursor(hasMore ? cursor : '');
        setLegacyFinals(legacy ? latest : []);
        const ordered = orderedTranscript(collected);
        setEvents((old) => (JSON.stringify(old) === JSON.stringify(ordered) ? old : ordered));
        setHistoryError('');
      } catch (cause) {
        if (abort.signal.aborted) return;
        restricted =
          cause instanceof BusinessRequestError && [401, 403, 404].includes(cause.status);
        setHistoryError(
          restricted
            ? 'Saved transcript access is unavailable.'
            : 'Transcript connection unavailable. Reconnecting to verify access.',
        );
        setEvents([]);
        setLegacyFinals([]);
        setMore(false);
      } finally {
        if (!abort.signal.aborted) {
          setLoading(false);
          timer = setTimeout(() => void sync(), restricted ? 15000 : legacy ? 2500 : 5000);
        }
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [base, sessionId, canReadHistory, legacy, pane, pages, before, retry]);
  const currentFinals = ended || error ? [] : legacy ? legacyFinals : liveFinals;
  const final = orderedTranscript(currentFinals)
    .filter((e) => e.kind === 'FINAL')
    .slice(-2);
  const announcement = final.at(-1);
  const activePartials =
    ended || error ? [] : partials.filter((p) => !currentFinals.some((e) => e.id === p.id));
  const description = capture ? captureStatusText(capture) : 'No captions yet.';
  const lines = (
    <>
      {' '}
      {visible && (
        <div
          className="mt-3 space-y-2 rounded-lg bg-surface p-3"
          aria-label="Live captions"
          style={{ fontSize: size }}
        >
          {final.map((e) => (
            <p key={e.id} className="break-words">
              <strong>{speaker(e.identity, names)}: </strong>
              {e.text}
            </p>
          ))}
          {activePartials.map((p) => (
            <p key={`${p.streamId}:${p.id}`} className="break-words">
              <strong>{speaker(p.identity, names)}: </strong>
              {p.text}
              <span className="text-sm"> (interim)</span>
            </p>
          ))}
          {!final.length && !activePartials.length && (
            <p>
              {ended ? 'Meeting ended.' : error || (loading ? 'Checking captions…' : description)}
            </p>
          )}
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {visible && announcement
          ? `${speaker(announcement.identity, names)}: ${announcement.text}`
          : ''}
      </p>
    </>
  );
  return (
    <section
      className="mt-3 rounded-lg border border-border p-3"
      aria-label="Captions and transcript"
    >
      <div className="flex flex-wrap gap-4">
        <button
          className="text-button"
          aria-pressed={visible}
          onClick={() => (onCaptions ? onCaptions(!visible) : setVisible(!visible))}
        >
          {docked
            ? visible
              ? 'Hide live captions'
              : 'Show live captions'
            : visible
              ? 'Hide captions'
              : 'Show captions'}
        </button>
        <label>
          Caption size{' '}
          <select value={size} onChange={(e) => setSize(e.target.value)}>
            <option value="1.05rem">Standard</option>
            <option value="1.35rem">Large</option>
            <option value="1.7rem">Extra large</option>
          </select>
        </label>
        {!docked && canReadHistory && (
          <button className="text-button" aria-expanded={pane} onClick={() => setPane((v) => !v)}>
            {pane ? 'Close transcript' : 'Open transcript'}
          </button>
        )}
      </div>
      <p className="text-sm">
        Caption visibility is your local preference. It does not change anyone’s transcription
        consent.
      </p>
      {loading && <p role="status">Loading authorized transcript…</p>}
      {(error || (canReadHistory && historyError)) && (
        <p role="alert">
          {error || historyError}{' '}
          <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry transcript
          </button>
        </p>
      )}
      {!ended && capture && (
        <p className="text-sm" role="status">
          {description}
        </p>
      )}
      {ended && (
        <p role="status">Meeting ended. Retained transcript remains subject to current access.</p>
      )}
      {captionTarget ? createPortal(lines, captionTarget) : lines}
      {pane && canReadHistory && (
        <TranscriptPane
          events={events}
          names={names}
          origin={startedAt}
          more={more}
          loading={loading}
          onMore={() => {
            if (pages < 4) setPages((p) => p + 1);
            else {
              setBefore(nextCursor);
              setPages(1);
            }
          }}
        />
      )}
      {pane && canReadHistory && (before || pages > 1) && (
        <button
          className="text-button mt-2"
          onClick={() => {
            setBefore('');
            setPages(1);
          }}
        >
          Return to latest transcript
        </button>
      )}
    </section>
  );
}
