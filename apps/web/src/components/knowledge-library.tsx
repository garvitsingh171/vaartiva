'use client';
import { SurfaceDialog, ActionDialog } from './surface-dialog';
import { KnowledgeFileVersion } from './knowledge-file-version';
import { Icon } from './icon';
import { useEffect, useRef, useState } from 'react';
import type {
  KnowledgeDocumentDetail,
  KnowledgeLibraryPage,
  KnowledgeScopeView,
  KnowledgeVersionView,
  SourceBlock,
} from '@vaartiva/contracts/knowledge';
import { knowledgeMediaTypes } from '@vaartiva/contracts/knowledge';
import { listMeetingPage, type Meeting } from '../lib/meeting-api';
import { businessRequest } from '../lib/account-api';
import { AgentMemoryManager } from './agent-memory';
import { KnowledgeDeletionProgress, KnowledgeDeletionHistory } from './knowledge-deletion-status';
import { MeetingKnowledgeSearch } from './meeting-knowledge-search';
import { KnowledgeDiscovery } from './knowledge-discovery';

const json = (body: unknown) => ({
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const message = (error: unknown) => (error instanceof Error ? error.message : 'Please try again.');
const displayKnowledgeStatus = (value: string) => value.toLowerCase().replaceAll('_', ' ');

const defaultFilters = { query: '', category: 'ALL', state: '' };
const views = [
  ['library', 'folder', 'Library'],
  ['search', 'search', 'Search and publications'],
  ['meetings', 'calendar', 'Across meetings'],
  ['memory', 'ai', 'Agent memory'],
] as const;
export function KnowledgeLibrary({
  workspaceId,
  canManageWorkspace = false,
}: {
  workspaceId: string;
  canManageWorkspace?: boolean;
}) {
  const base = `/api/business/workspaces/${workspaceId}/knowledge`;
  const [page, setPage] = useState<KnowledgeLibraryPage | null>(null),
    [error, setError] = useState('');
  const [scopes, setScopes] = useState<KnowledgeScopeView[]>([]),
    [scopeOffset, setScopeOffset] = useState<number | null>(0);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [addedDestination, setAddedDestination] = useState(false);
  const [uploaded, setUploaded] = useState(false);
  const [scopeError, setScopeError] = useState('');
  const [scopeBusy, setScopeBusy] = useState(true);
  const [filters, setFilters] = useState(defaultFilters);
  const [applied, setApplied] = useState(defaultFilters);
  const { query, category, state } = filters;
  const writable = scopes.some((scope) => scope.permissions.canWrite);
  const filtered = applied.query || applied.category !== 'ALL' || applied.state;
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const [view, setView] = useState<'library' | 'search' | 'meetings' | 'memory'>('library');
  const [offset, setOffset] = useState(0);
  const controller = useRef<AbortController | null>(null);
  async function load(offset = 0, values = applied) {
    const { query, category, state } = values;
    setApplied(values);
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    setPage(null);
    try {
      const params = new URLSearchParams({
        query,
        category,
        offset: String(offset),
        ...(state ? { status: state } : {}),
      });
      const next = await businessRequest<KnowledgeLibraryPage>(`${base}/library?${params}`, {
        signal: abort.signal,
      });
      if (!abort.signal.aborted) {
        setPage(next);
        setOffset(offset);
      }
    } catch (e) {
      if (!abort.signal.aborted) setError(message(e));
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  // Initial load is independent of draft filters; submit/refresh applies them.
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<KnowledgeLibraryPage>(`${base}/library`, { signal: abort.signal })
      .then((page) => {
        if (!abort.signal.aborted && !controller.current) setPage(page);
      })
      .catch((e) => {
        if (!abort.signal.aborted && !controller.current) setError(message(e));
      });
    businessRequest<{ scopes: KnowledgeScopeView[]; nextOffset: number | null }>(`${base}/scopes`, {
      signal: abort.signal,
    })
      .then((p) => {
        if (!abort.signal.aborted) {
          setScopes(p.scopes);
          setScopeOffset(p.nextOffset);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setScopeError(message(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setScopeBusy(false);
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base]);
  return (
    <section className="library" aria-labelledby="knowledge-library-heading">
      <header className="collection-head">
        <div>
          <h1 id="knowledge-library-heading">Knowledge</h1>
          <p>Find documents and meeting insights you have access to.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="primary-button"
            aria-haspopup="dialog"
            onClick={() => {
              setAddedDestination(false);
              setUploaded(false);
              setUploadOpen(true);
            }}
          >
            <Icon name="upload" />
            Upload document
          </button>
          <KnowledgeDeletionHistory base={base} />
        </div>
      </header>
      <div className="view-options" role="group" aria-label="Knowledge views">
        {views.map(([key, icon, label]) => (
          <button
            key={key}
            className="text-button"
            aria-pressed={view === key}
            onClick={() => setView(key)}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>
      <h2 className="sr-only">{views.find(([key]) => key === view)?.[2]}</h2>
      {view === 'memory' ? (
        <AgentMemoryManager base={base} scopes={scopes} />
      ) : view === 'meetings' ? (
        <MeetingKnowledgeSearch workspaceId={workspaceId} />
      ) : view === 'search' ? (
        <KnowledgeDiscovery workspaceId={workspaceId} />
      ) : (
        <>
          <form
            className="knowledge-filter"
            role="search"
            aria-label="Library"
            onSubmit={(e) => {
              e.preventDefault();
              setSelected(null);
              void load(0, filters);
            }}
          >
            <label className="search-field">
              <span className="sr-only">Filter document titles</span>
              <Icon name="search" />{' '}
              <input
                type="search"
                placeholder="Search by title"
                value={query}
                maxLength={200}
                onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              />
            </label>
            <label>
              <span className="sr-only">Category</span>
              <select
                value={category}
                onChange={(e) => setFilters({ ...filters, category: e.target.value })}
              >
                <option value="ALL">All categories</option>
                <option value="PERSONAL">My private knowledge</option>
                <option value="SHARED">Shared with me</option>
                <option value="ORGANIZATION">Workspace knowledge</option>
                <option value="MEETING">Meeting knowledge</option>
                <option value="PUBLISHED">Published copies</option>
              </select>
            </label>
            <label>
              <span className="sr-only">Latest upload status</span>
              <select
                value={state}
                onChange={(e) => setFilters({ ...filters, state: e.target.value })}
              >
                <option value="">All statuses</option>
                {['UPLOAD_PENDING', 'QUARANTINED', 'READY', 'FAILED', 'REJECTED', 'EXPIRED'].map(
                  (s) => (
                    <option key={s} value={s}>
                      {displayKnowledgeStatus(s)}
                    </option>
                  ),
                )}
              </select>
            </label>
            <button className="secondary-button" disabled={busy}>
              <Icon name="filter" />
              Apply filters
            </button>
          </form>
          <div className="library-meta">
            <span role="status">{page ? page.documents.length + ' shown' : ''}</span>
            {(filtered || query || category !== 'ALL' || state) && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setFilters(defaultFilters);
                  setSelected(null);
                  void load(0, defaultFilters);
                }}
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void load(offset)}
            >
              <Icon name="refresh" />
              {error ? 'Retry' : 'Refresh'}
            </button>
          </div>
          {error && (
            <p role="alert" className="form-error">
              Could not load documents. {error}
            </p>
          )}
          {(busy || (!page && !error)) && (
            <p role="status" className="mt-4">
              Loading knowledge…
            </p>
          )}
          {page && (
            <>
              {page.documents.length === 0 && (
                <div className="empty-copy" role="status">
                  <Icon name="knowledge" />
                  <strong>
                    {applied.query
                      ? 'No matching titles'
                      : filtered
                        ? 'No documents match these filters'
                        : writable
                          ? 'Start your library'
                          : 'No documents available to you'}
                  </strong>
                  <p>
                    {filtered
                      ? 'Try another title or clear your filters.'
                      : writable
                        ? 'Upload your first document to a destination you can write to.'
                        : 'Documents shared with you will appear here.'}
                  </p>
                </div>
              )}
              {page.documents.length > 0 && (
                <div className="document-list">
                  <div aria-hidden="true" className="document-row document-columns">
                    <span>Document</span>
                    <span>Category</span>
                    <span>Latest upload</span>
                    <span>Created</span>
                  </div>
                  <ul>
                    {page.documents.map((d) => (
                      <li className="document-row" key={d.id} data-active={d.id === selected}>
                        <div className="document-name">
                          <Icon
                            name={d.presentation === 'PUBLISHED_DERIVATIVE' ? 'notes' : 'file'}
                          />
                          <div>
                            <button
                              className="text-button"
                              onClick={(event) => {
                                trigger.current = event.currentTarget;
                                setSelected(d.id);
                              }}
                            >
                              {d.title}
                            </button>
                            {d.latestVersion && (
                              <p>
                                Version {d.latestVersion.number} ·{' '}
                                {d.latestVersion.sizeBytes.toLocaleString()} bytes
                              </p>
                            )}
                          </div>
                        </div>
                        <span>
                          {d.presentation === 'PUBLISHED_DERIVATIVE'
                            ? 'Published copy'
                            : displayKnowledgeStatus(d.category)}
                        </span>
                        <span data-status={d.latestVersion?.status}>
                          {d.latestVersion
                            ? displayKnowledgeStatus(d.latestVersion.status)
                            : 'No upload yet'}
                        </span>
                        <time dateTime={d.createdAt}>
                          {new Date(d.createdAt).toLocaleDateString()}
                        </time>
                        {d.latestVersion &&
                          d.activeVersionId &&
                          d.latestVersion.id !== d.activeVersionId && (
                            <p className="col-span-full">
                              The previous available version remains active.
                            </p>
                          )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(offset > 0 || page.nextOffset !== null) && (
                <div className="mt-4 flex gap-4">
                  {offset > 0 && (
                    <button className="text-button" disabled={busy} onClick={() => void load()}>
                      First page
                    </button>
                  )}
                  {page.nextOffset !== null && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void load(page.nextOffset!)}
                    >
                      Next page
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {selected && (
            <KnowledgeDetails
              key={selected}
              base={base}
              documentId={selected}
              scopes={scopes}
              onClose={() => {
                setSelected(null);
                trigger.current?.focus();
              }}
              onChanged={() => void load()}
            />
          )}
        </>
      )}
      {uploadOpen && (
        <SurfaceDialog
          label="Upload document"
          busy={uploading}
          onDismiss={() => setUploadOpen(false)}
        >
          <h2>Upload document</h2>
          <p className="text-sm text-muted-foreground">
            Choose who can access your file. New uploads stay in quarantine until processing
            finishes.
          </p>
          {scopeBusy ? (
            <p role="status">Loading destinations…</p>
          ) : (
            !writable &&
            !scopeError && (
              <p className="mt-3 text-sm">
                {scopeOffset === null
                  ? 'Create a destination below to start uploading.'
                  : 'Choose more destinations below or create one.'}
              </p>
            )
          )}
          <KnowledgeUpload
            base={base}
            scopes={scopes}
            onBusyChange={setUploading}
            onUploaded={(id) => {
              setView('library');
              setUploaded(true);
              trigger.current = null;
              setSelected(id);
              void load();
            }}
          />
          {uploaded && !uploading && (
            <button
              type="button"
              className="secondary-button mt-3"
              onClick={() => setUploadOpen(false)}
            >
              Done
            </button>
          )}
          <div className="destination-actions">
            {addedDestination && (
              <p role="status">Destination created. Select it above to use it.</p>
            )}
            {scopeOffset !== null && (
              <button
                className="text-button mt-3"
                disabled={scopeBusy || uploading}
                onClick={async () => {
                  setScopeBusy(true);
                  setScopeError('');
                  try {
                    const p = await businessRequest<{
                      scopes: KnowledgeScopeView[];
                      nextOffset: number | null;
                    }>(`${base}/scopes?offset=${scopeOffset}`);
                    setScopes((old) => [...old, ...p.scopes]);
                    setScopeOffset(p.nextOffset);
                  } catch (e) {
                    setScopeError(message(e));
                  } finally {
                    setScopeBusy(false);
                  }
                }}
              >
                Load more destinations
              </button>
            )}
            <button
              className="text-button mt-3 ml-4"
              disabled={scopeBusy || uploading}
              onClick={async () => {
                setScopeBusy(true);
                setScopeError('');
                try {
                  const scope = await businessRequest<KnowledgeScopeView>(`${base}/scopes`, {
                    method: 'POST',
                    ...json({ visibility: 'PRIVATE' }),
                  });
                  setScopes((old) => [...old, scope]);
                  setAddedDestination(true);
                } catch (e) {
                  setScopeError(message(e));
                } finally {
                  setScopeBusy(false);
                }
              }}
            >
              Create private destination
            </button>
            <KnowledgeScopeCreator
              base={base}
              workspaceId={workspaceId}
              canManageWorkspace={canManageWorkspace}
              onCreated={(scope) => {
                setAddedDestination(true);
                setScopes((old) => [...old, scope]);
              }}
            />
          </div>
          {scopeError && (
            <p role="alert" className="form-error">
              {scopeError}
            </p>
          )}
        </SurfaceDialog>
      )}
    </section>
  );
}

function KnowledgeUpload({
  base,
  scopes,
  documentId,
  onUploaded,
  onBusyChange,
}: {
  base: string;
  scopes: KnowledgeScopeView[];
  documentId?: string;
  onBusyChange: (value: boolean) => void;
  onUploaded: (id: string) => void;
}) {
  const [scopeId, setScopeId] = useState(''),
    [title, setTitle] = useState(''),
    [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<number | null>(null),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const xhr = useRef<XMLHttpRequest | null>(null),
    abort = useRef<AbortController | null>(null);
  const attempt = useRef<{ file: File; id: string; versionId?: string; requestId: string } | null>(
    null,
  );
  useEffect(
    () => () => {
      xhr.current?.abort();
      abort.current?.abort();
    },
    [],
  );
  async function upload() {
    if (!file || busy) return;
    if (!knowledgeMediaTypes.includes(file.type) || file.size < 1 || file.size > 20971520) {
      setError('Choose a text, Markdown, PDF or DOCX file of up to 20 MiB.');
      return;
    }
    const control = new AbortController();
    abort.current = control;
    setBusy(true);
    onBusyChange(true);
    setError('');
    setNotice('Preparing upload…');
    setProgress(null);
    try {
      const bytes = await file.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      if (control.signal.aborted) return;
      if (!attempt.current || attempt.current.file !== file) {
        const doc = documentId
          ? { id: documentId }
          : await businessRequest<{ id: string }>(`${base}/scopes/${scopeId}/documents`, {
              method: 'POST',
              ...json({ title: title.trim() || file.name }),
              signal: control.signal,
            });
        attempt.current = { file, id: doc.id, requestId: crypto.randomUUID() };
      }
      const current = attempt.current;
      if (!current.versionId) {
        const ticket = await businessRequest<{
          version: KnowledgeVersionView;
          upload: { url: string; headers: Record<string, string> };
        }>(`${base}/documents/${current.id}/versions/uploads`, {
          method: 'POST',
          ...json({
            displayName: file.name,
            contentType: file.type,
            sizeBytes: file.size,
            sha256: hash,
            requestId: current.requestId,
          }),
          signal: control.signal,
        });
        setNotice('Uploading…');
        await new Promise<void>((resolve, reject) => {
          const request = new XMLHttpRequest();
          xhr.current = request;
          request.open('PUT', ticket.upload.url);
          for (const [key, value] of Object.entries(ticket.upload.headers))
            if (key.toLowerCase() !== 'content-length') request.setRequestHeader(key, value);
          request.upload.onprogress = (e) => {
            if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
          };
          request.onload = () =>
            request.status >= 200 && request.status < 300
              ? resolve()
              : reject(new Error('Upload failed. Retry while this upload is valid.'));
          request.onerror = () => reject(new Error('Upload could not reach storage. Retry.'));
          request.onabort = () =>
            reject(new Error('Upload cancelled. The pending upload will expire.'));
          const cancel = () => request.abort();
          control.signal.addEventListener('abort', cancel, { once: true });
          request.onloadend = () => control.signal.removeEventListener('abort', cancel);
          if (control.signal.aborted) reject(new Error('Upload cancelled.'));
          else request.send(file);
        });
        current.versionId = ticket.version.id;
      }
      await businessRequest(
        `${base}/documents/${current.id}/versions/${current.versionId}/complete`,
        { method: 'POST', ...json({}), signal: control.signal },
      );
      if (!control.signal.aborted) {
        setNotice(
          'Uploaded and quarantined. Processing must finish before this version is available.',
        );
        onUploaded(current.id);
        attempt.current = null;
      }
    } catch (e) {
      if (control.signal.aborted) {
        setError('');
        setNotice('Upload canceled. You can retry with the selected file.');
      } else {
        setError(message(e));
        setNotice('');
      }
    } finally {
      setBusy(false);
      onBusyChange(false);
      xhr.current = null;
    }
  }
  return (
    <form
      className="form-stack mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void upload();
      }}
    >
      {!documentId && (
        <>
          <label>
            Destination
            <select
              required
              disabled={busy}
              aria-label="Destination"
              value={scopeId}
              onChange={(e) => {
                setScopeId(e.target.value);
                attempt.current = null;
              }}
            >
              <option value="">Choose a destination</option>
              {scopes
                .filter((s) => s.permissions.canWrite)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {displayKnowledgeStatus(s.visibility)} · {s.id.slice(0, 8)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Document title (optional)
            <input
              placeholder="Defaults to the file name"
              maxLength={200}
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        </>
      )}
      <label
        className="upload-zone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) {
            const input = e.currentTarget.querySelector('input');
            if (input) input.value = '';
            setNotice('');
            setError('');
            setFile(e.dataTransfer.files[0] ?? null);
            attempt.current = null;
          }
        }}
      >
        <Icon name="upload" /> Choose a file or drop it here{' '}
        <span>Text, Markdown, PDF or DOCX · Up to 20 MiB</span>
        <input
          type="file"
          aria-label="Choose a file or drop it here"
          required={!file}
          disabled={busy}
          accept=".txt,.md,.pdf,.docx"
          onChange={(e) => {
            setNotice('');
            setError('');
            setFile(e.target.files?.[0] ?? null);
            attempt.current = null;
          }}
        />
      </label>
      {file && (
        <p className="text-sm">
          {file.name} · {file.size.toLocaleString()} bytes
        </p>
      )}
      {busy && progress !== null && (
        <progress aria-label="Upload progress" value={progress} max={100}>
          {progress}%
        </progress>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {error && !busy && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            if (attempt.current)
              attempt.current = {
                file: attempt.current.file,
                id: attempt.current.id,
                requestId: crypto.randomUUID(),
              };
            setError('');
            setNotice('Choose Upload to start a fresh version.');
          }}
        >
          Start a new upload attempt
        </button>
      )}
      <div className="flex gap-4">
        <button className="primary-button" disabled={busy || !file || (!documentId && !scopeId)}>
          {busy ? 'Uploading…' : error ? 'Retry upload' : 'Upload'}
        </button>
        {busy && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              abort.current?.abort();
              xhr.current?.abort();
            }}
          >
            Cancel upload
          </button>
        )}
      </div>
    </form>
  );
}

function KnowledgeDetails({
  base,
  documentId,
  scopes,
  onClose,
  onChanged,
}: {
  base: string;
  documentId: string;
  scopes: KnowledgeScopeView[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<KnowledgeDocumentDetail | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [versionId, setVersionId] = useState(''),
    [blocks, setBlocks] = useState<SourceBlock[]>([]),
    [blockOffset, setBlockOffset] = useState<number | null>(0);
  const [confirm, setConfirm] = useState(false),
    [deletion, setDeletion] = useState('');
  const region = useRef<HTMLElement | null>(null),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    region.current?.focus();
    const abort = new AbortController();
    businessRequest<KnowledgeDocumentDetail>(`${base}/documents/${documentId}`, {
      signal: abort.signal,
    })
      .then((d) => {
        if (!abort.signal.aborted) {
          setDetail(d);
          setVersionId(d.activeVersionId ?? d.versions[0]?.id ?? '');
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(message(e));
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base, documentId]);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const [uploading, setUploading] = useState(false);
  function refreshVersion() {
    void run(async () => {
      setDetail(await businessRequest<KnowledgeDocumentDetail>(`${base}/documents/${documentId}`));
      onChanged();
    });
  }
  const version = detail?.versions.find((v) => v.id === versionId);
  return (
    <section
      ref={region}
      tabIndex={-1}
      className="mt-6 border-t border-border pt-5"
      aria-label="Document details"
    >
      <div className="flex justify-between gap-4">
        <h3 className="text-lg font-semibold break-words">{detail?.title ?? 'Document details'}</h3>
        <button className="text-button" onClick={onClose}>
          Close document
        </button>
      </div>
      {error && (
        <p role="alert" className="form-error mt-3">
          {error}
        </p>
      )}
      {!detail && !error && <p role="status">Loading document…</p>}
      {deletion && (
        <p role="status" className="mt-3">
          Access removed.
        </p>
      )}
      {deletion && <KnowledgeDeletionProgress base={base} operationId={deletion} />}
      {detail && !deletion && (
        <>
          <p className="text-sm mt-3">{displayKnowledgeStatus(detail.visibility)} knowledge</p>
          <label className="form-stack mt-4">
            Exact version
            <select
              value={versionId}
              disabled={busy}
              onChange={(e) => {
                controller.current?.abort();
                setVersionId(e.target.value);
                setBlocks([]);
                setBlockOffset(0);
              }}
            >
              {detail.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  Version {v.number} · {displayKnowledgeStatus(v.status)}
                </option>
              ))}
            </select>
          </label>
          {detail.nextOffset !== null && (
            <button
              className="text-button mt-2"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const page = await businessRequest<KnowledgeDocumentDetail>(
                    `${base}/documents/${documentId}?offset=${detail.nextOffset}`,
                  );
                  setDetail({ ...page, versions: [...detail.versions, ...page.versions] });
                })
              }
            >
              Load older versions
            </button>
          )}
          {version && (
            <p className="text-sm mt-3">
              {version.contentType} · {version.sizeBytes.toLocaleString()} bytes · Scan:{' '}
              {displayKnowledgeStatus(version.scanStatus)} ·{' '}
              {new Date(version.createdAt).toLocaleString()}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-4">
            <button
              className="text-button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const d = await businessRequest<KnowledgeDocumentDetail>(
                    `${base}/documents/${documentId}`,
                  );
                  setDetail(d);
                  onChanged();
                })
              }
            >
              Refresh processing status
            </button>
            {version?.status === 'READY' && (
              <>
                {blockOffset !== null && (
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        controller.current?.abort();
                        const abort = new AbortController();
                        controller.current = abort;
                        const p = await businessRequest<{
                          blocks: SourceBlock[];
                          nextOffset: number | null;
                        }>(
                          `${base}/documents/${documentId}/versions/${versionId}/content?offset=${blockOffset}`,
                          { signal: abort.signal },
                        );
                        if (!abort.signal.aborted) {
                          setBlocks((old) => [...old, ...p.blocks]);
                          setBlockOffset(p.nextOffset);
                        }
                      })
                    }
                  >
                    {blocks.length ? 'Load more preview' : 'Preview extracted text'}
                  </button>
                )}
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const d = await businessRequest<{ url: string }>(
                        `${base}/documents/${documentId}/versions/${versionId}/download`,
                      );
                      window.location.assign(d.url);
                    })
                  }
                >
                  Download this version
                </button>
              </>
            )}
            {detail.permissions.canManage && version?.status === 'FAILED' && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await businessRequest(
                      `${base}/documents/${documentId}/versions/${versionId}/retry`,
                      { method: 'POST', ...json({}) },
                    );
                    onChanged();
                  })
                }
              >
                Retry processing
              </button>
            )}
          </div>
          {blocks.map((b) => (
            <blockquote key={b.index} className="mt-3 whitespace-pre-wrap break-words text-sm">
              {b.text}
            </blockquote>
          ))}
          {detail.permissions.canWrite && (
            <div className="flex flex-wrap items-center gap-x-3">
              <KnowledgeFileVersion
                base={base}
                document={detail}
                meetingId={scopes.find((s) => s.id === detail.scopeId)?.meetingId}
                onAccepted={refreshVersion}
              />
              <ActionDialog title="Upload a new version" busy={uploading}>
                <KnowledgeUpload
                  onBusyChange={setUploading}
                  base={base}
                  documentId={documentId}
                  scopes={scopes}
                  onUploaded={refreshVersion}
                />
              </ActionDialog>
            </div>
          )}
          {detail.permissions.canManage && detail.visibility === 'PRIVATE' && (
            <KnowledgeSharing base={base} scopeId={detail.scopeId} />
          )}
          {detail.permissions.canManage && (
            <div className="mt-5">
              <button className="text-button" onClick={() => setConfirm(true)}>
                Delete document
              </button>
              {confirm && (
                <div className="mt-3" role="group" aria-label="Confirm document deletion">
                  <p>
                    Remove access to this document and its versions? Physical cleanup runs
                    asynchronously. Retention holds can block deletion.
                  </p>
                  <button
                    className="primary-button mt-3"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const operation = await businessRequest<{ operationId: string }>(
                          `${base}/documents/${documentId}`,
                          { method: 'DELETE' },
                        );
                        setDeletion(operation.operationId);
                        setBlocks([]);
                        onChanged();
                      })
                    }
                  >
                    Confirm deletion
                  </button>
                  <button className="text-button ml-4" onClick={() => setConfirm(false)}>
                    Keep document
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function KnowledgeSharing({ base, scopeId }: { base: string; scopeId: string }) {
  const [members, setMembers] = useState<{ membershipId: string; displayName: string }[]>([]),
    [memberCursor, setMemberCursor] = useState<string | null>(null);
  const [grants, setGrants] = useState<{ membershipId: string; permission: string }[]>([]),
    [offset, setOffset] = useState<number | null>(0);
  const [member, setMember] = useState(''),
    [permission, setPermission] = useState('READ'),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{ members: typeof members; nextCursor: string | null }>(
      `${base.replace(/\/knowledge$/, '')}/members?limit=20`,
      { signal: abort.signal },
    )
      .then((p) => {
        if (!abort.signal.aborted) {
          setMembers(p.members);
          setMemberCursor(p.nextCursor);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Member directory unavailable. Refresh to retry.');
      });
    return () => abort.abort();
  }, [base]);
  async function change(m: string, grant: string | null) {
    setBusy(true);
    setError('');
    try {
      await businessRequest(`${base}/scopes/${scopeId}/grants/${encodeURIComponent(m)}`, {
        method: grant ? 'PUT' : 'DELETE',
        ...(grant ? json({ permission: grant }) : {}),
      });
      setNotice(grant ? 'Access granted to this entire private destination.' : 'Access revoked.');
      setGrants([]);
      setOffset(0);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ActionDialog title="Manage explicit sharing" busy={busy}>
      <p className="mt-2 text-sm">
        Grants apply to every document in this private destination. Choose a current workspace
        member.
      </p>
      <form
        className="form-stack mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void change(member, permission);
        }}
      >
        <label>
          Share with
          <select required value={member} onChange={(e) => setMember(e.target.value)}>
            <option value="">Choose a member</option>
            {members.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.displayName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Permission
          <select value={permission} onChange={(e) => setPermission(e.target.value)}>
            <option value="READ">Read</option>
            <option value="WRITE">Read and upload</option>
          </select>
        </label>
        <button className="primary-button" disabled={busy}>
          Grant access
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {memberCursor && (
        <button
          className="text-button mt-3"
          onClick={async () => {
            try {
              const p = await businessRequest<{
                members: typeof members;
                nextCursor: string | null;
              }>(
                `${base.replace(/\/knowledge$/, '')}/members?limit=20&cursor=${encodeURIComponent(memberCursor)}`,
              );
              setMembers((old) => [...old, ...p.members]);
              setMemberCursor(p.nextCursor);
            } catch {
              setError('Could not load more members.');
            }
          }}
        >
          Load more members
        </button>
      )}
      <ul>
        {grants.map((g) => (
          <li key={g.membershipId} className="mt-2 break-all">
            {members.find((m) => m.membershipId === g.membershipId)?.displayName ??
              'Workspace member'}{' '}
            · {g.permission}{' '}
            <button
              className="text-button"
              disabled={busy}
              onClick={() => void change(g.membershipId, null)}
            >
              Revoke access
            </button>
          </li>
        ))}
      </ul>
      {offset !== null && (
        <button
          className="text-button mt-3"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const p = await businessRequest<{ grants: typeof grants; nextOffset: number | null }>(
                `${base}/scopes/${scopeId}/grants?offset=${offset}`,
              );
              setGrants((old) => [...old, ...p.grants]);
              setOffset(p.nextOffset);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Load sharing grants
        </button>
      )}
    </ActionDialog>
  );
}

function KnowledgeScopeCreator({
  base,
  workspaceId,
  canManageWorkspace,
  onCreated,
}: {
  base: string;
  workspaceId: string;
  canManageWorkspace: boolean;
  onCreated: (scope: KnowledgeScopeView) => void;
}) {
  const [visibility, setVisibility] = useState(canManageWorkspace ? 'ORGANIZATION' : 'MEETING'),
    [meetingId, setMeetingId] = useState(''),
    [meetings, setMeetings] = useState<Meeting[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="text-button"
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Create shared destination
      </button>
      <SurfaceDialog
        open={open}
        label="Create shared destination"
        busy={busy}
        onDismiss={() => setOpen(false)}
      >
        <h2>Create shared destination</h2>
        <p className="mt-2 text-sm">
          Workspace managers create workspace destinations. Meeting hosts and co-hosts create
          meeting destinations.
        </p>
        <form
          className="form-stack mt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              const scope = await businessRequest<KnowledgeScopeView>(`${base}/scopes`, {
                method: 'POST',
                ...json({ visibility, ...(visibility === 'MEETING' ? { meetingId } : {}) }),
              });
              onCreated(scope);
              setOpen(false);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Destination audience
            <select
              value={visibility}
              disabled={busy}
              onChange={(e) => setVisibility(e.target.value)}
            >
              {canManageWorkspace && <option value="ORGANIZATION">Workspace members</option>}
              <option value="MEETING">Authorized meeting members</option>
            </select>
          </label>
          {visibility === 'MEETING' && (
            <>
              <label>
                Meeting destination
                <select
                  required
                  value={meetingId}
                  disabled={busy}
                  onChange={(e) => setMeetingId(e.target.value)}
                >
                  <option value="">Choose a meeting you manage</option>
                  {meetings
                    .filter((m) => m.myRole === 'HOST' || m.myRole === 'CO_HOST')
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                </select>
              </label>
              {(!loaded || cursor) && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError('');
                    try {
                      const p = await listMeetingPage(workspaceId, {
                        limit: 20,
                        ...(cursor ? { cursor } : {}),
                      });
                      setMeetings((old) => [...old, ...p.meetings]);
                      setCursor(p.nextCursor);
                      setLoaded(true);
                    } catch (e) {
                      setError(message(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Load {loaded ? 'more ' : ''}meeting destinations
                </button>
              )}
              {loaded && !meetings.some((m) => m.myRole === 'HOST' || m.myRole === 'CO_HOST') && (
                <p className="text-sm">No managed meetings on these pages.</p>
              )}
            </>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="primary-button"
            disabled={busy || (visibility === 'MEETING' && !meetingId)}
          >
            Create shared destination
          </button>
        </form>
      </SurfaceDialog>
    </>
  );
}
