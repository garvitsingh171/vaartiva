import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';
import { createExportArchive } from './archive.js';

interface ExportJob {
  id: string;
  user_id: string;
  lease_token: string;
  object_key: string;
  object_keys: string[];
}

interface ExportSnapshot {
  account: unknown;
  preferences: unknown;
  providers: unknown;
  integrationConnections?: unknown;
  actionExecutions?: unknown;
  memberships: unknown;
  meetings: unknown;
  meetingChat?: unknown;
  privateQuestions?: unknown;
  collaborationActivity?: unknown;
  invitations: unknown;
  privacyRequests: unknown;
  securityActivity: unknown;
  avatarObjectKey: string | null;
}

const maxAvatarBytes = 1024 * 1024;

async function readBounded(body: AsyncIterable<Uint8Array>, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw new Error('Storage object exceeds export limit.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function processOneExport(
  database: pg.Pool,
  storage: S3Client,
  bucket: string,
  ttlSeconds: number,
): Promise<'processed' | 'idle'> {
  const claimed = await database.query<ExportJob>('SELECT * FROM vaartiva_claim_export()');
  const job = claimed.rows[0];
  if (!job?.id) return 'idle';
  try {
    for (const key of job.object_keys) {
      if (key !== job.object_key) {
        await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      }
    }
    const snapshotRows = await database.query<{ snapshot: ExportSnapshot }>(
      'SELECT vaartiva_export_snapshot($1::uuid,$2::uuid) AS snapshot',
      [job.id, job.lease_token],
    );
    const snapshot = snapshotRows.rows[0]?.snapshot;
    if (!snapshot || !snapshot.account) throw new Error('Export snapshot unavailable.');
    const chatRows = await database.query<{ messages: unknown }>(
      'SELECT vaartiva_export_authored_meeting_chat($1::uuid,$2::uuid) AS messages',
      [job.id, job.lease_token],
    );
    const connectors = await database.query<{ connections: unknown }>(
      'SELECT vaartiva_connector_export($1::uuid,$2::uuid) AS connections',
      [job.id, job.lease_token],
    );
    snapshot.integrationConnections = connectors.rows[0]?.connections ?? [];
    const actions = await database.query<{ executions: unknown }>(
      'SELECT vaartiva_action_export($1::uuid,$2::uuid) AS executions',
      [job.id, job.lease_token],
    );
    snapshot.actionExecutions = actions.rows[0]?.executions ?? [];
    snapshot.meetingChat = chatRows.rows[0]?.messages ?? [];
    const privateRows = await database.query<{ questions: unknown }>(
      'SELECT vaartiva_export_private_questions($1::uuid,$2::uuid) AS questions',
      [job.id, job.lease_token],
    );
    snapshot.privateQuestions = privateRows.rows[0]?.questions ?? [];
    const collaborationRows = await database.query<{ activity: unknown }>(
      'SELECT vaartiva_export_collaboration_activity($1::uuid,$2::uuid) AS activity',
      [job.id, job.lease_token],
    );
    snapshot.collaborationActivity = collaborationRows.rows[0]?.activity ?? {
      noteCheckpoints: [],
      decisionAttribution: [],
      taskAttribution: [],
      createdPolls: [],
      pollParticipation: [],
      fileUploads: [],
      authoredFileComments: [],
      receivedFileMentions: [],
    };
    let avatar: Buffer | undefined;
    if (snapshot.avatarObjectKey) {
      const result = await storage.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: snapshot.avatarObjectKey,
        }),
      );
      if (!result.Body || (result.ContentLength ?? 0) > maxAvatarBytes) {
        throw new Error('Avatar export unavailable.');
      }
      avatar = await readBounded(result.Body as AsyncIterable<Uint8Array>, maxAvatarBytes);
    }
    const artifact = createExportArchive(snapshot, avatar);
    await storage.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: job.object_key,
        Body: artifact.bytes,
        ContentType: 'application/zip',
        ContentLength: artifact.bytes.length,
        ContentMD5: createHash('md5').update(artifact.bytes).digest('base64'),
      }),
    );
    const verified = await storage.send(
      new HeadObjectCommand({ Bucket: bucket, Key: job.object_key }),
    );
    if (verified.ContentLength !== artifact.bytes.length) {
      throw new Error('Export object verification failed.');
    }
    const finished = await database.query<{ accepted: boolean }>(
      'SELECT vaartiva_finish_export($1::uuid,$2::uuid,$3::integer,$4::text,$5::integer) AS accepted',
      [job.id, job.lease_token, artifact.bytes.length, artifact.checksum, ttlSeconds],
    );
    if (!finished.rows[0]?.accepted) {
      await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: job.object_key }));
      return 'processed';
    }
  } catch (error) {
    await database.query('SELECT vaartiva_fail_export($1::uuid,$2::uuid,$3::text)', [
      job.id,
      job.lease_token,
      'EXPORT_PROCESSING_FAILED',
    ]);
    console.error(
      JSON.stringify({
        event: 'privacy.export.failed',
        requestId: job.id,
        code: 'EXPORT_PROCESSING_FAILED',
      }),
    );
    if (error instanceof Error && error.message === 'Export archive exceeds size limit.') {
      // The durable request remains FAILED; do not expose archive data in logs.
    }
  }
  return 'processed';
}

export async function cleanOneExpiredExport(
  database: pg.Pool,
  storage: S3Client,
  bucket: string,
): Promise<'processed' | 'idle'> {
  const claimed = await database.query<ExportJob>('SELECT * FROM vaartiva_claim_expired_export()');
  const job = claimed.rows[0];
  if (!job?.id) return 'idle';
  try {
    for (const key of job.object_keys) {
      await storage.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      try {
        await storage.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      } catch (error) {
        const status =
          error &&
          typeof error === 'object' &&
          '$metadata' in error &&
          typeof error.$metadata === 'object' &&
          error.$metadata !== null &&
          'httpStatusCode' in error.$metadata
            ? error.$metadata.httpStatusCode
            : undefined;
        if (status === 404) continue;
        throw error;
      }
      throw new Error('Export object remains after deletion.');
    }
    const completed = await database.query<{ completed: boolean }>(
      'SELECT vaartiva_finish_export_cleanup($1::uuid,$2::uuid) AS completed',
      [job.id, job.lease_token],
    );
    if (!completed.rows[0]?.completed) throw new Error('Export cleanup lease lost.');
  } catch {
    await database.query('SELECT vaartiva_fail_export_cleanup($1::uuid,$2::uuid)', [
      job.id,
      job.lease_token,
    ]);
    console.error(JSON.stringify({ event: 'privacy.export.cleanup_failed', requestId: job.id }));
  }
  return 'processed';
}
