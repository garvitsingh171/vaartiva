'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { decisionStatuses, decisionTransitions, type DecisionStatus } from '@vaartiva/contracts';
import type { components } from '@vaartiva/contracts/business-api';
import { businessRequest } from '../lib/account-api';
import { getMeetingAgenda, type MeetingAgenda } from '../lib/meeting-api';

type Decision = components['schemas']['Decision'];
type Page = components['schemas']['DecisionPage'];
type Draft = {
  title: string;
  description: string;
  rationale: string;
  ownerMembershipId: string;
  agendaItemId: string;
};
const blank: Draft = {
  title: '',
  description: '',
  rationale: '',
  ownerMembershipId: '',
  agendaItemId: '',
};
const labels: Record<DecisionStatus, string> = {
  PROPOSED: 'Proposed',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  DEFERRED: 'Deferred',
  SUPERSEDED: 'Superseded',
};

export function DecisionCard({
  decision,
  canManage,
  busy = false,
  onEdit,
  onChange,
  onCreateTask,
}: {
  decision: Decision;
  canManage: boolean;
  busy?: boolean;
  onEdit?: (decision: Decision) => void;
  onCreateTask?: (decision: Decision) => void;
  onChange?: (decision: Decision, change: { status?: DecisionStatus; archive?: true }) => void;
}) {
  return (
    <article
      className="decision-entry"
      data-state={decision.status}
      aria-label={`Decision: ${decision.title}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold break-words">{decision.title}</h3>
        <span className={`decision-status decision-status-${decision.status.toLowerCase()}`}>
          {labels[decision.status]}
          {decision.archivedAt ? ' · Archived' : ''}
        </span>
      </div>
      {decision.description && (
        <p className="mt-2 whitespace-pre-wrap break-words">{decision.description}</p>
      )}
      <p className="mt-2 text-sm">
        Owner:{' '}
        {decision.owner
          ? `${decision.owner.name}${decision.owner.active ? '' : ' (no longer active)'}`
          : 'Unassigned'}
      </p>
      {decision.agendaItem && <p className="text-sm">Agenda: {decision.agendaItem.title}</p>}
      <p className="text-xs text-muted-foreground">
        Updated{' '}
        <time dateTime={decision.updatedAt}>{new Date(decision.updatedAt).toLocaleString()}</time>
      </p>
      {decision.rationale && (
        <details className="mt-2">
          <summary>Rationale</summary>
          <p className="whitespace-pre-wrap break-words">{decision.rationale}</p>
        </details>
      )}
      {onCreateTask && !decision.archivedAt && (
        <button
          type="button"
          className="text-button mt-2"
          disabled={busy}
          onClick={() => onCreateTask(decision)}
        >
          Create linked task
        </button>
      )}
      {canManage && !decision.archivedAt && (
        <div className="mt-3 flex flex-wrap gap-3" aria-label={`Actions for ${decision.title}`}>
          {['PROPOSED', 'DEFERRED'].includes(decision.status) && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onEdit?.(decision)}
            >
              Edit decision
            </button>
          )}
          {decisionTransitions[decision.status].map((status) => (
            <button
              key={status}
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onChange?.(decision, { status })}
            >
              {status === 'PROPOSED'
                ? 'Reopen proposal'
                : status === 'SUPERSEDED'
                  ? 'Supersede'
                  : status === 'DEFERRED'
                    ? 'Defer'
                    : status === 'ACCEPTED'
                      ? 'Accept'
                      : 'Reject'}
            </button>
          ))}
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => onChange?.(decision, { archive: true })}
          >
            Archive
          </button>
        </div>
      )}
    </article>
  );
}

export function MeetingDecisions({
  meetingId,
  occurrenceId,
  guest = false,
}: {
  meetingId: string;
  occurrenceId?: string;
  guest?: boolean;
}) {
  const [page, setPage] = useState<Page | null>(null);
  const [agenda, setAgenda] = useState<MeetingAgenda | null>(null);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [loading, setLoading] = useState(true);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank);
  const [editing, setEditing] = useState<Decision | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ q: '', status: '', archived: false });
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(false);
  const mutationFailure = useRef(false);
  const request = useRef<{ payload: string; id: string } | null>(null);
  const scope = `${meetingId}:${occurrenceId ?? ''}:${guest}`;
  const mountedScope = useRef(scope);
  const mutationController = useRef<AbortController | null>(null);
  const path = guest
    ? '/api/business/guest/decisions'
    : `/api/business/meetings/${encodeURIComponent(meetingId)}/decisions`;
  const params = new URLSearchParams({
    ...(occurrenceId && !guest ? { occurrenceId } : {}),
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.archived ? { archived: 'true' } : {}),
  });
  const url = `${path}?${params}`;
  const loadedRange = useRef<{
    url: string;
    scope: string;
    pages: number;
    oldest?: Pick<Decision, 'id' | 'createdAt'>;
  }>({ url, scope, pages: 1 });
  useEffect(() => {
    mountedScope.current = scope;
    return () => {
      mountedScope.current = '';
      mutationController.current?.abort();
    };
  }, [scope]);
  useEffect(() => {
    if (loadedRange.current.url !== url || loadedRange.current.scope !== scope) {
      loadedRange.current = { url, scope, pages: 1 };
      setPage(null);
      setLoading(true);
    }
    let active = true,
      working = false,
      again = false;
    let transportRetry: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    async function reconcile(retried = false) {
      if (!active) return;
      clearTimeout(transportRetry);
      if (working) {
        again = true;
        return;
      }
      working = true;
      setFresh(false);
      try {
        const range = loadedRange.current;
        const decisions: Decision[] = [];
        let data: Page;
        let cursor: string | null = null;
        let pages = 0;
        do {
          data = await businessRequest<Page>(
            cursor ? `${url}&before=${encodeURIComponent(cursor)}` : url,
            { signal: controller.signal },
          );
          decisions.push(...data.decisions);
          pages++;
          cursor = data.nextBefore;
          const last = decisions.at(-1);
          // Include new arrivals without pushing the oldest loaded cards out of view.
          const reachedOldest =
            !range.oldest ||
            (last &&
              (last.createdAt < range.oldest.createdAt ||
                (last.createdAt === range.oldest.createdAt && last.id <= range.oldest.id)));
          if (pages >= range.pages && reachedOldest) break;
        } while (cursor);
        if (active && !again) {
          loadedRange.current = { url, scope, pages, oldest: decisions.at(-1) };
          setPage({ ...data, decisions });
          if (!mutationFailure.current) setError('');
          setFresh(true);
          setLoading(false);
        }
      } catch (cause) {
        if (active) {
          setPage(null);
          // The first read after an online event can precede network recovery.
          // Retry the read once, never a mutation or a server denial.
          if (cause instanceof TypeError && !retried && !again) {
            transportRetry = setTimeout(() => void reconcile(true), 1500);
          }
          if (!mutationFailure.current)
            setError(
              cause instanceof TypeError
                ? 'Could not reach the decision register. Check your connection.'
                : cause instanceof Error
                  ? cause.message
                  : 'Decisions unavailable.',
            );
          setLoading(false);
        }
      } finally {
        working = false;
        if (again && active) {
          again = false;
          void reconcile();
        }
      }
    }
    const visible = () => {
      if (document.visibilityState === 'visible') void reconcile();
    };
    const reconcileEvent = () => void reconcile();
    window.addEventListener('vaartiva:meeting-reconcile', reconcileEvent);
    window.addEventListener('online', reconcileEvent);
    document.addEventListener('visibilitychange', visible);
    void reconcile();
    return () => {
      active = false;
      clearTimeout(transportRetry);
      controller.abort();
      window.removeEventListener('vaartiva:meeting-reconcile', reconcileEvent);
      window.removeEventListener('online', reconcileEvent);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [url, scope, refresh]);
  useEffect(() => {
    if (!page?.capabilities.manage || guest) return;
    let active = true;
    getMeetingAgenda(meetingId, occurrenceId)
      .then((data) => {
        if (active) setAgenda(data);
      })
      .catch(() => {
        if (active) setAgenda(null);
      });
    return () => {
      active = false;
    };
  }, [page?.capabilities.manage, guest, meetingId, occurrenceId, refresh]);
  async function mutate(operation: (signal: AbortSignal) => Promise<void>) {
    if (pending.current || !fresh) return;
    const controller = new AbortController();
    mutationController.current = controller;
    pending.current = true;
    mutationFailure.current = false;
    setBusy(true);
    setError('');
    try {
      await operation(controller.signal);
    } catch (cause) {
      mutationFailure.current = true;
      if (mountedScope.current === scope)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Decision update failed. Your draft is preserved.',
        );
    } finally {
      pending.current = false;
      if (mountedScope.current === scope) {
        setBusy(false);
        setRefresh((value) => value + 1);
      }
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) return;
    await mutate(async (signal) => {
      const fields = {
        title: draft.title.trim(),
        description: draft.description || null,
        rationale: draft.rationale || null,
        ...(page?.capabilities.manage
          ? {
              ownerMembershipId: draft.ownerMembershipId || null,
              agendaItemId: draft.agendaItemId || null,
            }
          : {}),
      };
      const payload = JSON.stringify(fields);
      const requestId =
        request.current?.payload === payload ? request.current.id : crypto.randomUUID();
      request.current = { payload, id: requestId };
      await businessRequest(editing ? `${path}/${editing.id}` : path, {
        method: editing ? 'PATCH' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...fields,
          occurrenceId,
          ...(editing ? { expectedRevision: editing.revision } : { requestId }),
        }),
      });
      if (mountedScope.current !== scope) return;
      request.current = null;
      setDraft(blank);
      setEditing(null);
      setFormOpen(false);
      setFeedback('Decision saved.');
    });
  }
  function edit(decision: Decision) {
    if (formOpen && !window.confirm('Replace the unsaved form with this decision?')) return;
    setEditing(decision);
    setDraft({
      title: decision.title,
      description: decision.description ?? '',
      rationale: decision.rationale ?? '',
      ownerMembershipId: decision.ownerMembershipId ?? '',
      agendaItemId: decision.agendaItemId ?? '',
    });
    setFormOpen(true);
  }
  function change(decision: Decision, value: { status?: DecisionStatus; archive?: true }) {
    if (
      !window.confirm(`${value.archive ? 'Archive' : labels[value.status!]} “${decision.title}”?`)
    )
      return;
    void mutate(async (signal) => {
      await businessRequest(`${path}/${decision.id}`, {
        method: 'PATCH',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...value, occurrenceId, expectedRevision: decision.revision }),
      });
      if (mountedScope.current === scope) setFeedback('Decision updated.');
    });
  }
  return (
    <section
      className="meeting-decision-register settings-card mt-5"
      aria-label="Meeting decision register"
    >
      <h2 className="text-xl font-semibold">Decisions</h2>
      <form
        className="artifact-filter mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setFilter((old) => ({ ...old, q: search }));
        }}
      >
        <label>
          Search decisions
          <input
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label>
          Status
          <select
            value={filter.status}
            onChange={(event) => setFilter((old) => ({ ...old, status: event.target.value }))}
          >
            <option value="">All statuses</option>
            {decisionStatuses.map((status) => (
              <option key={status} value={status}>
                {labels[status]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={filter.archived}
            onChange={(event) => setFilter((old) => ({ ...old, archived: event.target.checked }))}
          />{' '}
          Archived
        </label>
        <button type="submit" className="text-button">
          Search
        </button>
      </form>
      {loading && <p role="status">Loading decisions…</p>}
      {!fresh && page && <p role="status">Restoring decision register…</p>}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {error && (
        <button
          type="button"
          className="text-button"
          onClick={() => setRefresh((value) => value + 1)}
        >
          Retry decisions
        </button>
      )}
      {feedback && (
        <p role="status" aria-live="polite">
          {feedback}
        </p>
      )}
      {page && !page.capabilities.create && (
        <p className="mt-2 text-sm">Read-only decision register.</p>
      )}
      {page?.capabilities.create && !formOpen && (
        <button
          type="button"
          className="text-button mt-3"
          disabled={busy || !fresh}
          onClick={() => setFormOpen(true)}
        >
          Propose decision
        </button>
      )}
      {formOpen && page?.capabilities.create && (
        <form
          className="form-stack mt-3 grid gap-3"
          onSubmit={(event) => void submit(event)}
          aria-label={editing ? 'Edit decision' : 'Propose decision'}
        >
          <label>
            Title (required)
            <input
              required
              maxLength={200}
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
          </label>
          <label>
            Description
            <textarea
              maxLength={2000}
              value={draft.description}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </label>
          <label>
            Rationale
            <textarea
              maxLength={2000}
              value={draft.rationale}
              onChange={(event) => setDraft({ ...draft, rationale: event.target.value })}
            />
          </label>
          {page.capabilities.manage && (
            <>
              <label>
                Owner
                <select
                  value={draft.ownerMembershipId}
                  onChange={(event) =>
                    setDraft({ ...draft, ownerMembershipId: event.target.value })
                  }
                >
                  <option value="">Unassigned</option>
                  {page.owners.map((owner) => (
                    <option value={owner.id} key={owner.id}>
                      {owner.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Related agenda item
                <select
                  value={draft.agendaItemId}
                  onChange={(event) => setDraft({ ...draft, agendaItemId: event.target.value })}
                >
                  <option value="">No agenda link</option>
                  {agenda?.items.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <div className="flex flex-wrap gap-3">
            <button className="text-button" disabled={busy || !fresh}>
              Save decision
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Discard unsaved decision changes?')) {
                  setDraft(blank);
                  setEditing(null);
                  setFormOpen(false);
                }
              }}
            >
              Cancel
            </button>
          </div>
          {editing && (
            <p className="text-sm">
              Editing revision {editing.revision}. If another participant changed it, reopen the
              decision after reviewing the refreshed card.
            </p>
          )}
        </form>
      )}
      {page && !page.decisions.length && (
        <p className="mt-3">
          {filter.q || filter.status || filter.archived
            ? 'No matching decisions.'
            : 'No decisions yet.'}
        </p>
      )}
      {page?.decisions.map((decision) => (
        <DecisionCard
          key={decision.id}
          decision={decision}
          canManage={page.capabilities.manage}
          busy={busy || !fresh}
          onEdit={edit}
          onCreateTask={
            page.capabilities.create && !guest
              ? (decision) => {
                  window.dispatchEvent(
                    new CustomEvent('vaartiva:create-decision-task', {
                      detail: { meetingId, decisionId: decision.id, title: decision.title },
                    }),
                  );
                  document.getElementById('tasks')?.scrollIntoView({ block: 'start' });
                }
              : undefined
          }
          onChange={change}
        />
      ))}
      {page?.nextBefore && (
        <button
          type="button"
          className="text-button"
          disabled={busy || !fresh}
          onClick={() => {
            if (pending.current || !fresh) return;
            loadedRange.current.pages++;
            setFresh(false);
            setRefresh((value) => value + 1);
          }}
        >
          Load older decisions
        </button>
      )}
      {busy && <p role="status">Saving decision…</p>}
    </section>
  );
}
