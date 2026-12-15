import { test, expect } from 'bun:test';
import { reconcileAssistantSnapshot, assistantStatus } from '../src/lib/assistant-state.ts';

const turn = {
  id: 'turn',
  sessionId: 'session',
  meetingId: 'meeting',
  generation: 1,
  version: '2',
  schemaVersion: 1,
  status: 'GENERATING',
  response: 'Partial',
  sources: [{}],
  failureCode: null,
};
const apply = (previous, incoming) =>
  reconcileAssistantSnapshot(previous, incoming, 'meeting', 'session');
test('complete snapshots reconcile duplicates, ordering, gaps and late generations', () => {
  expect(apply([turn], [{ ...turn, version: '1', response: 'Old' }])[0].response).toBe('Partial');
  expect(
    apply([turn], [{ ...turn, version: '9', response: 'New full snapshot' }])[0].response,
  ).toBe('New full snapshot');
  expect(apply([turn], [{ ...turn, generation: 2 }])[0]).toEqual(turn);
  expect(() => apply([], [turn, turn])).toThrow();
  expect(() => apply([], [{ ...turn, meetingId: 'other' }])).toThrow();
  expect(apply([turn], [])).toEqual([]);
});
test('cancellation is stable across reconnect and source redaction takes priority', () => {
  const cancelled = { ...turn, status: 'CANCELLED', version: '3', response: null, sources: [] };
  expect(apply([cancelled], [turn])[0]).toEqual(cancelled);
  expect(apply([turn], [{ ...turn, response: null, sources: [] }])[0].response).toBeNull();
  expect(assistantStatus({ ...cancelled, failureCode: 'INTERRUPTED' })).toBe('Interrupted');
  expect(assistantStatus({ ...turn, status: 'TIMED_OUT' })).toContain('timed out');
  expect(assistantStatus({ ...turn, status: 'SPEAKING', audioState: 'READY' })).toBe(
    'Preparing AI audio…',
  );
});
