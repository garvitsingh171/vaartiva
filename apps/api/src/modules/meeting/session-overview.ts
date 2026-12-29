import type { Prisma } from '../../database/generated/prisma/client.js';

export async function sessionOverview(
  tx: Prisma.TransactionClient,
  meetingId: string,
  sessionId?: string,
  occurrenceId?: string,
) {
  const [row] = await tx.$queryRaw<
    {
      session_id: string;
      occurrence_id: string | null;
      started_at: Date;
      call_started_at: Date | null;
      ended_at: Date | null;
      connection_count: number | null;
      roster_workspace: string | null;
      server_time: Date;
    }[]
  >`SELECT s.*, c.call_started_at, clock_timestamp() AS server_time FROM vaartiva_session_overview(${meetingId}::uuid,${sessionId ?? null}::uuid,${occurrenceId ?? null}::uuid) s LEFT JOIN LATERAL vaartiva_call_clock(${meetingId}::uuid, s.session_id) c ON true`;
  return row
    ? {
        id: row.session_id,
        occurrenceId: row.occurrence_id,
        startedAt: row.started_at.toISOString(),
        callStartedAt: row.call_started_at?.toISOString() ?? null,
        endedAt: row.ended_at?.toISOString() ?? null,
        serverTime: row.server_time.toISOString(),
        connectionCount: row.connection_count,
        rosterWorkspace: row.roster_workspace,
      }
    : null;
}
