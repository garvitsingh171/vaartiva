import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { applyCanvasUpdate, validateCanvasDocument, allowCanvasPresence } from '../src/canvas.js';
const shape = () =>
  new Y.Map<unknown>(
    Object.entries({
      kind: 'rectangle',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      color: '#805ad5',
      stroke: 3,
    }),
  );
function exchange(a: Y.Doc, b: Y.Doc) {
  const aa = Y.encodeStateAsUpdate(a),
    bb = Y.encodeStateAsUpdate(b);
  applyCanvasUpdate(a, bb);
  applyCanvasUpdate(b, aa);
}
test('real Yjs canvas updates converge across objects, properties and stale deletion edits', () => {
  const a = new Y.Doc(),
    b = new Y.Doc(),
    id = randomUUID(),
    other = randomUUID();
  try {
    a.getMap('canvas').set(id, shape());
    exchange(a, b);
    b.getMap('canvas').set(other, shape());
    a.getMap<Y.Map<unknown>>('canvas').get(id)!.set('x', 40);
    b.getMap<Y.Map<unknown>>('canvas').get(id)!.set('y', 50);
    exchange(a, b);
    assert.deepEqual(a.getMap('canvas').toJSON(), b.getMap('canvas').toJSON());
    assert.equal(a.getMap<Y.Map<unknown>>('canvas').get(id)!.get('x'), 40);
    assert.equal(a.getMap<Y.Map<unknown>>('canvas').get(id)!.get('y'), 50);
    a.transact(() => {
      a.getMap('deleted').set(id, true);
      a.getMap('canvas').delete(id);
    });
    b.getMap<Y.Map<unknown>>('canvas').get(id)!.set('x', 90);
    exchange(a, b);
    assert.equal(b.getMap('deleted').get(id), true);
    b.getMap('canvas').set(id, shape());
    exchange(a, b);
    assert.equal(
      a.getMap('deleted').get(id),
      true,
      'stale recreation remains hidden by a monotonic tombstone',
    );
    const malicious = new Y.Doc();
    Y.applyUpdate(malicious, Y.encodeStateAsUpdate(a));
    malicious.getMap('deleted').delete(id);
    assert.throws(() => applyCanvasUpdate(a, Y.encodeStateAsUpdate(malicious)), /Deletion markers/);
    malicious.destroy();
  } finally {
    a.destroy();
    b.destroy();
  }
});
test('malformed canvas payloads never enter authoritative Yjs state', () => {
  const authoritative = new Y.Doc(),
    bad = new Y.Doc();
  try {
    bad.getMap('canvas').set(
      randomUUID(),
      new Y.Map(
        Object.entries({
          kind: 'html',
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          color: '#805ad5',
          stroke: 3,
        }),
      ),
    );
    assert.throws(() => applyCanvasUpdate(authoritative, Y.encodeStateAsUpdate(bad)), /Invalid/);
    assert.equal(authoritative.getMap('canvas').size, 0);
    assert.throws(() => applyCanvasUpdate(authoritative, new Uint8Array(262145)), /256 KiB/);
    bad.getText('notes').insert(0, 'Wrong document type');
    assert.throws(() => validateCanvasDocument(bad), /root/);
  } finally {
    authoritative.destroy();
    bad.destroy();
  }
});

test('canvas awareness bounds rates and client identities per authenticated binding', () => {
  const context = {};
  for (let i = 0; i < 20; i++) assert.equal(allowCanvasPresence(context, [1], [], 0), true);
  assert.equal(allowCanvasPresence(context, [1], [], 0), false);
  assert.equal(allowCanvasPresence(context, [1], [], 1000), true);
  assert.equal(allowCanvasPresence(context, [2, 3, 4, 5, 6, 7, 8, 9], [], 1000), false);
  assert.equal(
    allowCanvasPresence(
      {},
      Array.from({ length: 17 }, (_, i) => i),
      [],
      0,
    ),
    false,
  );
  assert.equal(
    allowCanvasPresence({}, [2], [], 0),
    true,
    'other bindings have independent budgets',
  );
});

test('plain JSON canvas objects cannot bypass the nested CRDT representation', () => {
  const source = new Y.Doc(),
    target = new Y.Doc();
  try {
    const object = {
      kind: 'rectangle',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      stroke: 3,
      color: '#805ad5',
    };
    source.getMap('canvas').set(randomUUID(), object);
    assert.throws(
      () => applyCanvasUpdate(target, Y.encodeStateAsUpdate(source)),
      /nested Yjs maps/,
    );
    assert.equal(target.getMap('canvas').size, 0);
  } finally {
    source.destroy();
    target.destroy();
  }
});
