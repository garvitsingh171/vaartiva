import { test, expect } from 'bun:test';
import {
  availablePresentations,
  engagementParticipantRows,
  gridColumns,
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
