'use client';

import { useEffect, useRef, useState } from 'react';
import {
  cancelOccurrence,
  cancelSeries,
  createScheduledMeeting,
  getScheduledMeeting,
  getMeetingOccurrence,
  previewSchedule,
  upcomingOccurrences,
  updateOccurrence,
  updateSeries,
  type CreatedMeeting,
  type Occurrence,
  type ScheduleInput,
  type ScheduledMeeting,
} from '../lib/meeting-api';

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

export function MeetingSchedulePanel({
  workspaceId,
  canCreate,
  onCreated,
}: {
  workspaceId: string;
  canCreate: boolean;
  onCreated: (meeting: CreatedMeeting) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [localDate, setLocalDate] = useState('');
  const [localTime, setLocalTime] = useState('10:00');
  const [timezone, setTimezone] = useState('UTC');
  const [duration, setDuration] = useState(30);
  const [frequency, setFrequency] = useState<'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY'>('NONE');
  const [interval, setInterval] = useState(1);
  const [daysOfWeek, setDaysOfWeek] = useState<string[]>([]);
  const [endType, setEndType] = useState<'COUNT' | 'UNTIL'>('COUNT');
  const [count, setCount] = useState(8);
  const [until, setUntil] = useState('');
  const [disambiguation, setDisambiguation] = useState<'' | 'earlier' | 'later'>('');
  const [requirePasscode, setRequirePasscode] = useState(true);
  const [preview, setPreview] = useState<{ startsAt: string; endsAt: string }[]>([]);
  const [previewKey, setPreviewKey] = useState('');
  const [upcoming, setUpcoming] = useState<
    { id: string; meetingId: string; title: string; startsAt: string; timezone: string }[]
  >([]);
  const [selected, setSelected] = useState<ScheduledMeeting | null>(null);
  const [selectedOccurrence, setSelectedOccurrence] = useState<Occurrence | null>(null);
  const [editScope, setEditScope] = useState<'OCCURRENCE' | 'SERIES'>('OCCURRENCE');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewSequence = useRef(0);
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    queueMicrotask(() => {
      if (active && zone) setTimezone(zone);
    });
    void upcomingOccurrences(workspaceId)
      .then((result) => {
        if (active) setUpcoming(result.occurrences);
      })
      .catch(() => {
        if (active) setError('Could not load upcoming meetings.');
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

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

  async function refresh() {
    const result = await upcomingOccurrences(workspaceId);
    setUpcoming(result.occurrences);
    if (selected) setSelected(await getScheduledMeeting(selected.id));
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
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await createScheduledMeeting(
        workspaceId,
        title.trim(),
        requirePasscode,
        schedule(),
        description.trim() || undefined,
      );
      onCreated(result);
      setPreview([]);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not schedule meeting.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function openOccurrence(item: { id: string; meetingId: string }) {
    setError('');
    try {
      const [meeting, occurrence] = await Promise.all([
        getScheduledMeeting(item.meetingId),
        getMeetingOccurrence(item.meetingId, item.id),
      ]);
      setSelected(meeting);
      setSelectedOccurrence(occurrence);
      setEditScope('OCCURRENCE');
      if (occurrence) {
        const local = localParts(occurrence.startsAt, meeting.schedule.timezone);
        setLocalDate(local.localDate);
        setLocalTime(local.localTime);
        setTimezone(meeting.schedule.timezone);
        setDuration(meeting.schedule.durationMinutes);
        setDisambiguation('');
      }
      const rule = meeting.schedule.recurrence;
      setFrequency(rule?.frequency ?? 'NONE');
      setInterval(rule?.interval ?? 1);
      setDaysOfWeek(rule?.daysOfWeek ?? []);
      setEndType(rule?.end.type ?? 'COUNT');
      setCount(rule?.end.type === 'COUNT' ? rule.end.count : 8);
      setUntil(rule?.end.type === 'UNTIL' ? rule.end.localDate : '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open meeting.');
    }
  }

  async function saveEdit() {
    if (!selected || !selectedOccurrence || busy) return;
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
      await refresh();
      setSelected(null);
      setSelectedOccurrence(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update meeting.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(scope: 'OCCURRENCE' | 'SERIES') {
    if (!selected || !selectedOccurrence || busy) return;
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
      setSelected(null);
      setSelectedOccurrence(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel meeting.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 border-t border-border pt-6" aria-label="Meeting schedule">
      <h3 className="text-lg font-semibold">Schedule a meeting</h3>
      {canCreate && (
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
              disabled={previewBusy}
              onClick={() => void showPreview()}
            >
              {previewBusy ? 'Previewing…' : 'Preview occurrences'}
            </button>
            {!selected && (
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Scheduling…' : 'Schedule meeting'}
              </button>
            )}
          </div>
        </form>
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
      <h3 className="mt-8 text-lg font-semibold">Upcoming meetings</h3>
      {upcoming.length === 0 ? (
        <p className="mt-2 text-muted-foreground">No upcoming scheduled meetings.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {upcoming.map((item) => (
            <li key={item.id} className="rounded-lg border border-border p-3">
              <p className="font-semibold">{item.title}</p>
              <p>{new Date(item.startsAt).toLocaleString()} in your timezone</p>
              <p className="text-sm text-muted-foreground">Organizer timezone: {item.timezone}</p>
              {canCreate && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void openOccurrence(item)}
                >
                  Manage occurrence
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {selected && selectedOccurrence && (
        <div className="mt-5 rounded-lg border border-border p-4">
          <h4 className="font-semibold">Manage {selected.title}</h4>
          <label>
            Edit scope
            <select
              value={editScope}
              onChange={(event) => {
                const scope = event.target.value as typeof editScope;
                setEditScope(scope);
                if (scope === 'SERIES') {
                  setLocalDate(selected.schedule.localDate);
                  setLocalTime(selected.schedule.localTime);
                } else {
                  const local = localParts(selectedOccurrence.startsAt, selected.schedule.timezone);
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
              className="text-button"
              disabled={busy}
              onClick={() => void cancel('OCCURRENCE')}
            >
              Cancel occurrence
            </button>
            {selected.schedule.recurrence && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void cancel('SERIES')}
              >
                Cancel series
              </button>
            )}
            <button type="button" className="text-button" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
