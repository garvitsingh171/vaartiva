import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  fileName,
  fileType,
  sha256,
  verifyFileBytes,
} from '../src/modules/file/file-validation.js';
import { commentFields, uploadFields } from '../src/modules/file/file.routes.js';
import { parseEnvironment } from '../src/config/env.js';
test('file and comment inputs reject paths, active content types, forged fields and invalid mentions', () => {
  for (const name of ['../private.txt', 'folder/file.txt', 'a\\b.txt', '..', 'bad\u202ename'])
    assert.throws(() => fileName(name));
  for (const type of ['text/html', 'image/svg+xml', 'application/javascript'])
    assert.throws(() => fileType(type));
  assert.throws(() =>
    uploadFields({
      displayName: 'x.txt',
      contentType: 'text/plain',
      sizeBytes: 1,
      sha256: 'x'.repeat(64),
      requestId: 'forged',
    }),
  );
  assert.throws(() => commentFields({ body: '', mentionMembershipIds: [] }));
  assert.throws(() =>
    commentFields({ body: 'A', mentionMembershipIds: [], authorMembershipId: 'forged' }),
  );
  assert.throws(() => parseEnvironment({ WORKSPACE_FILE_MAX_BYTES: '3.5' }));
  assert.throws(() => parseEnvironment({ WORKSPACE_STORAGE_QUOTA_BYTES: '1' }));
});
test('actual upload validation checks size, cryptographic digest and format rather than extension', async () => {
  const bytes = Buffer.from('Plain text\n'),
    expected = { sizeBytes: bytes.length, contentType: 'text/plain', sha256: sha256(bytes) };
  await verifyFileBytes(bytes, expected, 1024);
  await assert.rejects(verifyFileBytes(Buffer.from('Other text'), expected, 1024), /declaration/);
  await assert.rejects(
    verifyFileBytes(bytes, { ...expected, contentType: 'application/pdf' }, 1024),
    /format/,
  );
  const invalid = Buffer.from([0xff, 0xff]);
  await assert.rejects(
    verifyFileBytes(
      invalid,
      { sizeBytes: 2, sha256: sha256(invalid), contentType: 'text/plain' },
      1024,
    ),
    /format/,
  );
});

test('supported image uploads decode completely and reject truncated pixel data', async () => {
  for (const format of ['png', 'jpeg'] as const) {
    const bytes = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#805ad5' },
    })
      .toFormat(format)
      .toBuffer();
    await verifyFileBytes(
      bytes,
      { sizeBytes: bytes.length, contentType: `image/${format}`, sha256: sha256(bytes) },
      1024 * 1024,
    );
    const truncated = bytes.subarray(0, Math.floor(bytes.length * 0.7));
    await assert.rejects(
      verifyFileBytes(
        truncated,
        { sizeBytes: truncated.length, contentType: `image/${format}`, sha256: sha256(truncated) },
        1024 * 1024,
      ),
      /format/,
    );
  }
});
