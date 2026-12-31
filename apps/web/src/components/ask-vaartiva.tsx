'use client';
import { AssistantResponse } from './assistant-response';
import { useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import type { EvidenceReference, EvidenceResolution } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
import { Icon } from './icon';
import { AssistantSpeechConsent } from './assistant-speech-consent';
import { reconcileAssistantSnapshot, assistantStatus } from '../lib/assistant-state';
import type { ownCaptionDraft } from '../lib/caption-state';

type Interaction = components['schemas']['PublicAiInteraction'];
export function AskVaartiva({
  meetingId,
  sessionId,
  workspaceId,
  available,
  ended,
  voiceAvailable = false,
  reviewPrivacy,
  spokenDraft,
}: {
  meetingId: string;
  sessionId: string;
  workspaceId: string;
  available: boolean;
  ended: boolean;
  voiceAvailable?: boolean;
  reviewPrivacy?: () => void;
  spokenDraft?: ReturnType<typeof ownCaptionDraft>;
}) {
  const base = `/api/business/meetings/${meetingId}/assistant/interactions`;
  const [voiced, setVoiced] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [draft, setDraft] = useState(''),
    [items, setItems] = useState<Interaction[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [historyError, setHistoryError] = useState(''),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0),
    [pages, setPages] = useState(1),
    [more, setMore] = useState(false),
    [before, setBefore] = useState(''),
    [nextCursor, setNextCursor] = useState(''),
    [evidence, setEvidence] = useState('');
  const selectedEvidence = useRef<{ key: string; controller: AbortController } | null>(null);
  const lock = useRef(false),
    pending = useRef<{ id: string; question: string; voiceRequested: boolean } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    const clearEvidence = () => {
      selectedEvidence.current?.controller.abort();
      selectedEvidence.current = null;
      setEvidence('');
    };
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
        const collected: Interaction[] = [];
        let cursor = before;
        for (let i = 0; i < pages; i++) {
          const page = await businessRequest<{ interactions: Interaction[] }>(
            `${base}?sessionId=${sessionId}${cursor}`,
            { signal },
          );
          collected.push(...page.interactions);
          const last = page.interactions.at(-1);
          if (!abort.signal.aborted) setMore(page.interactions.length === 50);
          if (!last || page.interactions.length < 50) break;
          cursor = `&beforeTime=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`;
        }
        if (!abort.signal.aborted) {
          const last = collected.at(-1);
          setNextCursor(
            last ? `&beforeTime=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}` : '',
          );
          const snapshot = [...new Map(collected.map((i) => [i.id, i])).values()].reverse();
          reconcileAssistantSnapshot([], snapshot, meetingId, sessionId);
          setItems((previous) =>
            reconcileAssistantSnapshot(previous, snapshot, meetingId, sessionId),
          );
          const selected = selectedEvidence.current;
          if (
            selected &&
            !snapshot.some((turn) =>
              turn.sources.some((source) => JSON.stringify([turn.id, source]) === selected.key),
            )
          )
            clearEvidence();
          setHistoryError('');
        }
      } catch {
        if (!abort.signal.aborted) {
          setItems([]);
          clearEvidence();
          setHistoryError('Ask history unavailable. Retry to verify current access.');
        }
      } finally {
        if (!abort.signal.aborted) {
          setLoading(false);
          timer = setTimeout(() => void sync(), 2000);
        }
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearEvidence();
      clearTimeout(timer);
    };
  }, [base, meetingId, sessionId, retry, pages, before]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (lock.current || !question || Array.from(question).length > 2000 || !available || ended)
      return;
    lock.current = true;
    setBusy(true);
    setError('');
    const request =
      pending.current?.question === question &&
      pending.current.voiceRequested === (voiced && voiceAvailable)
        ? pending.current
        : { id: crypto.randomUUID(), question, voiceRequested: voiced && voiceAvailable };
    pending.current = request;
    try {
      await businessRequest(base, {
        signal: AbortSignal.timeout(10000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          requestId: request.id,
          question,
          ...(request.voiceRequested ? { voiceRequested: true } : {}),
        }),
      });
      pending.current = null;
      setBefore('');
      setPages(1);
      setDraft('');
      setRetry((v) => v + 1);
    } catch (cause) {
      setError(
        cause instanceof DOMException && cause.name === 'TimeoutError'
          ? 'Submission not confirmed. Check the conversation or retry the same question.'
          : cause instanceof Error
            ? cause.message
            : 'Could not submit. Retry uses the same request ID.',
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function cancel(item: Interaction) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setCancelling(item.id);
    setError('');
    try {
      await businessRequest(`${base}/${item.id}/cancel`, {
        signal: AbortSignal.timeout(5000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      setRetry((v) => v + 1);
    } catch {
      setError('Cancellation was not confirmed. Retry cancellation.');
    } finally {
      setCancelling(null);
      lock.current = false;
      setBusy(false);
    }
  }
  async function resolve(turnId: string, reference: EvidenceReference) {
    selectedEvidence.current?.controller.abort();
    const controller = new AbortController();
    selectedEvidence.current = { key: JSON.stringify([turnId, reference]), controller };
    setEvidence('');
    try {
      const result = await businessRequest<{ results: EvidenceResolution[] }>(
        `/api/business/workspaces/${workspaceId}/knowledge/evidence/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ references: [reference] }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        },
      );
      if (controller.signal.aborted) return;
      const resolved = result.results[0];
      setEvidence(resolved?.available ? resolved.text : 'This evidence is no longer available.');
    } catch {
      if (!controller.signal.aborted) setEvidence('Evidence could not be authorized.');
    }
  }
  return (
    <section className="public-assistant" aria-label="Ask Vaartiva">
      <div>
        <h3 className="font-semibold">Ask Vaartiva</h3>
        <a className="consent-link" href="#public-context">
          Review transcript consent ↓
        </a>
        <p id="ask-public-notice" className="mt-2 text-sm">
          Your submitted question and answer are shared with authorized meeting participants. Keep
          private information out of your question. Drafts stay on this device until you submit.
        </p>
        <p className="text-sm muted mt-3">
          Only approved public meeting knowledge can be used. Spoken replies require separate
          participant consent. {!voiceAvailable && 'Audio responses are unavailable.'}
        </p>
        {loading && <p role="status">Loading Ask history…</p>}
        {error && <p role="alert">{error}</p>}
        {historyError && (
          <p role="alert">
            {historyError}{' '}
            <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
              Retry Ask history
            </button>
          </p>
        )}
        {more && (
          <button
            className="text-button"
            onClick={() => {
              if (pages < 4) setPages((p) => p + 1);
              else {
                setBefore(nextCursor);
                setPages(1);
              }
            }}
          >
            Load earlier questions
          </button>
        )}
        {(before || pages > 1) && (
          <button
            className="text-button"
            onClick={() => {
              setBefore('');
              setPages(1);
            }}
          >
            Return to latest questions
          </button>
        )}
        <ol
          className="conversation public-conversation"
          aria-label="Public AI conversation"
          tabIndex={0}
        >
          {items.map((item) => (
            <li key={item.id} className="exchange">
              <p className="text-sm">
                Participant question ·{' '}
                <time dateTime={item.createdAt}>
                  {new Date(item.createdAt).toLocaleTimeString()}
                </time>
              </p>
              <p className="question">{item.prompt}</p>
              <p className="answer-heading">
                <Icon name="ai" /> Vaartiva AI
              </p>
              <AssistantResponse text={item.response} />
              <p role="status">
                {cancelling === item.id ? 'Cancellation requested…' : assistantStatus(item)}
              </p>
              {item.context?.transcriptAvailability === 'ABSENT_OR_RESTRICTED' && (
                <p className="text-sm">No eligible transcript context was used.</p>
              )}
              {item.voiceRequested && (
                <p role="status">
                  Audio: {item.audioState?.toLowerCase() ?? 'pending'}.{' '}
                  {['FAILED', 'UNAVAILABLE'].includes(item.audioState ?? '') &&
                    'The text response remains available.'}{' '}
                  Publication does not confirm playback on your device.
                  {Boolean(item.publishedCharacters) &&
                    ` Audio publication confirmed for ${item.publishedCharacters} characters; displayed text may be ahead.`}
                </p>
              )}
              {item.canCancel && ['QUEUED', 'GENERATING', 'SPEAKING'].includes(item.status) && (
                <button className="text-button" disabled={busy} onClick={() => void cancel(item)}>
                  Cancel request
                </button>
              )}
              {['FAILED', 'TIMED_OUT'].includes(item.status) &&
                item.failureCode !== 'CONTEXT_UNAVAILABLE' && (
                  <button
                    className="text-button"
                    disabled={busy || !available || ended}
                    onClick={() => {
                      pending.current = null;
                      setDraft(item.prompt);
                      setVoiced(item.voiceRequested === true);
                    }}
                  >
                    Prepare retry
                  </button>
                )}
              {item.sources.map((source, i) => (
                <button
                  key={i}
                  className="text-button mr-3"
                  onClick={() => void resolve(item.id, source)}
                >
                  View evidence {i + 1}
                </button>
              ))}
            </li>
          ))}
        </ol>
        {!items.length && !loading && !error && <p>No public questions yet.</p>}
        {evidence && (
          <blockquote className="evidence-block" aria-label="Authorized evidence">
            {evidence}
          </blockquote>
        )}
        <form className="form-stack mt-3" onSubmit={(event) => void submit(event)}>
          {spokenDraft && available && !ended && (
            <button
              type="button"
              className="text-button"
              disabled={busy || Boolean(draft.trim())}
              onClick={() => {
                if (Date.now() <= spokenDraft.expiresAt) setDraft(spokenDraft.text);
              }}
            >
              Review my latest spoken line as a question
            </button>
          )}
          <label htmlFor="ask-vaartiva-input">Public question for Vaartiva</label>
          <textarea
            id="ask-vaartiva-input"
            placeholder="Ask a question for the room…"
            rows={3}
            maxLength={2000}
            value={draft}
            aria-describedby="ask-public-notice"
            disabled={busy || !available || ended}
            onChange={(event) => setDraft(event.target.value)}
          />
          {draft.length >= 1800 && (
            <p className="text-sm">{Array.from(draft).length}/2000 characters</p>
          )}
          <label>
            <input
              type="checkbox"
              checked={voiced && voiceAvailable}
              disabled={!voiceAvailable || busy || ended}
              onChange={(e) => setVoiced(e.target.checked)}
            />{' '}
            Speak this response to everyone
          </label>
          <button
            className="primary-button"
            type="submit"
            disabled={busy || !draft.trim() || !available || ended}
          >
            {busy ? 'Submitting…' : 'Ask Vaartiva publicly'}
          </button>
          {!available && !ended && (
            <p role="status">
              Ask Vaartiva is unavailable until an approved provider and connected AI participant
              are available.
            </p>
          )}
          {ended && <p>Meeting ended. Retained conversation is available for review.</p>}
        </form>
      </div>
      <div id="public-context" tabIndex={-1}>
        <h3 className="font-semibold">Transcript consent</h3>
        {reviewPrivacy ? (
          <button type="button" className="text-button" onClick={reviewPrivacy}>
            Review context in Meeting privacy
          </button>
        ) : (
          <AssistantSpeechConsent meetingId={meetingId} purpose="context" />
        )}
      </div>
    </section>
  );
}
