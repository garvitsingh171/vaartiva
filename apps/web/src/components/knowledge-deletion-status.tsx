'use client';
import { SurfaceDialog } from './surface-dialog';
import { Icon } from './icon';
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
        {!data
          ? error
            ? 'Cleanup status unverified.'
            : 'Checking cleanup status…'
          : data.status === 'COMPLETED'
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
              setError('');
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="secondary-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="trash" />
        Deletion requests
      </button>
      {open && (
        <SurfaceDialog variant="drawer" label="Deletion requests" onDismiss={() => setOpen(false)}>
          <h2>Deletion requests</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Review cleanup progress for resources you can currently manage.
          </p>
          <DeletionList base={base} />
        </SurfaceDialog>
      )}
    </>
  );
}
function DeletionList({ base }: { base: string }) {
  const [operations, setOperations] = useState<KnowledgeDeletionStatus[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [request, setRequest] = useState({ offset: 0 });
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  function load(offset: number) {
    setError(false);
    setBusy(true);
    setRequest({ offset });
  }
  useEffect(() => {
    const control = new AbortController();
    businessRequest<{ operations: KnowledgeDeletionStatus[]; nextOffset: number | null }>(
      `${base}/deletions?offset=${request.offset}`,
      { signal: control.signal },
    )
      .then((page) => {
        if (control.signal.aborted) return;
        setOperations((old) => (request.offset ? [...old, ...page.operations] : page.operations));
        setNext(page.nextOffset);
      })
      .catch(() => {
        if (!control.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!control.signal.aborted) setBusy(false);
      });
    return () => control.abort();
  }, [base, request]);
  return (
    <>
      {!busy && !error && !operations.length && (
        <div className="empty-copy" role="status">
          <Icon name="trash" />
          <strong>No deletion requests to show</strong>
          <p>When you delete a document or memory, check its cleanup status here.</p>
        </div>
      )}
      <ul>
        {operations.map((op) => (
          <li key={op.id} className="file-row">
            <button
              className="text-button"
              aria-expanded={selected === op.id}
              onClick={() => setSelected(selected === op.id ? null : op.id)}
            >
              <Icon name={op.resourceType === 'DOCUMENT' ? 'file' : 'ai'} />
              {op.resourceType === 'DOCUMENT' ? 'Document' : 'Memory'} ·{' '}
              {op.status.toLowerCase().replaceAll('_', ' ')}
              <Icon name="down" />
            </button>
            {op.requestedAt && (
              <p className="text-sm text-muted-foreground">
                {new Date(op.requestedAt).toLocaleString()}
              </p>
            )}
            {selected === op.id && <KnowledgeDeletionProgress base={base} operationId={op.id} />}
          </li>
        ))}
      </ul>
      {busy ? (
        <p className="mt-4" role="status">
          Checking deletion requests…
        </p>
      ) : error ? (
        <div className="form-error" role="alert">
          Deletion history unavailable.{' '}
          <button className="text-button" onClick={() => load(request.offset)}>
            Retry
          </button>
        </div>
      ) : (
        next !== null && (
          <button className="text-button" onClick={() => load(next)}>
            Load more requests
          </button>
        )
      )}
    </>
  );
}
