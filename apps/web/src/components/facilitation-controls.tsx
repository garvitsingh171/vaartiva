'use client';
import { useEffect, useRef, useState } from 'react';
import {
  validFacilitationStatus,
  type FacilitationStatus,
  type FacilitationPurpose,
} from '@vaartiva/contracts/facilitation';
import { businessRequest } from '../lib/account-api';
export function FacilitationControls({
  meetingId,
  sessionId,
}: {
  meetingId: string;
  sessionId: string;
}) {
  const base = `/api/business/meetings/${meetingId}/assistant/facilitation`;
  const [state, setState] = useState<FacilitationStatus | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const lock = useRef(false),
    pending = useRef<{
      purpose: FacilitationPurpose;
      decision: string;
      revision: string;
      id: string;
    } | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const result = await businessRequest<unknown>(`${base}?sessionId=${sessionId}`, {
          signal: abort.signal,
        });
        if (
          !validFacilitationStatus(result) ||
          result.sessionId !== sessionId ||
          result.meetingId !== meetingId
        )
          throw Error('Invalid facilitation state');
        if (!abort.signal.aborted) {
          setState(result);
          setError('');
        }
      } catch {
        if (!abort.signal.aborted) {
          setState(null);
          setError('Facilitation consent unavailable. Retry to verify access.');
        }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void sync(), 5000);
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [base, sessionId, meetingId, retry]);
  async function command(body: object, path = '', method = 'POST') {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await businessRequest(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      pending.current = null;
      setRetry((v) => v + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Command was not confirmed. Retry.');
      setRetry((v) => v + 1);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function consent(purpose: FacilitationPurpose) {
    if (!state) return;
    const c = state.consents[purpose],
      decision = c.decision === 'GRANTED' ? 'WITHDRAWN' : 'GRANTED';
    const request =
      pending.current?.purpose === purpose &&
      pending.current.decision === decision &&
      pending.current.revision === c.revision
        ? pending.current
        : { purpose, decision, revision: c.revision, id: crypto.randomUUID() };
    pending.current = request;
    void command(
      {
        sessionId,
        requestId: request.id,
        purpose,
        decision,
        policyVersion: state.policyVersion,
        expectedRevision: c.revision,
      },
      '/consent',
    );
  }
  return (
    <section className="mt-3 space-y-2" aria-label="Facilitation consent and controls">
      <h3 className="font-semibold">Facilitation consent and controls</h3>
      <p>
        {state?.localOnly === false
          ? 'Spoken reminders use approved meeting events and require participant consent.'
          : 'Synthetic local testing only. Production AI and real microphone keyword detection are disabled.'}
      </p>
      {!state && !error && <p role="status">Loading facilitation controls…</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="text-button" onClick={() => setRetry((v) => v + 1)}>
            Retry facilitation controls
          </button>
        </p>
      )}
      {state && (
        <>
          <p className="text-sm">{state.notice}</p>
          {state.localOnly && (
            <p className="text-sm">
              Configured synthetic phrases: {state.keywordPhrases.join(' · ')}. A phrase must start
              a finalized fixture utterance and include a question.
            </p>
          )}
          <p role="status">
            Proactive speech: {state.proactiveEnabled ? 'enabled for eligible events' : 'off'}.
            Keyword fixture activation: {state.keywordEnabled ? 'enabled' : 'off'}.
          </p>
          {(['PROACTIVE_FACILITATION', 'KEYWORD_ACTIVATION'] as const).map((purpose) => (
            <div key={purpose}>
              <p>
                {purpose === 'PROACTIVE_FACILITATION'
                  ? 'Your permission for structured proactive meeting facilitation'
                  : 'Your separate permission for keyword activation'}
                : {state.consents[purpose].decision.toLowerCase()}.
              </p>
              <button
                type="button"
                className="text-button"
                disabled={
                  busy ||
                  state.ended ||
                  (state.consents[purpose].decision !== 'GRANTED' &&
                    (!state.available ||
                      !(purpose === 'PROACTIVE_FACILITATION'
                        ? state.proactiveAllowed
                        : state.keywordAllowed)))
                }
                onClick={() => consent(purpose)}
              >
                {state.consents[purpose].decision === 'GRANTED' ? 'Withdraw' : 'Grant'}{' '}
                {purpose === 'PROACTIVE_FACILITATION' ? 'facilitation' : 'keyword'} permission
              </button>
            </div>
          ))}
          {state.canManage && !state.ended && (
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="text-button"
                disabled={
                  busy || (!state.proactiveEnabled && (!state.available || !state.proactiveAllowed))
                }
                onClick={() =>
                  void command(
                    {
                      sessionId,
                      expectedRevision: state.revision,
                      proactiveEnabled:
                        state.available && state.proactiveAllowed ? !state.proactiveEnabled : false,
                      keywordEnabled:
                        state.available && state.keywordAllowed ? state.keywordEnabled : false,
                    },
                    '',
                    'PUT',
                  )
                }
              >
                {state.proactiveEnabled ? 'Disable' : 'Enable'} synthetic proactive speech
              </button>
              <button
                type="button"
                className="text-button"
                disabled={
                  busy || (!state.keywordEnabled && (!state.available || !state.keywordAllowed))
                }
                onClick={() =>
                  void command(
                    {
                      sessionId,
                      expectedRevision: state.revision,
                      proactiveEnabled:
                        state.available && state.proactiveAllowed ? state.proactiveEnabled : false,
                      keywordEnabled:
                        state.available && state.keywordAllowed ? !state.keywordEnabled : false,
                    },
                    '',
                    'PUT',
                  )
                }
              >
                {state.keywordEnabled ? 'Disable' : 'Enable'} synthetic keyword activation
              </button>
            </div>
          )}
          <p className="text-sm">
            Enabling a feature never grants another participant’s consent. Keyword opt-in does not
            start microphone listening. Public speech also requires everyone’s separate playback
            permission.
          </p>
        </>
      )}
    </section>
  );
}
