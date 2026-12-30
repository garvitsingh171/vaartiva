'use client';
import { displayLabel, fileSize } from '../lib/presentation';
import { Icon } from './icon';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  workspaceFileTypes,
  type WorkspaceFile,
  type FilePage,
  type MentionPage,
} from '@vaartiva/contracts/files';
import { subscribeArtifactEvents, artifactEventsUrl } from '../lib/artifact-events';
import { businessRequest, BusinessRequestError } from '../lib/account-api';
import { FileDiscussion } from './file-discussion';
export function FileCard({
  file,
  busy,
  onOpen,
  onDownload,
  onRename,
  onDelete,
  onFinalize,
}: {
  file: WorkspaceFile;
  busy: boolean;
  onOpen?: (file: WorkspaceFile) => void;
  onDownload?: (file: WorkspaceFile) => void;
  onRename?: (file: WorkspaceFile) => void;
  onDelete?: (file: WorkspaceFile) => void;
  onFinalize?: (file: WorkspaceFile) => void;
}) {
  return (
    <article aria-label={`File: ${file.displayName}`} className="file-row resource-row">
      <Icon name="file" />
      <div>
        <h3 className="font-semibold break-words">{file.displayName}</h3>
        <p className="text-sm mt-1">
          {displayLabel(file.contentType)} · {fileSize(file.sizeBytes)} ·{' '}
          {displayLabel(file.status)}
        </p>
        <p className="text-sm">
          Uploaded by {file.uploader.name}
          {file.uploader.active ? '' : ' (inactive)'} ·{' '}
          <time dateTime={file.createdAt}>{new Date(file.createdAt).toLocaleString()}</time>
        </p>
        {file.meetingId && <p className="text-sm">Restricted meeting resource</p>}
        <p className="text-sm">{file.commentCount} comments</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {file.status === 'READY' && (
          <>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onDownload?.(file)}
            >
              Download file
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onOpen?.(file)}
            >
              View comments
            </button>
          </>
        )}
        {file.capabilities.manage && (
          <>
            {file.status === 'READY' && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => onRename?.(file)}
              >
                Rename file
              </button>
            )}
            {file.status === 'UPLOADING' && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => onFinalize?.(file)}
              >
                Retry file verification
              </button>
            )}
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onDelete?.(file)}
            >
              {file.status === 'DELETING'
                ? 'Retry file deletion'
                : file.status === 'PENDING' || file.status === 'UPLOADING'
                  ? 'Cancel pending upload'
                  : 'Delete file'}
            </button>
          </>
        )}
      </div>
      {file.status === 'DELETING' && (
        <p className="text-sm mt-2">
          Unavailable for download. Cleanup will retry; the file record is retained until deletion
          is verified.
        </p>
      )}
    </article>
  );
}
export function WorkspaceFiles({
  workspaceId,
  meetingId,
  occurrenceId,
}: {
  workspaceId: string;
  meetingId?: string;
  occurrenceId?: string;
}) {
  const [page, setPage] = useState<FilePage | null>(null),
    [mentions, setMentions] = useState<MentionPage | null>(null),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [notice, setNotice] = useState(''),
    [phase, setPhase] = useState(''),
    [busy, setBusy] = useState(false),
    [fresh, setFresh] = useState(false),
    [refresh, setRefresh] = useState(0),
    [version, setVersion] = useState(0),
    [depth, setDepth] = useState(1),
    [mentionDepth, setMentionDepth] = useState(1),
    [search, setSearch] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [selected, setSelected] = useState<string | null>(null),
    [selectedMetadata, setSelectedMetadata] = useState<WorkspaceFile | null>(null),
    [renaming, setRenaming] = useState<WorkspaceFile | null>(null),
    [name, setName] = useState('');
  const pending = useRef(false),
    alive = useRef(true),
    mutation = useRef<AbortController | null>(null),
    request = useRef<{ payload: string; id: string } | null>(null),
    picker = useRef<HTMLInputElement | null>(null);
  const path = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/files`,
    mentionsPath = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/mentions`;
  const scope = { ...(meetingId ? { meetingId } : {}), ...(occurrenceId ? { occurrenceId } : {}) },
    query = new URLSearchParams(scope).toString(),
    url = `${path}?${query}&q=${encodeURIComponent(search)}`;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      mutation.current?.abort();
    };
  }, []);
  useEffect(() => {
    let active = true,
      working = false,
      again = false;
    const controller = new AbortController();
    async function load() {
      if (!active) return;
      if (working) {
        again = true;
        return;
      }
      working = true;
      setFresh(false);
      try {
        let result: FilePage;
        const files: WorkspaceFile[] = [];
        let offset: number | null = 0,
          pages = 0;
        do {
          result = await businessRequest<FilePage>(`${url}&offset=${offset}`, {
            signal: controller.signal,
          });
          files.push(...result.files);
          offset = result.nextOffset;
          pages++;
        } while (offset !== null && pages < depth);
        let inbox: MentionPage;
        const items: MentionPage['mentions'] = [];
        offset = 0;
        pages = 0;
        do {
          inbox = await businessRequest<MentionPage>(`${mentionsPath}?${query}&offset=${offset}`, {
            signal: controller.signal,
          });
          items.push(...inbox.mentions);
          offset = inbox.nextOffset;
          pages++;
        } while (offset !== null && pages < mentionDepth);
        let selectedResource: WorkspaceFile | null = null;
        if (selected) {
          try {
            selectedResource = await businessRequest<WorkspaceFile>(
              `${path}/${selected}?${query}`,
              { signal: controller.signal },
            );
          } catch (cause) {
            if (cause instanceof BusinessRequestError && cause.status === 404) {
              if (active) setSelected(null);
            } else throw cause;
          }
        }

        if (active && !again) {
          setSelectedMetadata(selectedResource?.status === 'READY' ? selectedResource : null);
          setPage({ ...result, files });
          setMentions({ ...inbox, mentions: items });
          setLoadError('');
          setFresh(true);
          setVersion((value) => value + 1);
        }
      } catch (cause) {
        if (active) {
          setPage(null);
          setMentions(null);
          setSelectedMetadata(null);
          setLoadError(cause instanceof Error ? cause.message : 'Workspace files unavailable.');
        }
      } finally {
        working = false;
        if (active && again) {
          again = false;
          void load();
        }
      }
    }
    const update = () => void load(),
      visible = () => {
        if (document.visibilityState === 'visible') update();
      };
    const unsubscribe = subscribeArtifactEvents(
      artifactEventsUrl(workspaceId, meetingId, occurrenceId),
      update,
    );
    window.addEventListener('online', update);
    window.addEventListener('vaartiva:meeting-reconcile', update);
    document.addEventListener('visibilitychange', visible);
    const timer = setInterval(update, 15000);
    update();
    return () => {
      active = false;
      controller.abort();
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('vaartiva:meeting-reconcile', update);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [
    url,
    path,
    query,
    mentionsPath,
    depth,
    mentionDepth,
    refresh,
    selected,
    workspaceId,
    meetingId,
    occurrenceId,
  ]);
  async function mutate(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current || !fresh) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const controller = new AbortController();
    mutation.current = controller;
    try {
      await operation(controller.signal);
    } catch (cause) {
      if (alive.current) {
        if (controller.signal.aborted)
          setNotice(
            'Upload canceled. Pending uploads can be deleted or will be cleaned after expiry.',
          );
        else setError(cause instanceof Error ? cause.message : 'File operation failed.');
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
        setPhase('');
        setFresh(false);
        setRefresh((value) => value + 1);
      }
    }
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    await mutate(async (signal) => {
      if (
        !page ||
        file.size < 1 ||
        file.size > page.maxFileBytes ||
        !workspaceFileTypes.includes(file.type)
      )
        throw new Error('Choose a supported, nonempty file within the displayed size limit.');
      setPhase('Checking file…');
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
      const digest = [...new Uint8Array(hash)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      const data = {
        displayName: file.name,
        sizeBytes: file.size,
        contentType: file.type,
        sha256: digest,
        ...scope,
      };
      const payload = JSON.stringify(data),
        id = request.current?.payload === payload ? request.current.id : crypto.randomUUID();
      request.current = { payload, id };
      const initialized = await businessRequest<WorkspaceFile>(`${path}/uploads`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, requestId: id }),
      });
      if (initialized.status !== 'READY') {
        setPhase('Uploading bytes…');
        const form = new FormData();
        form.append('file', file, file.name);
        await businessRequest(`${path}/${initialized.id}/content?${query}`, {
          method: 'PUT',
          signal,
          body: form,
        });
        setPhase('Verifying stored file…');
        await businessRequest(`${path}/${initialized.id}/finalize`, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(scope),
        });
      }
      if (alive.current) {
        setFile(null);
        if (picker.current) picker.current.value = '';
        request.current = null;
        setNotice('File verified and ready.');
      }
    });
  }
  function remove(file: WorkspaceFile) {
    if (!window.confirm(`Delete “${file.displayName}” and make its comments unavailable?`)) return;
    void mutate(async (signal) => {
      const result = await businessRequest<WorkspaceFile>(`${path}/${file.id}`, {
        method: 'DELETE',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, expectedRevision: file.revision }),
      });
      setNotice(
        result.status === 'DELETED'
          ? 'File deletion verified.'
          : 'File unavailable; storage cleanup is pending.',
      );
    });
  }
  function verify(file: WorkspaceFile) {
    void mutate(async (signal) => {
      setPhase('Verifying stored file…');
      await businessRequest(`${path}/${file.id}/finalize`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scope),
      });
      setNotice('File verified and ready.');
    });
  }
  function download(file: WorkspaceFile) {
    void mutate(async (signal) => {
      const response = await fetch(`${path}/${file.id}/download?${query}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      });
      if (!response.ok)
        throw new Error('File download is unavailable. Refresh to check current access.');
      const blob = await response.blob();
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob),
        anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.displayName;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('File downloaded.');
    });
  }
  async function rename(event: FormEvent) {
    event.preventDefault();
    if (!renaming) return;
    await mutate(async (signal) => {
      await businessRequest(`${path}/${renaming.id}`, {
        method: 'PATCH',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, displayName: name, expectedRevision: renaming.revision }),
      });
      setRenaming(null);
      setNotice('File renamed.');
    });
  }
  const selectedFile = selectedMetadata?.id === selected ? selectedMetadata : null;
  return (
    <section
      id="files"
      className="settings-card mt-5 min-w-0"
      aria-label={meetingId ? 'Meeting files' : 'Workspace files'}
    >
      <h2 className="text-xl font-semibold">Files</h2>
      <p className="text-sm mt-1">
        {meetingId
          ? 'Files are restricted to this meeting’s registered roster.'
          : 'Workspace resources. Meeting files remain in their meeting scope.'}{' '}
        Downloads are attachments. Files are not malware-scanned.
      </p>
      {(error || loadError) && (
        <p role="alert" className="form-error mt-2">
          {error || loadError}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-2">
          {notice}
        </p>
      )}
      {!fresh && !loadError && <p role="status">Refreshing files…</p>}
      {phase && <p role="status">{phase}</p>}
      <button
        type="button"
        className="text-button mt-2"
        onClick={() => {
          setError('');
          setRefresh((value) => value + 1);
        }}
      >
        <Icon name="refresh" />
        Refresh files
      </button>
      {page?.capabilities.create && (
        <form
          className="form-stack mt-4 file-uploader"
          aria-label="Upload workspace file"
          onSubmit={(event) => void upload(event)}
        >
          <label>
            Choose file
            <input
              ref={picker}
              type="file"
              accept={workspaceFileTypes.join(',')}
              required
              disabled={busy}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                request.current = null;
              }}
            />
          </label>
          <p className="text-sm">
            Plain text, PDF, PNG or JPEG up to {(page.maxFileBytes / 1048576).toFixed(1)} MiB.
            Success requires stored-byte verification.
          </p>
          <div className="flex gap-3">
            <button className="primary-button" disabled={busy || !fresh || !file}>
              <Icon name="upload" />
              Upload file
            </button>
            {busy && phase && (
              <button
                type="button"
                className="text-button"
                onClick={() => mutation.current?.abort()}
              >
                Cancel upload
              </button>
            )}
          </div>
        </form>
      )}
      <label className="form-stack mt-4 block">
        Search files
        <input
          type="search"
          maxLength={100}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setDepth(1);
          }}
        />
      </label>
      {mentions && mentions.mentions.length > 0 && (
        <aside
          className="border border-border rounded-lg p-3 mt-4"
          aria-label="File mention indicators"
        >
          <h3 className="font-semibold">Your mentions</h3>
          <ul>
            {mentions.mentions.map((mention) => (
              <li key={mention.commentId} className="mt-2">
                {mention.seenAt ? 'Read' : 'Unread'} · {mention.fileName}{' '}
                <button
                  type="button"
                  className="text-button"
                  disabled={busy || !fresh}
                  onClick={() => {
                    setSelected(mention.fileId);
                    void mutate(async (signal) => {
                      await businessRequest(
                        `${path}/${mention.fileId}/comments/${mention.commentId}/mentions/read`,
                        {
                          method: 'POST',
                          signal,
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify(scope),
                        },
                      );
                    });
                  }}
                >
                  Open mention
                </button>
              </li>
            ))}
          </ul>
          {mentions.nextOffset !== null && (
            <button
              type="button"
              className="text-button"
              disabled={busy || !fresh}
              onClick={() => setMentionDepth((value) => value + 1)}
            >
              Load older mentions
            </button>
          )}
        </aside>
      )}
      {renaming && (
        <form
          className="form-stack mt-4 grid gap-3"
          aria-label="Rename workspace file"
          onSubmit={(event) => void rename(event)}
        >
          <label>
            New file name
            <input
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <div className="flex gap-3">
            <button className="text-button" disabled={busy || !fresh}>
              Save file name
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setRenaming(null)}
            >
              Cancel rename
            </button>
          </div>
        </form>
      )}
      <div className="mt-4 grid gap-3">
        {fresh && page && !loadError && !page.files.length && (
          <div className="empty-copy" role="status">
            <Icon name="folder" />
            <strong>{search ? 'No matching files' : 'No files in this view'}</strong>
            <p>
              {search
                ? 'Try a different file name.'
                : page.capabilities.create
                  ? 'Upload a file above to share it in this scope.'
                  : 'Files available to you will appear here.'}
            </p>
          </div>
        )}
        {page?.files.map((file) => (
          <FileCard
            key={file.id}
            file={file}
            busy={busy || !fresh}
            onOpen={(file) => setSelected(file.id)}
            onDownload={download}
            onRename={(file) => {
              setRenaming(file);
              setName(file.displayName);
            }}
            onDelete={remove}
            onFinalize={verify}
          />
        ))}
      </div>
      {page?.nextOffset !== null && page?.nextOffset !== undefined && (
        <button
          type="button"
          className="text-button mt-3"
          disabled={busy || !fresh}
          onClick={() => setDepth((value) => value + 1)}
        >
          Load more files
        </button>
      )}
      {selectedFile && (
        <button type="button" className="text-button mt-3" onClick={() => setSelected(null)}>
          Close comments
        </button>
      )}
      {selectedFile && (
        <FileDiscussion
          key={selectedFile.id}
          workspaceId={workspaceId}
          file={selectedFile}
          refreshKey={version}
          onChanged={() => setRefresh((value) => value + 1)}
        />
      )}
    </section>
  );
}
