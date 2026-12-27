import { test, expect } from 'bun:test';
import { initialRoomState, parseRoomControlEvent, reduceRoom } from '@vaartiva/contracts';

const participant = (identity) => ({ identity, name: identity, local: false, speaking: false });
const track = (sid, identity) => ({
  sid,
  participantIdentity: identity,
  source: 'camera',
  kind: 'video',
  muted: false,
  subscribed: true,
});

test('a handoff conflict can return to the lobby and start another join', () => {
  let state = initialRoomState('meeting');
  state = reduceRoom(state, { type: 'connection', state: 'preparing' });
  state = reduceRoom(state, { type: 'connection', state: 'disconnected' });
  expect(state.connection).toBe('disconnected');
  state = reduceRoom(state, { type: 'connection', state: 'preparing' });
  expect(state.connection).toBe('preparing');
});

test('room state deduplicates participants and tracks and removes every departed track', () => {
  let state = initialRoomState('meeting');
  state = reduceRoom(state, { type: 'participant.upsert', participant: participant('one') });
  state = reduceRoom(state, { type: 'participant.upsert', participant: participant('one') });
  state = reduceRoom(state, { type: 'track.upsert', track: track('a', 'one') });
  state = reduceRoom(state, { type: 'track.upsert', track: track('b', 'one') });
  state = reduceRoom(state, { type: 'track.upsert', track: track('a', 'one') });
  expect(Object.keys(state.participants)).toEqual(['one']);
  expect(Object.keys(state.tracks)).toEqual(['a', 'b']);
  state = reduceRoom(state, { type: 'participant.left', identity: 'one' });
  expect(state.participants).toEqual({});
  expect(state.tracks).toEqual({});
});

test('snapshot reconciles stale participants and terminal state cannot be resurrected', () => {
  let state = initialRoomState('meeting');
  state = reduceRoom(state, { type: 'participant.upsert', participant: participant('old') });
  state = reduceRoom(state, {
    type: 'snapshot',
    snapshot: { participants: [participant('new')], tracks: [track('t', 'new')] },
  });
  expect(Object.keys(state.participants)).toEqual(['new']);
  state = reduceRoom(state, { type: 'meeting.ended' });
  expect(reduceRoom(state, { type: 'participant.upsert', participant: participant('old') })).toBe(
    state,
  );
});

test('multiple active speakers reconcile without changing tracks or participant order', () => {
  let state = initialRoomState('meeting');
  state = reduceRoom(state, {
    type: 'snapshot',
    snapshot: { participants: [participant('a'), participant('b')], tracks: [track('video', 'a')] },
  });
  const tracks = state.tracks;
  state = reduceRoom(state, { type: 'speakers.changed', identities: ['a', 'b'] });
  expect(Object.values(state.participants).map((item) => item.speaking)).toEqual([true, true]);
  expect(state.tracks).toBe(tracks);
  state = reduceRoom(state, { type: 'speakers.changed', identities: ['b'] });
  expect(state.participants.a.speaking).toBe(false);
  state = reduceRoom(state, { type: 'participant.left', identity: 'b' });
  expect(Object.keys(state.participants)).toEqual(['a']);
});

test('connection transitions are bounded and control messages are scoped', () => {
  let state = initialRoomState('meeting');
  state = reduceRoom(state, { type: 'connection', state: 'preparing' });
  state = reduceRoom(state, { type: 'connection', state: 'connected' });
  expect(state.connection).toBe('preparing');
  state = reduceRoom(state, { type: 'connection', state: 'connecting' });
  state = reduceRoom(state, { type: 'connection', state: 'connected' });
  state = reduceRoom(state, { type: 'connection', state: 'reconnecting' });
  state = reduceRoom(state, { type: 'connection', state: 'connected' });
  expect(state.connection).toBe('connected');
  expect(
    parseRoomControlEvent({ version: 1, meetingId: 'other', type: 'meeting.ended' }, 'meeting'),
  ).toBeNull();
  expect(
    parseRoomControlEvent({ version: 2, meetingId: 'meeting', type: 'meeting.ended' }, 'meeting'),
  ).toBeNull();
  expect(
    parseRoomControlEvent({ version: 1, meetingId: 'meeting', type: 'meeting.ended' }, 'meeting'),
  ).toEqual({ type: 'meeting.ended' });
});
