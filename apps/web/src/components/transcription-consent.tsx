'use client';

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { components } from '@vaartiva/contracts/business-api';
import { BusinessRequestError } from '../lib/account-api';
import { workspaceAiReasonText } from '../lib/workspace-ai-state';

type Status = components['schemas']['CaptureStatus'];
type Choice = components['schemas']['CaptureConsentChoice'];
type Decision = Choice['decision'];
const labels: Record<Status['myDecision'], string> = {
  UNKNOWN: 'Not granted',
  GRANTED: 'Granted',
  DENIED: 'Declined',
  WITHDRAWN: 'Withdrawn',
};

/** Shared choice presentation; each caller submits its own authoritative revision. */
export function ConsentChoiceButtons({
  decision,
  label,
  busy,
  canGrant,
  onDecision,
}: {
  decision: string;
  label: string;
  busy: boolean;
  canGrant: boolean;
  onDecision: (decision: Decision) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const grant = () => {
    setConfirm(false);
    onDecision('GRANTED');
  };
  return (
    <div className="mt-2 flex flex-wrap gap-4">
      {decision !== 'GRANTED' && confirm && canGrant ? (
        <div role="group" aria-label={'Confirm consent to ' + label}>
          <p className="text-sm">
            Allow {label} under the terms shown here? You can withdraw consent later.
          </p>
          <div className="flex gap-3 mt-2">
            <button type="button" className="secondary-button" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button type="button" className="primary-button" disabled={busy} onClick={grant}>
              Confirm consent
            </button>
          </div>
        </div>
      ) : (
        decision !== 'GRANTED' && (
          <button
            type="button"
            className="text-button"
            disabled={busy || !canGrant}
            onClick={(event) => {
              const section = event.currentTarget.closest('section');
              section
                ?.querySelectorAll('details.purpose-disclosure')
                .forEach((detail) => detail.setAttribute('open', ''));
              setConfirm(true);
            }}
          >
            I agree to {label}
          </button>
        )
      )}
      {decision !== 'GRANTED' && decision !== 'DENIED' && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => {
            setConfirm(false);
            onDecision('DENIED');
          }}
        >
          Decline {label}
        </button>
      )}
      {decision === 'GRANTED' && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => onDecision('WITHDRAWN')}
        >
          Revoke {label} consent
        </button>
      )}
    </div>
  );
}

async function consentRequest<T>(path: string, init?: RequestInit): Promise<T> {
  // Guest session expiry belongs to the admission flow, so this request keeps its
  // error in the meeting instead of redirecting a guest to account sign-in.
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
  if (!response.ok) {
    const value: unknown = await response.json().catch(() => null);
    const message =
      value &&
      typeof value === 'object' &&
      'error' in value &&
      value.error &&
      typeof value.error === 'object' &&
      'message' in value.error &&
      typeof value.error.message === 'string'
        ? value.error.message
        : 'Consent could not be synchronized.';
    throw new BusinessRequestError(message, response.status);
  }
  return response.json() as Promise<T>;
}

type ConsentProps = {
  meetingId: string;
  guest?: boolean;
  synchronizationKey?: string;
  onStatus?: (value: Status | null) => void;
  indicator?: HTMLDivElement | null;
};
export function TranscriptionConsent(props: ConsentProps) {
  return (
    <TranscriptionConsentSession
      key={`${props.guest ? 'guest' : 'registered'}:${props.meetingId}`}
      {...props}
    />
  );
}
function TranscriptionConsentSession({
  meetingId,
  guest = false,
  synchronizationKey = '',
  indicator,
  onStatus,
}: ConsentProps) {
  const base = `/api/business/${guest ? 'guest/' : ''}meetings/${encodeURIComponent(meetingId)}/transcription`;
  const [data, setData] = useState<Status | null>(null);
  const [busy, setBusy] = useState('');
  const [synced, setSynced] = useState(false);
  useEffect(() => {
    onStatus?.(synced ? data : null);
  }, [onStatus, synced, data]);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [failed, setFailed] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const revision = useRef(0);
  const pending = useRef<Choice | null>(null);
  const mutation = useRef(false);
  const request = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(
    (clearError = false) => {
      if (mutation.current) return;
      const epoch = ++revision.current;
      request.current?.abort();
      const abort = new AbortController();
      request.current = abort;
      return consentRequest<Status>(base, { signal: abort.signal })
        .then((current) => {
          if (epoch !== revision.current || abort.signal.aborted) return;
          setData(current);
          setSynced(true);
          if (clearError || !pending.current) {
            setError('');
            setFailed(false);
            setRetryable(false);
          }
        })
        .catch((cause: unknown) => {
          if (epoch !== revision.current || abort.signal.aborted) return;
          setSynced(false);
          setError(cause instanceof Error ? cause.message : 'Consent status unavailable. Retry.');
        });
    },
    [base],
  );

  useEffect(() => {
    const reconcile = () => {
      void refresh();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') reconcile();
    };
    const offline = () => {
      setSynced(false);
      setError('You are offline. Consent changes cannot be confirmed. Reconnect and retry.');
    };
    const interval = window.setInterval(reconcile, 2000);
    window.addEventListener('online', reconcile);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', reconcile);
    document.addEventListener('visibilitychange', visible);
    const broadcast =
      typeof BroadcastChannel === 'undefined'
        ? null
        : new BroadcastChannel(`vaartiva-transcription:${meetingId}`);
    channel.current = broadcast;
    if (broadcast) broadcast.onmessage = reconcile;
    return () => {
      request.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener('online', reconcile);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', reconcile);
      document.removeEventListener('visibilitychange', visible);
      broadcast?.close();
      channel.current = null;
    };
  }, [meetingId, refresh]);
  useEffect(() => {
    void refresh();
  }, [refresh, synchronizationKey]);

  async function save(choice: Choice) {
    if (mutation.current) return;
    mutation.current = true;
    const epoch = ++revision.current;
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    pending.current = choice;
    setBusy(choice.decision);
    setSynced(false);
    setError('');
    setConfirmation('');
    setFailed(false);
    setRetryable(false);
    try {
      const current = await consentRequest<Status>(`${base}/consent`, {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(choice),
      });
      if (epoch !== revision.current || abort.signal.aborted) return;
      setData(current);
      setSynced(true);
      pending.current = null;
      setConfirmation(
        `Server confirmed transcription consent: ${labels[current.myDecision].toLowerCase()}.`,
      );
      channel.current?.postMessage({ type: 'refresh' });
    } catch (cause) {
      if (epoch !== revision.current || abort.signal.aborted) return;
      setError(
        cause instanceof Error
          ? cause.message
          : 'Consent update failed. Your change is unconfirmed.',
      );
      setFailed(true);
      const conflict = cause instanceof BusinessRequestError && cause.status === 409;
      setRetryable(!conflict);
      if (conflict) pending.current = null;
    } finally {
      if (epoch === revision.current && !abort.signal.aborted) {
        mutation.current = false;
        setBusy('');
      }
    }
  }
  function decide(decision: Decision) {
    if (!data?.policy) return;
    void save({
      sessionId: data.sessionId,
      decision,
      policyVersion: data.policy.version,
      expectedRevision: data.consentRevision,
      requestId: crypto.randomUUID(),
    });
  }
  async function toggleRequest(requested?: boolean) {
    if (!data || mutation.current) return;
    mutation.current = true;
    const epoch = ++revision.current;
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    setBusy('request');
    setError('');
    setConfirmation('');
    try {
      const current = await consentRequest<Status>(base, {
        method: 'PUT',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: data.sessionId,
          expectedRevision: data.revision,
          requested: requested ?? !data.requested,
        }),
      });
      if (epoch !== revision.current || abort.signal.aborted) return;
      setData(current);
      setSynced(true);
      setConfirmation('Meeting transcription request saved.');
      channel.current?.postMessage({ type: 'refresh' });
    } catch (cause) {
      if (epoch !== revision.current || abort.signal.aborted) return;
      setSynced(false);
      setError(
        cause instanceof Error ? cause.message : 'Transcription request failed. Refresh and retry.',
      );
    } finally {
      if (epoch === revision.current && !abort.signal.aborted) {
        mutation.current = false;
        setBusy('');
      }
    }
  }
  return (
    <section
      className="settings-card transcription-consent mt-3"
      aria-label="Transcription consent"
      aria-busy={Boolean(busy)}
    >
      {indicator &&
        createPortal(
          <p role="status" className="room-capture">
            {!data || !synced
              ? 'Transcription status unverified'
              : data.state === 'ACTIVE'
                ? 'Transcription active'
                : data.state === 'BLOCKED'
                  ? 'Transcription blocked'
                  : data.state === 'AWAITING_ELIGIBILITY'
                    ? 'Transcription waiting'
                    : 'Transcription not requested'}
            <span className="consent-detail">
              {data && synced ? ' · Your consent: ' + labels[data.myDecision] : ''}
            </span>
          </p>,
          indicator,
        )}
      <h3 className="text-lg font-semibold">Transcription consent</h3>
      <details className="purpose-disclosure">
        <summary>What joining and declining mean</summary>
        <p className="mt-2 text-sm">
          Joining, microphone access and recording permission do not grant transcription consent.
          Declining lets you continue the call. Knowledge indexing, AI listening, summaries and
          agent memory need separate permission.
        </p>
      </details>
      {!data && !error && <p role="status">Loading authoritative consent…</p>}
      {data && (
        <>
          <div className="consent-summary">
            <p className="mt-2" role="status" aria-live="polite">
              {synced ? 'Your consent' : 'Last confirmed consent'}: {labels[data.myDecision]}.{' '}
              {busy
                ? 'Saving. Confirmation pending.'
                : !synced
                  ? 'Current state is unverified.'
                  : ''}
            </p>
            <p className="mt-2 text-sm" role="status">
              Meeting transcription:{' '}
              {data.state === 'ACTIVE'
                ? 'worker reports active'
                : data.state === 'BLOCKED'
                  ? 'blocked'
                  : data.state === 'AWAITING_ELIGIBILITY'
                    ? 'waiting for eligible tracks'
                    : 'not requested'}
              .
            </p>
          </div>
          {!data.providerAvailable && (
            <p className="mt-2 text-sm">
              An approved speech provider and verified media transport are unavailable.
              Transcription cannot start.
            </p>
          )}
          <details className="purpose-disclosure">
            <summary>Eligibility, provider, retention and withdrawal</summary>
            {!!data.unavailableReasons?.length && (
              <p className="mt-2 text-sm">
                {data.unavailableReasons.map((reason) => workspaceAiReasonText[reason]).join(' ')}
              </p>
            )}
            {data.policy ? (
              <p className="mt-2 whitespace-pre-wrap text-sm">
                {data.policy.notice} Approved processor: {data.policy.providerId ?? 'none'}. Maximum
                transcript lifetime:{' '}
                {data.policy.maxAgeSeconds === null
                  ? 'not approved'
                  : `${data.policy.maxAgeSeconds} seconds`}
                .{' '}
                {data.policy.selective
                  ? 'Only consenting eligible microphone tracks may be processed.'
                  : 'All required contributors must consent before processing.'}
              </p>
            ) : (
              <p className="mt-2 text-sm">
                An approved transcription notice, provider and retention policy are required.
              </p>
            )}
            <p className="mt-2 text-sm">
              You can revoke at any time. Worker authorizations expire within one second; audio
              already sent to a processor cannot be recalled. Previously finalized text follows its
              approved retention and separate deletion controls.
            </p>
          </details>
          {data.policy && (
            <ConsentChoiceButtons
              decision={data.myDecision}
              label="transcription"
              busy={Boolean(busy) || failed}
              canGrant={synced && data.policy.allowed}
              onDecision={decide}
            />
          )}
          {data.canManage && (
            <button
              type="button"
              className="text-button mt-3"
              disabled={Boolean(busy) || !synced || (!data.requested && !data.policy?.allowed)}
              onClick={() => void toggleRequest()}
            >
              {data.requested ? 'Stop transcription request' : 'Request transcription'}
            </button>
          )}
          {data.canManage &&
            data.requested &&
            data.providerAvailable &&
            data.activeStreams === 0 && (
              <button
                type="button"
                className="text-button mt-3"
                disabled={Boolean(busy) || !synced}
                onClick={() => void toggleRequest(true)}
              >
                Retry transcription start
              </button>
            )}
        </>
      )}
      {confirmation && (
        <p className="form-success mt-2" role="status">
          {confirmation}
        </p>
      )}
      {error && (
        <p className="form-error mt-2" role="alert">
          {failed ? 'Consent change is unconfirmed. ' : ''}
          {error}
        </p>
      )}
      {(error || !synced) && (
        <button
          type="button"
          className="text-button mt-2"
          disabled={Boolean(busy)}
          onClick={() => {
            const retry = pending.current;
            if (failed && retry) void save(retry);
            else {
              setFailed(false);
              void refresh(true);
            }
          }}
        >
          {failed && retryable ? 'Retry consent change' : 'Refresh consent'}
        </button>
      )}
    </section>
  );
}
