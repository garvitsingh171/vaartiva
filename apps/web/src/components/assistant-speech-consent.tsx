'use client';

import { useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { ConsentChoiceButtons } from './transcription-consent';

type State = components['schemas']['AssistantSpeechState'];
export function AssistantSpeechConsent({
  meetingId,
  guest = false,
  purpose = 'speech',
}: {
  meetingId: string;
  guest?: boolean;
  purpose?: 'speech' | 'context';
}) {
  const base = `/api/business/${guest ? 'guest/' : ''}meetings/${meetingId}/assistant/${purpose}`;
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, refresh] = useState(0);
  const lock = useRef(false);
  const pending = useRef<{
    sessionId: string;
    decision: string;
    policyVersion: string;
    requestId: string;
    expectedRevision: string;
  } | null>(null);
  async function request(path: string, init?: RequestInit): Promise<State> {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
    if (!response.ok) throw new Error('Consent unavailable. Refresh and retry.');
    return response.json() as Promise<State>;
  }
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      try {
        const value = await request(base, { signal: abort.signal });
        if (!abort.signal.aborted && !lock.current) {
          setState(value);
          setError('');
        }
      } catch {
        if (!abort.signal.aborted && !lock.current) {
          setState(null);
          setError('Consent unavailable.');
        }
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void sync(), 2000);
      }
    }
    void sync();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [base, revision]);
  async function change(decision?: string, enabled?: boolean) {
    if (!state || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (decision) {
        const body =
          pending.current?.decision === decision &&
          pending.current.sessionId === state.sessionId &&
          pending.current.policyVersion === state.policyVersion
            ? pending.current
            : {
                sessionId: state.sessionId,
                decision,
                policyVersion: state.policyVersion,
                requestId: crypto.randomUUID(),
                expectedRevision: state.revision,
              };
        pending.current = body;
        setState(
          await request(base, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
        );
        pending.current = null;
      } else {
        await request(base, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: state.sessionId, enabled }),
        });
      }
      refresh((r) => r + 1);
    } catch {
      setError('Consent changed or could not be saved. Refresh before retrying.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-3"
      aria-label={purpose === 'context' ? 'AI transcript context consent' : 'AI voice consent'}
    >
      <details className="purpose-disclosure">
        <summary>Processing and consent details</summary>
        <p>
          {purpose === 'context' ? (
            'Allow finalized indexed contributions made after everyone consents to be used for public meeting AI answers. The approved processor and all authorized meeting readers may receive this context. This does not enable capture, indexing, training or private memory. Withdrawal stops new use and hides derived answers; it cannot retract content already received.'
          ) : (
            <>
              AI speech is audible to everyone in this meeting. It requires each participant’s
              separate consent and an explicit spoken-response request. This does not enable AI
              listening or transcription.
            </>
          )}
        </p>
        {state && <p>{state.notice}</p>}
      </details>
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              pending.current = null;
              refresh((r) => r + 1);
            }}
          >
            Refresh {purpose} consent
          </button>
        </p>
      )}
      {state && (
        <>
          <p>
            Your {purpose} consent: {state.decision.toLowerCase()}. Meeting {purpose}:{' '}
            {state.enabled ? 'enabled' : 'disabled'}.
          </p>
          <p className="muted">
            {state.allowed
              ? 'Policy permits consent.'
              : 'Unavailable under current policy or provider configuration.'}
          </p>
          <ConsentChoiceButtons
            decision={state.decision}
            label={purpose === 'context' ? 'public AI transcript context' : 'public AI speech'}
            busy={busy}
            canGrant={state.allowed}
            onDecision={(decision) => void change(decision)}
          />
          {state.canManage && purpose === 'speech' && (
            <button
              type="button"
              className="text-button"
              disabled={busy || (!state.allowed && !state.enabled)}
              onClick={() => void change(undefined, !state.enabled)}
            >
              {state.enabled ? 'Disable' : 'Enable'} meeting AI speech
            </button>
          )}
        </>
      )}
    </section>
  );
}
