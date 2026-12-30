'use client';
import { fileSize } from '../lib/presentation';
import { useState, useEffect, useRef } from 'react';
import type { FilePage } from '@vaartiva/contracts/files';
import { knowledgeMediaTypes, type KnowledgeDocumentDetail } from '@vaartiva/contracts/knowledge';
import { businessRequest } from '../lib/account-api';
import { SurfaceDialog } from './surface-dialog';

export function KnowledgeFileVersion({
  base,
  document,
  meetingId,
  onAccepted,
}: {
  base: string;
  document: KnowledgeDocumentDetail;
  meetingId?: string | null;
  onAccepted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<FilePage | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, retry] = useState(0);
  const [fileId, setFileId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const request = useRef<{ id: string; fileId: string } | null>(null);
  const [source, setSource] = useState<'workspace' | 'meeting'>('workspace');
  const scope = source === 'meeting' ? meetingId : null;
  function loadFiles(nextOffset: number) {
    setPage(null);
    setError('');
    setFileId('');
    setOffset(nextOffset);
    retry((n) => n + 1);
  }
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ offset: String(offset) });
    if (scope) query.set('meetingId', scope);
    void businessRequest<FilePage>(base.replace(/\/knowledge$/, '') + '/files?' + query, {
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setPage(value);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Files are unavailable.');
      });
    return () => controller.abort();
  }, [base, open, offset, revision, scope]);
  const choices =
    page?.files.filter(
      (f) =>
        f.status === 'READY' &&
        !f.occurrenceId &&
        (f.meetingId ?? null) === (scope ?? null) &&
        knowledgeMediaTypes.includes(f.contentType) &&
        f.sizeBytes > 0 &&
        f.sizeBytes <= 20971520,
    ) ?? [];
  async function submit() {
    if (saving || !document.permissions.canWrite || !choices.some((f) => f.id === fileId)) return;
    if (request.current?.fileId !== fileId) request.current = { id: crypto.randomUUID(), fileId };
    setSaving(true);
    setError('');
    try {
      await businessRequest(
        base + '/documents/' + encodeURIComponent(document.id) + '/versions/from-file',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileId,
            requestId: request.current.id,
            ...(scope ? { meetingId: scope } : {}),
          }),
        },
      );
      request.current = null;
      setNotice('Version submitted. Check the version status for scan and processing results.');
      setPage(null);
      setOpen(false);
      onAccepted();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not submit this version. Try again.',
      );
    } finally {
      setSaving(false);
    }
  }
  if (!document.permissions.canWrite) return null;
  return (
    <>
      <button
        type="button"
        className="secondary-button mt-4"
        aria-haspopup="dialog"
        onClick={() => {
          setNotice('');
          loadFiles(0);
          setOpen(true);
        }}
      >
        Use an existing file
      </button>
      {notice && <p role="status">{notice}</p>}
      {open && (
        <SurfaceDialog label="Use an existing file" busy={saving} onDismiss={() => setOpen(false)}>
          <h2>Use an existing file</h2>
          <div className="form-stack">
            <p>
              This copies the file into “{document.title}” as a new version. The copy follows the
              document’s {document.visibility.toLowerCase()} access and retention rules. Anyone with
              access to this document may see the copy once it passes quarantine and processing.
            </p>
            {meetingId && (
              <label>
                File location
                <select
                  disabled={saving}
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value === 'meeting' ? 'meeting' : 'workspace');
                    loadFiles(0);
                  }}
                >
                  <option value="workspace">Workspace</option>
                  <option value="meeting">This meeting</option>
                </select>
              </label>
            )}
            {!page && !error && <p role="status">Checking files…</p>}
            {page &&
              (choices.length ? (
                <label>
                  File to copy
                  <select
                    disabled={saving}
                    value={fileId}
                    onChange={(e) => setFileId(e.target.value)}
                  >
                    <option value="">Choose a file</option>
                    {choices.map((file) => (
                      <option key={file.id} value={file.id}>
                        {file.displayName} · {fileSize(file.sizeBytes)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p role="status">
                  No eligible files here. Only ready files of supported types up to 20 MiB can be
                  copied.
                </p>
              ))}
            {!!offset && (
              <button
                type="button"
                disabled={saving}
                className="text-button"
                onClick={() => loadFiles(0)}
              >
                First files
              </button>
            )}
            {page?.nextOffset != null && (
              <button
                type="button"
                disabled={saving}
                className="text-button"
                onClick={() => loadFiles(page.nextOffset!)}
              >
                More files
              </button>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {error && (
              <button
                type="button"
                className="text-button"
                disabled={saving}
                onClick={() => loadFiles(offset)}
              >
                Reload files
              </button>
            )}
            <button
              type="button"
              className="primary-button"
              disabled={saving || !fileId || !page}
              onClick={() => void submit()}
            >
              {saving ? 'Submitting…' : 'Copy as new version'}
            </button>
          </div>
        </SurfaceDialog>
      )}
    </>
  );
}
