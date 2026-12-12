export type CanvasKind = 'pen' | 'rectangle' | 'ellipse' | 'line' | 'text';
export type CanvasShape = {
  kind: CanvasKind;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  stroke: number;
  text?: string;
  points?: [number, number][];
};
export const canvasKinds: readonly CanvasKind[];
export const canvasColors: readonly string[];
export const canvasLimits: {
  objects: number;
  tombstones: number;
  points: number;
  totalPoints: number;
  text: number;
  updateBytes: number;
  documentBytes: number;
};
export function validateCanvasState(
  shapes: unknown,
  deleted: unknown,
  previousDeleted?: unknown,
): string | null;
