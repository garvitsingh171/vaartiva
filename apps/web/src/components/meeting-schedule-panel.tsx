'use client';

import Link from 'next/link';
import { Icon } from './icon';
import { useEffect, useRef, useState } from 'react';
import {
  cancelOccurrence,
  cancelSeries,
  createScheduledMeeting,
  previewSchedule,
  upcomingOccurrences,
  updateOccurrence,
  updateSeries,
  type CreatedMeeting,
  type Occurrence,
  type ScheduleInput,
  type ScheduledMeeting,
} from '../lib/meeting-api';

import { SurfaceDialog } from './surface-dialog';

const commonZones = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'Europe/London',
  'Asia/Dubai',
  'Asia/Singapore',
  'Australia/Sydney',
];
const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

function localParts(instant: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return {
    localDate: `${part('year')}-${part('month')}-${part('day')}`,
    localTime: `${part('hour')}:${part('minute')}`,
  };
}

export function UpcomingMeetings({
  refresh,
  workspaceId,
  hidden,
}: {
  workspaceId: string;
  refresh?: number;
  hidden: boolean;
}) {
  const [listError, setListError] = useState(false);
  const [isLoading, setLoading] = useState(true);
  const [reload, retry] = useState(0);
  const [upcoming, setUpcoming] = useState<
    { id: string; meetingId: string; title: string; startsAt: string; timezone: string }[]
  >([]);

  useEffect(() => {
    let active = true;
    void upcomingOccurrences(workspaceId)
      .then((result) => {
        if (!active) return;
        setListError(false);
        setUpcoming(result.occurrences);
      })
      .catch(() => {
        if (active) setListError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh, workspaceId, reload]);

  return (
    <section hidden={hidden} className="schedule-panel upcoming" aria-label="Meeting schedule">
      <h2 className="flex items-center gap-2">
        <Icon name="calendar" />
        Upcoming meetings
      </h2>
      {isLoading ? (
        <div role="status" className="loading-lines">
          <p>Loading schedule…</p>
          <span />
          <span />
        </div>
      ) : listError ? (
        <p role="alert" className="form-error">
          Could not load upcoming meetings.{' '}
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              retry((v) => v + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : upcoming.length === 0 ? (
        <div className="empty-copy">
          <Icon name="calendar" />
          <strong>No upcoming scheduled meetings.</strong>
          <p>Future meetings will appear here in your local time.</p>
        </div>
      ) : (
        <ul className="meeting-list">
          {upcoming.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2">
              <Link
                target="_blank"
                rel="noopener noreferrer"
                title="Open meeting details in a new tab"
                href={
                  '/workspaces/' +
                  workspaceId +
                  '/meetings/' +
                  item.meetingId +
                  '?occurrence=' +
                  item.id
                }
                className="grow"
              >
                <time dateTime={item.startsAt}>
                  <small>
                    {new Date(item.startsAt).toLocaleDateString(undefined, { month: 'short' })}
                  </small>
                  {new Date(item.startsAt).getDate()}
                </time>
                <span>
                  <strong>{item.title}</strong>
                  <small>
                    {new Date(item.startsAt).toLocaleString(undefined, {
                      weekday: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                      timeZoneName: 'short',
                    })}{' '}
                    <span className="block">Organizer time zone · {item.timezone}</span>
                  </small>
                </span>
                <span className="plan-action">
                  Prepare <Icon name="arrow" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type ScheduleProps = {
  onClose: () => void;
} & (
  | { mode: 'create'; workspaceId: string; onCreated: (meeting: CreatedMeeting) => void }
  | {
      mode: 'edit';
      meeting: Pick<ScheduledMeeting, 'id' | 'title' | 'schedule'>;
      occurrence: Occurrence;
      onUpdated: () => void;
    }
);

export function MeetingSchedulePanel(props: ScheduleProps) {
  const selected = props.mode === 'edit' ? props.meeting : null;
  const selectedOccurrence = props.mode === 'edit' ? props.occurrence : null;
  const rule = selected?.schedule.recurrence;
  const [initial] = useState(() =>
    selected && selectedOccurrence
      ? localParts(selectedOccurrence.startsAt, selected.schedule.timezone)
      : { localDate: '', localTime: '10:00' },
  );
  const editor = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    editor.current?.focus();
  }, []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [localDate, setLocalDate] = useState(initial.localDate);
  const [localTime, setLocalTime] = useState(initial.localTime);
  const [timezone, setTimezone] = useState(
    () =>
      selected?.schedule.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  );
  const [duration, setDuration] = useState(selected?.schedule.durationMinutes ?? 30);
  const [frequency, setFrequency] = useState<'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY'>(
    rule?.frequency ?? 'NONE',
  );
  const [interval, setInterval] = useState(rule?.interval ?? 1);
  const [daysOfWeek, setDaysOfWeek] = useState<string[]>(rule?.daysOfWeek ?? []);
  const [endType, setEndType] = useState<'COUNT' | 'UNTIL'>(rule?.end.type ?? 'COUNT');
  const [count, setCount] = useState(rule?.end.type === 'COUNT' ? rule.end.count : 8);
  const [until, setUntil] = useState(rule?.end.type === 'UNTIL' ? rule.end.localDate : '');
  const [disambiguation, setDisambiguation] = useState<'' | 'earlier' | 'later'>('');
  const [requirePasscode, setRequirePasscode] = useState(true);
  const [preview, setPreview] = useState<{ startsAt: string; endsAt: string }[]>([]);
  const [previewKey, setPreviewKey] = useState('');
  const [editScope, setEditScope] = useState<'OCCURRENCE' | 'SERIES'>('OCCURRENCE');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewSequence = useRef(0);
  const submitting = useRef(false);

  function schedule(): ScheduleInput {
    return {
      localDate,
      localTime,
      timezone,
      durationMinutes: duration,
      ...(disambiguation ? { disambiguation } : {}),
      ...(frequency === 'NONE'
        ? {}
        : {
            recurrence: {
              frequency,
              interval,
              ...(frequency === 'WEEKLY' ? { daysOfWeek } : {}),
              end:
                endType === 'COUNT'
                  ? { type: 'COUNT' as const, count }
                  : { type: 'UNTIL' as const, localDate: until },
            },
          }),
    };
  }

  async function showPreview() {
    const sequence = ++previewSequence.current;
    const input = schedule();
    const key = JSON.stringify(input);
    setPreviewBusy(true);
    setError('');
    try {
      const result = await previewSchedule(input);
      if (sequence === previewSequence.current) {
        setPreview(result.occurrences);
        setPreviewKey(key);
      }
    } catch (cause) {
      if (sequence === previewSequence.current) {
        setPreview([]);
        setError(cause instanceof Error ? cause.message : 'Could not preview this schedule.');
      }
    } finally {
      if (sequence === previewSequence.current) setPreviewBusy(false);
    }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (props.mode !== 'create' || submitting.current || busy) return;
    if (!title.trim()) {
      setError('Enter a meeting name.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await createScheduledMeeting(
        props.workspaceId,
        title.trim(),
        requirePasscode,
        schedule(),
        description.trim() || undefined,
      );
      props.onCreated(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not schedule meeting.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (props.mode !== 'edit' || !selected || !selectedOccurrence || busy) return;
    setBusy(true);
    setError('');
    try {
      if (editScope === 'OCCURRENCE') {
        const oneTime = { ...schedule(), recurrence: undefined };
        await updateOccurrence(
          selected.id,
          selectedOccurrence.id,
          selectedOccurrence.version,
          oneTime,
        );
      } else {
        await updateSeries(selected.id, selected.schedule.version, schedule());
      }
      props.onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update meeting.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(scope: 'OCCURRENCE' | 'SERIES') {
    if (props.mode !== 'edit' || !selected || !selectedOccurrence || busy) return;
    if (
      !window.confirm(
        scope === 'SERIES'
          ? 'Cancel all future occurrences in this series?'
          : 'Cancel this occurrence?',
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      if (scope === 'SERIES') await cancelSeries(selected.id, selected.schedule.version);
      else await cancelOccurrence(selected.id, selectedOccurrence.id, selectedOccurrence.version);
      props.onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel meeting.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SurfaceDialog
      label={selected ? 'Edit meeting' : 'Schedule a meeting'}
      busy={busy}
      onDismiss={props.onClose}
    >
      <section className="schedule-panel" aria-label="Schedule editor">
        <h2 tabIndex={-1} ref={editor}>
          {selected ? 'Edit ' + selected.title : 'Schedule a meeting'}
        </h2>
        <form
          className="form-stack mt-4"
          onSubmit={(event) => {
            if (selected) {
              event.preventDefault();
              void saveEdit();
            } else void create(event);
          }}
        >
          {!selected && (
            <>
              <label>
                Meeting name
                <input
                  required
                  maxLength={200}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label>
                Description (optional)
                <textarea
                  maxLength={5000}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
            </>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Local date
              <input
                type="date"
                required
                value={localDate}
                onChange={(event) => setLocalDate(event.target.value)}
              />
            </label>
            <label>
              Local time
              <input
                type="time"
                required
                value={localTime}
                onChange={(event) => setLocalTime(event.target.value)}
              />
            </label>
            <label>
              Timezone
              <input
                list="meeting-timezones"
                required
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
              />
            </label>
            <datalist id="meeting-timezones">
              {commonZones.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <label>
              Duration (minutes)
              <input
                type="number"
                min={5}
                max={720}
                required
                value={duration}
                onChange={(event) => setDuration(Number(event.target.value))}
              />
            </label>
          </div>
          <details>
            <summary>Daylight saving options</summary>
            <label>
              Repeated local time
              <select
                value={disambiguation}
                onChange={(event) => setDisambiguation(event.target.value as typeof disambiguation)}
              >
                <option value="">Ask if ambiguous</option>
                <option value="earlier">Earlier offset</option>
                <option value="later">Later offset</option>
              </select>
            </label>
          </details>
          {(editScope === 'SERIES' || !selected) && (
            <>
              <label>
                Repeat
                <select
                  value={frequency}
                  onChange={(event) => setFrequency(event.target.value as typeof frequency)}
                >
                  <option value="NONE">One time</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </select>
              </label>
              {frequency !== 'NONE' && (
                <>
                  <label>
                    Every{' '}
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={interval}
                      onChange={(event) => setInterval(Number(event.target.value))}
                    />{' '}
                    {frequency.toLowerCase()} interval(s)
                  </label>
                  {frequency === 'WEEKLY' && (
                    <fieldset>
                      <legend>Weekdays</legend>
                      <div className="flex flex-wrap gap-3">
                        {weekdays.map((day) => (
                          <label key={day}>
                            <input
                              type="checkbox"
                              checked={daysOfWeek.includes(day)}
                              onChange={(event) =>
                                setDaysOfWeek((items) =>
                                  event.target.checked
                                    ? [...items, day]
                                    : items.filter((item) => item !== day),
                                )
                              }
                            />
                            {day}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <label>
                    End after
                    <select
                      value={endType}
                      onChange={(event) => setEndType(event.target.value as typeof endType)}
                    >
                      <option value="COUNT">Count</option>
                      <option value="UNTIL">Local date</option>
                    </select>
                  </label>
                  {endType === 'COUNT' ? (
                    <label>
                      Occurrences
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={count}
                        onChange={(event) => setCount(Number(event.target.value))}
                      />
                    </label>
                  ) : (
                    <label>
                      Last local date
                      <input
                        type="date"
                        value={until}
                        onChange={(event) => setUntil(event.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
            </>
          )}
          {!selected && (
            <label>
              <input
                type="checkbox"
                checked={requirePasscode}
                onChange={(event) => setRequirePasscode(event.target.checked)}
              />{' '}
              Require passcode
            </label>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="secondary-button"
              disabled={previewBusy || busy}
              onClick={() => void showPreview()}
            >
              {previewBusy ? 'Previewing…' : 'Preview occurrences'}
            </button>
            {!selected && (
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Scheduling meeting…' : 'Schedule meeting'}
              </button>
            )}
            {!selected && (
              <button type="button" className="text-button" disabled={busy} onClick={props.onClose}>
                Close
              </button>
            )}
          </div>
        </form>
        {selected && selectedOccurrence && (
          <div className="mt-5 rounded-lg border border-border p-4">
            <label>
              Edit scope
              <select
                disabled={busy}
                value={editScope}
                onChange={(event) => {
                  const scope = event.target.value as typeof editScope;
                  setEditScope(scope);
                  if (scope === 'SERIES') {
                    setLocalDate(selected.schedule.localDate);
                    setLocalTime(selected.schedule.localTime);
                  } else {
                    const local = localParts(
                      selectedOccurrence.startsAt,
                      selected.schedule.timezone,
                    );
                    setLocalDate(local.localDate);
                    setLocalTime(local.localTime);
                  }
                }}
              >
                <option value="OCCURRENCE">This occurrence</option>
                <option value="SERIES">All future occurrences</option>
              </select>
            </label>
            <p className="mt-2 text-sm">
              Edit the date, time, and recurrence fields above, then save.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => void saveEdit()}
              >
                Save changes
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={busy}
                onClick={() => void cancel('OCCURRENCE')}
              >
                Cancel occurrence
              </button>
              {selected.schedule.recurrence && (
                <button
                  type="button"
                  className="danger-button"
                  disabled={busy}
                  onClick={() => void cancel('SERIES')}
                >
                  Cancel series
                </button>
              )}
              <button type="button" className="text-button" disabled={busy} onClick={props.onClose}>
                Close
              </button>
            </div>
          </div>
        )}
        {preview.length > 0 && previewKey === JSON.stringify(schedule()) && (
          <ol className="mt-4 list-inside list-decimal" aria-label="Recurrence preview">
            {preview.map((item) => (
              <li key={item.startsAt}>
                {new Date(item.startsAt).toLocaleString(undefined, {
                  timeZone: timezone,
                  timeZoneName: 'short',
                })}
                {' · '}
                {new Date(item.startsAt).toLocaleString()} in your timezone
              </li>
            ))}
          </ol>
        )}
        {error && (
          <p className="form-error mt-4" role="alert">
            {error}
          </p>
        )}
      </section>
    </SurfaceDialog>
  );
}
