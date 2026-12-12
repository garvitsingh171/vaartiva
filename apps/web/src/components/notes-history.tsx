'use client';
import { useEffect, useRef, useState } from 'react';
import { businessRequest } from '../lib/account-api';
import type { MeetingNotesAccess } from '../lib/meeting-api';

type Version = {
  id: string;
  number: number;
  createdAt: string;
  label: string | null;
  reason: string;
  creatorName: string | null;
  sizeBytes: number;
};
type History = { versions: Version[]; generation: number; nextBefore: number | null };
export function NotesHistory({
  meetingId,
  occurrenceId,
  access,
  onRestored,
}: {
  meetingId: string;
  occurrenceId?: string;
  access: MeetingNotesAccess;
  onRestored: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [history, setHistory] = useState<History | null>(null);
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState('');
  const pending = useRef(false);
  const restoreRequest = useRef<{ version: string; id: string; generation: number } | null>(null);
  const path = `/api/business/meetings/${encodeURIComponent(meetingId)}/notes/versions`;
  const query = occurrenceId ? `?occurrenceId=${encodeURIComponent(occurrenceId)}` : '';
  useEffect(() => {
    if (!open) return;
    let active = true;
    businessRequest<History>(`${path}${query}`)
      .then((result) => {
        if (active) setHistory(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'History unavailable.');
      });
    return () => {
      active = false;
    };
  }, [open, path, query, access.generation, refresh]);
  useEffect(() => {
    if (!open) return;
    const reconcile = () => setRefresh((value) => value + 1);
    window.addEventListener('vaartiva:meeting-reconcile', reconcile);
    return () => window.removeEventListener('vaartiva:meeting-reconcile', reconcile);
  }, [open]);
  async function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'History operation failed.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function restore() {
    if (
      !preview ||
      !history ||
      !window.confirm(
        'Replace the current shared notes with this historical version? A pre-restore checkpoint will be preserved. Pending edits in other clients will not be merged.',
      )
    )
      return;
    await run(async () => {
      const request =
        restoreRequest.current?.version === preview.id
          ? restoreRequest.current
          : { version: preview.id, id: crypto.randomUUID(), generation: history.generation };
      restoreRequest.current = request;
      await businessRequest(`${path}/${preview.id}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          occurrenceId,
          expectedGeneration: request.generation,
          requestId: request.id,
        }),
      });
      restoreRequest.current = null;
      setPreview(null);
      onRestored();
      setHistory(await businessRequest<History>(`${path}${query}`));
    });
  }
  return (
    <div className="notes-history mt-4">
      <button
        type="button"
        className="text-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Version history
      </button>
      {open && (
        <section aria-label="Notes version history" className="mt-3">
          <p className="text-sm">
            Checkpoints contain durably saved notes. History is limited to 50 checkpoints; a
            workspace administrator can review retention when it is full.
          </p>
          {access.capabilities.createVersion && (
            <form
              className="form-stack mt-3"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  await businessRequest(path, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ occurrenceId, label: label || null }),
                  });
                  setLabel('');
                  setHistory(await businessRequest<History>(`${path}${query}`));
                });
              }}
            >
              <label>
                Checkpoint label (optional)
                <input
                  value={label}
                  maxLength={120}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </label>
              <button className="text-button" disabled={busy}>
                Save checkpoint
              </button>
            </form>
          )}
          {!history && !error && <p role="status">Loading versions…</p>}
          {history && !history.versions.length && <p>No checkpoints yet.</p>}
          <ol>
            {history?.versions.map((version) => (
              <li key={version.id} className="mt-2">
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setPreview(
                        await businessRequest<{ id: string; text: string }>(
                          `${path}/${version.id}${query}`,
                        ),
                      );
                    })
                  }
                >
                  Version {version.number} · {version.label ?? version.reason} ·{' '}
                  <time dateTime={version.createdAt}>
                    {new Date(version.createdAt).toLocaleString()}
                  </time>
                  {version.creatorName
                    ? ` · ${version.creatorName}`
                    : version.reason === 'AUTOMATIC'
                      ? ' · Automatic checkpoint'
                      : ''}
                </button>
              </li>
            ))}
          </ol>
          {history?.nextBefore && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const page = await businessRequest<History>(
                    `${path}${query}${query ? '&' : '?'}before=${history.nextBefore}`,
                  );
                  setHistory({ ...page, versions: [...history.versions, ...page.versions] });
                })
              }
            >
              Load older versions
            </button>
          )}
          {preview && (
            <section aria-label="Read-only historical notes preview" className="mt-3">
              <h3>Historical notes preview</h3>
              <pre className="whitespace-pre-wrap break-words">{preview.text}</pre>
              {access.capabilities.restore && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => void restore()}
                >
                  Restore this version
                </button>
              )}
            </section>
          )}
          {busy && <p role="status">Saving notes history…</p>}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
