import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { PrismaClient } from '../../database/client.js';
import { requireSameOrigin } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';

export function createDeletionReceiptRouter(database: PrismaClient, publicOrigin: string) {
  const router = Router();
  router.use(requireSameOrigin(publicOrigin));
  router.post('/receipt', async (request, response) => {
    await enforceRateLimit(
      database,
      `deletion-receipt:${request.socket.remoteAddress ?? 'unknown'}`,
      60_000,
      10,
    );
    const receipt = request.body?.receipt;
    if (
      typeof receipt !== 'string' ||
      !/^[a-f0-9]{64}$/.test(receipt) ||
      Object.keys(request.body).length !== 1
    ) {
      throw new AppError(400, 'BAD_REQUEST', 'Provide a valid deletion receipt.');
    }
    const hash = createHash('sha256').update(receipt).digest('hex');
    const rows = await database.$queryRaw<{ status: string | null }[]>`
      SELECT vaartiva_deletion_receipt_status(${hash}) AS status`;
    if (!rows[0]?.status) throw new AppError(404, 'NOT_FOUND', 'Receipt not found or expired.');
    response.set('Cache-Control', 'private, no-store');
    response.json({ status: rows[0].status });
  });
  return router;
}
