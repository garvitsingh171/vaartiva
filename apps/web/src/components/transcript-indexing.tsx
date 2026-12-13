'use client';
import { TranscriptView } from './transcript-view';
import { useEffect, useState } from 'react';
import type { TranscriptIndexingStatus } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
export function TranscriptIndexingControls({
  workspaceId,
  meetingId,
  occurrenceId,
  transcriptTarget,
}: {
  workspaceId: string;
  meetingId: string;
  occurrenceId?: string;
  transcriptTarget?: { sessionId: string; segmentId: string; revision: number };
}) {
  const base = `/api/business/workspaces/${workspaceId}/knowledge/meetings/${meetingId}`;
  const [data, setData] = useState<TranscriptIndexingStatus | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [confirmDisable, setConfirmDisable] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<TranscriptIndexingStatus>(`${base}/indexing`, { signal: abort.signal })
      .then((d) => {
        if (!abort.signal.aborted) setData(d);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Indexing status unavailable. Retry.');
      });
    return () => abort.abort();
  }, [base]);
  async function command(path: string, method: string, body: unknown) {
    setBusy(true);
    setError('');
    try {
      await businessRequest(`${base}/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setData(await businessRequest<TranscriptIndexingStatus>(`${base}/indexing`));
      setConfirmDisable(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update indexing.');
    } finally {
      setBusy(false);
    }
  }
  const matches = data && (occurrenceId ? data.occurrenceId === occurrenceId : !data.occurrenceId);
  return (
    <section className="settings-card mt-5" aria-label="Transcript indexing controls">
      <h2 className="text-xl font-semibold">Transcript knowledge</h2>
      <p className="mt-2 text-sm">
        Recording, transcription, knowledge indexing and agent memory require separate permission.
        Joining this meeting grants none of them.
      </p>
      {error && (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Loading indexing status…</p>}
      {data && (
        <>
          <p className="mt-3" role="status">
            Indexing permission:{' '}
            {matches
              ? data.state.toLowerCase().replaceAll('_', ' ')
              : 'unavailable for this occurrence'}
          </p>
          {!data.producerAvailable && (
            <p className="mt-2 text-sm">
              Live transcript ingestion is not available yet. No transcript is being indexed. Any
              saved request remains blocked.
            </p>
          )}
          {data.policy ? (
            <p className="mt-3 whitespace-pre-wrap text-sm">
              {data.policy.notice} Maximum transcript lifetime:{' '}
              {data.policy.maxAgeSeconds === null
                ? 'not approved'
                : `${data.policy.maxAgeSeconds} seconds`}
              .
            </p>
          ) : (
            <p className="mt-3 text-sm">
              An approved indexing policy and retention limit are required.
            </p>
          )}
          <p className="mt-2 text-sm">
            Destination: this meeting. External transcript processing is disabled.
          </p>
          {matches && data.canManage && data.sessionId && (
            <button
              className="text-button mt-3"
              disabled={busy || (!data.requested && !data.policy?.indexingAllowed)}
              onClick={() =>
                data.requested
                  ? setConfirmDisable(true)
                  : void command('indexing', 'PUT', {
                      sessionId: data.sessionId,
                      expectedRevision: data.revision,
                      requested: !data.requested,
                    })
              }
            >
              {data.requested ? 'Disable indexing request' : 'Request transcript indexing'}
            </button>
          )}
          {matches && confirmDisable && data.canManage && data.sessionId && (
            <div className="mt-3">
              <p className="text-sm">
                Disabling removes access to this session’s indexed transcript and queues cleanup.
                Enabling again does not restore those segments.
              </p>
              <button
                className="text-button mt-2"
                disabled={busy}
                onClick={() =>
                  void command('indexing', 'PUT', {
                    sessionId: data.sessionId,
                    expectedRevision: data.revision,
                    requested: false,
                  })
                }
              >
                Confirm disable indexing
              </button>
              <button
                className="text-button ml-4"
                disabled={busy}
                onClick={() => setConfirmDisable(false)}
              >
                Keep indexing request
              </button>
            </div>
          )}
          {matches && data.sessionId && data.state !== 'STOPPED' && (
            <div className="mt-4">
              <h3 className="font-semibold">Your choices for this session</h3>
              {['LIVE_TRANSCRIPTION', 'TRANSCRIPT_INDEXING'].map((purpose) => (
                <div key={purpose} className="mt-3">
                  <p className="text-sm">
                    {purpose === 'LIVE_TRANSCRIPTION' ? 'Transcription' : 'Knowledge indexing'}:{' '}
                    {data.myDecisions
                      .find(
                        (r) => r.purpose === purpose && r.policyVersion === data.policy?.version,
                      )
                      ?.decision.toLowerCase() ?? 'no current consent'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4">
                    {data.policy?.indexingAllowed && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void command('consent', 'POST', {
                            sessionId: data.sessionId,
                            purpose,
                            decision: 'GRANTED',
                            policyVersion: data.policy!.version,
                            requestId: crypto.randomUUID(),
                          })
                        }
                      >
                        I agree to {purpose === 'LIVE_TRANSCRIPTION' ? 'transcription' : 'indexing'}
                      </button>
                    )}
                    <button
                      className="text-button"
                      disabled={busy || (!data.policy && !data.myDecisions.length)}
                      onClick={() =>
                        void command('consent', 'POST', {
                          sessionId: data.sessionId,
                          purpose,
                          decision: 'WITHDRAWN',
                          policyVersion: data.policy?.version ?? data.myDecisions[0]?.policyVersion,
                          requestId: crypto.randomUUID(),
                        })
                      }
                    >
                      Withdraw {purpose === 'LIVE_TRANSCRIPTION' ? 'transcription' : 'indexing'}{' '}
                      consent
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <TranscriptView
        key={
          transcriptTarget
            ? `${transcriptTarget.sessionId}:${transcriptTarget.segmentId}:${transcriptTarget.revision}`
            : (data?.sessionId ?? 'no-session')
        }
        target={transcriptTarget}
        workspaceId={workspaceId}
        meetingId={meetingId}
        occurrenceId={occurrenceId}
        sessionId={data?.sessionId ?? null}
      />
      <p className="mt-3 text-sm">
        This control governs finalized text indexing. It does not start or confirm live speech
        capture.
      </p>
      <button
        className="text-button mt-4"
        disabled={busy}
        onClick={async () => {
          setError('');
          try {
            setData(await businessRequest<TranscriptIndexingStatus>(`${base}/indexing`));
          } catch {
            setData(null);
            setError('Indexing status unavailable. Retry.');
          }
        }}
      >
        Refresh indexing status
      </button>
    </section>
  );
}
