import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';

export async function enforceRateLimit(
  database: PrismaClient,
  key: string,
  windowMs: number,
  maximum: number,
) {
  const now = Date.now();
  const rows = await database.$queryRaw<{ count: number }[]>`
    INSERT INTO auth_rate_limits (id, key, count, last_request)
    VALUES (gen_random_uuid(), ${`access:${key}`}, 1, ${BigInt(now)})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN auth_rate_limits.last_request < ${BigInt(now - windowMs)}
        THEN 1 ELSE auth_rate_limits.count + 1 END,
      last_request = ${BigInt(now)}
    RETURNING count
  `;
  if (rows[0].count > maximum)
    throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
}
