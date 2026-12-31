'use client';
import type { MeetingTool } from './meeting-tools';
import { Icon } from './icon';
import { useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest, BusinessRequestError } from '../lib/account-api';
import { MeetingCaptions } from './meeting-captions';
import { AskVaartiva } from './ask-vaartiva';
import { PrivateAssistant } from './private-assistant';
import { FacilitationControls } from './facilitation-controls';
import { workspaceAiReasonText } from '../lib/workspace-ai-state';
import type { ownCaptionDraft } from '../lib/caption-state';

type Status = components['schemas']['AssistantStatus'];
export function MeetingAssistant({
  meetingId,
  names,
  localIdentity,
  onIdentity,
  onStatus,
  reviewPrivacy,
  section,
  captionTarget,
  displayCaptions,
  onCaptions,
  captureSessionId,
  privateReadAloudActive = false,
  docked = false,
}: {
  onStatus?: (s: Status | null) => void;
  reviewPrivacy?: () => void;
  displayCaptions?: boolean;
  onCaptions?: (value: boolean) => void;
  captureSessionId?: string;
  privateReadAloudActive?: boolean;
  docked?: boolean;
  section?: MeetingTool;
  captionTarget?: HTMLDivElement | null;
  meetingId: string;
  names: Readonly<Record<string, string>>;
  localIdentity?: string;
  onIdentity: (identity: string | null) => void;
}) {
  const base = `/api/business/meetings/${meetingId}/assistant`;
  const [publicOpen, setPublicOpen] = useState(false);
  const [visitedPrivate, setVisitedPrivate] = useState(false);
  const [privateOpen, setPrivateOpen] = useState(false);
  const [spokenDraft, setSpokenDraft] = useState<ReturnType<typeof ownCaptionDraft>>(null);
  const [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);
  const lock = useRef(false),
    pending = useRef<{ id: string; enabled: boolean } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      let restricted = false;
      try {
        const result = await businessRequest<Status>(base, {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]),
        });
        if (!abort.signal.aborted) {
          setStatus(result);
          setError('');
          onIdentity(
            ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(result.session?.state ?? '')
              ? (result.session?.identity ?? null)
              : null,
          );
        }
      } catch (cause) {
        restricted = cause instanceof BusinessRequestError && [403, 404].includes(cause.status);
        if (!abort.signal.aborted) {
          setStatus(null);
          onIdentity(null);
          setError('Meeting assistant state unavailable. Retry to verify access.');
        }
      } finally {
        if (!abort.signal.aborted && !restricted) timer = setTimeout(() => void sync(), 2000);
      }
    }
    void sync();
    const refresh = () => {
      abort.abort();
      clearTimeout(timer);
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
  }, [base, retry, onIdentity]);
  async function participation(enabled: boolean) {
    const s = status?.session;
    if (lock.current || !s) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const command =
      pending.current?.enabled === enabled && s.state !== 'UNAVAILABLE'
        ? pending.current
        : { id: crypto.randomUUID(), enabled };
    pending.current = command;
    try {
      await businessRequest(base, {
        method: 'PUT',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: s.sessionId, requestId: command.id, enabled }),
      });
      pending.current = null;
      setRetry((v) => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Assistant request failed. Retry.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const s = status?.session;
  const captionSessionId = captureSessionId ?? s?.sessionId;
  return (
    <section className="assistant-panel" aria-label="Meeting AI and captions">
      {(!section || section === 'assistant') && (
        <h3>
          <Icon name="ai" /> Meeting assistant
        </h3>
      )}
      {error && section !== 'captions' && (
        <p role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry assistant state
          </button>
        </p>
      )}
      {!status && !error && section !== 'captions' && (
        <p role="status">Loading meeting assistant state…</p>
      )}
      {status && !s && !captionSessionId && <p>No media session is available.</p>}
      {captionSessionId && (
        <div hidden={!!section && section !== 'captions'}>
          <MeetingCaptions
            captionTarget={captionTarget}
            displayCaptions={displayCaptions}
            onCaptions={onCaptions}
            docked={docked}
            key={captionSessionId}
            meetingId={meetingId}
            sessionId={captionSessionId}
            names={names}
            localIdentity={localIdentity}
            onOwnCaption={setSpokenDraft}
            ended={s?.sessionId === captionSessionId && s.ended}
            startedAt={s?.sessionId === captionSessionId ? s.startedAt : null}
          />
        </div>
      )}
      {s && (
        <>
          <div hidden={!!section && section !== 'assistant'}>
            <p className="ai-state" role="status">
              Vaartiva AI ·{' '}
              {['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
                ? s.state === 'SPEAKING'
                  ? 'Speaking explicit response'
                  : s.state === 'PROCESSING'
                    ? 'Processing explicit request'
                    : 'Connected'
                : s.state === 'REQUESTED' || s.state === 'DISPATCHING'
                  ? 'Joining (connection not yet confirmed)'
                  : s.state === 'UNAVAILABLE' || s.state === 'FAILED'
                    ? 'Unavailable'
                    : s.state === 'STOPPING'
                      ? 'Stopping · media removal pending'
                      : s.state === 'STOPPED'
                        ? 'Stopped'
                        : 'Not present'}
              .
            </p>
            {s.providerId === 'mock-local' && (
              <p>
                Synthetic local test provider, not generative AI. Spoken replies use silent test
                audio.
              </p>
            )}
            {!!status.unavailableReasons?.length && (
              <p>
                {status.unavailableReasons.map((reason) => workspaceAiReasonText[reason]).join(' ')}
              </p>
            )}
            {s.canManage && !s.ended && (
              <div className="mt-2 flex flex-wrap gap-3">
                <button
                  className="text-button"
                  disabled={
                    busy ||
                    !status.available ||
                    s.state === 'STOPPING' ||
                    ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
                  }
                  onClick={() => void participation(true)}
                >
                  Add Vaartiva AI
                </button>
                <button
                  className="text-button"
                  disabled={busy || ['ABSENT', 'STOPPED'].includes(s.state)}
                  onClick={() => void participation(false)}
                >
                  Remove Vaartiva AI
                </button>
              </div>
            )}
          </div>
          {!reviewPrivacy && (
            <div hidden={!!section && section !== 'facilitation'}>
              <FacilitationControls
                key={`facilitation:${s.sessionId}`}
                meetingId={meetingId}
                sessionId={s.sessionId}
              />
            </div>
          )}
          <div hidden={!!section && section !== 'assistant'}>
            <div role="group" aria-label="Question audience" className="ai-audience">
              <button
                type="button"
                aria-pressed={privateOpen}
                aria-controls="private-thread"
                aria-label="Private personal assistant · only you"
                onClick={() => {
                  setVisitedPrivate(true);
                  setPrivateOpen(true);
                  setPublicOpen(false);
                }}
              >
                <Icon name="lock" /> Private
              </button>
              <button
                type="button"
                aria-pressed={publicOpen}
                aria-controls="public-thread"
                aria-label="Ask Vaartiva · public meeting questions"
                onClick={() => {
                  setPublicOpen(true);
                  setPrivateOpen(false);
                }}
              >
                <Icon name="members" /> Public
              </button>
            </div>
            {!privateOpen && !publicOpen && (
              <div className="ai-scope-copy">
                <h4>Who can see the answer?</h4>
                <p>Private questions and replies are visible only to you.</p>
                <p>Public questions and replies are shared with authorized meeting participants.</p>
              </div>
            )}
            <div className="ai-thread private-thread">
              <div id="private-thread" hidden={!privateOpen}>
                {visitedPrivate && (
                  <PrivateAssistant
                    key={`${s.workspaceId}:${meetingId}:${s.occurrenceId ?? 'meeting'}`}
                    workspaceId={s.workspaceId}
                    meetingId={meetingId}
                    readAloudActive={privateOpen && privateReadAloudActive}
                    occurrenceId={s.occurrenceId ?? undefined}
                  />
                )}
              </div>
            </div>
            <div className="ai-thread">
              <div id="public-thread" hidden={!publicOpen}>
                <AskVaartiva
                  reviewPrivacy={reviewPrivacy}
                  key={s.sessionId}
                  meetingId={meetingId}
                  sessionId={s.sessionId}
                  workspaceId={s.workspaceId}
                  available={
                    status.available && ['CONNECTED', 'PROCESSING', 'SPEAKING'].includes(s.state)
                  }
                  ended={s.ended}
                  voiceAvailable={status.voiceAvailable}
                  spokenDraft={
                    localIdentity && s.sessionId === captionSessionId ? spokenDraft : null
                  }
                />
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
