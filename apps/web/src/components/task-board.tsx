'use client';

import { Icon } from './icon';
import { useId, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  taskStatuses,
  taskPriorities,
  taskTransitions,
  type Task,
  type TaskPage,
  type TaskStatus,
  type TaskPriority,
} from '@vaartiva/contracts/tasks';
import { subscribeArtifactEvents } from '../lib/artifact-events';
import { businessRequest } from '../lib/account-api';
import { getMeetingAgenda, type AgendaItem } from '../lib/meeting-api';

const labels: Record<TaskStatus, string> = {
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
  CANCELED: 'Canceled',
};
type Draft = {
  title: string;
  description: string;
  priority: TaskPriority;
  assigneeMembershipId: string;
  dueAt: string;
  decisionId: string;
  agendaItemId: string;
};
const blank: Draft = {
  title: '',
  description: '',
  priority: 'MEDIUM',
  assigneeMembershipId: '',
  dueAt: '',
  decisionId: '',
  agendaItemId: '',
};
export function TaskCard({
  task,
  busy,
  now = 0,
  onChange,
  onEdit,
  onUp,
}: {
  task: Task;
  busy: boolean;
  now?: number;
  onChange?: (task: Task, input: Record<string, unknown>) => void;
  onEdit?: (task: Task) => void;
  onUp?: () => void;
}) {
  const overdue =
    task.dueAt && !['DONE', 'CANCELED'].includes(task.status) && Date.parse(task.dueAt) < now;
  return (
    <article className="task-item" aria-label={`Task: ${task.title}`}>
      <h4 className="font-semibold break-words">{task.title}</h4>
      <p className="mt-1 text-sm">
        {task.priority.toLowerCase()} priority ·{' '}
        {task.assignee
          ? `${task.assignee.name}${task.assignee.active ? '' : ' (inactive)'}`
          : 'Unassigned'}
      </p>
      {task.dueAt && (
        <p className="text-sm">
          {overdue ? 'Overdue · ' : ''}
          <time dateTime={task.dueAt}>{new Date(task.dueAt).toLocaleString()}</time>
        </p>
      )}
      {task.meetingId && <p className="text-sm text-muted-foreground">Meeting task</p>}
      {task.decisionId && <p className="text-sm">Linked decision</p>}
      {task.agendaItemId && <p className="text-sm">Linked agenda item</p>}
      {task.description && (
        <details className="mt-2">
          <summary>Description</summary>
          <p className="whitespace-pre-wrap break-words">{task.description}</p>
        </details>
      )}
      {!task.archivedAt && (
        <div className="task-actions">
          {task.capabilities.transition && (
            <label className="text-sm">
              Move task
              <select
                aria-label={`Move ${task.title}`}
                value={task.status}
                disabled={busy}
                onChange={(event) => onChange?.(task, { status: event.target.value })}
              >
                <option value={task.status}>{labels[task.status]}</option>
                {taskTransitions[task.status].map((status) => (
                  <option key={status} value={status}>
                    {labels[status]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {task.capabilities.update && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onEdit?.(task)}
            >
              Edit task
            </button>
          )}
          {task.capabilities.manage && onUp && (
            <button type="button" className="text-button" disabled={busy} onClick={onUp}>
              Move up
            </button>
          )}
          {task.capabilities.manage && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onChange?.(task, { archive: true })}
            >
              Archive task
            </button>
          )}
        </div>
      )}
    </article>
  );
}
export function TaskBoard({
  workspaceId,
  meetingId,
  occurrenceId,
}: {
  workspaceId: string;
  meetingId?: string;
  occurrenceId?: string;
}) {
  const [page, setPage] = useState<TaskPage | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(0);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank);
  const [editing, setEditing] = useState<Task | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [agendaItems, setAgendaItems] = useState<AgendaItem[]>([]);
  const [filter, setFilter] = useState({
    q: '',
    status: '',
    priority: '',
    assignee: '',
    creator: '',
    overdue: false,
    upcoming: false,
    dueFrom: '',
    dueTo: '',
    archived: false,
  });
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(false);
  const depth = useRef(1);
  const request = useRef<{ payload: string; id: string } | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const path = `/api/business/workspaces/${encodeURIComponent(workspaceId)}/tasks`;
  const scope = { ...(meetingId ? { meetingId } : {}), ...(occurrenceId ? { occurrenceId } : {}) };
  const [moreFilters, setMoreFilters] = useState(false);
  const filterId = useId();
  const advancedCount = Object.entries(filter).filter(
    ([key, value]) => key !== 'q' && key !== 'status' && value,
  ).length;
  const params = new URLSearchParams({
    ...scope,
    ...(filter.q ? { q: filter.q } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.priority ? { priority: filter.priority } : {}),
    ...(filter.assignee ? { assigneeMembershipId: filter.assignee } : {}),
    ...(filter.creator ? { creatorMembershipId: filter.creator } : {}),
    ...(filter.overdue ? { overdue: 'true' } : {}),
    ...(filter.upcoming ? { upcoming: 'true' } : {}),
    ...(filter.dueFrom ? { dueFrom: new Date(filter.dueFrom).toISOString() } : {}),
    ...(filter.dueTo ? { dueTo: new Date(filter.dueTo).toISOString() } : {}),
    ...(filter.archived ? { archived: 'true' } : {}),
  });
  const url = `${path}?${params}`;
  const eventUrl = `${path}/events?${new URLSearchParams(scope)}`;
  const resource = useRef(url);
  useEffect(() => {
    if (resource.current !== url) {
      resource.current = url;
      depth.current = 1;
      setPage(null);
    }
    let active = true,
      working = false,
      again = false;
    const controller = new AbortController();
    async function reconcile() {
      if (!active) return;
      if (working) {
        again = true;
        return;
      }
      working = true;
      setFresh(false);
      try {
        const tasks: Task[] = [];
        let result: TaskPage;
        let offset: number | null = 0;
        let pages = 0;
        do {
          result = await businessRequest<TaskPage>(`${url}&offset=${offset}`, {
            signal: controller.signal,
          });
          tasks.push(...result.tasks);
          offset = result.nextOffset;
          pages++;
        } while (offset !== null && pages < depth.current);
        if (active && !again) {
          setPage({ ...result, tasks });
          setLoadError('');
          setClock(Date.now());
          setFresh(true);
        }
      } catch (cause) {
        if (active) {
          setPage(null);
          setLoadError(cause instanceof Error ? cause.message : 'Tasks unavailable.');
        }
      } finally {
        working = false;
        if (again && active) {
          again = false;
          void reconcile();
        }
      }
    }
    const unsubscribe = subscribeArtifactEvents(eventUrl, () => void reconcile());
    const update = () => void reconcile();
    const visible = () => {
      if (document.visibilityState === 'visible') update();
    };
    window.addEventListener('online', update);
    window.addEventListener('vaartiva:meeting-reconcile', update);
    document.addEventListener('visibilitychange', visible);
    const fallback = setInterval(update, 15000);
    void reconcile();
    return () => {
      active = false;
      controller.abort();
      unsubscribe();
      clearInterval(fallback);
      window.removeEventListener('online', update);
      window.removeEventListener('vaartiva:meeting-reconcile', update);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [url, eventUrl, refresh]);
  useEffect(
    () => () => {
      mutation.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const linked = (event: Event) => {
      const detail = (
        event as CustomEvent<{ meetingId: string; decisionId: string; title: string }>
      ).detail;
      if (detail.meetingId !== meetingId || pending.current) return;
      setDraft({ ...blank, title: detail.title, decisionId: detail.decisionId });
      setEditing(null);
      setFormOpen(true);
    };
    window.addEventListener('vaartiva:create-decision-task', linked);
    return () => window.removeEventListener('vaartiva:create-decision-task', linked);
  }, [meetingId]);
  useEffect(() => {
    if (!meetingId || !formOpen) return;
    let active = true;
    getMeetingAgenda(meetingId, occurrenceId)
      .then((agenda) => {
        if (active) setAgendaItems(agenda.items);
      })
      .catch(() => {
        if (active) setAgendaItems([]);
      });
    return () => {
      active = false;
    };
  }, [meetingId, occurrenceId, formOpen]);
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
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Task change failed. Review the refreshed board and retry.',
        );
    } finally {
      pending.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
        setFresh(false);
        setRefresh((value) => value + 1);
      }
    }
  }
  function change(task: Task, input: Record<string, unknown>) {
    void mutate(async (signal) => {
      await businessRequest(`${path}/${task.id}`, {
        method: 'PATCH',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scope, ...input, expectedRevision: task.revision }),
      });
      setNotice('Task updated.');
    });
  }
  function edit(task: Task) {
    setEditing(task);
    setDraft({
      title: task.title,
      description: task.description ?? '',
      priority: task.priority,
      assigneeMembershipId: task.assigneeMembershipId ?? '',
      dueAt: task.dueAt
        ? new Date(Date.parse(task.dueAt) - new Date(task.dueAt).getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 16)
        : '',
      decisionId: task.decisionId ?? '',
      agendaItemId: task.agendaItemId ?? '',
    });
    setFormOpen(true);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await mutate(async (signal) => {
      const fields = {
        title: draft.title.trim(),
        description: draft.description || null,
        dueAt: draft.dueAt ? new Date(draft.dueAt).toISOString() : null,
        decisionId: draft.decisionId || null,
        agendaItemId: draft.agendaItemId || null,
        ...(page?.capabilities.manage
          ? { priority: draft.priority, assigneeMembershipId: draft.assigneeMembershipId || null }
          : {}),
      };
      const payload = JSON.stringify({ ...scope, ...fields });
      const requestId =
        request.current?.payload === payload ? request.current.id : crypto.randomUUID();
      request.current = { payload, id: requestId };
      await businessRequest(editing ? `${path}/${editing.id}` : path, {
        method: editing ? 'PATCH' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scope,
          ...fields,
          ...(editing ? { expectedRevision: editing.revision } : { requestId }),
        }),
      });
      request.current = null;
      setDraft(blank);
      setEditing(null);
      setFormOpen(false);
      setNotice('Task saved.');
    });
  }
  return (
    <section
      id="tasks"
      className="settings-card task-board mt-5 min-w-0"
      aria-label={meetingId ? 'Meeting task board' : 'Workspace task board'}
    >
      <h2 className="text-xl font-semibold">Tasks</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {meetingId
          ? 'Only tasks for this meeting occurrence.'
          : 'Workspace tasks. Open a meeting to see its confidential tasks.'}
      </p>
      <div className="artifact-filter mt-3 flex flex-wrap gap-3">
        <label>
          Search tasks
          <input
            placeholder="Find by title"
            type="search"
            maxLength={100}
            value={filter.q}
            onChange={(event) => setFilter({ ...filter, q: event.target.value })}
          />
        </label>
        <label>
          Status
          <select
            value={filter.status}
            onChange={(event) => setFilter({ ...filter, status: event.target.value })}
          >
            <option value="">All</option>
            {taskStatuses.map((status) => (
              <option key={status} value={status}>
                {labels[status]}
              </option>
            ))}
          </select>
        </label>
        <div className="task-filters">
          <button
            type="button"
            className="secondary-button"
            aria-expanded={moreFilters}
            aria-controls={filterId}
            onClick={() => setMoreFilters(!moreFilters)}
          >
            <Icon name="filter" />
            More filters {advancedCount > 0 && '· ' + advancedCount + ' active'}
          </button>
          <div id={filterId} hidden={!moreFilters} className="flex flex-wrap gap-3">
            <label>
              Priority
              <select
                value={filter.priority}
                onChange={(event) => setFilter({ ...filter, priority: event.target.value })}
              >
                <option value="">All</option>
                {taskPriorities.map((priority) => (
                  <option key={priority}>{priority}</option>
                ))}
              </select>
            </label>
            <label>
              Assignment
              <select
                value={filter.assignee}
                onChange={(event) => setFilter({ ...filter, assignee: event.target.value })}
              >
                <option value="">All</option>
                {page && <option value={page.myMembershipId}>My tasks</option>}
                <option value="unassigned">Unassigned</option>
                {page?.members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Creator
              <select
                value={filter.creator}
                onChange={(event) => setFilter({ ...filter, creator: event.target.value })}
              >
                <option value="">All creators</option>
                {page && <option value={page.myMembershipId}>Created by me</option>}
                {page?.members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={filter.overdue}
                onChange={(event) =>
                  setFilter({ ...filter, overdue: event.target.checked, upcoming: false })
                }
              />{' '}
              Overdue
            </label>
            <label>
              <input
                type="checkbox"
                checked={filter.upcoming}
                onChange={(event) =>
                  setFilter({
                    ...filter,
                    upcoming: event.target.checked,
                    overdue: false,
                    dueFrom: '',
                    dueTo: '',
                  })
                }
              />{' '}
              Upcoming
            </label>
            <label>
              Due from (local)
              <input
                type="datetime-local"
                value={filter.dueFrom}
                onChange={(event) =>
                  setFilter({ ...filter, dueFrom: event.target.value, upcoming: false })
                }
              />
            </label>
            <label>
              Due until (local)
              <input
                type="datetime-local"
                value={filter.dueTo}
                onChange={(event) =>
                  setFilter({ ...filter, dueTo: event.target.value, upcoming: false })
                }
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={filter.archived}
                onChange={(event) => setFilter({ ...filter, archived: event.target.checked })}
              />{' '}
              Archived
            </label>
          </div>
        </div>
      </div>
      {(error || loadError) && (
        <p role="alert" className="form-error mt-3">
          {error || loadError}
        </p>
      )}
      {!fresh && !loadError && <p role="status">Refreshing tasks…</p>}
      {notice && (
        <p role="status" className="mt-2">
          {notice}
        </p>
      )}
      <button
        type="button"
        className="text-button mt-2"
        onClick={() => {
          setError('');
          setRefresh((value) => value + 1);
        }}
      >
        Refresh tasks
      </button>
      {page?.capabilities.create && !formOpen && (
        <button
          type="button"
          className="secondary-button m-3"
          disabled={busy || !fresh}
          onClick={() => {
            setEditing(null);
            setDraft(blank);
            setFormOpen(true);
          }}
        >
          Create task
        </button>
      )}
      {formOpen && page && (
        <form
          className="form-stack mt-4 grid gap-3"
          onSubmit={(event) => void submit(event)}
          aria-label={editing ? 'Edit task' : 'Create task'}
        >
          <label>
            Task title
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
            Due at (your local timezone)
            <input
              type="datetime-local"
              value={draft.dueAt}
              onChange={(event) => setDraft({ ...draft, dueAt: event.target.value })}
            />
          </label>
          {page.capabilities.manage && (
            <>
              <label>
                Priority
                <select
                  value={draft.priority}
                  onChange={(event) =>
                    setDraft({ ...draft, priority: event.target.value as TaskPriority })
                  }
                >
                  {taskPriorities.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
              <label>
                Assignee
                <select
                  aria-label="Assignee"
                  value={draft.assigneeMembershipId}
                  onChange={(event) =>
                    setDraft({ ...draft, assigneeMembershipId: event.target.value })
                  }
                >
                  <option value="">Unassigned</option>
                  {page.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {meetingId && (
            <label>
              Related agenda item
              <select
                aria-label="Related agenda item"
                value={draft.agendaItemId}
                onChange={(event) => setDraft({ ...draft, agendaItemId: event.target.value })}
              >
                <option value="">No agenda link</option>
                {agendaItems.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {draft.decisionId && <p>Linked to the selected meeting decision.</p>}
          <div className="flex gap-3">
            <button className="text-button" disabled={busy || !fresh}>
              {busy ? 'Saving…' : 'Save task'}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setFormOpen(false);
                setEditing(null);
              }}
            >
              Cancel
            </button>
          </div>
          {editing && (
            <p className="text-sm">
              Editing revision {editing.revision}. A conflict preserves this draft; reopen the
              refreshed task to use its latest revision.
            </p>
          )}
        </form>
      )}
      {page && (
        <div className="task-columns mt-4 grid gap-4">
          {taskStatuses
            .filter((status) => !filter.status || filter.status === status)
            .map((status) => {
              const tasks = page.tasks.filter((task) => task.status === status);
              return (
                <section
                  key={status}
                  data-column={status}
                  aria-label={`${labels[status]} tasks`}
                  className="min-w-0"
                >
                  <h3 className="font-semibold">
                    {labels[status]} ({page.counts[status]})
                  </h3>
                  <div className="mt-3 grid gap-3">
                    {!tasks.length && (
                      <p className="text-sm">
                        {page.counts[status] > 0
                          ? 'Load more tasks to view this column.'
                          : 'No tasks.'}
                      </p>
                    )}
                    {tasks.map((task, index) => (
                      <TaskCard
                        key={task.id}
                        task={task}
                        now={clock}
                        busy={busy || !fresh}
                        onChange={change}
                        onEdit={edit}
                        onUp={
                          index > 0
                            ? () =>
                                change(task, {
                                  beforeTaskId: tasks[index - 1]!.id,
                                  expectedTargetRevision: tasks[index - 1]!.revision,
                                })
                            : undefined
                        }
                      />
                    ))}
                  </div>
                </section>
              );
            })}
        </div>
      )}
      {page?.nextOffset !== null && page?.nextOffset !== undefined && (
        <button
          type="button"
          className="text-button mt-3"
          disabled={busy || !fresh}
          onClick={() => {
            depth.current++;
            setRefresh((value) => value + 1);
          }}
        >
          Load more tasks
        </button>
      )}
    </section>
  );
}
