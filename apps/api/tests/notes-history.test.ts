import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { snapshotPreview } from '../src/modules/meeting/notes-history.service.js';
import { decisionFields } from '../src/modules/meeting/decision.routes.js';
import { createExportArchive } from '../src/modules/privacy/archive.js';
import { parseNotesCommand } from '../src/modules/meeting/notes-history.routes.js';

test('a full historical Yjs update independently reconstructs deleted content', () => {
  const document = new Y.Doc();
  document.getText('notes').insert(0, '<script>historical</script>');
  const snapshot = Y.encodeStateAsUpdate(document);
  document.getText('notes').delete(0, document.getText('notes').length);
  document.getText('notes').insert(0, 'current');
  assert.equal(snapshotPreview(snapshot), '<script>historical</script>');
  assert.equal(snapshotPreview(Y.encodeStateAsUpdate(document)), 'current');
  assert.throws(() => snapshotPreview(new Uint8Array([255])), /could not be decoded/);
  document.destroy();
});
test('decision and history commands reject identity mass assignment and ambiguous bodies', () => {
  assert.throws(() => parseNotesCommand({ type: 'complete' }), /Invalid notes command/);
  assert.throws(() => decisionFields({ title: 'Proposal', workspaceId: 'forged' }), /Unsupported/);
  assert.throws(() => decisionFields({ title: ' ' }), /Title/);
  assert.throws(
    () => parseNotesCommand({ type: 'checkpoint', label: 'x', expectedGeneration: 1 }),
    /Invalid checkpoint/,
  );
  assert.throws(
    () =>
      parseNotesCommand({
        type: 'restore',
        versionId: 'forged',
        expectedGeneration: 1,
        requestId: 'forged',
      }),
    /Invalid/,
  );
  assert.deepEqual(parseNotesCommand({ type: 'checkpoint', label: 'A checkpoint' }), {
    type: 'checkpoint',
    label: 'A checkpoint',
  });
});

test('personal export includes collaboration attribution and explicitly excludes shared content', () => {
  const archive = createExportArchive({
    account: { id: 'own' },
    preferences: {},
    providers: [],
    integrationConnections: [{ connectorId: 'synthetic-notes', status: 'REVOKED' }],
    memberships: [],
    meetings: [],
    invitations: [],
    privacyRequests: [],
    securityActivity: [],
    privateQuestions: [{ question: 'Own private question' }],
    collaborationActivity: {
      noteCheckpoints: [{ id: 'own-checkpoint' }],
      decisionAttribution: [{ id: 'own-decision', createdByMe: true }],
    },
  });
  assert.ok(archive.bytes.includes(Buffer.from('integration-connections.json')));
  assert.ok(archive.bytes.includes(Buffer.from('action-executions.json')));
  assert.ok(archive.bytes.includes(Buffer.from('synthetic-notes')));
  assert.ok(archive.bytes.includes(Buffer.from('collaboration-activity.json')));
  assert.ok(archive.bytes.includes(Buffer.from('private-assistant-authored-questions.json')));
  assert.ok(archive.bytes.includes(Buffer.from('Own private question')));
  assert.ok(archive.bytes.includes(Buffer.from('own-checkpoint')));
  assert.ok(archive.bytes.includes(Buffer.from('own-decision')));
  assert.ok(archive.bytes.includes(Buffer.from('require shared-content review')));
});
