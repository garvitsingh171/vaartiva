import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';

export async function enforceRateLimit(
  database: PrismaClient,
  key: string,
  windowMs: number,
  maximum: number,
) {
  // Keys in this namespace use last_request as the start of a fixed window.
  // Keeping that timestamp unchanged for every attempt lets a window end even
  // when callers continue to send requests after reaching the limit.
  const rows = await database.$queryRaw<{ count: number }[]>`
    INSERT INTO auth_rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${`access:${key}`}, 1,
      (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN auth_rate_limits.last_request <= EXCLUDED.last_request - ${BigInt(windowMs)}
        THEN 1 ELSE LEAST(auth_rate_limits.count, ${maximum}) + 1 END,
      last_request = CASE WHEN auth_rate_limits.last_request <= EXCLUDED.last_request - ${BigInt(windowMs)}
        THEN EXCLUDED.last_request ELSE auth_rate_limits.last_request END
    RETURNING count
  `;
  if (rows[0].count > maximum)
    throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
}
