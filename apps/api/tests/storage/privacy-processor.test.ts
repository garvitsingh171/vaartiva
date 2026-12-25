import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import type pg from 'pg';
import { parseEnvironment } from '../../src/config/env.js';
import { createObjectStorageClient } from '../../src/integrations/object-storage/client.js';
import {
  cleanOneExpiredExport,
  processOneExport,
} from '../../src/modules/privacy/export-processor.js';

test('MotoServer stores and removes an account export through the privacy processor', async () => {
  const config = parseEnvironment().objectStorage;
  assert.equal(config?.provider, 'moto', 'Integration test requires MotoServer.');
  if (!config) throw new Error('MotoServer configuration unavailable.');
  const storage = createObjectStorageClient(config);
  const userId = randomUUID();
  const id = randomUUID();
  const key = `privacy-exports/${userId}/${id}/${randomUUID()}.zip`;
  const job = {
    id,
    user_id: userId,
    lease_token: randomUUID(),
    object_key: key,
    object_keys: [key],
  };
  let ready = false;
  let cleaned = false;
  let failed = false;
  const database = {
    query: async (sql: string) => {
      if (sql.includes('vaartiva_claim_export()')) return { rows: [job] };
      if (sql.includes('vaartiva_export_snapshot('))
        return {
          rows: [
            {
              snapshot: {
                account: { id: userId, email: 'synthetic@example.test' },
                preferences: { theme: 'SYSTEM' },
                providers: [],
                memberships: [],
                meetings: [],
                invitations: [],
                privacyRequests: [],
                securityActivity: [],
                avatarObjectKey: null,
              },
            },
          ],
        };
      if (sql.includes('vaartiva_export_authored_meeting_chat('))
        return { rows: [{ messages: [{ body: 'Own meeting message' }] }] };
      if (sql.includes('vaartiva_connector_export('))
        return { rows: [{ connections: [{ id: 'own-connection' }] }] };
      if (sql.includes('vaartiva_action_export('))
        return { rows: [{ executions: [{ id: 'own-execution' }] }] };
      if (sql.includes('vaartiva_export_private_questions('))
        return { rows: [{ questions: [{ id: 'own-question' }] }] };
      if (sql.includes('vaartiva_export_collaboration_activity('))
        return {
          rows: [
            { activity: { noteCheckpoints: [{ id: 'own-checkpoint' }], decisionAttribution: [] } },
          ],
        };
      if (sql.includes('vaartiva_finish_export(')) {
        ready = true;
        return { rows: [{ accepted: true }] };
      }
      if (sql.includes('vaartiva_claim_expired_export()')) return { rows: [job] };
      if (sql.includes('vaartiva_finish_export_cleanup(')) {
        cleaned = true;
        return { rows: [{ completed: true }] };
      }
      if (sql.includes('vaartiva_fail_export(')) {
        failed = true;
        return { rows: [{ failed: true }] };
      }
      throw new Error(`Unexpected privacy query: ${sql}`);
    },
  } as unknown as pg.Pool;
  try {
    assert.equal(await processOneExport(database, storage, config.bucket, 3600), 'processed');
    assert.equal(
      failed,
      false,
      'the export processor must finish without entering its failure path',
    );
    assert.equal(ready, true);
    const object = await storage.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const bytes = Buffer.from(await object.Body!.transformToByteArray());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    assert.equal(bytes.includes(Buffer.from('synthetic@example.test')), true);
    assert.equal(bytes.includes(Buffer.from('Own meeting message')), true);
    assert.equal(bytes.includes(Buffer.from('own-connection')), true);
    assert.equal(bytes.includes(Buffer.from('own-execution')), true);
    assert.equal(bytes.includes(Buffer.from('own-question')), true);
    assert.equal(bytes.includes(Buffer.from('collaboration-activity.json')), true);
    assert.equal(bytes.includes(Buffer.from('own-checkpoint')), true);
    assert.equal(await cleanOneExpiredExport(database, storage, config.bucket), 'processed');
    assert.equal(cleaned, true);
    await assert.rejects(
      storage.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key })),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        '$metadata' in error &&
        (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404,
    );
  } finally {
    storage.destroy();
  }
});
