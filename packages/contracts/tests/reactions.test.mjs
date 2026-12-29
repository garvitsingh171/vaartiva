import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  isReactionInput,
  readReaction,
  reactions,
  reactionLifetime,
} from '@vaartiva/contracts/reactions';

test('reactions accept only supported input, and expire in the originating session', () => {
  const session = randomUUID(),
    id = randomUUID(),
    sender = 'g_' + randomUUID(),
    sentAt = 10000;
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
  for (const emoji of Object.keys(reactions)) {
    const input = { id, emoji };
    const event = { ...input, sender, session, sentAt };
    assert.ok(isReactionInput(input));
    assert.equal(isReactionInput(event), false);
    assert.deepEqual(readReaction(encode(event), session, sentAt + reactionLifetime - 1), event);
    assert.equal(readReaction(encode(event), session, sentAt + reactionLifetime), null);
    assert.equal(readReaction(encode(event), session, sentAt - 2000), null);
    assert.equal(readReaction(encode(event), randomUUID(), sentAt), null);
    for (const change of [
      { sender: 'other' },
      { emoji: 'invalid' },
      { id: 'invalid' },
      { secret: true },
      { sentAt: null },
    ]) {
      assert.equal(readReaction(encode({ ...event, ...change }), session, sentAt), null);
    }
  }
  for (const value of [
    null,
    undefined,
    [],
    {},
    { id, emoji: 'toString' },
    { id, emoji: '<script>' },
    { id, emoji: '❤️', sender },
  ]) {
    assert.equal(isReactionInput(value), false);
  }
  assert.equal(readReaction(new Uint8Array(513), session, sentAt), null);
  assert.equal(readReaction(new Uint8Array([1, 2]), session, sentAt), null);
});
