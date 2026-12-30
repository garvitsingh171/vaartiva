'use client';
import { displayLabel } from '../lib/presentation';
import { playCue } from '../lib/sounds';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  pollTransitions,
  type Poll,
  type PollPage,
  type PollStatus,
  type NamedBallotPage,
} from '@vaartiva/contracts/polls';
import { subscribeArtifactEvents, artifactEventsUrl } from '../lib/artifact-events';
import { SurfaceDialog } from './surface-dialog';
import { businessRequest } from '../lib/account-api';

function NamedBallots({
  poll,
  meetingId,
  occurrenceId,
}: {
  poll: Poll;
  meetingId: string;
  occurrenceId?: string;
}) {
  const [page, setPage] = useState<NamedBallotPage | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function load() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const request = new AbortController();
    controller.current = request;
    try {
      const query = new URLSearchParams({
        offset: String(page?.nextOffset ?? 0),
        ...(occurrenceId ? { occurrenceId } : {}),
      });
      const result = await businessRequest<NamedBallotPage>(
        `/api/business/meetings/${meetingId}/polls/${poll.id}/ballots?${query}`,
        { signal: request.signal },
      );
      setPage({
        ballots: [...(page?.ballots ?? []), ...result.ballots],
        nextOffset: result.nextOffset,
      });
    } catch (cause) {
      if (!request.signal.aborted) {
        setPage(null);
        setError(cause instanceof Error ? cause.message : 'Named ballots unavailable.');
      }
    } finally {
      pending.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="mt-3" aria-label="Named ballot results">
      <p className="text-sm">
        Named ballots disclose voter attribution and selections to the permitted results audience
        after closing.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {page?.ballots.map((ballot) => (
        <p key={ballot.membershipId} className="text-sm mt-2">
          {ballot.name}:{' '}
          {ballot.optionIds
            .map(
              (id) =>
                poll.options.find((option) => option.id === id)?.label ?? 'Unavailable option',
            )
            .join(', ')}
        </p>
      ))}
      {(!page || page.nextOffset !== null) && (
        <button type="button" className="text-button" disabled={busy} onClick={() => void load()}>
          {page ? 'Load more named ballots' : 'View named ballots'}
        </button>
      )}
    </div>
  );
}
type Draft = {
  question: string;
  description: string;
  options: string;
  selectionMode: 'SINGLE' | 'MULTIPLE';
  anonymous: boolean;
  resultVisibility: 'AFTER_CLOSE' | 'HOST_ONLY';
  maxSelections: number;
  closesAt: string;
};
const blank: Draft = {
  question: '',
  description: '',
  options: '',
  selectionMode: 'SINGLE',
  anonymous: true,
  resultVisibility: 'AFTER_CLOSE',
  maxSelections: 2,
  closesAt: '',
};
export function PollCard({
  poll,
  busy,
  onVote,
  onStatus,
  onEdit,
  meetingId,
  occurrenceId,
}: {
  meetingId?: string;
  occurrenceId?: string;
  poll: Poll;
  busy: boolean;
  onVote?: (poll: Poll, ids: string[]) => void;
  onStatus?: (poll: Poll, status: PollStatus) => void;
  onEdit?: (poll: Poll) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <article
      className="rounded-lg border border-border p-4 mt-3"
      aria-label={`Poll: ${poll.question}`}
    >
      <h3 className="font-semibold break-words">{poll.question}</h3>
      <p className="text-sm">
        {displayLabel(poll.status)} · {poll.anonymous ? 'Participant-anonymous' : 'Named'} ·{' '}
        {poll.selectionMode === 'SINGLE'
          ? 'Choose one'
          : `Choose ${poll.minSelections}–${poll.maxSelections}`}
      </p>
      {poll.description && (
        <p className="whitespace-pre-wrap break-words mt-2">{poll.description}</p>
      )}
      {poll.closesAt && (
        <p className="text-sm">
          Voting deadline:{' '}
          <time dateTime={poll.closesAt}>{new Date(poll.closesAt).toLocaleString()}</time>
        </p>
      )}
      {!poll.anonymous && (
        <p className="text-sm">
          Voter names and choices are visible to the permitted results audience after closing.
        </p>
      )}
      {poll.anonymous && (
        <p className="text-sm text-muted-foreground">
          Other participants and hosts see aggregates after closing. Server administrators can
          technically correlate stored ballots.
        </p>
      )}
      {!poll.results && (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            onVote?.(poll, selected);
          }}
        >
          <fieldset disabled={busy || !poll.capabilities.vote || Boolean(poll.myVote)}>
            <legend>Options</legend>
            {poll.options.map((option) => (
              <label key={option.id} className="flex gap-2 items-center mt-2">
                <input
                  type={poll.selectionMode === 'SINGLE' ? 'radio' : 'checkbox'}
                  name={`poll-${poll.id}`}
                  value={option.id}
                  checked={(poll.myVote?.optionIds ?? selected).includes(option.id)}
                  onChange={(event) =>
                    setSelected((old) =>
                      poll.selectionMode === 'SINGLE'
                        ? [option.id]
                        : event.target.checked
                          ? [...old, option.id]
                          : old.filter((id) => id !== option.id),
                    )
                  }
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          {poll.capabilities.vote && !poll.myVote && (
            <button
              className="text-button mt-3"
              disabled={
                busy || selected.length < poll.minSelections || selected.length > poll.maxSelections
              }
            >
              Submit final vote
            </button>
          )}
        </form>
      )}
      {poll.myVote && (
        <p role="status" className="mt-2">
          Your final vote was submitted. It cannot be changed.
        </p>
      )}
      {!poll.results && (
        <p className="text-sm mt-2">
          {poll.resultVisibility === 'HOST_ONLY'
            ? 'Results are restricted to meeting hosts after closing.'
            : 'Results are available after closing.'}
        </p>
      )}
      {poll.results && (
        <div aria-label="Poll results" className="mt-3">
          <p>
            {poll.results.ballotCount} {poll.results.ballotCount === 1 ? 'ballot' : 'ballots'} ·{' '}
            {poll.results.selectionCount}{' '}
            {poll.results.selectionCount === 1 ? 'selection' : 'selections'}
          </p>
          {!poll.results.ballotCount && <p>No votes received.</p>}
          <ul>
            {poll.options.map((option) => {
              const count =
                poll.results!.options.find((result) => result.optionId === option.id)?.count ?? 0;
              return (
                <li key={option.id}>
                  {option.label}: {count} (
                  {poll.results!.ballotCount
                    ? Math.round((count / poll.results!.ballotCount) * 100)
                    : 0}
                  % of voters)
                  <progress
                    className="poll-result"
                    aria-label={option.label}
                    value={count}
                    max={poll.results!.ballotCount || 1}
                  />
                </li>
              );
            })}
          </ul>
          {poll.selectionMode === 'MULTIPLE' && (
            <p className="text-sm">Multiple-choice percentages may total more than 100%.</p>
          )}
        </div>
      )}
      {poll.results && !poll.anonymous && meetingId && (
        <NamedBallots poll={poll} meetingId={meetingId} occurrenceId={occurrenceId} />
      )}
      {poll.capabilities.manage && (
        <div className="flex gap-3 flex-wrap mt-3">
          {poll.status === 'DRAFT' && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => onEdit?.(poll)}
            >
              Edit poll
            </button>
          )}
          {pollTransitions[poll.status].map((status) => (
            <button
              key={status}
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                if (
                  status !== 'CANCELED' ||
                  window.confirm('Cancel this poll? Voting cannot be reopened.')
                )
                  onStatus?.(poll, status);
              }}
            >
              {status === 'OPEN' ? 'Open poll' : status === 'CLOSED' ? 'Close poll' : 'Cancel poll'}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
export function MeetingPolls({
  meetingId,
  occurrenceId,
  workspaceId,
  onNotice,
}: {
  onNotice?: (message: string) => void;
  workspaceId: string;
  meetingId: string;
  occurrenceId?: string;
}) {
  const previous = useRef<Map<string, string> | null>(null);
  const [page, setPage] = useState<PollPage | null>(null),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [busy, setBusy] = useState(false),
    [fresh, setFresh] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<Draft>(blank),
    [editing, setEditing] = useState<Poll | null>(null),
    [formOpen, setFormOpen] = useState(false),
    [limit, setLimit] = useState(1);
  const pending = useRef(false),
    request = useRef<{ payload: string; id: string } | null>(null),
    mutation = useRef<AbortController | null>(null),
    ballots = useRef(new Map<string, { payload: string; id: string }>());
  const path = `/api/business/meetings/${encodeURIComponent(meetingId)}/polls`;
  const query = occurrenceId ? `occurrenceId=${encodeURIComponent(occurrenceId)}` : '';
  useEffect(() => {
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
        let result: PollPage;
        const polls: Poll[] = [];
        let offset: number | null = 0,
          pages = 0;
        do {
          result = await businessRequest<PollPage>(`${path}?${query}&offset=${offset}`, {
            signal: controller.signal,
          });
          polls.push(...result.polls);
          offset = result.nextOffset;
          pages++;
        } while (offset !== null && pages < limit);
        if (active && !again) {
          if (onNotice) {
            const before = previous.current;
            const opened = polls.find((p) => p.status === 'OPEN' && before?.get(p.id) !== 'OPEN');
            const closed = polls.find((p) => p.results && before?.get(p.id) === 'OPEN');
            if (opened) {
              onNotice('Poll open · ' + opened.question);
              if (before) void playCue('poll', opened.id);
            } else if (closed) {
              onNotice('Results ready · ' + closed.question);
              void playCue('results', closed.id);
            } else if (
              before &&
              polls.some((p) => before.get(p.id) === 'OPEN' && p.status !== 'OPEN')
            )
              onNotice('');
            previous.current = new Map(polls.map((p) => [p.id, p.status]));
          }
          setPage({ ...result, polls });
          setLoadError('');
          setFresh(true);
        }
      } catch (cause) {
        if (active) {
          setPage(null);
          setLoadError(cause instanceof Error ? cause.message : 'Polls unavailable.');
        }
      } finally {
        working = false;
        if (active && again) {
          again = false;
          void reconcile();
        }
      }
    }
    const update = () => void reconcile(),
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
    const timer = setInterval(update, 5000);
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
  }, [path, query, refresh, limit, workspaceId, meetingId, occurrenceId, onNotice]);
  useEffect(() => () => mutation.current?.abort(), []);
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
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Poll operation failed.');
    } finally {
      pending.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
        setFresh(false);
        setRefresh((value) => value + 1);
      }
    }
  }
  function status(poll: Poll, status: PollStatus) {
    void mutate(async (signal) => {
      await businessRequest(`${path}/${poll.id}`, {
        method: 'PATCH',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, expectedRevision: poll.revision, occurrenceId }),
      });
    });
  }
  function vote(poll: Poll, optionIds: string[]) {
    void mutate(async (signal) => {
      const payload = JSON.stringify([...optionIds].sort()),
        prior = ballots.current.get(poll.id),
        id = prior?.payload === payload ? prior.id : crypto.randomUUID();
      ballots.current.set(poll.id, { payload, id });
      await businessRequest(`${path}/${poll.id}/vote`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optionIds, requestId: id, occurrenceId }),
      });
    });
  }
  function edit(poll: Poll) {
    setEditing(poll);
    setDraft({
      question: poll.question,
      description: poll.description ?? '',
      options: poll.options.map((option) => option.label).join('\n'),
      selectionMode: poll.selectionMode,
      anonymous: poll.anonymous,
      resultVisibility: poll.resultVisibility,
      maxSelections: poll.maxSelections,
      closesAt: poll.closesAt
        ? new Date(Date.parse(poll.closesAt) - new Date(poll.closesAt).getTimezoneOffset() * 60000)
            .toISOString()
            .slice(0, 16)
        : '',
    });
    setFormOpen(true);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await mutate(async (signal) => {
      const fields = {
        question: draft.question.trim(),
        description: draft.description || null,
        options: draft.options
          .split('\n')
          .map((option) => option.trim())
          .filter(Boolean),
        selectionMode: draft.selectionMode,
        anonymous: draft.anonymous,
        resultVisibility: draft.resultVisibility,
        minSelections: 1,
        maxSelections: draft.selectionMode === 'SINGLE' ? 1 : draft.maxSelections,
        closesAt: draft.closesAt ? new Date(draft.closesAt).toISOString() : null,
      };
      const payload = JSON.stringify(fields);
      const id = request.current?.payload === payload ? request.current.id : crypto.randomUUID();
      request.current = { payload, id };
      await businessRequest(editing ? `${path}/${editing.id}` : path, {
        method: editing ? 'PATCH' : 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fields,
          occurrenceId,
          ...(editing ? { expectedRevision: editing.revision } : { requestId: id }),
        }),
      });
      request.current = null;
      setFormOpen(false);
      setDraft(blank);
      setEditing(null);
    });
  }
  return (
    <section className="settings-card mt-5" aria-label="Meeting polls">
      {!onNotice && <h2 className="text-xl font-semibold">Polls</h2>}
      <p className="text-sm">
        Registered meeting members can vote during the call. Votes are final.
      </p>
      {(error || loadError) && (
        <p role="alert" className="form-error mt-2">
          {error || loadError}
        </p>
      )}
      {!fresh && <p role="status">Refreshing polls…</p>}
      <button
        type="button"
        className="text-button mt-2"
        onClick={() => {
          setError('');
          setRefresh((v) => v + 1);
        }}
      >
        Refresh polls
      </button>
      {page?.capabilities.create && !formOpen && (
        <button
          type="button"
          className="text-button m-3"
          disabled={busy || !fresh}
          onClick={() => {
            setEditing(null);
            setDraft(blank);
            setFormOpen(true);
          }}
        >
          Create poll
        </button>
      )}
      {formOpen && page?.capabilities.create && (
        <SurfaceDialog
          label={editing ? 'Edit poll' : 'Create poll'}
          busy={busy}
          onDismiss={() => setFormOpen(false)}
        >
          <h2>{editing ? 'Edit poll' : 'Create poll'}</h2>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <form
            className="form-stack mt-3 grid gap-3"
            aria-label={editing ? 'Edit poll' : 'Create poll'}
            onSubmit={(event) => void submit(event)}
          >
            <label>
              Question
              <input
                required
                maxLength={200}
                value={draft.question}
                onChange={(event) => setDraft({ ...draft, question: event.target.value })}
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
              Options (one per line, 2–10)
              <textarea
                required
                value={draft.options}
                maxLength={2010}
                onChange={(event) => setDraft({ ...draft, options: event.target.value })}
              />
            </label>
            <label>
              Selection mode
              <select
                aria-label="Selection mode"
                value={draft.selectionMode}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    selectionMode: event.target.value as Draft['selectionMode'],
                  })
                }
              >
                <option value="SINGLE">Single choice</option>
                <option value="MULTIPLE">Multiple choice</option>
              </select>
            </label>
            {draft.selectionMode === 'MULTIPLE' && (
              <label>
                Maximum selections
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={draft.maxSelections}
                  onChange={(event) =>
                    setDraft({ ...draft, maxSelections: Number(event.target.value) })
                  }
                />
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={draft.anonymous}
                onChange={(event) => setDraft({ ...draft, anonymous: event.target.checked })}
              />{' '}
              Participant-anonymous
            </label>
            <label>
              Result visibility
              <select
                aria-label="Result visibility"
                value={draft.resultVisibility}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    resultVisibility: event.target.value as Draft['resultVisibility'],
                  })
                }
              >
                <option value="AFTER_CLOSE">Meeting roster after closing</option>
                <option value="HOST_ONLY">Hosts only after closing</option>
              </select>
            </label>
            <label>
              Voting deadline (your local timezone, optional)
              <input
                type="datetime-local"
                value={draft.closesAt}
                onChange={(event) => setDraft({ ...draft, closesAt: event.target.value })}
              />
            </label>
            <details className="purpose-disclosure">
              <summary>Preview ballot</summary>
              <strong>{draft.question.trim() || 'Add a question'}</strong>
              <p>{draft.description}</p>
              {draft.options
                .split('\n')
                .filter((o) => o.trim())
                .map((o, i) => (
                  <label key={i}>
                    <input
                      type={draft.selectionMode === 'SINGLE' ? 'radio' : 'checkbox'}
                      disabled
                    />{' '}
                    {o}
                  </label>
                ))}
              <p>
                Ballots are final.{' '}
                {draft.anonymous
                  ? 'Administrators can correlate stored ballots.'
                  : 'Names and choices will be visible to the results audience.'}{' '}
                Results appear after closing for{' '}
                {draft.resultVisibility === 'HOST_ONLY' ? 'hosts only' : 'the meeting roster'}.
              </p>
            </details>
            <div className="flex gap-3">
              <button className="primary-button" disabled={busy || !fresh}>
                Save draft poll
              </button>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => setFormOpen(false)}
              >
                Discard poll draft
              </button>
            </div>
          </form>
        </SurfaceDialog>
      )}
      {page && !page.polls.length && <p className="mt-3">No polls yet.</p>}
      {page?.polls.map((poll) => (
        <PollCard
          meetingId={meetingId}
          occurrenceId={occurrenceId}
          key={poll.id}
          poll={poll}
          busy={busy || !fresh}
          onVote={vote}
          onStatus={status}
          onEdit={edit}
        />
      ))}
      {page?.nextOffset != null && (
        <button
          type="button"
          className="text-button"
          disabled={busy || !fresh}
          onClick={() => setLimit((v) => v + 1)}
        >
          Load older polls
        </button>
      )}
    </section>
  );
}
