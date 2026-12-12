import * as Y from 'yjs';
import { validateCanvasState, canvasLimits } from '@vaartiva/contracts/canvas';
import { AppError } from '../../middleware/app-error.js';

export function validateCanvasSnapshot(snapshot: Uint8Array, previous?: Uint8Array) {
  const doc = new Y.Doc(),
    old = new Y.Doc();
  try {
    if (snapshot.byteLength > canvasLimits.documentBytes) throw new Error('Canvas exceeds 2 MiB.');
    if (snapshot.byteLength) Y.applyUpdate(doc, snapshot);
    if (previous?.byteLength) Y.applyUpdate(old, previous);
    if ([...doc.share.keys()].some((key) => !['canvas', 'deleted'].includes(key)))
      throw new Error('Unexpected canvas document root.');
    for (const shape of doc.getMap('canvas').values())
      if (!(shape instanceof Y.Map)) throw new Error('Canvas objects require nested Yjs maps.');
    const error = validateCanvasState(
      doc.getMap('canvas').toJSON(),
      doc.getMap('deleted').toJSON(),
      old.getMap('deleted').toJSON(),
    );
    if (error) throw new Error(error);
  } catch (error) {
    throw new AppError(
      422,
      'INVALID_CANVAS',
      error instanceof Error ? error.message : 'Invalid canvas state.',
    );
  } finally {
    doc.destroy();
    old.destroy();
  }
}
