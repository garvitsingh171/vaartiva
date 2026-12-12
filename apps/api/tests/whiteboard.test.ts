import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { randomUUID } from 'node:crypto';
import { validateCanvasSnapshot } from '../src/modules/meeting/whiteboard.service.js';
test('canvas persistence validates real Yjs content, tombstones and type isolation', () => {
  const doc = new Y.Doc();
  try {
    validateCanvasSnapshot(Y.encodeStateAsUpdate(doc));
    const id = randomUUID();
    doc.getMap('deleted').set(id, true);
    const before = Y.encodeStateAsUpdate(doc);
    doc.getMap('deleted').delete(id);
    assert.throws(
      () => validateCanvasSnapshot(Y.encodeStateAsUpdate(doc), before),
      /Deletion markers/,
    );
    doc.getText('notes').insert(0, 'Private notes');
    assert.throws(() => validateCanvasSnapshot(Y.encodeStateAsUpdate(doc)), /root/);
    assert.throws(() => validateCanvasSnapshot(new Uint8Array([255, 255])), /./);
  } finally {
    doc.destroy();
  }
});

test('durable canvas validation rejects non-CRDT object records', () => {
  const doc = new Y.Doc();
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
    doc.getMap('canvas').set(randomUUID(), object);
    assert.throws(() => validateCanvasSnapshot(Y.encodeStateAsUpdate(doc)), /nested Yjs maps/);
  } finally {
    doc.destroy();
  }
});
