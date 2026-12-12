export const canvasKinds = ['pen', 'rectangle', 'ellipse', 'line', 'text'];
export const canvasColors = ['#171923', '#805ad5', '#dd6b20', '#e53e3e', '#3182ce', '#ffffff'];
export const canvasLimits = {
  objects: 1000,
  tombstones: 5000,
  points: 2048,
  totalPoints: 100000,
  text: 500,
  updateBytes: 262144,
  documentBytes: 2097152,
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const coordinate = (value) =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 100000;
/** Plain serializable scene contract; storage and Yjs remain owned by their runtimes. */
export function validateCanvasState(shapes, deleted, previousDeleted = {}) {
  if (!record(shapes) || !record(deleted) || !record(previousDeleted))
    return 'Canvas maps are required.';
  const entries = Object.entries(shapes),
    tombstones = Object.entries(deleted);
  if (entries.length > canvasLimits.objects || tombstones.length > canvasLimits.tombstones)
    return 'Canvas object limit reached.';
  if (tombstones.some(([id, value]) => !uuid.test(id) || value !== true))
    return 'Invalid deletion marker.';
  if (Object.keys(previousDeleted).some((id) => deleted[id] !== true))
    return 'Deletion markers cannot be removed.';
  let points = 0;
  for (const [id, shape] of entries) {
    if (
      !uuid.test(id) ||
      !record(shape) ||
      Object.keys(shape).some(
        (key) =>
          !['kind', 'x', 'y', 'width', 'height', 'color', 'stroke', 'text', 'points'].includes(key),
      )
    )
      return 'Invalid canvas object.';
    if (
      !canvasKinds.includes(shape.kind) ||
      !canvasColors.includes(shape.color) ||
      !coordinate(shape.x) ||
      !coordinate(shape.y) ||
      !coordinate(shape.width) ||
      !coordinate(shape.height) ||
      typeof shape.stroke !== 'number' ||
      !Number.isInteger(shape.stroke) ||
      shape.stroke < 1 ||
      shape.stroke > 12
    )
      return 'Invalid shape properties.';
    if (
      shape.text !== undefined &&
      (shape.kind !== 'text' ||
        typeof shape.text !== 'string' ||
        shape.text.length > canvasLimits.text ||
        /[\p{Cc}]/u.test(shape.text.replace(/[\n\t]/g, '')))
    )
      return 'Invalid canvas text.';
    if (shape.kind === 'text' && typeof shape.text !== 'string')
      return 'Text object requires text.';
    if (shape.points !== undefined) {
      if (
        shape.kind !== 'pen' ||
        !Array.isArray(shape.points) ||
        shape.points.length < 2 ||
        shape.points.length > canvasLimits.points ||
        shape.points.some(
          (point) => !Array.isArray(point) || point.length !== 2 || !point.every(coordinate),
        )
      )
        return 'Invalid freehand points.';
      points += shape.points.length;
    } else if (shape.kind === 'pen') return 'Freehand object requires points.';
  }
  if (points > canvasLimits.totalPoints) return 'Canvas point limit reached.';
  return null;
}
