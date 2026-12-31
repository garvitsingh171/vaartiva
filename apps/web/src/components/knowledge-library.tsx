'use client';
import { SurfaceDialog, ActionDialog } from './surface-dialog';
import { KnowledgeFileVersion } from './knowledge-file-version';
import { Icon } from './icon';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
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
import { displayLabel as displayKnowledgeStatus, fileSize } from '../lib/presentation';
import { VersionHistory, VersionProgress } from './knowledge-progress';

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
  const [maxBytes, setMaxBytes] = useState<number | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [scopeRevision, refreshScopes] = useState(0);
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
  async function load(offset = 0, values = applied, background = false) {
    const { query, category, state } = values;
    setApplied(values);
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    if (!background) setPage(null);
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
        if (background && page) {
          const finished = next.documents.find(
            (item) =>
              item.latestVersion?.status !== 'QUARANTINED' &&
              page.documents.some(
                (old) => old.id === item.id && old.latestVersion?.status === 'QUARANTINED',
              ),
          );
          if (finished?.latestVersion)
            setChange(
              finished.title + ' · ' + displayKnowledgeStatus(finished.latestVersion.status),
            );
        }
        setPage(next);
        setOffset(offset);
      }
    } catch (e) {
      if (!abort.signal.aborted) setError(message(e));
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  const [change, setChange] = useState('');
  const refreshLibrary = useEffectEvent(() => load(offset, applied, true));
  const processing =
    view === 'library' && page?.documents.some((d) => d.latestVersion?.status === 'QUARANTINED');
  useEffect(() => {
    if (!processing) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 4000;
    const check = async () => {
      if (!document.hidden) await refreshLibrary();
      delay = Math.min(30000, delay * 1.5);
      if (!stopped) timer = setTimeout(check, delay);
    };
    timer = setTimeout(check, delay);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [processing]);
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
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base]);
  useEffect(() => {
    const abort = new AbortController();
    businessRequest<{ scopes: KnowledgeScopeView[]; nextOffset: number | null; maxBytes: number }>(
      `${base}/scopes`,
      {
        signal: abort.signal,
      },
    )
      .then((p) => {
        if (!abort.signal.aborted) {
          setMaxBytes(p.maxBytes);
          setScopes(p.scopes);
          setScopeError('');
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
    };
  }, [base, scopeRevision]);
  return (
    <section className="library" aria-labelledby="knowledge-library-heading">
      {change && (
        <p role="status" className="form-success">
          {change}
        </p>
      )}
      <header className="collection-head">
        <div>
          <h1 tabIndex={-1} id="knowledge-library-heading">
            Knowledge
          </h1>
          <p>Find documents and meeting insights you have access to.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className="primary-button"
            aria-haspopup="dialog"
            onClick={() => {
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
          <div hidden={!!selected}>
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
                        <li key={d.id}>
                          <button
                            type="button"
                            className="document-row"
                            aria-label={d.title}
                            aria-describedby={'document-metadata-' + d.id}
                            onClick={(event) => {
                              trigger.current = event.currentTarget;
                              setSelected(d.id);
                            }}
                          >
                            <span className="document-name">
                              <Icon
                                name={d.presentation === 'PUBLISHED_DERIVATIVE' ? 'notes' : 'file'}
                              />
                              <span>
                                <strong>{d.title}</strong>
                                {d.latestVersion && (
                                  <small>
                                    Version {d.latestVersion.number} ·{' '}
                                    {fileSize(d.latestVersion.sizeBytes)}
                                  </small>
                                )}
                              </span>
                            </span>
                            <span id={'document-metadata-' + d.id} className="sr-only">
                              {displayKnowledgeStatus(d.category)} ·{' '}
                              {d.latestVersion
                                ? displayKnowledgeStatus(d.latestVersion.status)
                                : 'No upload yet'}
                            </span>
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
                                <span className="col-span-full">
                                  The previous available version remains active.
                                </span>
                              )}
                          </button>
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
          </div>
          {selected && (
            <KnowledgeDetails
              key={selected}
              base={base}
              maxBytes={maxBytes}
              documentId={selected}
              scopes={scopes}
              onClose={() => {
                setSelected(null);
                requestAnimationFrame(() =>
                  (trigger.current?.isConnected
                    ? trigger.current
                    : document.getElementById('knowledge-library-heading')
                  )?.focus(),
                );
              }}
              onChanged={() => void load(offset, applied, true)}
            />
          )}
        </>
      )}
      {uploadOpen && (
        <SurfaceDialog
          label="Upload document"
          busy={uploading}
          onDismiss={() => {
            setUploadOpen(false);
            if (uploaded)
              requestAnimationFrame(() => document.getElementById('knowledge-details')?.focus());
          }}
        >
          <h2>Upload document</h2>
          <p className="text-sm text-muted-foreground">
            Choose a destination and a file. Security checks run after upload.
          </p>
          {scopeBusy && <p role="status">Loading destinations…</p>}
          <KnowledgeUpload
            base={base}
            scopes={scopes}
            maxBytes={maxBytes}
            workspaceId={workspaceId}
            canManageWorkspace={canManageWorkspace}
            onCreated={(scope) => {
              setScopes((old) => [scope, ...old.filter((s) => s.id !== scope.id)]);
              setScopeBusy(true);
              refreshScopes((n) => n + 1);
            }}
            loadMore={
              scopeOffset === null
                ? undefined
                : async () => {
                    setScopeBusy(true);
                    setScopeError('');
                    try {
                      const p = await businessRequest<{
                        scopes: KnowledgeScopeView[];
                        nextOffset: number | null;
                      }>(base + '/scopes?offset=' + scopeOffset);
                      setScopes((old) => [
                        ...old,
                        ...p.scopes.filter((s) => !old.some((v) => v.id === s.id)),
                      ]);
                      setScopeOffset(p.nextOffset);
                    } catch (e) {
                      setScopeError(message(e));
                    } finally {
                      setScopeBusy(false);
                    }
                  }
            }
            onBusyChange={setUploading}
            onUploaded={(id) => {
              setChange('Upload complete. Check document details for processing updates.');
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
              onClick={() => {
                setUploadOpen(false);
                requestAnimationFrame(() => document.getElementById('knowledge-details')?.focus());
              }}
            >
              Done
            </button>
          )}
          {scopeError && (
            <p role="alert" className="form-error">
              {scopeError}
              <button
                type="button"
                className="text-button"
                disabled={scopeBusy}
                onClick={() => {
                  setScopeBusy(true);
                  refreshScopes((n) => n + 1);
                }}
              >
                Reload destinations
              </button>
            </p>
          )}
        </SurfaceDialog>
      )}
    </section>
  );
}

function KnowledgeUpload({
  maxBytes,
  workspaceId,
  canManageWorkspace,
  onCreated,
  loadMore,
  base,
  scopes,
  documentId,
  onUploaded,
  onBusyChange,
}: {
  base: string;
  scopes: KnowledgeScopeView[];
  documentId?: string;
  maxBytes: number | null;
  workspaceId?: string;
  canManageWorkspace?: boolean;
  onCreated?: (s: KnowledgeScopeView) => void;
  loadMore?: () => Promise<void>;
  onBusyChange: (value: boolean) => void;
  onUploaded: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [locked, setLocked] = useState(false);
  const [done, setDone] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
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
  function choose(value: File | null) {
    if (busy) return;
    setProgress(null);
    setFile(value);
    setNotice('');
    setError('');
    attempt.current = null;
    setLocked(false);
  }
  async function upload() {
    if (!file || !maxBytes || busy || abort.current || done) return;
    const problem = fileError(file, maxBytes);
    if (problem) return;
    const control = new AbortController();
    abort.current = control;
    setBusy(true);
    onBusyChange(true);
    setError('');
    setNotice('Validating file…');
    setProgress(null);
    try {
      const bytes = await file.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      control.signal.throwIfAborted();
      setNotice('Preparing upload…');
      attempt.current ??= { file, id: documentId ?? '', requestId: crypto.randomUUID() };
      const current = attempt.current;
      setLocked(true);
      if (!current.versionId) {
        const ticket = await businessRequest<{
          documentId: string;
          version: KnowledgeVersionView;
          upload: { url: string; headers: Record<string, string> };
        }>(
          current.id
            ? base + '/documents/' + current.id + '/versions/uploads'
            : base + '/scopes/' + scopeId + '/uploads',
          {
            method: 'POST',
            ...json({
              ...(current.id ? {} : { title: title.trim() || file.name }),
              displayName: file.name,
              contentType: mimeType(file),
              sizeBytes: file.size,
              sha256: hash,
              requestId: current.requestId,
            }),
            signal: AbortSignal.any([control.signal, AbortSignal.timeout(30000)]),
          },
        );
        current.id = ticket.documentId;
        setNotice('Uploading…');
        await new Promise<void>((resolve, reject) => {
          const request = new XMLHttpRequest();
          xhr.current = request;
          request.open('PUT', ticket.upload.url);
          for (const [key, value] of Object.entries(ticket.upload.headers))
            if (key.toLowerCase() !== 'content-length') request.setRequestHeader(key, value);
          request.timeout = 120000;
          request.ontimeout = () =>
            reject(new Error('Storage timed out. Check your connection and retry.'));
          request.upload.onprogress = (e) => {
            if (e.lengthComputable && e.total === file.size) setProgress(e.loaded);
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
      setProgress(file.size);
      setFinalizing(true);
      setNotice('Finalizing upload…');
      await businessRequest(
        `${base}/documents/${current.id}/versions/${current.versionId}/complete`,
        {
          method: 'POST',
          ...json({}),
          signal: AbortSignal.any([control.signal, AbortSignal.timeout(45000)]),
        },
      );
      if (!control.signal.aborted) {
        setDone(true);
        setNotice('Upload complete. Security check pending. You can close this dialog.');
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
      abort.current = null;
      setFinalizing(false);
    }
  }
  if (done)
    return (
      <p role="status" className="upload-success">
        <Icon name="check" />
        {notice}
      </p>
    );
  const problem = file && maxBytes ? fileError(file, maxBytes) : '';
  const writable = scopes.filter((s) => s.permissions.canWrite);
  return (
    <>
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
                  if (e.target.value === 'create') {
                    setCreating(true);
                    return;
                  }
                  if (e.target.value === 'more') {
                    void loadMore?.();
                    return;
                  }
                  setScopeId(e.target.value);
                  attempt.current = null;
                  setLocked(false);
                }}
              >
                <option value="">
                  {writable.length ? 'Choose a destination' : 'No writable destinations yet'}
                </option>
                {['PRIVATE', 'ORGANIZATION', 'MEETING'].map((visibility) => {
                  const choices = writable.filter((s) => s.visibility === visibility);
                  return choices.length ? (
                    <optgroup key={visibility} label={displayKnowledgeStatus(visibility)}>
                      {choices.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name ||
                            displayKnowledgeStatus(s.visibility) + ' · ' + s.id.slice(0, 8)}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
                <optgroup label="Manage destinations">
                  {loadMore && <option value="more">Load more destinations</option>}
                  <option value="create">＋ Create new destination</option>
                </optgroup>
              </select>
            </label>
            {!writable.length && (
              <button type="button" className="text-button" onClick={() => setCreating(true)}>
                <Icon name="plus" />
                Create new destination
              </button>
            )}
            <label>
              Document title (optional)
              <input
                placeholder="Defaults to the file name"
                maxLength={200}
                value={title}
                disabled={busy || locked}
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
            if (!busy) choose(e.dataTransfer.files[0] ?? null);
          }}
        >
          <Icon name="upload" />
          <strong>{file ? 'Replace file' : 'Drop a file here or browse files'}</strong>
          <span>
            Text, CSV (as text), Markdown, PDF or DOCX{' '}
            {maxBytes ? '· Up to ' + fileSize(maxBytes) : '· Checking upload limit…'}
          </span>
          <input
            type="file"
            aria-label="Choose a file or drop it here"
            required={!file}
            disabled={busy}
            accept=".txt,.csv,.md,.markdown,.pdf,.docx"
            onChange={(e) => {
              choose(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
        </label>
        {file && (
          <div className="upload-file">
            <Icon name="file" />
            <span>
              <strong>{file.name}</strong>
              <small>
                {displayKnowledgeStatus(mimeType(file))} · {fileSize(file.size)}
              </small>
            </span>
            <button
              type="button"
              className="text-button"
              aria-label="Remove file"
              disabled={busy}
              onClick={() => choose(null)}
            >
              <Icon name="close" />
            </button>
          </div>
        )}
        {busy && file && (
          <div className="upload-progress">
            <progress aria-label="Upload progress" value={progress ?? undefined} max={file.size} />
            {progress !== null && (
              <p>
                {Math.floor((progress / file.size) * 100)}% · {fileSize(progress)} of{' '}
                {fileSize(file.size)}
              </p>
            )}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {(problem || error) && (
          <p role="alert" className="form-error">
            {problem || error}
          </p>
        )}
        {error && !busy && locked && (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              if (attempt.current) {
                attempt.current = {
                  file: attempt.current.file,
                  id: attempt.current.id,
                  requestId: crypto.randomUUID(),
                };
              }
              setError('');
              setNotice('Choose Upload for a fresh version.');
            }}
          >
            Start a new upload attempt
          </button>
        )}
        <div className="flex flex-wrap gap-4">
          <button
            className="primary-button"
            disabled={
              busy ||
              !file ||
              !maxBytes ||
              !!problem ||
              (!documentId && !writable.some((s) => s.id === scopeId))
            }
          >
            {busy ? 'Uploading…' : error ? 'Retry upload' : 'Upload'}
          </button>
          {busy && !finalizing && (
            <button type="button" className="text-button" onClick={() => abort.current?.abort()}>
              Cancel upload
            </button>
          )}
        </div>
      </form>
      {creating && workspaceId && (
        <KnowledgeScopeCreator
          base={base}
          workspaceId={workspaceId}
          canManageWorkspace={!!canManageWorkspace}
          cancel={() => setCreating(false)}
          onCreated={(scope) => {
            onCreated?.(scope);
            setScopeId(scope.id);
            setCreating(false);
            attempt.current = null;
            setLocked(false);
            setNotice('Destination created and selected.');
          }}
        />
      )}
    </>
  );
}
function mimeType(file: File) {
  const ext = file.name.split('.').at(-1)?.toLowerCase();
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'docx')
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === 'md' || ext === 'markdown') return 'text/markdown';
  return ext === 'txt' || ext === 'csv' ? 'text/plain' : 'Unknown format';
}
function fileError(file: File, limit: number) {
  const type = mimeType(file);
  // CSV uses the scanned UTF-8 text pipeline. Spreadsheet formulas are never evaluated.
  const csv = file.name.toLowerCase().endsWith('.csv') && file.type === 'text/csv';
  if (!knowledgeMediaTypes.includes(type) || (file.type && file.type !== type && !csv))
    return 'Choose a supported file with a matching extension.';
  if (!file.size || file.size > limit)
    return 'Select a nonempty file up to ' + fileSize(limit) + '.';
  return '';
}

function KnowledgeDetails({
  maxBytes,
  base,
  documentId,
  scopes,
  onClose,
  onChanged,
}: {
  base: string;
  documentId: string;
  scopes: KnowledgeScopeView[];
  maxBytes: number | null;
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
          setVersionId(d.versions[0]?.id ?? '');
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
      const updated = await businessRequest<KnowledgeDocumentDetail>(
        base + '/documents/' + documentId,
      );
      setDetail(updated);
      select(updated.versions[0]?.id ?? '');
      onChanged();
    });
  }
  const version = detail?.versions.find((v) => v.id === versionId);
  const pending = detail?.versions.some((v) => v.status === 'QUARANTINED');
  useEffect(() => {
    if (!pending || deletion || busy) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let delay = 3500;
    async function check() {
      try {
        if (!document.hidden) {
          const data = await businessRequest<KnowledgeDocumentDetail>(
            base + '/documents/' + documentId,
            { signal: abort.signal },
          );
          if (!abort.signal.aborted) {
            setDetail((old) => ({
              ...data,
              versions: [
                ...data.versions,
                ...(old?.versions.filter((v) => v.number < (data.versions.at(-1)?.number ?? 0)) ??
                  []),
              ],
            }));
            setError('');
          }
        }
      } catch {
        if (!abort.signal.aborted) setError('Could not verify processing status. Retrying…');
      } finally {
        delay = Math.min(30000, delay * 1.5);
        if (!abort.signal.aborted) timer = setTimeout(check, delay);
      }
    }
    timer = setTimeout(check, delay);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [base, documentId, pending, deletion, busy]);
  function select(id: string) {
    controller.current?.abort();
    setVersionId(id);
    setBlocks([]);
    setBlockOffset(0);
  }
  return (
    <section
      ref={region}
      tabIndex={-1}
      id="knowledge-details"
      className="document-detail"
      aria-label="Document details"
    >
      <div className="flex justify-between gap-4">
        <Icon name="file" />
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
          <div className="document-identity">
            <span>
              <Icon name={detail.visibility === 'PRIVATE' ? 'lock' : 'members'} />
              {displayKnowledgeStatus(detail.visibility)}
            </span>
            <span>
              {detail.destination ??
                scopes.find((s) => s.id === detail.scopeId)?.name ??
                'Destination · ' + detail.scopeId.slice(0, 8)}
            </span>
            {detail.updatedAt && (
              <span>Updated {new Date(detail.updatedAt).toLocaleDateString()}</span>
            )}
          </div>
          {version && (
            <>
              <p className="version-identity">
                <strong>{version.displayName}</strong> · Version {version.number} ·{' '}
                {displayKnowledgeStatus(version.contentType)} · {fileSize(version.sizeBytes)}
              </p>
              <VersionProgress version={version} />
            </>
          )}
          <VersionHistory
            versions={detail.versions}
            selected={versionId}
            active={detail.activeVersionId}
            disabled={busy}
            select={select}
          />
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
                  if (!d.versions.some((v) => v.id === versionId)) select(d.versions[0]?.id ?? '');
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
                    setDetail(
                      await businessRequest<KnowledgeDocumentDetail>(
                        base + '/documents/' + documentId,
                      ),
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
              <ActionDialog title="Upload a new version" busy={uploading} unmountOnClose primary>
                <KnowledgeUpload
                  maxBytes={maxBytes}
                  onBusyChange={setUploading}
                  base={base}
                  documentId={documentId}
                  scopes={scopes}
                  onUploaded={refreshVersion}
                />
              </ActionDialog>
              <KnowledgeFileVersion
                base={base}
                document={detail}
                meetingId={scopes.find((s) => s.id === detail.scopeId)?.meetingId}
                onAccepted={refreshVersion}
              />
            </div>
          )}
          {detail.permissions.canManage && detail.visibility === 'PRIVATE' && (
            <KnowledgeSharing base={base} scopeId={detail.scopeId} />
          )}
          {detail.permissions.canManage && (
            <div className="document-danger">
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
  cancel,
  base,
  workspaceId,
  canManageWorkspace,
  onCreated,
}: {
  base: string;
  workspaceId: string;
  canManageWorkspace: boolean;
  cancel: () => void;
  onCreated: (scope: KnowledgeScopeView) => void;
}) {
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState('PRIVATE'),
    [meetingId, setMeetingId] = useState(''),
    [meetings, setMeetings] = useState<Meeting[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <>
      <SurfaceDialog label="Create new destination" busy={busy} onDismiss={cancel}>
        <h2>Create new destination</h2>
        <div className="destination-choices">
          <button
            type="button"
            disabled={busy}
            aria-pressed={visibility === 'PRIVATE'}
            onClick={() => setVisibility('PRIVATE')}
          >
            <Icon name="lock" />
            <strong>Private destination</strong>
            <span>Only you until you grant access.</span>
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={visibility !== 'PRIVATE'}
            onClick={() => setVisibility(canManageWorkspace ? 'ORGANIZATION' : 'MEETING')}
          >
            <Icon name="members" />
            <strong>Shared destination</strong>
            <span>Workspace members or people authorized for a meeting you manage.</span>
          </button>
        </div>
        <form
          className="form-stack mt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              const scope = await businessRequest<KnowledgeScopeView>(`${base}/scopes`, {
                method: 'POST',
                ...json({
                  name: name.trim(),
                  visibility,
                  ...(visibility === 'MEETING' ? { meetingId } : {}),
                }),
              });
              onCreated(scope);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Destination name
            <input
              value={name}
              autoComplete="off"
              required
              maxLength={100}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {visibility !== 'PRIVATE' && (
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
          )}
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
            disabled={busy || !name.trim() || (visibility === 'MEETING' && !meetingId)}
          >
            {busy
              ? 'Creating…'
              : visibility === 'PRIVATE'
                ? 'Create private destination'
                : 'Create shared destination'}
          </button>
        </form>
      </SurfaceDialog>
    </>
  );
}
