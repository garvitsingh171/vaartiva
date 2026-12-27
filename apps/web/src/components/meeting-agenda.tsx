'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { subscribeArtifactEvents } from '../lib/artifact-events';
import {
  addAgendaItem,
  changeAgendaItem,
  getMeetingAgenda,
  getGuestMeetingAgenda,
  guestMeetingAgendaEventsUrl,
  meetingAgendaEventsUrl,
  removeAgendaItem,
  reorderAgendaItems,
  type MeetingAgenda as Agenda,
} from '../lib/meeting-api';

const labels: Record<string, string> = {
  PENDING: 'Pending',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  SKIPPED: 'Skipped',
};

export function MeetingAgenda({
  meetingId,
  occurrenceId,
  canManage,
  guest = false,
}: {
  meetingId: string;
  occurrenceId?: string;
  canManage: boolean;
  guest?: boolean;
}) {
  const [agenda, setAgenda] = useState<Agenda | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [minutes, setMinutes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const fetchAgenda = useCallback(
    () => (guest ? getGuestMeetingAgenda() : getMeetingAgenda(meetingId, occurrenceId)),
    [guest, meetingId, occurrenceId],
  );

  const reload = useCallback(async () => {
    setAgenda(await fetchAgenda());
    setLoadError('');
  }, [fetchAgenda]);

  const loadFailed = useCallback((cause: unknown) => {
    setAgenda(null);
    setLoadError(
      cause instanceof TypeError
        ? 'Could not reach the agenda. Check your connection and refresh.'
        : cause instanceof Error
          ? cause.message
          : 'Could not load the agenda.',
    );
  }, []);

  useEffect(() => {
    let active = true;
    const eventsUrl = guest
      ? guestMeetingAgendaEventsUrl
      : meetingAgendaEventsUrl(meetingId, occurrenceId);
    let refreshing = false;
    let refreshAgain = false;
    const read = () => {
      if (refreshing) {
        refreshAgain = true;
        return;
      }
      refreshing = true;
      void fetchAgenda()
        .then((result) => {
          if (!active) return;
          setAgenda(result);
          setLoadError('');
        })
        .catch((cause: unknown) => {
          if (active) loadFailed(cause);
        })
        .finally(() => {
          if (!active) return;
          setLoading(false);
          refreshing = false;
          if (refreshAgain) {
            refreshAgain = false;
            read();
          }
        });
    };
    const reconcile = () => {
      window.dispatchEvent(new Event('vaartiva:meeting-reconcile'));
      read();
    };
    read();
    window.addEventListener('online', read);
    const unsubscribe = subscribeArtifactEvents(eventsUrl, reconcile);
    return () => {
      active = false;
      window.removeEventListener('online', read);
      unsubscribe();
    };
  }, [guest, meetingId, occurrenceId, fetchAgenda, loadFailed]);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      await reload();
    } catch (cause) {
      try {
        await reload();
      } catch {
        // Keep the original mutation error visible.
      }
      setError(cause instanceof Error ? cause.message : 'Could not update the agenda.');
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    await run(async () => {
      await addAgendaItem(
        meetingId,
        occurrenceId,
        clean,
        description || null,
        minutes ? Number(minutes) : null,
      );
      setTitle('');
      setDescription('');
      setMinutes('');
    });
  }

  async function move(index: number, offset: -1 | 1) {
    if (!agenda) return;
    const target = index + offset;
    if (target < 0 || target >= agenda.items.length) return;
    const itemIds = agenda.items.map((item) => item.id);
    [itemIds[index], itemIds[target]] = [itemIds[target]!, itemIds[index]!];
    await run(() => reorderAgendaItems(meetingId, occurrenceId, itemIds, agenda.revision));
  }

  return (
    <section className="agenda settings-card mt-6" aria-labelledby="meeting-agenda-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="meeting-agenda-heading" className="text-xl font-semibold">
            Agenda
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {canManage ? 'Shared agenda for this meeting.' : 'Read-only shared agenda.'}
          </p>
        </div>
        <button
          type="button"
          className="text-button"
          disabled={loading || busy}
          onClick={() => void reload().catch(loadFailed)}
        >
          Refresh
        </button>
      </div>
      {loading && (
        <p className="mt-4" role="status">
          Loading agenda…
        </p>
      )}
      {(error || loadError) && (
        <p className="form-error mt-4" role="alert">
          {error || loadError}
        </p>
      )}
      {!loading && agenda && (
        <>
          <p className="mt-4 text-sm" aria-live="polite">
            {agenda.items.filter((item) => item.status === 'COMPLETED').length} of{' '}
            {agenda.items.length} items completed
          </p>
          {agenda.items.length === 0 ? (
            <div className="empty-copy">
              <strong>No agenda items yet.</strong>
              <p>
                {canManage
                  ? 'Add the first topic below to guide the discussion.'
                  : 'Topics will appear here when a host adds them.'}
              </p>
            </div>
          ) : (
            <ol className="agenda-list" aria-label="Meeting agenda items">
              {agenda.items.map((item, index) => (
                <li key={item.id} data-state={item.status}>
                  <span className="agenda-number" aria-hidden="true">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      {editingId === item.id && canManage ? (
                        <form
                          className="flex flex-wrap gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void run(async () => {
                              await changeAgendaItem(
                                meetingId,
                                occurrenceId,
                                item.id,
                                agenda.revision,
                                { title: editingTitle },
                              );
                              setEditingId(null);
                            });
                          }}
                        >
                          <label className="sr-only" htmlFor={`agenda-title-${item.id}`}>
                            Edit {item.title}
                          </label>
                          <input
                            id={`agenda-title-${item.id}`}
                            className="input-field min-w-0 flex-1"
                            value={editingTitle}
                            maxLength={200}
                            onChange={(event) => setEditingTitle(event.target.value)}
                            required
                          />
                          <button className="primary-button" type="submit" disabled={busy}>
                            Save
                          </button>
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <h3 className="font-medium">
                          {index + 1}. {item.title}
                        </h3>
                      )}
                      {item.description && (
                        <p className="mt-2 whitespace-pre-wrap text-sm">{item.description}</p>
                      )}
                      <p className="mt-1 text-sm text-muted-foreground">
                        {labels[item.status]}
                        {item.estimatedMinutes ? ` · ${item.estimatedMinutes} min` : ''}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="sr-only" htmlFor={`agenda-status-${item.id}`}>
                          Status for {item.title}
                        </label>
                        <select
                          id={`agenda-status-${item.id}`}
                          className="input-field w-auto"
                          value={item.status}
                          disabled={busy}
                          onChange={(event) =>
                            void run(() =>
                              changeAgendaItem(meetingId, occurrenceId, item.id, agenda.revision, {
                                status: event.target.value as typeof item.status,
                              }),
                            )
                          }
                        >
                          {Object.entries(labels).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="text-button"
                          aria-label={`Move ${item.title} up`}
                          disabled={busy || index === 0}
                          onClick={() => void move(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          aria-label={`Move ${item.title} down`}
                          disabled={busy || index === agenda.items.length - 1}
                          onClick={() => void move(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(item.id);
                            setEditingTitle(item.title);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            void run(() =>
                              removeAgendaItem(meetingId, occurrenceId, item.id, agenda.revision),
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {canManage && (
            <form
              className="mt-5 flex flex-col gap-3 sm:flex-row"
              onSubmit={(event) => void add(event)}
            >
              <label className="sr-only" htmlFor="agenda-new-item">
                New agenda item
              </label>
              <input
                id="agenda-new-item"
                className="input-field min-w-0 flex-1"
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Add an agenda item"
                required
              />
              <label className="sr-only" htmlFor="agenda-new-description">
                Item description (optional)
              </label>
              <input
                id="agenda-new-description"
                className="input-field min-w-0 flex-1"
                value={description}
                maxLength={2000}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Description (optional)"
              />
              <label className="sr-only" htmlFor="agenda-new-minutes">
                Estimated minutes (optional)
              </label>
              <input
                id="agenda-new-minutes"
                className="input-field w-28"
                type="number"
                min={1}
                max={1440}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
                placeholder="Minutes"
              />
              <button type="submit" className="primary-button" disabled={busy || !title.trim()}>
                Add item
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
