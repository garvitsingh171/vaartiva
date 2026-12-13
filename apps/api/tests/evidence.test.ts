import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { evidenceReference } from '../src/modules/knowledge/evidence.js';

test('evidence locators are strict typed exact references, never capabilities or arbitrary entities', () => {
  const reference = {
    type: 'DOCUMENT_VERSION',
    documentId: randomUUID(),
    citation: { versionId: randomUUID(), runId: randomUUID(), block: 0, start: 0, end: 4 },
  };
  assert.deepEqual(evidenceReference(reference), reference);
  for (const value of [
    { ...reference, userId: randomUUID() },
    { ...reference, type: 'TRANSCRIPT_SEGMENT' },
    { ...reference, citation: { ...reference.citation, end: -1 } },
    { ...reference, citation: { ...reference.citation, start: 1.5 } },
    { ...reference, citation: { ...reference.citation, end: 10001 } },
    { ...reference, citation: { ...reference.citation, storageKey: 'private/key' } },
    {
      type: 'NOTE_REVISION',
      meetingId: randomUUID(),
      occurrenceId: null,
      versionId: randomUUID(),
      start: 5,
      end: 4,
    },
  ])
    assert.throws(() => evidenceReference(value));
});
