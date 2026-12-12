import { expect, test } from 'bun:test';
import { recoverMeetingAccess, retryDelay } from '../src/lib/meeting-recovery.ts';
import { initialRoomState, reduceRoom } from '@vaartiva/contracts';

test('business recovery backs off, bounds attempts and succeeds without repeating a mutation', async () => {
  let calls = 0;
  const delays = [];
  const outcome = await recoverMeetingAccess(
    async () => (++calls === 3 ? 200 : 503),
    new AbortController().signal,
    async (ms) => {
      delays.push(ms);
    },
  );
  expect(outcome).toBe('ready');
  expect(calls).toBe(3);
  expect(delays).toHaveLength(2);
  expect(retryDelay(0, () => 0)).toBe(250);
  expect(retryDelay(4, () => 1)).toBe(12000);
  calls = 0;
  expect(
    await recoverMeetingAccess(
      async () => {
        calls++;
        throw new Error('offline');
      },
      new AbortController().signal,
      async () => {},
    ),
  ).toBe('exhausted');
  expect(calls).toBe(6);
});

test('authorization failures never retry and cancellation wins over delayed success', async () => {
  for (const status of [401, 403, 404, 409, 410]) {
    let calls = 0;
    expect(
      await recoverMeetingAccess(async () => {
        calls++;
        return status;
      }, new AbortController().signal),
    ).toBe(status === 409 ? 'replaced' : 'revoked');
    expect(calls).toBe(1);
  }
  const controller = new AbortController();
  let finish;
  const recovery = recoverMeetingAccess(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    controller.signal,
  );
  controller.abort();
  finish(200);
  expect(await recovery).toBe('cancelled');
});

test('media recovery waits for business reconciliation and terminal events fence stale callbacks', () => {
  let state = initialRoomState('meeting');
  for (const connection of ['preparing', 'connecting', 'connected', 'reconnecting', 'recovering'])
    state = reduceRoom(state, { type: 'connection', state: connection });
  expect(state.connection).toBe('recovering');
  state = reduceRoom(state, { type: 'access.revoked', reason: 'replaced' });
  expect(reduceRoom(state, { type: 'connection', state: 'connected' })).toBe(state);
  expect(reduceRoom(state, { type: 'snapshot', snapshot: { participants: [], tracks: [] } })).toBe(
    state,
  );
});
