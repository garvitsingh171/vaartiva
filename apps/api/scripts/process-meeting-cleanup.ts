import pg from 'pg';
import { RoomServiceClient } from 'livekit-server-sdk';
import { parseMaintenanceEnvironment } from '../src/config/env.js';

type Job = {
  session_id: string;
  meeting_id: string;
  workspace_id: string;
  room_name: string;
  lease_token: string;
  attempt_count: number;
};

async function main() {
  const retry = process.argv[2]?.startsWith('--retry-failed=')
    ? process.argv[2].slice('--retry-failed='.length)
    : null;
  if (retry && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(retry))
    throw new Error('Retry requires a session UUID.');
  const batch = Number(retry ? '1' : (process.argv[2] ?? '25'));
  if (!Number.isInteger(batch) || batch < 1 || batch > 100)
    throw new Error('Cleanup batch must be between 1 and 100.');
  const url = process.env.MEETING_WORKER_DATABASE_URL;
  if (!url) throw new Error('MEETING_WORKER_DATABASE_URL is required.');
  const livekit = parseMaintenanceEnvironment().livekit;
  if (!livekit) throw new Error('LiveKit configuration is required for cleanup.');
  const database = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
  });
  const provider = new RoomServiceClient(
    (livekit.internalUrl ?? livekit.url).replace(/^ws/, 'http'),
    livekit.apiKey,
    livekit.apiSecret,
  );
  try {
    const role = await database.query<{
      worker: boolean;
      elevated: boolean;
      direct_read: boolean;
    }>(`
      SELECT pg_has_role(current_user,'vaartiva_meeting_worker','member') AS worker,
        (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS elevated,
        has_table_privilege(current_user,'public.meetings','SELECT') AS direct_read
      FROM pg_roles WHERE rolname=current_user`);
    if (!role.rows[0]?.worker || role.rows[0].elevated || role.rows[0].direct_read)
      throw new Error('MEETING_WORKER_DATABASE_URL must use the restricted meeting worker role.');
    if (retry) {
      const result = await database.query<{ accepted: boolean }>(
        'SELECT vaartiva_retry_failed_media_cleanup($1::uuid) AS accepted',
        [retry],
      );
      if (!result.rows[0]?.accepted) throw new Error('Failed cleanup session was not found.');
    }
    for (let index = 0; index < batch; index++) {
      const claimed = await database.query<Job>('SELECT * FROM vaartiva_claim_media_cleanup()');
      const job = claimed.rows[0];
      if (!job?.session_id) break;
      try {
        const verified = await database.query<{ eligible: boolean }>(
          'SELECT vaartiva_verify_media_cleanup($1::uuid,$2::uuid) AS eligible',
          [job.session_id, job.lease_token],
        );
        if (!verified.rows[0]?.eligible) throw new Error('Cleanup lease became ineligible.');
        try {
          await provider.deleteRoom(job.room_name);
        } catch {
          const remaining = await provider.listRooms([job.room_name]);
          if (remaining.some((room) => room.name === job.room_name))
            throw new Error('Provider room still exists.');
        }
        const finished = await database.query<{ accepted: boolean }>(
          'SELECT vaartiva_finish_media_cleanup($1::uuid,$2::uuid) AS accepted',
          [job.session_id, job.lease_token],
        );
        if (!finished.rows[0]?.accepted) throw new Error('Cleanup completion lease expired.');
        console.info(
          JSON.stringify({ event: 'meeting.cleanup.completed', sessionId: job.session_id }),
        );
      } catch {
        await database.query('SELECT vaartiva_fail_media_cleanup($1::uuid,$2::uuid)', [
          job.session_id,
          job.lease_token,
        ]);
        console.error(
          JSON.stringify({
            event: 'meeting.cleanup.failed',
            sessionId: job.session_id,
            attempt: job.attempt_count,
          }),
        );
      }
    }
  } finally {
    await database.end();
  }
}

void main().catch(() => {
  console.error(JSON.stringify({ event: 'meeting.cleanup.unavailable' }));
  process.exitCode = 1;
});
