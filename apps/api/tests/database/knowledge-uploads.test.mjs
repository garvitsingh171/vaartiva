import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { discoveryFixture } from './discovery-fixture.mjs';
import {
  createKnowledgeScope,
  initiateKnowledgeUpload,
  listKnowledgeScopes,
} from '../../dist/modules/knowledge/knowledge.service.js';
test('named destinations and recoverable first-version tickets stay in scope', async (t) => {
  const { db, owner, users, workspaceId: w } = await discoveryFixture(t);
  const [alice, bob] = users;
  const scope = await createKnowledgeScope(db, alice, w, 'PRIVATE', null, 'Fieldwork');
  assert.equal(scope.name, 'Fieldwork');
  assert.equal(
    (await listKnowledgeScopes(db, alice, w, 0)).scopes.find((s) => s.id === scope.id)?.name,
    scope.name,
  );
  assert.ok(!(await listKnowledgeScopes(db, bob, w, 0)).scopes.some((s) => s.id === scope.id));
  await assert.rejects(createKnowledgeScope(db, bob, w, 'ORGANIZATION', null, 'Forbidden'));
  const shared = await createKnowledgeScope(db, alice, w, 'ORGANIZATION', null, 'Team');
  assert.equal(shared.name, 'Team');
  const client = new S3Client({
    region: 'us-east-1',
    endpoint: 'http://localhost:9000',
    forcePathStyle: true,
    credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
  });
  t.after(() => client.destroy());
  const input = {
    displayName: 'Guide.txt',
    sizeBytes: 20,
    contentType: 'text/plain',
    sha256: 'a'.repeat(64),
    requestId: randomUUID(),
  };
  const open = (person, title = 'Guide') =>
    initiateKnowledgeUpload(db, person, w, { scopeId: scope.id, title }, input, {
      client,
      bucket: 'test',
    });
  await assert.rejects(open(bob));
  const [a, b] = await Promise.all([open(alice), open(alice)]);
  assert.equal(a.documentId, b.documentId);
  assert.equal(a.version.id, b.version.id);
  await assert.rejects(open(alice, 'Other'));
  assert.equal(
    (
      await owner.query('SELECT count(*)::int n FROM knowledge_documents d WHERE scope_id=$1', [
        scope.id,
      ])
    ).rows[0].n,
    1,
  );
});
