import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  knowledgeUploadFields,
  processingConfig,
  validateIngestionResult,
  digest,
} from '../src/modules/knowledge/knowledge-validation.js';
import { parseEnvironment } from '../src/config/env.js';

const fields = {
  displayName: 'example.md',
  contentType: 'text/markdown',
  sizeBytes: 30,
  sha256: 'a'.repeat(64),
  requestId: randomUUID(),
};
test('knowledge metadata rejects arbitrary ownership, keys, sizes, hashes, formats and mismatched extensions', () => {
  assert.equal(knowledgeUploadFields(fields).displayName, 'example.md');
  assert.equal(
    knowledgeUploadFields({ ...fields, displayName: 'prices.csv', contentType: 'text/plain' })
      .displayName,
    'prices.csv',
  );
  for (const input of [
    { ...fields, ownerUserId: randomUUID() },
    { ...fields, objectKey: 'anything' },
    { ...fields, sizeBytes: 0 },
    { ...fields, sizeBytes: 1.5 },
    { ...fields, sizeBytes: 20971521 },
    { ...fields, sha256: 'bad' },
    { ...fields, displayName: '../bad.md' },
    { ...fields, displayName: 'fake.exe' },
    { ...fields, contentType: 'text/html' },
    { ...fields, displayName: 'fake.pdf' },
  ])
    assert.throws(() => knowledgeUploadFields(input));
});
test('knowledge configuration is bounded at startup and produces a stable revision', () => {
  assert.deepEqual(processingConfig(), processingConfig());
  for (const values of [
    { KNOWLEDGE_TARGET_CHARS: '0' },
    { KNOWLEDGE_OVERLAP_CHARS: '2048' },
    { KNOWLEDGE_MAX_CHARS: '100' },
    { KNOWLEDGE_DOWNLOAD_TTL_SECONDS: '999' },
    { KNOWLEDGE_MAX_BYTES: 'NaN' },
  ])
    assert.throws(() => parseEnvironment(values));
});
test('worker publication validates exact Unicode source mapping and prevents invented citations', () => {
  const config = {
    algorithm: 'vaartiva-text-v1' as const,
    maxChars: 100,
    targetChars: 80,
    overlapChars: 10,
  };
  const expected = {
    versionId: randomUUID(),
    sha256: 'a'.repeat(64),
    contentType: 'text/plain',
    config,
  };
  const text = 'Hindi हिन्दी 😀\nEvidence';
  const result = {
    versionId: expected.versionId,
    sha256: expected.sha256,
    algorithm: config.algorithm,
    detectedType: expected.contentType,
    blocks: [{ index: 0, text: 'Hindi हिन्दी 😀\r\nEvidence', page: null, section: null }],
    chunks: [
      {
        index: 0,
        text,
        contentHash: digest(text),
        spans: [{ block: 0, start: 0, end: Array.from(text).length + 1 }],
      },
    ],
  };
  assert.equal(validateIngestionResult(result, expected).chunks.length, 1);
  for (const change of [
    { ...result, versionId: randomUUID() },
    { ...result, sha256: 'b'.repeat(64) },
    { ...result, blocks: [] },
    {
      ...result,
      chunks: [{ ...result.chunks[0], text: 'fabricated', contentHash: digest('fabricated') }],
    },
    { ...result, chunks: [{ ...result.chunks[0], spans: [{ block: 0, start: 0, end: 999 }] }] },
    { ...result, chunks: [{ ...result.chunks[0], contentHash: 'b'.repeat(64) }] },
  ])
    assert.throws(() => validateIngestionResult(change, expected), /INVALID_RESULT/);
});
