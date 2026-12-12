'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { FileComment, CommentPage, WorkspaceFile } from '@vaartiva/contracts/files';
import { businessRequest } from '../lib/account-api';
type Member = { id: string; name: string };
export function CommentCard({
  comment,
  busy,
  onEdit,
  onDelete,
}: {
  comment: FileComment;
  busy: boolean;
  onEdit?: (comment: FileComment) => void;
  onDelete?: (comment: FileComment) => void;
}) {
  return (
    <article
      aria-label={`Comment by ${comment.author.name}`}
      className="border border-border rounded-lg p-3 mt-3"
    >
      <p className="text-sm font-semibold">
        {comment.author.name}
        {comment.author.active ? '' : ' (inactive)'} ·{' '}
        <time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleString()}</time>
      </p>
      <p className="whitespace-pre-wrap break-words mt-2">
        {comment.deletedAt ? 'Comment deleted.' : comment.body}
      </p>
      {comment.mentions.length > 0 && (
        <p className="text-sm mt-2">
          Mentioned:{' '}
          {comment.mentions.map((mention) => (
            <span
              key={mention.membershipId}
              className="inline-block rounded border border-border px-2 mr-2"
            >
              @{mention.name ?? 'Unavailable member'}
            </span>
          ))}
        </p>
      )}
      {comment.capabilities.update && (
        <div className="flex gap-3 mt-2">
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => onEdit?.(comment)}
          >
            Edit comment
          </button>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => onDelete?.(comment)}
          >
            Delete comment
          </button>
        </div>
      )}
    </article>
  );
}
export function FileDiscussion({
  workspaceId,
  file,
  refreshKey,
  onChanged,
}: {
  workspaceId: string;
  file: WorkspaceFile;
  refreshKey: number;
  onChanged: () => void;
}) {
  const [page, setPage] = useState<CommentPage | null>(null),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [fresh, setFresh] = useState(false),
    [busy, setBusy] = useState(false),
    [depth, setDepth] = useState(1),
    [body, setBody] = useState(''),
    [editing, setEditing] = useState<FileComment | null>(null),
    [mentioned, setMentioned] = useState<Member[]>([]),
    [search, setSearch] = useState(''),
    [members, setMembers] = useState<Member[]>([]),
    [memberError, setMemberError] = useState('');
  const pending = useRef(false),
    alive = useRef(true),
    mutation = useRef<AbortController | null>(null),
    request = useRef<{ payload: string; id: string } | null>(null);
  const path = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/files/${file.id}`;
  const scope = {
    ...(file.meetingId ? { meetingId: file.meetingId } : {}),
    ...(file.occurrenceId ? { occurrenceId: file.occurrenceId } : {}),
  };
  const query = new URLSearchParams(scope).toString();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      mutation.current?.abort();
    };
  }, []);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function load() {
      setFresh(false);
      try {
        let result: CommentPage;
        const comments: FileComment[] = [];
        let offset: number | null = 0,
          pages = 0;
        do {
          result = await businessRequest<CommentPage>(
            `${path}/comments?${query}&offset=${offset}`,
            { signal: controller.signal },
          );
          comments.push(...result.comments);
          offset = result.nextOffset;
          pages++;
        } while (offset !== null && pages < depth);
        if (active) {
          setPage({ ...result, comments });
          setLoadError('');
          setFresh(true);
        }
      } catch (cause) {
        if (active) {
          setPage(null);
          setLoadError(cause instanceof Error ? cause.message : 'Comments unavailable.');
        }
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, query, depth, refreshKey]);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (search.trim().length < 2) {
      return () => controller.abort();
    }
    businessRequest<{ members: Member[] }>(
      `${path}/mentionable-members?${query}&q=${encodeURIComponent(search.trim())}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (active) {
          setMembers(result.members);
          setMemberError('');
        }
      })
      .catch((cause) => {
        if (active) {
          setMembers([]);
          setMemberError(
            cause instanceof Error ? cause.message : 'Member suggestions unavailable.',
          );
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, query, search]);
  async function mutate(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current || !fresh) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    mutation.current = controller;
    try {
      await operation(controller.signal);
    } catch (cause) {
      if (alive.current && !controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Comment operation failed.');
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
        onChanged();
      }
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await mutate(async (signal) => {
      const fields = {
        body: body.trim(),
        mentionMembershipIds: mentioned.map((member) => member.id),
      };
      const payload = JSON.stringify(fields),
        id = request.current?.payload === payload ? request.current.id : crypto.randomUUID();
      request.current = { payload, id };
      await businessRequest(editing ? `${path}/comments/${editing.id}` : `${path}/comments`, {
        method: editing ? 'PATCH' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scope,
          fields,
          ...(editing ? { expectedRevision: editing.revision } : { requestId: id }),
        }),
      });
      if (alive.current) {
        setBody('');
        setMentioned([]);
        setEditing(null);
        setSearch('');
        setMembers([]);
        request.current = null;
      }
    });
  }
  function edit(comment: FileComment) {
    setEditing(comment);
    setBody(comment.body ?? '');
    setMentioned(
      comment.mentions.map((mention) => ({
        id: mention.membershipId,
        name: mention.name ?? 'Unavailable member',
      })),
    );
  }
  function remove(comment: FileComment) {
    if (!window.confirm('Delete this comment?')) return;
    void mutate(async (signal) => {
      await businessRequest(`${path}/comments/${comment.id}`, {
        method: 'DELETE',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, expectedRevision: comment.revision }),
      });
    });
  }
  return (
    <section
      className="border border-border rounded-lg p-4 mt-4"
      aria-label={`Comments on ${file.displayName}`}
    >
      <h3 className="text-lg font-semibold">Comments · {file.displayName}</h3>
      {(error || loadError) && (
        <p role="alert" className="form-error">
          {error || loadError}
        </p>
      )}
      {!fresh && <p role="status">Refreshing comments…</p>}
      {page && !page.comments.length && <p className="mt-3">No comments yet.</p>}
      {page?.comments.map((comment) => (
        <CommentCard
          key={comment.id}
          comment={comment}
          busy={busy || !fresh}
          onEdit={edit}
          onDelete={remove}
        />
      ))}
      {page?.nextOffset != null && (
        <button
          type="button"
          className="text-button mt-3"
          disabled={busy || !fresh}
          onClick={() => setDepth((value) => value + 1)}
        >
          Load more comments
        </button>
      )}
      {file.capabilities.comment && (
        <form
          className="form-stack mt-4 grid gap-3"
          aria-label={editing ? 'Edit file comment' : 'Write file comment'}
          onSubmit={(event) => void submit(event)}
        >
          <label>
            Comment
            <textarea
              required
              maxLength={2000}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          <label>
            Find members to mention (at least 2 characters)
            <input
              type="search"
              maxLength={100}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setMembers([]);
              }}
            />
          </label>
          {memberError && (
            <p role="alert" className="form-error">
              {memberError}
            </p>
          )}
          {search.trim().length >= 2 && (
            <fieldset>
              <legend>Authorized mention suggestions</legend>
              {members.map((member) => (
                <label key={member.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mentioned.some((selected) => selected.id === member.id)}
                    onChange={(event) =>
                      setMentioned((old) =>
                        event.target.checked
                          ? [...old, member]
                          : old.filter((selected) => selected.id !== member.id),
                      )
                    }
                    disabled={
                      !mentioned.some((selected) => selected.id === member.id) &&
                      mentioned.length >= 10
                    }
                  />
                  {member.name} ({member.id.slice(0, 6)})
                </label>
              ))}
              {!members.length && <p className="text-sm">No matching suggestions loaded.</p>}
            </fieldset>
          )}
          {mentioned.length > 0 && (
            <div aria-label="Selected mentions" className="flex flex-wrap gap-3">
              {mentioned.map((member) => (
                <button
                  className="text-button"
                  type="button"
                  key={member.id}
                  onClick={() =>
                    setMentioned((old) => old.filter((selected) => selected.id !== member.id))
                  }
                >
                  Remove @{member.name}
                </button>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            Mentions notify through the workspace indicator. They do not grant access or send email.
          </p>
          <div className="flex gap-3">
            <button className="text-button" disabled={busy || !fresh || !body.trim()}>
              {busy ? 'Saving comment…' : editing ? 'Save comment changes' : 'Post comment'}
            </button>
            {editing && (
              <button
                className="text-button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(null);
                  setBody('');
                  setMentioned([]);
                }}
              >
                Cancel comment edit
              </button>
            )}
          </div>
          {editing && (
            <p className="text-sm">
              Editing revision {editing.revision}. Your draft is preserved if another edit
              conflicts.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
