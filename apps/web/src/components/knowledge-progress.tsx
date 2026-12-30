import { useState, useEffect } from 'react';
import type { KnowledgeVersionView } from '@vaartiva/contracts/knowledge';
import { displayLabel, fileSize } from '../lib/presentation';
import { Icon } from './icon';

export function processingLabel(v: KnowledgeVersionView) {
  const run = v.processing;
  if (v.status === 'REJECTED')
    return run?.failureCode === 'MALWARE' ? 'Security check rejected' : 'Document rejected';
  if (v.status !== 'QUARANTINED') return displayLabel(v.status);
  if (run?.status === 'PROCESSING') return 'Scanning and extracting content';
  if (run?.status === 'QUEUED' && run.attempts > 0) return 'Retry scheduled';
  return 'Security check pending';
}
export function VersionProgress({ version: v }: { version: KnowledgeVersionView }) {
  const ready = v.status === 'READY' && v.scanStatus === 'CLEAN' && !!v.publishedRunId;
  const pending = v.status === 'QUARANTINED';
  const queued = pending && v.processing?.status === 'QUEUED';
  const [delayed, setDelayed] = useState('');
  useEffect(() => {
    if (!queued) return;
    const timer = setTimeout(
      () => setDelayed(v.id),
      Math.max(0, Date.parse(v.createdAt) + 300000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [v.id, v.createdAt, queued]);
  const longWait = queued && delayed === v.id;
  const stages = [
    { label: 'Uploaded', done: !['UPLOAD_PENDING', 'EXPIRED'].includes(v.status) },
    { label: 'Security check', done: v.scanStatus === 'CLEAN' },
    { label: 'Content extraction', done: ready },
    { label: 'Knowledge indexing', done: ready },
    { label: 'Ready', done: ready },
  ];
  const active = stages.findIndex((s) => !s.done);
  return (
    <section aria-label="Document processing" className="version-progress">
      <h4 role="status">{processingLabel(v)}</h4>
      <ol>
        {stages.map((stage, index) => (
          <li
            key={stage.label}
            data-done={stage.done}
            aria-current={index === active && pending ? 'step' : undefined}
          >
            <Icon name={stage.done ? 'check' : index === 1 ? 'shield' : 'clock'} />
            {stage.label}
            <span className="sr-only">{stage.done ? ' complete' : ' unconfirmed'}</span>
          </li>
        ))}
      </ol>
      {pending && (
        <p>
          Preview and download are restricted until validation finishes.{' '}
          {longWait
            ? 'This is taking longer than usual. Check the ingestion worker.'
            : queued
              ? 'The file is waiting in the processing queue.'
              : 'You can leave this page while processing continues.'}
        </p>
      )}
      {v.status === 'FAILED' && (
        <p>
          Processing stopped. A destination manager can retry after checking the processing service.
        </p>
      )}
      {v.status === 'REJECTED' && (
        <p>
          {v.processing?.failureCode === 'MALWARE'
            ? 'The scanner flagged this file. Contact your administrator.'
            : 'This version could not be accepted. Check the format, encryption and readable text before uploading a replacement.'}
        </p>
      )}
      {ready && (
        <p>
          Text is available for authorized preview. AI retrieval depends on workspace permissions
          and indexing policy.
        </p>
      )}
    </section>
  );
}
export function VersionHistory({
  versions,
  selected,
  active,
  disabled,
  select,
}: {
  versions: KnowledgeVersionView[];
  selected: string;
  active: string | null;
  disabled: boolean;
  select: (id: string) => void;
}) {
  return (
    <section aria-label="Version history" className="version-history">
      <h4>Version history</h4>
      {versions.map((v, i) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={v.id === selected}
          disabled={disabled}
          onClick={() => select(v.id)}
        >
          <Icon name={v.id === selected ? 'check' : 'file'} />
          <span>
            <strong>
              Version {v.number}
              {v.id === active ? ' · Current' : ''}
              {i === 0 && v.id !== active ? ' · Latest upload' : ''}
            </strong>
            <small>
              {new Date(v.createdAt).toLocaleString()} · {fileSize(v.sizeBytes)}
              {v.uploadedByYou ? ' · Uploaded by you' : ''}
            </small>
          </span>
          <span>{processingLabel(v)}</span>
        </button>
      ))}
    </section>
  );
}
