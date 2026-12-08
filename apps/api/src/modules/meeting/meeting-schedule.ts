import { Temporal } from '@js-temporal/polyfill';
import { AppError } from '../../middleware/app-error.js';
import type { Prisma } from '../../database/generated/prisma/client.js';

export type Recurrence = {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  daysOfWeek?: ('MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU')[];
  end: { type: 'COUNT'; count: number } | { type: 'UNTIL'; localDate: string };
};
export type ScheduleInput = {
  localDate: string;
  localTime: string;
  timezone: string;
  durationMinutes: number;
  disambiguation?: 'earlier' | 'later';
  recurrence?: Recurrence;
};
export type OccurrenceCandidate = {
  recurrenceKey: string;
  localDate: string;
  localTime: string;
  startsAt: Date;
  endsAt: Date;
};

const weekdays = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
const maximumOccurrences = 100;
const maximumHorizonMonths = 24;
const invalid = (message: string) => new AppError(400, 'BAD_REQUEST', message);

function date(value: unknown): Temporal.PlainDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw invalid('Use a valid local date (YYYY-MM-DD).');
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    throw invalid('Use a valid local date (YYYY-MM-DD).');
  }
}

function time(value: unknown): Temporal.PlainTime {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    throw invalid('Use a valid local time (HH:mm).');
  return Temporal.PlainTime.from(value);
}

function timezone(value: unknown): string {
  if (typeof value !== 'string' || value.length > 100 || (!value.includes('/') && value !== 'UTC'))
    throw invalid('Use an IANA timezone.');
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    throw invalid('Use an IANA timezone.');
  }
}

function recurrence(value: unknown, anchor: Temporal.PlainDate): Recurrence | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalid('Invalid recurrence rule.');
  const rule = value as Record<string, unknown>;
  if (
    Object.keys(rule).some((key) => !['frequency', 'interval', 'daysOfWeek', 'end'].includes(key))
  )
    throw invalid('Unsupported recurrence option.');
  if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(String(rule.frequency)))
    throw invalid('Unsupported recurrence frequency.');
  if (!Number.isInteger(rule.interval) || Number(rule.interval) < 1 || Number(rule.interval) > 24)
    throw invalid('Recurrence interval must be 1 to 24.');
  let daysOfWeek: Recurrence['daysOfWeek'];
  if (rule.frequency === 'WEEKLY') {
    if (
      !Array.isArray(rule.daysOfWeek) ||
      rule.daysOfWeek.length < 1 ||
      rule.daysOfWeek.length > 7 ||
      rule.daysOfWeek.some((day) => !weekdays.includes(day)) ||
      new Set(rule.daysOfWeek).size !== rule.daysOfWeek.length
    )
      throw invalid('Weekly recurrence requires unique weekdays.');
    daysOfWeek = [...rule.daysOfWeek].sort((a, b) => weekdays.indexOf(a) - weekdays.indexOf(b));
    if (!daysOfWeek.includes(weekdays[anchor.dayOfWeek - 1]!))
      throw invalid('Weekly recurrence must include the initial local weekday.');
  } else if (rule.daysOfWeek !== undefined) {
    throw invalid('Weekdays are supported only for weekly recurrence.');
  }
  if (!rule.end || typeof rule.end !== 'object' || Array.isArray(rule.end))
    throw invalid('Recurrence requires COUNT or UNTIL.');
  const end = rule.end as Record<string, unknown>;
  if (
    end.type === 'COUNT' &&
    Object.keys(end).every((key) => ['type', 'count'].includes(key)) &&
    Number.isInteger(end.count) &&
    Number(end.count) >= 1 &&
    Number(end.count) <= maximumOccurrences
  )
    return {
      frequency: rule.frequency as Recurrence['frequency'],
      interval: Number(rule.interval),
      ...(daysOfWeek ? { daysOfWeek } : {}),
      end: { type: 'COUNT', count: Number(end.count) },
    };
  if (
    end.type === 'UNTIL' &&
    Object.keys(end).every((key) => ['type', 'localDate'].includes(key))
  ) {
    const until = date(end.localDate);
    if (
      Temporal.PlainDate.compare(until, anchor) < 0 ||
      Temporal.PlainDate.compare(until, anchor.add({ months: maximumHorizonMonths })) > 0
    )
      throw invalid('Recurrence end must be within the scheduling horizon.');
    return {
      frequency: rule.frequency as Recurrence['frequency'],
      interval: Number(rule.interval),
      ...(daysOfWeek ? { daysOfWeek } : {}),
      end: { type: 'UNTIL', localDate: until.toString() },
    };
  }
  throw invalid('Invalid recurrence ending or occurrence limit.');
}

export function parseSchedule(
  value: unknown,
  now = new Date(),
  allowPastAnchor = false,
): ScheduleInput {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw invalid('Invalid schedule.');
  const body = value as Record<string, unknown>;
  if (
    Object.keys(body).some(
      (key) =>
        ![
          'localDate',
          'localTime',
          'timezone',
          'durationMinutes',
          'disambiguation',
          'recurrence',
        ].includes(key),
    )
  )
    throw invalid('Unsupported schedule field.');
  const localDate = date(body.localDate);
  const localTime = time(body.localTime);
  const zone = timezone(body.timezone);
  if (
    !Number.isInteger(body.durationMinutes) ||
    Number(body.durationMinutes) < 5 ||
    Number(body.durationMinutes) > 720
  )
    throw invalid('Duration must be 5 to 720 minutes.');
  if (
    body.disambiguation !== undefined &&
    body.disambiguation !== 'earlier' &&
    body.disambiguation !== 'later'
  )
    throw invalid('Invalid DST disambiguation.');
  const result: ScheduleInput = {
    localDate: localDate.toString(),
    localTime: localTime.toString({ smallestUnit: 'minute' }),
    timezone: zone,
    durationMinutes: Number(body.durationMinutes),
    ...(body.disambiguation ? { disambiguation: body.disambiguation as 'earlier' | 'later' } : {}),
    ...(body.recurrence !== undefined
      ? { recurrence: recurrence(body.recurrence, localDate) }
      : {}),
  };
  const first = resolveLocal(result.localDate, result.localTime, zone, result.disambiguation);
  if (!allowPastAnchor && first.epochMilliseconds <= now.getTime())
    throw invalid('Scheduled time must be in the future.');
  if (
    Temporal.PlainDate.compare(
      localDate,
      Temporal.PlainDate.from(now.toISOString().slice(0, 10)).add({ months: maximumHorizonMonths }),
    ) > 0
  )
    throw invalid('Scheduled time is beyond the 24-month horizon.');
  return result;
}

function resolveLocal(
  localDate: string,
  localTime: string,
  zone: string,
  choice?: 'earlier' | 'later',
) {
  const local = Temporal.PlainDateTime.from(`${localDate}T${localTime}`);
  let earlier: Temporal.ZonedDateTime;
  let later: Temporal.ZonedDateTime;
  try {
    earlier = local.toZonedDateTime(zone, { disambiguation: 'earlier' });
    later = local.toZonedDateTime(zone, { disambiguation: 'later' });
  } catch {
    throw invalid('Could not resolve the scheduled time in this timezone.');
  }
  if (
    earlier.toPlainDateTime().toString() !== local.toString() ||
    later.toPlainDateTime().toString() !== local.toString()
  )
    throw invalid('This local time does not exist in the selected timezone.');
  if (earlier.epochMilliseconds !== later.epochMilliseconds && !choice)
    throw invalid(
      `This local time is ambiguous. Choose earlier (${earlier.offset}) or later (${later.offset}).`,
    );
  return choice === 'later' ? later : earlier;
}

export function generateOccurrences(schedule: ScheduleInput): OccurrenceCandidate[] {
  const anchor = date(schedule.localDate);
  const maxDate = anchor.add({ months: maximumHorizonMonths });
  const until =
    schedule.recurrence?.end.type === 'UNTIL' ? date(schedule.recurrence.end.localDate) : maxDate;
  const endDate = Temporal.PlainDate.compare(until, maxDate) < 0 ? until : maxDate;
  const result: OccurrenceCandidate[] = [];
  const rule = schedule.recurrence;
  for (
    let current = anchor;
    Temporal.PlainDate.compare(current, endDate) <= 0;
    current = current.add({ days: 1 })
  ) {
    const days = anchor.until(current).days;
    const weeks = Math.floor((days + anchor.dayOfWeek - 1) / 7);
    const months = (current.year - anchor.year) * 12 + current.month - anchor.month;
    const matches = !rule
      ? days === 0
      : rule.frequency === 'DAILY'
        ? days % rule.interval === 0
        : rule.frequency === 'WEEKLY'
          ? weeks % rule.interval === 0 &&
            rule.daysOfWeek!.includes(weekdays[current.dayOfWeek - 1]!)
          : months % rule.interval === 0 && current.day === anchor.day;
    if (!matches) continue;
    let starts: Temporal.ZonedDateTime;
    try {
      starts = resolveLocal(
        current.toString(),
        schedule.localTime,
        schedule.timezone,
        days === 0 ? schedule.disambiguation : 'earlier',
      );
    } catch (error) {
      if (days === 0 || !(error instanceof AppError) || !error.message.includes('does not exist'))
        throw error;
      continue;
    }
    const startsAt = new Date(starts.epochMilliseconds);
    result.push({
      recurrenceKey: `${current.toString()}T${schedule.localTime}`,
      localDate: current.toString(),
      localTime: schedule.localTime,
      startsAt,
      endsAt: new Date(startsAt.getTime() + schedule.durationMinutes * 60_000),
    });
    if (!rule || (rule.end.type === 'COUNT' && result.length === rule.end.count)) break;
    if (result.length > maximumOccurrences) throw invalid('Recurrence exceeds 100 occurrences.');
  }
  if (rule?.end.type === 'COUNT' && result.length !== rule.end.count)
    throw invalid('Recurrence cannot fit within the 24-month horizon.');
  return result;
}

export async function resolveJoinOccurrence(tx: Prisma.TransactionClient, meetingId: string) {
  const rows = await tx.$queryRaw<{ scheduled: boolean; occurrence_id: string | null }[]>`
    SELECT vaartiva_has_schedule(${meetingId}::uuid) AS scheduled,
      vaartiva_joinable_occurrence(${meetingId}::uuid) AS occurrence_id`;
  if (rows[0]?.scheduled && !rows[0].occurrence_id)
    throw new AppError(409, 'MEETING_NOT_JOINABLE', 'No occurrence is available to join now.');
  return rows[0]?.occurrence_id ?? null;
}

export async function requireValidOccurrence(
  tx: Prisma.TransactionClient,
  occurrenceId: string | null,
) {
  if (!occurrenceId) return;
  const rows = await tx.$queryRaw<{ valid: boolean }[]>`
    SELECT vaartiva_occurrence_admission_valid(${occurrenceId}::uuid) AS valid`;
  if (!rows[0]?.valid)
    throw new AppError(409, 'MEETING_NOT_JOINABLE', 'This occurrence is no longer available.');
}
