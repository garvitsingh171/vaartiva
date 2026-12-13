import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import type { Router } from 'express';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { currentRequestId } from '../../middleware/request-context.js';
import { authorize } from '../../authorization/policy.js';
import type { PrivacyPurpose, createPrivacyConfirmationSender } from './confirmation.email.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codePattern = /^[a-f0-9]{32}$/;
const maxArchiveBytes = 20 * 1024 * 1024;

function parsePurpose(value: unknown): PrivacyPurpose {
  if (value === 'EXPORT' || value === 'DELETE') return value;
  throw new AppError(400, 'BAD_REQUEST', 'Choose a supported privacy operation.');
}

function plainBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'BAD_REQUEST', 'Provide a JSON object.');
  }
  return value as Record<string, unknown>;
}

function responseForExport(row: {
  id: string;
  status: string;
  requestedAt: Date;
  completedAt: Date | null;
  expiresAt: Date | null;
  failureCode: string | null;
}) {
  const expired = row.expiresAt !== null && row.expiresAt <= new Date();
  return {
    id: row.id,
    status: expired && row.status === 'READY' ? 'EXPIRED' : row.status,
    requestedAt: row.requestedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    downloadAvailable: row.status === 'READY' && !expired,
    failureCode: row.failureCode,
  };
}

async function readArchive(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.length;
    if (length > maxArchiveBytes)
      throw new AppError(503, 'EXPORT_UNAVAILABLE', 'Export is unavailable.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export function registerPrivacyRoutes(
  router: Router,
  dependencies: {
    database: PrismaClient;
    publicOrigin: string;
    storage: () => { client: S3Client; bucket: string };
    sendPrivacyConfirmation: ReturnType<typeof createPrivacyConfirmationSender>;
  },
): void {
  router.post('/privacy/verification', async (request, response) => {
    const body = plainBody(request.body);
    if (Object.keys(body).length !== 1)
      throw new AppError(400, 'BAD_REQUEST', 'Provide only purpose.');
    const purpose = parsePurpose(body.purpose);
    const principal = request.principal!;
    authorize({
      action: purpose === 'EXPORT' ? 'account.export.request' : 'account.deletion.request',
      principal,
      accountId: principal.userId,
    });
    const code = randomBytes(16).toString('hex');
    const hash = createHash('sha256').update(code).digest('hex');
    const email = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const result = await tx.$queryRaw<{ issued: boolean }[]>`
          SELECT vaartiva_issue_privacy_challenge(${purpose},${hash}) AS issued`;
        if (!result[0]?.issued)
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Wait one minute before requesting another confirmation.',
          );
        const user = await tx.user.findUnique({
          where: { id: principal.userId },
          select: { email: true },
        });
        if (!user) throw new AppError(404, 'NOT_FOUND', 'Account not found.');
        return user.email;
      },
    );
    await dependencies.sendPrivacyConfirmation(email, purpose, code);
    response.status(202).json({ status: 'SENT', expiresInSeconds: 600 });
  });

  router.post('/privacy/verification/confirm', async (request, response) => {
    const body = plainBody(request.body);
    if (Object.keys(body).some((key) => !['purpose', 'code'].includes(key))) {
      throw new AppError(400, 'BAD_REQUEST', 'Provide only purpose and code.');
    }
    const purpose = parsePurpose(body.purpose);
    if (typeof body.code !== 'string' || !codePattern.test(body.code)) {
      throw new AppError(400, 'BAD_REQUEST', 'Enter the confirmation code from your email.');
    }
    const hash = createHash('sha256').update(body.code).digest('hex');
    const principal = request.principal!;
    const verified = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const result = await tx.$queryRaw<{ verified: boolean }[]>`
          SELECT vaartiva_verify_privacy_challenge(${purpose},${hash}) AS verified`;
        return result[0]?.verified === true;
      },
    );
    if (!verified)
      throw new AppError(
        403,
        'CONFIRMATION_INVALID',
        'Confirmation expired or did not match this session and operation.',
      );
    response.json({ verified: true, validForSeconds: 300 });
  });

  router.post('/privacy/exports', async (request, response) => {
    const body = plainBody(request.body);
    if (Object.keys(body).length)
      throw new AppError(400, 'BAD_REQUEST', 'Export request needs no fields.');
    const principal = request.principal!;
    authorize({ action: 'account.export.request', principal, accountId: principal.userId });
    const id = randomUUID();
    const key = `privacy-exports/${principal.userId}/${id}/${randomUUID()}.zip`;
    const result = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const existing = await tx.dataExportRequest.findFirst({
          where: {
            userId: principal.userId,
            OR: [
              { status: { in: ['REQUESTED', 'PROCESSING', 'READY'] } },
              { status: 'FAILED', nextAttemptAt: { not: null } },
            ],
          },
          select: { id: true },
        });
        if (existing)
          throw new AppError(
            409,
            'EXPORT_ALREADY_ACTIVE',
            'An export is already active. Download it or wait for expiration.',
          );
        const proof = await tx.$queryRaw<{ accepted: boolean }[]>`
          SELECT vaartiva_consume_privacy_challenge('EXPORT') AS accepted`;
        if (!proof[0]?.accepted)
          throw new AppError(
            403,
            'CONFIRMATION_REQUIRED',
            'Confirm this export using the code sent to your email.',
          );
        const inserted = await tx.$executeRaw`
          INSERT INTO data_export_requests(id,user_id,object_key,object_keys)
          VALUES (${id}::uuid,${principal.userId}::uuid,${key},ARRAY[${key}]::text[])
          ON CONFLICT DO NOTHING`;
        if (!inserted)
          throw new AppError(
            409,
            'EXPORT_ALREADY_ACTIVE',
            'An export is already active. Download it or wait for expiration.',
          );
        const created = await tx.dataExportRequest.findFirst({
          where: { id, userId: principal.userId },
        });
        if (!created)
          throw new AppError(500, 'EXPORT_UNAVAILABLE', 'The export request could not be read.');
        await tx.securityEvent.create({
          data: {
            eventType: 'privacy.export.requested',
            actorType: 'REGISTERED',
            actorUserId: principal.userId,
            targetType: 'DATA_EXPORT_REQUEST',
            targetId: id,
            outcome: 'SUCCESS',
            requestId: currentRequestId() ?? randomUUID(),
          },
        });
        return created;
      },
    );
    response.status(202).json(responseForExport(result));
  });

  router.get('/privacy/exports', async (request, response) => {
    const principal = request.principal!;
    authorize({ action: 'account.export.read', principal, accountId: principal.userId });
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
      throw new AppError(400, 'BAD_REQUEST', 'Limit must be 1 through 25.');
    }
    const cursor = request.query.cursor;
    if (cursor !== undefined && (typeof cursor !== 'string' || !uuid.test(cursor))) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid export cursor.');
    }
    const rows = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      (tx) =>
        tx.dataExportRequest.findMany({
          where: { userId: principal.userId },
          orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
          take: limit + 1,
          ...(typeof cursor === 'string' ? { cursor: { id: cursor }, skip: 1 } : {}),
        }),
    );
    response.json({
      items: rows.slice(0, limit).map(responseForExport),
      nextCursor: rows.length > limit ? rows[limit - 1]!.id : null,
    });
  });

  router.get('/privacy/exports/:requestId', async (request, response) => {
    const principal = request.principal!;
    authorize({ action: 'account.export.read', principal, accountId: principal.userId });
    const id = request.params.requestId;
    if (typeof id !== 'string' || !uuid.test(id))
      throw new AppError(404, 'NOT_FOUND', 'Export not found.');
    const row = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      (tx) =>
        tx.dataExportRequest.findFirst({
          where: { id, userId: principal.userId },
        }),
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Export not found.');
    response.json(responseForExport(row));
  });

  router.get('/privacy/exports/:requestId/download', async (request, response) => {
    if (
      request.get('x-vaartiva-download') !== '1' ||
      request.get('sec-fetch-site') === 'cross-site' ||
      (request.get('origin') && request.get('origin') !== dependencies.publicOrigin)
    ) {
      throw new AppError(403, 'FORBIDDEN', 'Use the authenticated download control.');
    }
    const principal: AuthPrincipal = request.principal!;
    authorize({ action: 'account.export.download', principal, accountId: principal.userId });
    const id = request.params.requestId;
    if (typeof id !== 'string' || !uuid.test(id))
      throw new AppError(404, 'NOT_FOUND', 'Export not found.');
    const row = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const exportRow = await tx.dataExportRequest.findFirst({
          where: { id, userId: principal.userId },
        });
        if (!exportRow) throw new AppError(404, 'NOT_FOUND', 'Export not found.');
        if (
          exportRow.status !== 'READY' ||
          !exportRow.expiresAt ||
          exportRow.expiresAt <= new Date()
        ) {
          throw new AppError(410, 'EXPORT_UNAVAILABLE', 'Export is not available for download.');
        }
        const proof = await tx.$queryRaw<{ accepted: boolean }[]>`
          SELECT vaartiva_consume_privacy_challenge('EXPORT') AS accepted`;
        if (!proof[0]?.accepted)
          throw new AppError(
            403,
            'CONFIRMATION_REQUIRED',
            'Confirm this download using the code sent to your email.',
          );
        return exportRow;
      },
    );
    const { client, bucket } = dependencies.storage();
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: row.objectKey }));
    if (!object.Body || (object.ContentLength ?? 0) > maxArchiveBytes) {
      throw new AppError(503, 'EXPORT_UNAVAILABLE', 'Export is unavailable.');
    }
    const bytes = await readArchive(object.Body as AsyncIterable<Uint8Array>);
    if (
      bytes.length !== row.artifactSize ||
      createHash('sha256').update(bytes).digest('hex') !== row.checksum
    ) {
      throw new AppError(503, 'EXPORT_UNAVAILABLE', 'Export integrity verification failed.');
    }
    await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const current = await tx.dataExportRequest.findFirst({
          where: {
            id,
            userId: principal.userId,
            status: 'READY',
            expiresAt: { gt: new Date() },
          },
        });
        if (!current) throw new AppError(410, 'EXPORT_UNAVAILABLE', 'Export has expired.');
        await tx.securityEvent.create({
          data: {
            eventType: 'privacy.export.downloaded',
            actorType: 'REGISTERED',
            actorUserId: principal.userId,
            targetType: 'DATA_EXPORT_REQUEST',
            targetId: id,
            outcome: 'SUCCESS',
            requestId: currentRequestId() ?? randomUUID(),
          },
        });
      },
    );
    response.set({
      'Content-Type': 'application/zip',
      'Content-Length': String(bytes.length),
      'Content-Disposition': 'attachment; filename="vaartiva-data-export.zip"',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    Readable.from(bytes).pipe(response);
  });

  router.post('/privacy/deletion', async (request, response) => {
    const body = plainBody(request.body);
    if (Object.keys(body).length !== 1 || body.confirmation !== 'DELETE MY ACCOUNT') {
      throw new AppError(400, 'BAD_REQUEST', 'Enter DELETE MY ACCOUNT to confirm.');
    }
    const principal = request.principal!;
    authorize({ action: 'account.deletion.request', principal, accountId: principal.userId });
    const rawTtl =
      process.env.DELETION_RECEIPT_TTL_SECONDS ??
      (process.env.NODE_ENV === 'production' ? '' : '604800');
    const ttl = Number(rawTtl);
    if (
      !/^[1-9]\d*$/.test(rawTtl) ||
      !Number.isInteger(ttl) ||
      ttl < 3600 ||
      ttl > 2_592_000 ||
      (process.env.NODE_ENV === 'production' &&
        (!/^APPROVED-[A-Za-z0-9.-]{1,60}$/.test(
          process.env.DELETION_RECEIPT_POLICY_VERSION ?? '',
        ) ||
          !/^APPROVED-[A-Za-z0-9.-]{1,60}$/.test(
            process.env.ACCOUNT_DELETION_POLICY_VERSION ?? '',
          ) ||
          process.env.ACCOUNT_DELETION_EXECUTION_ENABLED !== 'true'))
    ) {
      throw new AppError(
        503,
        'POLICY_UNAVAILABLE',
        'Account deletion is awaiting approved privacy policy configuration.',
      );
    }
    const id = randomUUID();
    const receipt = randomBytes(32).toString('hex');
    const digest = createHash('sha256').update(receipt).digest('hex');
    const result = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      async (tx) => {
        const [knowledge] = await tx.$queryRaw<{ held: boolean }[]>`
          SELECT vaartiva_account_knowledge_held() AS held`;
        if (knowledge?.held)
          throw new AppError(
            409,
            'RETENTION_HOLD',
            'Private knowledge is protected by a retention hold.',
          );
        const proof = await tx.$queryRaw<{ accepted: boolean }[]>`
          SELECT vaartiva_consume_privacy_challenge('DELETE') AS accepted`;
        if (!proof[0]?.accepted)
          throw new AppError(
            403,
            'CONFIRMATION_REQUIRED',
            'Confirm account deletion using the code sent to your email.',
          );
        const rows = await tx.$queryRaw<{ result: string }[]>`
          SELECT vaartiva_accept_account_deletion(${id}::uuid,${digest},${ttl},
            ${currentRequestId() ?? randomUUID()}::uuid) AS result`;
        return rows[0]?.result;
      },
    );
    if (result === 'BLOCKED')
      throw new AppError(
        409,
        'ORGANIZATION_OWNERSHIP',
        'Resolve your organization ownership before deleting this account.',
      );
    if (result !== 'ACCEPTED')
      throw new AppError(
        409,
        'DELETION_UNAVAILABLE',
        'Account deletion is not available for this account.',
      );
    response.clearCookie('vaartiva.session_token', { path: '/' });
    response.status(202).json({
      id,
      status: 'IN_PROGRESS',
      receipt,
      receiptExpiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    });
  });
}
