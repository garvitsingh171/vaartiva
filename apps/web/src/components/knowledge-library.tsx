'use client';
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
  const [query, setQuery] = useState(''),
    [category, setCategory] = useState('ALL'),
    [state, setState] = useState('');
  const [selected, setSelected] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const [view, setView] = useState<'library' | 'search' | 'meetings' | 'memory'>('library');
  const controller = useRef<AbortController | null>(null);
  async function load(offset = 0) {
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
      if (!abort.signal.aborted) setPage(next);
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
        if (!abort.signal.aborted) setError(message(e));
      });
    return () => {
      abort.abort();
      controller.current?.abort();
    };
  }, [base]);
  return (
    <section className="settings-card mt-8" aria-labelledby="knowledge-library-heading">
      <h2 id="knowledge-library-heading" className="text-xl font-semibold">
        Knowledge library
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Manage your private, shared, workspace and meeting documents. Access follows current
        permissions.
      </p>
      <KnowledgeDeletionHistory base={base} />
      <div className="mt-4 flex gap-5" role="group" aria-label="Knowledge views">
        <button
          className="text-button"
          aria-pressed={view === 'library'}
          onClick={() => setView('library')}
        >
          Library
        </button>
        <button
          className="text-button"
          aria-pressed={view === 'search'}
          onClick={() => setView('search')}
        >
          Search and publications
        </button>
        <button
          className="text-button"
          aria-pressed={view === 'meetings'}
          onClick={() => setView('meetings')}
        >
          Across meetings
        </button>
        <button
          className="text-button"
          aria-pressed={view === 'memory'}
          onClick={() => setView('memory')}
        >
          Agent memory
        </button>
      </div>
      {view === 'memory' ? (
        <AgentMemoryManager base={base} scopes={scopes} />
      ) : view === 'meetings' ? (
        <MeetingKnowledgeSearch workspaceId={workspaceId} />
      ) : view === 'search' ? (
        <KnowledgeDiscovery workspaceId={workspaceId} />
      ) : (
        <>
          <form
            className="form-stack mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              setSelected(null);
              void load();
            }}
          >
            <label>
              Filter document titles
              <input value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="ALL">All accessible knowledge</option>
                <option value="PERSONAL">My private knowledge</option>
                <option value="SHARED">Shared with me</option>
                <option value="ORGANIZATION">Workspace knowledge</option>
                <option value="MEETING">Meeting knowledge</option>
                <option value="PUBLISHED">Published copies</option>
              </select>
            </label>
            <label>
              Latest upload status
              <select value={state} onChange={(e) => setState(e.target.value)}>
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
            <div className="flex gap-4">
              <button className="primary-button" disabled={busy}>
                Apply filters
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void load()}
              >
                Refresh / retry
              </button>
            </div>
          </form>
          {error && (
            <p className="form-error mt-3" role="alert">
              {error}
            </p>
          )}
          {(busy || (!page && !error)) && (
            <p role="status" className="mt-4 animate-pulse">
              Loading knowledge…
            </p>
          )}
          {page && (
            <>
              {page.documents.length === 0 && (
                <p className="mt-4" role="status">
                  No documents match these filters.
                </p>
              )}
              <ul className="mt-4 divide-y divide-border">
                {page.documents.map((d) => (
                  <li key={d.id} className="py-4">
                    <button
                      className="text-button break-words text-left"
                      onClick={() => setSelected(d.id)}
                    >
                      {d.title}
                    </button>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {d.presentation === 'PUBLISHED_DERIVATIVE'
                        ? 'Published copy'
                        : displayKnowledgeStatus(d.category)}{' '}
                      ·{' '}
                      {d.latestVersion
                        ? `Version ${d.latestVersion.number} · ${displayKnowledgeStatus(d.latestVersion.status)} · ${d.latestVersion.sizeBytes.toLocaleString()} bytes`
                        : 'No upload yet'}{' '}
                      · {new Date(d.createdAt).toLocaleDateString()}
                    </p>
                    {d.latestVersion &&
                      d.activeVersionId &&
                      d.latestVersion.id !== d.activeVersionId && (
                        <p className="text-sm">The previous available version remains active.</p>
                      )}
                  </li>
                ))}
              </ul>
              <div className="mt-4 flex gap-4">
                <button className="text-button" disabled={busy} onClick={() => void load()}>
                  First page
                </button>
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
            </>
          )}
          <details className="mt-6">
            <summary className="cursor-pointer font-semibold">Upload a document</summary>
            <KnowledgeUpload
              base={base}
              scopes={scopes}
              onUploaded={(id) => {
                setSelected(id);
                void load();
              }}
            />
            {scopeOffset !== null && (
              <button
                className="text-button mt-3"
                onClick={async () => {
                  try {
                    const p = await businessRequest<{
                      scopes: KnowledgeScopeView[];
                      nextOffset: number | null;
                    }>(`${base}/scopes?offset=${scopeOffset}`);
                    setScopes((old) => [...old, ...p.scopes]);
                    setScopeOffset(p.nextOffset);
                  } catch (e) {
                    setError(message(e));
                  }
                }}
              >
                Load more destinations
              </button>
            )}
            <button
              className="text-button mt-3 ml-4"
              onClick={async () => {
                try {
                  const scope = await businessRequest<KnowledgeScopeView>(`${base}/scopes`, {
                    method: 'POST',
                    ...json({ visibility: 'PRIVATE' }),
                  });
                  setScopes((old) => [...old, scope]);
                } catch (e) {
                  setError(message(e));
                }
              }}
            >
              Create private destination
            </button>
            <KnowledgeScopeCreator
              base={base}
              workspaceId={workspaceId}
              canManageWorkspace={canManageWorkspace}
              onCreated={(scope) => setScopes((old) => [...old, scope])}
            />
          </details>
          {selected && (
            <KnowledgeDetails
              key={selected}
              base={base}
              documentId={selected}
              scopes={scopes}
              onClose={() => setSelected(null)}
              onChanged={() => void load()}
            />
          )}
        </>
      )}
    </section>
  );
}

function KnowledgeUpload({
  base,
  scopes,
  documentId,
  onUploaded,
}: {
  base: string;
  scopes: KnowledgeScopeView[];
  documentId?: string;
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
      setError(message(e));
      setNotice('');
    } finally {
      setBusy(false);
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
            Document title
            <input
              maxLength={200}
              value={title}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        </>
      )}
      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy) {
            setFile(e.dataTransfer.files[0] ?? null);
            attempt.current = null;
          }
        }}
      >
        Choose a file or drop it here
        <input
          type="file"
          required={!file}
          disabled={busy}
          accept=".txt,.md,.pdf,.docx"
          onChange={(e) => {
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
            setNotice('Choose Upload / retry to start a fresh version.');
          }}
        >
          Start a new upload attempt
        </button>
      )}
      <div className="flex gap-4">
        <button className="primary-button" disabled={busy || !file || (!documentId && !scopeId)}>
          {busy ? 'Uploading…' : 'Upload / retry'}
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
            <details className="mt-4">
              <summary>Upload a new version</summary>
              <KnowledgeUpload
                base={base}
                documentId={documentId}
                scopes={scopes}
                onUploaded={() => {
                  void run(async () => {
                    setDetail(
                      await businessRequest<KnowledgeDocumentDetail>(
                        `${base}/documents/${documentId}`,
                      ),
                    );
                    onChanged();
                  });
                }}
              />
            </details>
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
    <details className="mt-4">
      <summary>Manage explicit sharing</summary>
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
    </details>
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
  return (
    <details className="mt-4">
      <summary className="cursor-pointer">Create a shared knowledge destination</summary>
      <p className="mt-2 text-sm">
        Workspace managers create workspace destinations. Meeting hosts and co-hosts create meeting
        destinations.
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
    </details>
  );
}
