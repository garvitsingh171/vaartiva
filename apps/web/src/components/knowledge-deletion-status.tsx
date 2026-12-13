'use client';
import { useEffect, useState } from 'react';
import type { KnowledgeDeletionStatus } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
export function KnowledgeDeletionProgress({
  base,
  operationId,
}: {
  base: string;
  operationId: string;
}) {
  const [data, setData] = useState<KnowledgeDeletionStatus | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    const load = () =>
      businessRequest<KnowledgeDeletionStatus>(`${base}/deletions/${operationId}`, {
        signal: abort.signal,
      })
        .then((d) => {
          if (!abort.signal.aborted) {
            setData(d);
            setError('');
          }
        })
        .catch(() => {
          if (!abort.signal.aborted) setError('Cleanup status unavailable. Refresh to retry.');
        });
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [base, operationId]);
  return (
    <div className="mt-3" aria-label="Deletion progress">
      <p role="status">
        {data?.status === 'COMPLETED'
          ? 'Online cleanup verified.'
          : data?.status === 'RETENTION_RESTRICTED'
            ? 'Access removed. A retention hold restricts physical cleanup.'
            : data?.status === 'FAILED'
              ? 'Access removed. Cleanup failed and needs a retry.'
              : data?.status === 'PROCESSING'
                ? 'Access removed. Cleanup is in progress.'
                : 'Access removed. Cleanup is pending.'}
      </p>
      <p className="mt-1 text-sm">
        Previously downloaded copies, unexpired download links and backup or provider retention have
        separate limits.
      </p>
      {error && <p role="alert">{error}</p>}
      {data?.status === 'FAILED' && (
        <button
          className="text-button mt-2"
          onClick={async () => {
            try {
              setData(
                await businessRequest<KnowledgeDeletionStatus>(
                  `${base}/deletions/${operationId}/retry`,
                  { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
                ),
              );
            } catch {
              setError('Could not retry cleanup.');
            }
          }}
        >
          Retry cleanup
        </button>
      )}
      <button
        className="text-button mt-2 ml-3"
        onClick={async () => {
          try {
            setData(
              await businessRequest<KnowledgeDeletionStatus>(`${base}/deletions/${operationId}`),
            );
            setError('');
          } catch {
            setError('Cleanup status unavailable.');
          }
        }}
      >
        Refresh cleanup status
      </button>
    </div>
  );
}

export function KnowledgeDeletionHistory({ base }: { base: string }) {
  const [operations, setOperations] = useState<KnowledgeDeletionStatus[]>([]),
    [next, setNext] = useState<number | null>(0),
    [selected, setSelected] = useState<string | null>(null),
    [error, setError] = useState('');
  return (
    <details className="mt-5">
      <summary className="cursor-pointer font-semibold">Deletion requests</summary>
      <p className="mt-2 text-sm">
        Review cleanup progress for resources you can currently manage.
      </p>
      {error && <p role="alert">{error}</p>}
      <ul>
        {operations.map((op) => (
          <li key={op.id} className="mt-2">
            <button className="text-button" onClick={() => setSelected(op.id)}>
              {op.resourceType === 'DOCUMENT' ? 'Document' : 'Memory'} ·{' '}
              {op.status.toLowerCase().replaceAll('_', ' ')}
              {op.requestedAt ? ` · ${new Date(op.requestedAt).toLocaleString()}` : ''}
            </button>
          </li>
        ))}
      </ul>
      {next !== null && (
        <button
          className="text-button mt-3"
          onClick={async () => {
            try {
              const p = await businessRequest<{
                operations: KnowledgeDeletionStatus[];
                nextOffset: number | null;
              }>(`${base}/deletions?offset=${next}`);
              setOperations((old) => [...old, ...p.operations]);
              setNext(p.nextOffset);
            } catch {
              setError('Deletion history unavailable. Retry.');
            }
          }}
        >
          Load deletion requests
        </button>
      )}
      {selected && <KnowledgeDeletionProgress key={selected} base={base} operationId={selected} />}
    </details>
  );
}
