import assert from 'node:assert/strict';
import test from 'node:test';
import { validateVectors } from '../src/modules/knowledge/embedding-processor.js';
test('embedding boundary rejects wrong model dimensions, partial batches, nonfinite and zero vectors', () => {
  const valid = [1, ...Array<number>(1535).fill(0)];
  assert.deepEqual(validateVectors([valid], 1), [valid]);
  for (const value of [
    [],
    [[1]],
    [Array<number>(1536).fill(0)],
    [[NaN, ...valid.slice(1)]],
    [[Infinity, ...valid.slice(1)]],
    [[true, ...valid.slice(1)]],
  ])
    assert.throws(() => validateVectors(value, 1));
});
