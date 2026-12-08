import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateOccurrences, parseSchedule } from '../src/modules/meeting/meeting-schedule.js';

const now = new Date('2026-12-01T00:00:00Z');

test('Kolkata local time resolves to its UTC instant', () => {
  const result = generateOccurrences(
    parseSchedule(
      {
        localDate: '2026-12-14',
        localTime: '10:00',
        timezone: 'Asia/Kolkata',
        durationMinutes: 30,
      },
      now,
    ),
  );
  assert.equal(result[0]?.startsAt.toISOString(), '2026-12-14T04:30:00.000Z');
  assert.equal(result[0]?.endsAt.toISOString(), '2026-12-14T05:00:00.000Z');
});

test('selected DST gaps and ambiguous times require an explicit choice', () => {
  assert.throws(
    () =>
      parseSchedule(
        {
          localDate: '2027-03-14',
          localTime: '02:30',
          timezone: 'America/New_York',
          durationMinutes: 30,
        },
        now,
      ),
    /does not exist/,
  );
  assert.throws(
    () =>
      parseSchedule(
        {
          localDate: '2027-11-07',
          localTime: '01:30',
          timezone: 'America/New_York',
          durationMinutes: 30,
        },
        now,
      ),
    /ambiguous/,
  );
  const earlier = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-11-07',
        localTime: '01:30',
        timezone: 'America/New_York',
        durationMinutes: 30,
        disambiguation: 'earlier',
      },
      now,
    ),
  );
  const later = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-11-07',
        localTime: '01:30',
        timezone: 'America/New_York',
        durationMinutes: 30,
        disambiguation: 'later',
      },
      now,
    ),
  );
  assert.equal(later[0]!.startsAt.getTime() - earlier[0]!.startsAt.getTime(), 3_600_000);
});

test('weekly recurrence retains wall time across DST and skips gaps', () => {
  const results = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-03-07',
        localTime: '02:30',
        timezone: 'America/New_York',
        durationMinutes: 30,
        recurrence: {
          frequency: 'WEEKLY',
          interval: 1,
          daysOfWeek: ['SU'],
          end: { type: 'COUNT', count: 3 },
        },
      },
      now,
    ),
  );
  assert.deepEqual(
    results.map((item) => item.localDate),
    ['2027-03-07', '2027-03-21', '2027-03-28'],
  );
  assert.equal(results[0]!.startsAt.toISOString(), '2027-03-07T07:30:00.000Z');
  assert.equal(results[1]!.startsAt.toISOString(), '2027-03-21T06:30:00.000Z');
});

test('monthly recurrence skips missing calendar dates without counting them', () => {
  const results = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-01-31',
        localTime: '10:00',
        timezone: 'Asia/Kolkata',
        durationMinutes: 30,
        recurrence: { frequency: 'MONTHLY', interval: 1, end: { type: 'COUNT', count: 3 } },
      },
      now,
    ),
  );
  assert.deepEqual(
    results.map((item) => item.localDate),
    ['2027-01-31', '2027-03-31', '2027-05-31'],
  );
});

test('daily, biweekly, and UNTIL endings use valid local occurrences', () => {
  const daily = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-01-01',
        localTime: '09:00',
        timezone: 'UTC',
        durationMinutes: 45,
        recurrence: { frequency: 'DAILY', interval: 2, end: { type: 'COUNT', count: 3 } },
      },
      now,
    ),
  );
  assert.deepEqual(
    daily.map((item) => item.localDate),
    ['2027-01-01', '2027-01-03', '2027-01-05'],
  );
  const weekly = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-01-04',
        localTime: '09:00',
        timezone: 'Europe/London',
        durationMinutes: 30,
        recurrence: {
          frequency: 'WEEKLY',
          interval: 2,
          daysOfWeek: ['MO', 'WE'],
          end: { type: 'UNTIL', localDate: '2027-01-20' },
        },
      },
      now,
    ),
  );
  assert.deepEqual(
    weekly.map((item) => item.localDate),
    ['2027-01-04', '2027-01-06', '2027-01-18', '2027-01-20'],
  );
});

test('half-hour and quarter-hour zones preserve exact offsets', () => {
  const nepal = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-01-01',
        localTime: '10:00',
        timezone: 'Asia/Kathmandu',
        durationMinutes: 30,
      },
      now,
    ),
  );
  const adelaide = generateOccurrences(
    parseSchedule(
      {
        localDate: '2027-01-01',
        localTime: '10:00',
        timezone: 'Australia/Adelaide',
        durationMinutes: 30,
      },
      now,
    ),
  );
  assert.equal(nepal[0]?.startsAt.toISOString(), '2027-01-01T04:15:00.000Z');
  assert.equal(adelaide[0]?.startsAt.toISOString(), '2026-12-31T23:30:00.000Z');
});

test('invalid calendar dates, zones, rules and excessive recurrence are rejected', () => {
  const valid = {
    localDate: '2027-02-30',
    localTime: '10:00',
    timezone: 'UTC',
    durationMinutes: 30,
  };
  assert.throws(() => parseSchedule(valid, now), /valid local date/);
  assert.throws(
    () => parseSchedule({ ...valid, localDate: '2027-02-28', timezone: 'Invalid/Zone' }, now),
    /IANA/,
  );
  assert.throws(
    () =>
      parseSchedule(
        {
          ...valid,
          localDate: '2027-02-28',
          recurrence: {
            frequency: 'WEEKLY',
            interval: 1,
            end: { type: 'COUNT', count: 2 },
          },
        },
        now,
      ),
    /weekdays/,
  );
  assert.throws(
    () =>
      parseSchedule(
        {
          ...valid,
          localDate: '2027-02-28',
          recurrence: {
            frequency: 'DAILY',
            interval: 1,
            end: { type: 'COUNT', count: 101 },
          },
        },
        now,
      ),
    /occurrence limit/,
  );
});
