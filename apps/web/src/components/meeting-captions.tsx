'use client';
import { MeetingAvatar } from './room-elements';
import { createPortal } from 'react-dom';
import { memo, useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest } from '../lib/account-api';
import {
  orderedTranscript,
  reconcileCaptions,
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
  const newest = events.at(-1)?.id ?? '';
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
        {events.map((e) => (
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
}: {
  captionTarget?: HTMLDivElement | null;
  displayCaptions?: boolean;
  onCaptions?: (enabled: boolean) => void;
  docked?: boolean;
  meetingId: string;
  sessionId: string;
  names: SpeakerNames;
  ended: boolean;
  startedAt: string;
}) {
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
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0),
    [capture, setCapture] = useState<components['schemas']['CaptureStatus'] | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const base = `/api/business/meetings/${meetingId}/transcription`,
          collected: FinalCaption[] = [];
        let cursor = before,
          liveEvents: FinalCaption[] = [];
        for (let i = 0; i < pages; i++) {
          const page = await businessRequest<{ events: FinalCaption[] }>(
            `${base}/events?sessionId=${sessionId}${cursor}`,
            { signal: abort.signal },
          );
          collected.push(...page.events);
          if (i === 0 && !before) liveEvents = page.events;
          const last = page.events.at(-1);
          if (!abort.signal.aborted) setMore(page.events.length === 50);
          if (!last || page.events.length < 50) break;
          cursor = `&beforeTime=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`;
        }
        if (abort.signal.aborted) return;
        if (before)
          liveEvents = (
            await businessRequest<{ events: FinalCaption[] }>(
              `${base}/events?sessionId=${sessionId}`,
              { signal: abort.signal },
            )
          ).events;
        if (abort.signal.aborted) return;
        const last = collected.at(-1);
        setNextCursor(
          last ? `&beforeTime=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}` : '',
        );
        setLiveFinals((old) =>
          JSON.stringify(old) === JSON.stringify(liveEvents) ? old : liveEvents,
        );
        const ordered = orderedTranscript(collected);
        // Replace the bounded authoritative window, including deletions and expiry.
        setEvents((old) => (JSON.stringify(old) === JSON.stringify(ordered) ? old : ordered));
        if (!ended) {
          const [live, status] = await Promise.all([
            businessRequest<{ partials: PartialCaption[] }>(
              `${base}/captions?sessionId=${sessionId}`,
              { signal: abort.signal },
            ),
            businessRequest<components['schemas']['CaptureStatus']>(base, { signal: abort.signal }),
          ]);
          if (abort.signal.aborted) return;
          setPartials((previous) =>
            reconcileCaptions(previous, live.partials, liveEvents, Date.now()),
          );
          setCapture(status);
        } else setPartials([]);
        setError('');
      } catch {
        if (!abort.signal.aborted) {
          setError('Transcript connection unavailable. Reconnecting to verify access.');
          setEvents([]);
          setLiveFinals([]);
          setPartials([]);
        }
      } finally {
        if (!abort.signal.aborted) {
          setLoading(false);
          timer = setTimeout(() => void sync(), before ? 3000 : 2000);
        }
      }
    }
    void sync();
    const refresh = () => {
      clearTimeout(timer);
      abort.abort();
      setRetry((v) => v + 1);
    };
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [meetingId, sessionId, pages, ended, retry, before]);
  const final = orderedTranscript(liveFinals)
    .filter((e) => e.kind === 'FINAL')
    .slice(-2);
  const announcement = final.at(-1);
  const activePartials = partials.filter((p) => !liveFinals.some((e) => e.id === p.id));
  const lines = (
    <>
      {' '}
      {visible && (
        <div className="mt-3 space-y-2 rounded-lg bg-surface p-3" aria-label="Live captions">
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
              {error
                ? 'Caption connection unavailable'
                : loading
                  ? 'Checking captions…'
                  : capture && !capture.requested
                    ? 'Live transcription is disabled.'
                    : capture && !capture.providerAvailable
                      ? 'Transcription provider is unavailable.'
                      : 'No captions yet.'}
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
        {!docked && (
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
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry transcript
          </button>
        </p>
      )}
      {!ended && capture && (
        <p className="text-sm" role="status">
          {!capture.requested
            ? 'Live transcription is disabled.'
            : !capture.providerAvailable
              ? 'Transcription provider is unavailable.'
              : capture.state === 'ACTIVE'
                ? 'Live transcription is active.'
                : 'Waiting for eligible audio.'}
        </p>
      )}
      {ended && (
        <p role="status">Meeting ended. Retained transcript remains subject to current access.</p>
      )}
      {captionTarget ? createPortal(lines, captionTarget) : lines}
      {pane && (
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
      {pane && (before || pages > 1) && (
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
