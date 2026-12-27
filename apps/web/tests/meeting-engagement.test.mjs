import { test, expect } from 'bun:test';
import { mergeMessages, handArrivals, initials } from '../src/components/meeting-engagement.ts';

test('hand alerts use authoritative raise order and ignore local raises, first snapshots and replays', () => {
  const first = { identity: 'a', order: '1' },
    local = { identity: 'me', order: '2' },
    other = { identity: 'b', order: '3' };
  expect(handArrivals(null, [first], 'me')).toEqual([]);
  expect(handArrivals([first], [{ ...first }, local], 'me')).toEqual([]);
  expect(handArrivals([], [first, local, other], 'me')).toEqual([first, other]);
  const again = { identity: 'a', order: '4' };
  expect(handArrivals([first, other], [other, again], 'me')).toEqual([again]);
  expect(handArrivals([again], [], 'me')).toEqual([]);
});

test('timeline combines older, delivered and echoed messages by id with 64-bit sequence ordering', () => {
  const a = { id: 'a', sequence: '9007199254740992' },
    b = { id: 'b', sequence: '9007199254740993' },
    c = { id: 'c', sequence: '9007199254740994' };
  expect(mergeMessages([c, b], [a, b, { ...c }])).toEqual([a, b, c]);
  expect(mergeMessages([a, b, c], [])).toEqual([a, b, c]);
});
test('avatar initials handle empty, Unicode and multiword display names', () => {
  expect(initials('  Alex    Chen  ')).toBe('AC');
  expect(initials(' ')).toBe('•');
  expect(initials('🦉 井')).toBe('🦉井');
});
