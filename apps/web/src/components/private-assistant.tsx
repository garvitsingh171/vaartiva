'use client';
import { AssistantResponse } from './assistant-response';
import { SurfaceDialog } from './surface-dialog';
import { AgentActionProposal } from './agent-action-proposal';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentDelegationControls } from './agent-delegation-controls';
import {
  validPrivateSnapshot,
  type PrivateAssistantSnapshot,
} from '@vaartiva/contracts/private-assistant';
import type { EvidenceReference, EvidenceResolution } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';

function speechText(message: PrivateAssistantSnapshot['messages'][number]) {
  if (message.status !== 'COMPLETED' || !message.response) return '';
  return [
    ...(message.response.claims?.map((claim) => claim.text) ?? []),
    ...(message.response.candidates?.flatMap(({ title, problem, proposed_decision }) => [
      title,
      problem,
      proposed_decision,
    ]) ?? []),
    ...message.response.limitations,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
}

export function PrivateAssistant({
  workspaceId,
  meetingId,
  occurrenceId,
  readAloudActive = false,
}: {
  workspaceId: string;
  meetingId: string;
  occurrenceId?: string;
  readAloudActive?: boolean;
}) {
  const base = `/api/business/workspaces/${workspaceId}/private-assistant`;
  const [conversations, setConversations] = useState<{ id: string; createdAt: string }[]>([]),
    [selected, setSelected] = useState<string | null>(null),
    [snapshot, setSnapshot] = useState<PrivateAssistantSnapshot | null>(null);
  const [externalProcessing, setExternalProcessing] = useState(false);
  const [enabled, setEnabled] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState(''),
    [agent, setAgent] = useState<'knowledge-specialist' | 'decision-analyst'>(
      'knowledge-specialist',
    ),
    [retry, setRetry] = useState(0),
    [evidence, setEvidence] = useState('');
  const [whisper, setWhisper] = useState(false),
    [delegationOpen, setDelegationOpen] = useState(false),
    [delegationId, setDelegationId] = useState<string | undefined>(undefined);
  const [playing, setPlaying] = useState<string | null>(null);
  const [speechError, setSpeechError] = useState('');
  const reading = useRef<{ id: string; text: string; utterance: SpeechSynthesisUtterance } | null>(
    null,
  );
  const stopReading = useCallback(() => {
    const current = reading.current;
    if (!current) return;
    reading.current = null;
    current.utterance.onend = null;
    current.utterance.onerror = null;
    window.speechSynthesis.cancel();
    setPlaying(null);
  }, []);
  useEffect(() => {
    const stopWhenHidden = () => {
      if (document.hidden) stopReading();
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      stopReading();
    };
  }, [stopReading]);
  useEffect(() => {
    const current = reading.current;
    const message = snapshot?.messages.find((item) => item.id === current?.id);
    if (current && (!readAloudActive || !message || speechText(message) !== current.text))
      stopReading();
  }, [readAloudActive, snapshot, stopReading]);

  function readAloud(id: string, text: string) {
    if (!readAloudActive || document.hidden) return;
    setSpeechError('');
    const synth = window.speechSynthesis;
    const language = /\p{Script=Devanagari}/u.test(text) ? 'hi' : 'en';
    const voices = synth?.getVoices().filter((voice) => voice.localService === true) ?? [];
    const voice =
      voices.find((candidate) => candidate.lang.toLowerCase() === language + '-in') ??
      voices.find((candidate) => candidate.lang.toLowerCase().split('-')[0] === language);
    if (!voice || !window.SpeechSynthesisUtterance) {
      setSpeechError('Install an on-device voice for this language to use read-aloud.');
      return;
    }
    stopReading();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    reading.current = { id, text, utterance };
    const finish = () => {
      if (reading.current?.utterance !== utterance) return;
      reading.current = null;
      setPlaying(null);
    };
    utterance.onend = finish;
    utterance.onerror = () => {
      if (reading.current?.utterance !== utterance) return;
      finish();
      setSpeechError('On-device playback failed.');
    };
    setPlaying(id);
    synth.speak(utterance);
  }

  const selectedEvidence = useRef<string | null>(null);
  const pending = useRef<{
      id: string;
      question: string;
      agent: string;
      whisper: boolean;
      delegationId?: string;
    } | null>(null),
    createId = useRef<string | null>(null),
    mutation = useRef<AbortController | null>(null),
    lock = useRef(false);
  useEffect(
    () => () => {
      mutation.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{
      enabled: boolean;
      externalProcessing?: boolean;
      conversations: { id: string; createdAt: string }[];
    }>(`${base}?${new URLSearchParams({ meetingId, ...(occurrenceId ? { occurrenceId } : {}) })}`, {
      signal: abort.signal,
    })
      .then((result) => {
        if (!abort.signal.aborted) {
          if (
            typeof result.enabled !== 'boolean' ||
            !Array.isArray(result.conversations) ||
            result.conversations.length > 10 ||
            result.conversations.some((c) => !/^[0-9a-f-]{36}$/i.test(c.id))
          )
            throw Error('Invalid private conversation list');
          setExternalProcessing(result.externalProcessing === true);
          setEnabled(result.enabled);
          setConversations(result.conversations);
          setError('');
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setConversations([]);
          setSnapshot(null);
          setError('Private history unavailable. Retry to verify access.');
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [base, meetingId, occurrenceId, retry]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    let expectedOwner: string | null = null;
    const identityAbort = new AbortController();
    let identityTimer: ReturnType<typeof setTimeout>;
    const source = new EventSource(`${base}/${selected}/events`);
    const clear = () => {
      if (active) {
        stopReading();
        setSnapshot(null);
        setEvidence('');
        selectedEvidence.current = null;
        setError('Private response disconnected. Reconnecting and verifying access…');
      }
    };
    source.addEventListener('snapshot', (event) => {
      try {
        const value: unknown = JSON.parse((event as MessageEvent).data);
        if (
          !validPrivateSnapshot(value) ||
          value.id !== selected ||
          value.workspaceId !== workspaceId ||
          value.meetingId !== meetingId ||
          value.occurrenceId !== (occurrenceId ?? null)
        )
          throw Error('Invalid private snapshot');
        if (active) {
          expectedOwner = value.ownerId;
          setSnapshot(value);
          if (
            selectedEvidence.current &&
            !value.messages.some((m) =>
              m.sources.some((s) => JSON.stringify(s.evidence) === selectedEvidence.current),
            )
          ) {
            selectedEvidence.current = null;
            setEvidence('');
          }
          setError('');
        }
      } catch {
        clear();
        active = false;
        source.close();
      }
    });
    source.addEventListener('unavailable', () => {
      clear();
      active = false;
      source.close();
    });
    source.onerror = clear;
    async function verifyIdentity() {
      try {
        const profile = await businessRequest<{ id: string }>('/api/business/me', {
          signal: identityAbort.signal,
        });
        if (active && expectedOwner && profile.id !== expectedOwner)
          throw Error('Identity changed');
      } catch {
        if (active && !identityAbort.signal.aborted) {
          clear();
          active = false;
          source.close();
          setDraft('');
          setDelegationId(undefined);
          setDelegationOpen(false);
          setConversations([]);
          setSelected(null);
          pending.current = null;
          mutation.current?.abort();
          lock.current = false;
          setBusy(false);
        }
      } finally {
        if (active && !identityAbort.signal.aborted)
          identityTimer = setTimeout(() => void verifyIdentity(), 5000);
      }
    }
    void verifyIdentity();
    const focus = () => {
      clear();
      setRetry((v) => v + 1);
    };
    window.addEventListener('offline', clear);
    window.addEventListener('focus', focus);
    return () => {
      active = false;
      source.close();
      stopReading();
      identityAbort.abort();
      clearTimeout(identityTimer);
      window.removeEventListener('offline', clear);
      window.removeEventListener('focus', focus);
    };
  }, [base, selected, workspaceId, meetingId, occurrenceId, retry, stopReading]);
  async function command(operation: (signal: AbortSignal) => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const abort = new AbortController();
    mutation.current = abort;
    try {
      await operation(abort.signal);
    } catch (cause) {
      if (!abort.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Private request failed.');
    } finally {
      lock.current = false;
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  async function create() {
    await command(async (signal) => {
      createId.current ??= crypto.randomUUID();
      const result = await businessRequest<{ id: string }>(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: createId.current,
          meetingId,
          ...(occurrenceId ? { occurrenceId } : {}),
        }),
        signal,
      });
      createId.current = null;
      setSnapshot(null);
      setSelected(result.id);
      setRetry((v) => v + 1);
    });
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!selected || !enabled || !text || Array.from(text).length > 2000) return;
    await command(async (signal) => {
      const request =
        pending.current?.question === text &&
        pending.current.agent === agent &&
        pending.current.whisper === whisper &&
        pending.current.delegationId === delegationId
          ? pending.current
          : { id: crypto.randomUUID(), question: text, agent, whisper, delegationId };
      pending.current = request;
      await businessRequest(`${base}/${selected}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: request.id,
          question: text,
          agentId: agent,
          destination: whisper ? 'PRIVATE_WHISPER_TEXT' : 'PRIVATE_ASSISTANT_TEXT',
          delegationId,
        }),
        signal,
      });
      pending.current = null;
      setDraft('');
      setRetry((v) => v + 1);
    });
  }
  async function remove() {
    if (!selected) return;
    stopReading();
    await command(async (signal) => {
      await businessRequest(`${base}/${selected}`, { method: 'DELETE', signal });
      pending.current = null;
      setSelected(null);
      setSnapshot(null);
      setDraft('');
      setEvidence('');
      setRetry((v) => v + 1);
    });
  }
  async function resolve(reference: EvidenceReference) {
    await command(async (signal) => {
      setEvidence('');
      const key = JSON.stringify(reference);
      selectedEvidence.current = key;
      const result = await businessRequest<{ results: EvidenceResolution[] }>(
        `/api/business/workspaces/${workspaceId}/knowledge/evidence/resolve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ references: [reference] }),
          signal,
        },
      );
      if (selectedEvidence.current === key && !signal.aborted)
        setEvidence(
          result.results[0]?.available
            ? result.results[0].text
            : 'Evidence is no longer available.',
        );
    });
  }
  const generating = snapshot?.messages.some((m) => ['QUEUED', 'PROCESSING'].includes(m.status));
  return (
    <section aria-label="Private personal assistant" className="mt-3 space-y-3">
      <h3 className="font-semibold">Private personal assistant</h3>
      <p className="private-notice">
        Only you can access this conversation. Messages are sent to your private assistant and are
        never posted to the meeting.
      </p>
      <p className="text-sm">
        Uses authorized documents and up to three earlier user questions. Generated answers are not
        memory. Transcript, live discussion and notes are excluded. Each conversation holds up to 20
        questions.
      </p>
      {loading && <p role="status">Loading private conversations…</p>}
      {!loading && !enabled && (
        <p role="status">
          Private inference is unavailable. Existing conversations remain readable.
        </p>
      )}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry private assistant
          </button>
        </p>
      )}
      <label>
        Private conversation
        <select
          value={selected ?? ''}
          disabled={busy}
          onChange={(e) => {
            setSnapshot(null);
            setEvidence('');
            setDraft('');
            pending.current = null;
            setSelected(e.target.value || null);
          }}
        >
          <option value="">Choose a conversation</option>
          {conversations.map((c, i) => (
            <option key={c.id} value={c.id}>
              Conversation {i + 1}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="text-button"
        disabled={busy || conversations.length >= 10}
        onClick={() => void create()}
      >
        New private conversation
      </button>
      {selected && (
        <>
          {speechError && <p role="status">{speechError}</p>}
          {!readAloudActive && snapshot?.messages.some((message) => speechText(message)) && (
            <p className="text-sm">
              Mute your microphone and stop screen sharing to use private read-aloud.
            </p>
          )}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Delete this private conversation and stop its responses? This cannot be undone.',
                )
              )
                void remove();
            }}
          >
            Delete this private conversation and stop its responses
          </button>
          <ol
            aria-label="Private assistant history"
            className="conversation personal-conversation"
            tabIndex={0}
          >
            {snapshot?.messages.map((m) => (
              <li key={m.id} className="exchange">
                <p className="question">
                  <strong>You, privately:</strong> {m.question}
                </p>
                <p role="status">
                  {m.status === 'PROCESSING'
                    ? 'Preparing private answer…'
                    : m.status === 'INVALIDATED'
                      ? 'Response unavailable under current processing or source permissions.'
                      : m.status}
                </p>
                {m.destination === 'PRIVATE_WHISPER_TEXT' && <p>Private whisper · only you</p>}
                {m.representation && <p>{m.representation}</p>}
                {m.simulation && <p className="text-sm">Synthetic local simulation.</p>}
                {m.response?.claims?.map((c, i) => (
                  <AssistantResponse key={i} text={c.text} />
                ))}
                {m.response?.candidates?.map((c, i) => (
                  <div key={i}>
                    <h4>{c.title} · unconfirmed advice</h4>
                    <p>{c.problem}</p>
                    {c.proposed_decision && <p>{c.proposed_decision}</p>}
                    {m.status === 'COMPLETED' &&
                      m.agentId === 'decision-analyst' &&
                      m.executionId &&
                      c.proposed_decision &&
                      !m.representation && (
                        <AgentActionProposal
                          key={`${m.id}-${i}`}
                          workspaceId={workspaceId}
                          executionId={m.executionId}
                          candidateIndex={i}
                        />
                      )}
                  </div>
                ))}
                {m.response?.limitations.map((s, i) => (
                  <p key={i} className="text-sm">
                    {s}
                  </p>
                ))}
                {speechText(m) && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={!readAloudActive}
                    onClick={() =>
                      playing === m.id ? stopReading() : readAloud(m.id, speechText(m))
                    }
                  >
                    {playing === m.id ? 'Stop read-aloud' : 'Read aloud on this device'}
                  </button>
                )}
                {m.sources.map((s) => (
                  <button
                    key={s.reference}
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void resolve(s.evidence)}
                  >
                    View private evidence {s.reference.replace('source-', '')}
                  </button>
                ))}
                {['QUEUED', 'PROCESSING'].includes(m.status) && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void command(async (signal) => {
                        await businessRequest(`${base}/${selected}/messages/${m.id}/cancel`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: '{}',
                          signal,
                        });
                        setRetry((v) => v + 1);
                      })
                    }
                  >
                    Stop private response
                  </button>
                )}
              </li>
            ))}
          </ol>
          {evidence && (
            <p role="status" className="whitespace-pre-wrap">
              {evidence}
            </p>
          )}
          <label>
            <input
              type="checkbox"
              checked={whisper}
              disabled={busy || generating}
              onChange={(e) => setWhisper(e.target.checked)}
            />{' '}
            Request a private text whisper (synthetic local mode)
          </label>
          <p className="text-sm">
            Whispers stay in your private conversation and never use the public speaking floor.
            Private audio is unavailable.
          </p>
          <button
            type="button"
            className="secondary-button"
            aria-haspopup="dialog"
            onClick={() => setDelegationOpen(true)}
          >
            Read-only representative permission
          </button>
          {delegationOpen && (
            <SurfaceDialog
              label="Read-only representative permission"
              onDismiss={() => setDelegationOpen(false)}
            >
              <h2>Read-only representative permission</h2>
              <AgentDelegationControls
                meetingId={meetingId}
                occurrenceId={occurrenceId}
                agentId={agent}
                onSelect={setDelegationId}
              />
            </SurfaceDialog>
          )}
          {delegationId && (
            <p role="status">AI representative for you · read-only grant selected</p>
          )}
          <form onSubmit={submit}>
            <label>
              Private question
              <textarea
                placeholder="Ask privately…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={2000}
                disabled={busy || !enabled || generating}
              />
            </label>
            <label>
              Private assistant mode
              <select
                value={agent}
                onChange={(e) => setAgent(e.target.value as typeof agent)}
                disabled={busy || generating}
              >
                <option value="knowledge-specialist">Knowledge explanation</option>
                <option value="decision-analyst">Unconfirmed decision analysis</option>
              </select>
            </label>
            {externalProcessing && (
              <p>
                Your question, up to three earlier questions and relevant document excerpts go to
                OpenAI for global processing. Only you see the reply.
              </p>
            )}
            <button
              type="submit"
              className="primary-button"
              disabled={busy || !enabled || generating || !draft.trim()}
            >
              Send privately
            </button>
          </form>
        </>
      )}
    </section>
  );
}
