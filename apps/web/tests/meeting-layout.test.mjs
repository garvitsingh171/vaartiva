import { test, expect } from 'bun:test';
import {
  availablePresentations,
  engagementParticipantRows,
  gridColumns,
  participantPage,
  orderedParticipants,
  selectedPresentation,
} from '../src/components/meeting-layout.ts';

const person = (identity, local = false) => ({ identity, name: identity, local, speaking: false });
const screen = (sid, participantIdentity, overrides = {}) => ({
  sid,
  participantIdentity,
  source: 'screen_share',
  kind: 'video',
  subscribed: true,
  muted: false,
  ...overrides,
});

test('gallery keeps the local tile first and stable identities for all other participants', () => {
  expect(
    orderedParticipants([person('z'), person('b'), person('a', true)]).map((p) => p.identity),
  ).toEqual(['a', 'b', 'z']);
  expect(
    orderedParticipants([person('b'), person('a', true), person('z')]).map((p) => p.identity),
  ).toEqual(['a', 'b', 'z']);
});

test('gallery columns use container dimensions and limit narrow layouts', () => {
  expect(gridColumns(1, 1200, 650)).toBe(1);
  expect(gridColumns(2, 1200, 650)).toBe(2);
  expect(gridColumns(9, 390, 700)).toBeLessThanOrEqual(2);
  expect(gridColumns(16, 1440, 900)).toBeLessThanOrEqual(4);
  expect(gridColumns(6, 800, 400)).toBeGreaterThan(1);
});

test('participant panel keeps admitted but disconnected people, roles, hands, and name search', () => {
  const admitted = [
    { identity: 'r_host', name: 'Asha', role: 'HOST' },
    { identity: 'a_guest', name: 'Ben', role: 'PARTICIPANT' },
    { identity: 'g_guest', name: 'Cora', role: 'GUEST' },
  ];
  const presence = {
    r_host: person('r_host', true),
    g_guest: { ...person('g_guest'), speaking: true },
  };
  const rows = engagementParticipantRows(admitted, presence, new Set(['a_guest']), 'r_host', '');
  expect(rows).toHaveLength(3);
  expect(rows[1]).toMatchObject({
    identity: 'a_guest',
    connected: false,
    hand: true,
    role: 'PARTICIPANT',
  });
  expect(rows[2]).toMatchObject({
    identity: 'g_guest',
    connected: true,
    speaking: true,
    role: 'GUEST',
  });
  expect(
    engagementParticipantRows(admitted, presence, new Set(), 'r_host', 'co').map((row) => row.name),
  ).toEqual(['Cora']);
});

test('the media snapshot deduplicates identities and includes connected arrivals before admission refresh', () => {
  const host = { identity: 'r_host', role: 'HOST', name: 'Asha' };
  const live = { r_host: person('r_host'), g_guest: person('g_guest'), agent: person('agent') };
  const rows = engagementParticipantRows([host, host], live, new Set(), 'r_host', '');
  expect(rows.map((item) => item.identity)).toEqual(['r_host', 'g_guest']);
  expect(rows[0]).toMatchObject({ name: 'Asha', connected: true, role: 'HOST' });
  expect(rows[1]).toMatchObject({ connected: true, role: 'GUEST' });
  expect(engagementParticipantRows([host], {}, new Set(), 'r_host', '')[0].connected).toBe(false);
});

test('presentation selection stays on the selected share and falls back on removal', () => {
  const tracks = [
    screen('second', 'z'),
    screen('first', 'a'),
    screen('muted', 'b', { muted: true }),
    screen('audio', 'a', { source: 'screen_share_audio', kind: 'audio' }),
  ];
  expect(availablePresentations(tracks).map((track) => track.sid)).toEqual(['first', 'second']);
  expect(selectedPresentation(tracks, 'second')?.sid).toBe('second');
  expect(selectedPresentation(tracks.slice(1), 'second')?.sid).toBe('first');
  expect(selectedPresentation([], 'second')).toBeNull();
});

test('adaptive pages retain every identity and stop pinning during a presentation', () => {
  for (const [width, height] of [
    [344, 620],
    [738, 868],
    [825, 348],
    [1260, 590],
    [1900, 940],
  ]) {
    for (const count of [1, 2, 3, 4, 6, 9, 16, 25]) {
      const people = Array.from({ length: count }, (_, i) => person('member' + i));
      const layouts = participantPage(people, width, height, 0, null, false);
      const visible = [];
      for (let i = 0; i < layouts.pageCount; i++) {
        const slice = participantPage(people, width, height, i, null, false);
        visible.push(...slice.visibleParticipants);
        expect(slice.visibleParticipants.length).toBeLessThanOrEqual(16);
      }
      expect(visible).toEqual(people);
      const selected = participantPage(people, width, height, 0, 'member1', false);
      expect(selected.pinned).toBe(people[1]);
      if (count > 1) {
        expect(selected.visibleParticipants[0]).toBe(people[1]);
        expect(selected.visibleParticipants.filter((item) => item === people[1])).toHaveLength(1);
        const share = participantPage(people, width, height, 0, 'member1', true);
        expect(share.pinned).toBeUndefined();
        expect(share.grid).toBeUndefined();
      }
    }
  }
});
test('incomplete rows use half-column offsets and stale pins cannot hide participants', () => {
  const group = ['Alex', 'Morgan', 'Ari'].map((n) => person(n));
  const result = participantPage(group, 1024, 740, 80, 'departed', false);
  expect(result.currentPage).toBe(0);
  expect(result.visibleParticipants).toEqual(group);
  expect(result.position(2)).toEqual({ gridColumn: '2 / span 2' });
});
