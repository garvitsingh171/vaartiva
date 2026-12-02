import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEnvironment } from '../../src/config/env.js';
import { verifyStorage } from '../../scripts/verify-storage.js';

test('MotoServer supports uploads, metadata, downloads, signed URLs, deletion, and missing objects', async () => {
  const config = parseEnvironment().objectStorage;
  assert.equal(config?.provider, 'moto', 'Integration tests require OBJECT_STORAGE_PROVIDER=moto.');
  await verifyStorage(config);
});
