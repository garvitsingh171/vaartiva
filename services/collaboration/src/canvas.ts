import * as Y from 'yjs';
import { validateCanvasState, canvasLimits } from '@vaartiva/contracts/canvas';

export function validateCanvasDocument(document: Y.Doc, previousDeleted: unknown = {}) {
  if (Y.encodeStateAsUpdate(document).byteLength > canvasLimits.documentBytes)
    throw new Error('Canvas exceeds 2 MiB.');
  if ([...document.share.keys()].some((key) => !['canvas', 'deleted'].includes(key)))
    throw new Error('Unexpected canvas document root.');
  for (const shape of document.getMap('canvas').values())
    if (!(shape instanceof Y.Map)) throw new Error('Canvas objects require nested Yjs maps.');
  const error = validateCanvasState(
    document.getMap('canvas').toJSON(),
    document.getMap('deleted').toJSON(),
    previousDeleted,
  );
  if (error) throw new Error(error);
}
export function applyCanvasUpdate(document: Y.Doc, payload: Uint8Array) {
  if (payload.byteLength > canvasLimits.updateBytes)
    throw new Error('Canvas update exceeds 256 KiB.');
  const candidate = new Y.Doc();
  try {
    Y.applyUpdate(candidate, Y.encodeStateAsUpdate(document));
    Y.applyUpdate(candidate, payload);
    validateCanvasDocument(candidate, document.getMap('deleted').toJSON());
    // Apply synchronously after validation. The receiver's subsequent duplicate apply is
    // idempotent in Yjs, so concurrent handlers validate against the accepted merged state.
    Y.applyUpdate(document, payload, 'validated-canvas');
  } finally {
    candidate.destroy();
  }
}

const presenceWindows = new WeakMap<object, { start: number; count: number; ids: Set<number> }>();
/** Bound authenticated canvas presence independently of client throttling. */
export function allowCanvasPresence(
  context: object,
  ids: Iterable<number>,
  removed: Iterable<number>,
  now = Date.now(),
) {
  let window = presenceWindows.get(context);
  if (!window) {
    window = { start: now, count: 0, ids: new Set() };
    presenceWindows.set(context, window);
  }
  if (now - window.start >= 1000) {
    window.start = now;
    window.count = 0;
  }
  window.count++;
  if (window.count > 20) return false;
  const incoming = [...ids],
    departed = [...removed];
  if (incoming.length + departed.length > 16) return false;
  const combined = new Set([...window.ids, ...incoming]);
  if (combined.size > 8) return false;
  window.ids = combined;
  return true;
}
