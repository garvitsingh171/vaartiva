import { createHash, randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { AppError } from '../../middleware/app-error.js';
import { authorize } from '../../authorization/policy.js';

const maxUploadBytes = 5 * 1024 * 1024;
const maxAvatarBytes = 1024 * 1024;
const profileSelect = {
  id: true,
  email: true,
  displayName: true,
  emailVerified: true,
  avatarObjectKey: true,
  createdAt: true,
} as const;

function objectPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function updateFields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  const input = objectPayload(value);
  if (Object.keys(input).length === 0 || Object.keys(input).some((key) => !allowed.includes(key))) {
    throw new AppError(400, 'BAD_REQUEST', 'Provide only supported fields to update.');
  }
  return input;
}

export function validateDisplayName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || Array.from(name).length > 100 || /[\p{Cc}]/u.test(name)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Display name must be 1 to 100 characters without control characters.',
    );
  }
  return name;
}

function validateTimezone(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 100 ||
    !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(value)
  ) {
    throw new AppError(400, 'BAD_REQUEST', 'Choose a valid IANA time zone.');
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Choose a valid IANA time zone.');
  }
  return value;
}

function userId(request: { principal?: { userId: string } }): string {
  if (!request.principal) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return request.principal.userId;
}

function profileResponse(user: {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  avatarObjectKey: string | null;
  createdAt: Date;
}) {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    emailVerified: user.emailVerified,
    avatarUrl: user.avatarObjectKey ? '/me/avatar' : null,
    createdAt: user.createdAt.toISOString(),
  };
}

function storageFailureStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) return undefined;
  const metadata = error.$metadata;
  if (typeof metadata !== 'object' || metadata === null || !('httpStatusCode' in metadata))
    return undefined;
  return typeof metadata.httpStatusCode === 'number' ? metadata.httpStatusCode : undefined;
}

async function deleteObject(client: S3Client, bucket: string, key: string): Promise<void> {
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

async function cleanupOrphan(client: S3Client, bucket: string, key: string): Promise<void> {
  try {
    await deleteObject(client, bucket, key);
  } catch {
    // Restrict operational logs: this server-generated key is needed for manual cleanup.
    console.error('Avatar orphan cleanup failed for object key:', key);
  }
}

export function createAccountRouter(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  storage: () => { client: S3Client; bucket: string };
}) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1, fields: 0 },
  });

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'private, no-store');
    next();
  });
  router.use(requireAuth(dependencies.auth));
  router.use(requireSameOrigin(dependencies.publicOrigin));

  async function currentProfile(principal: AuthPrincipal) {
    const id = principal.userId;
    const user = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal },
      (tx) =>
        tx.user.findUnique({
          where: { id },
          select: profileSelect,
        }),
    );
    if (!user) throw new AppError(404, 'NOT_FOUND', 'Account not found.');
    return user;
  }

  router.get('/', async (request, response) => {
    authorize({
      action: 'account.read',
      principal: request.principal!,
      accountId: userId(request),
    });
    response.json(profileResponse(await currentProfile(request.principal!)));
  });

  router.patch('/', async (request, response) => {
    const input = updateFields(request.body, ['displayName']);
    const displayName = validateDisplayName(input.displayName);
    authorize({
      action: 'account.update',
      principal: request.principal!,
      accountId: userId(request),
    });
    await currentProfile(request.principal!);
    const user = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal: request.principal! },
      (tx) =>
        tx.user.update({
          where: { id: userId(request) },
          data: { displayName },
          select: profileSelect,
        }),
    );
    response.json(profileResponse(user));
  });

  router.get('/settings', async (request, response) => {
    authorize({
      action: 'account.settings.read',
      principal: request.principal!,
      accountId: userId(request),
    });
    const settings = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal: request.principal! },
      (tx) =>
        tx.user.findUnique({
          where: { id: userId(request) },
          select: { theme: true, timezone: true },
        }),
    );
    if (!settings) throw new AppError(404, 'NOT_FOUND', 'Account not found.');
    response.json(settings);
  });

  router.patch('/settings', async (request, response) => {
    authorize({
      action: 'account.settings.update',
      principal: request.principal!,
      accountId: userId(request),
    });
    const input = updateFields(request.body, ['theme', 'timezone']);
    const theme = input.theme === undefined ? undefined : input.theme;
    if (
      theme !== undefined &&
      (typeof theme !== 'string' || !['LIGHT', 'DARK', 'SYSTEM'].includes(theme))
    ) {
      throw new AppError(400, 'BAD_REQUEST', 'Choose a supported theme.');
    }
    const timezone = input.timezone === undefined ? undefined : validateTimezone(input.timezone);
    await currentProfile(request.principal!);
    const settings = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal: request.principal! },
      (tx) =>
        tx.user.update({
          where: { id: userId(request) },
          data: {
            ...(theme === undefined ? {} : { theme: theme as 'LIGHT' | 'DARK' | 'SYSTEM' }),
            ...(timezone === undefined ? {} : { timezone }),
          },
          select: { theme: true, timezone: true },
        }),
    );
    response.json(settings);
  });

  router.get('/avatar', async (request, response) => {
    authorize({
      action: 'account.avatar.read',
      principal: request.principal!,
      accountId: userId(request),
    });
    const user = await currentProfile(request.principal!);
    if (!user.avatarObjectKey) throw new AppError(404, 'NOT_FOUND', 'Avatar not found.');
    const { client, bucket } = dependencies.storage();
    let object;
    try {
      object = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: user.avatarObjectKey }),
      );
    } catch (error) {
      if (storageFailureStatus(error) === 404)
        throw new AppError(404, 'NOT_FOUND', 'Avatar not found.');
      throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Avatar storage is unavailable.');
    }
    if (!object.Body || (object.ContentLength ?? 0) > maxAvatarBytes) {
      throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Avatar storage is unavailable.');
    }
    let bytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        callback(bytes > maxAvatarBytes ? new Error('Avatar object exceeds limit') : null, chunk);
      },
    });
    response.type('image/webp');
    response.set('X-Content-Type-Options', 'nosniff');
    await pipeline(object.Body as Readable, limiter, response);
  });

  router.put('/avatar', upload.single('avatar'), async (request, response) => {
    authorize({
      action: 'account.avatar.update',
      principal: request.principal!,
      accountId: userId(request),
    });
    const file = request.file;
    if (!file) throw new AppError(400, 'BAD_REQUEST', 'Choose one avatar image.');
    const expectedFormat = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[
      file.mimetype
    ];
    if (!expectedFormat)
      throw new AppError(400, 'BAD_REQUEST', 'Avatar must be JPEG, PNG, or WebP.');
    let output: Buffer;
    try {
      const image = sharp(file.buffer, {
        failOn: 'error',
        limitInputPixels: 25_000_000,
        animated: false,
      });
      const metadata = await image.metadata();
      if (
        metadata.format !== expectedFormat ||
        !metadata.width ||
        !metadata.height ||
        metadata.width * metadata.height > 25_000_000 ||
        (metadata.pages ?? 1) > 1
      ) {
        throw new Error('Unsupported image');
      }
      output = await image
        .rotate()
        .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      if (output.length > maxAvatarBytes) throw new Error('Output too large');
    } catch {
      throw new AppError(400, 'BAD_REQUEST', 'Avatar image could not be processed.');
    }
    const id = userId(request);
    const previous = await currentProfile(request.principal!);
    const { client, bucket } = dependencies.storage();
    const key = `avatars/${id}/${randomUUID()}.webp`;
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: output,
          ContentType: 'image/webp',
          ContentLength: output.length,
          ContentMD5: createHash('md5').update(output).digest('base64'),
        }),
      );
    } catch {
      throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Avatar storage is unavailable.');
    }
    try {
      const updated = await withAuthorizationContext(
        dependencies.database,
        { kind: 'registered', principal: request.principal! },
        (tx) =>
          tx.user.updateMany({
            where: { id, avatarObjectKey: previous.avatarObjectKey },
            data: { avatarObjectKey: key },
          }),
      );
      if (updated.count !== 1) {
        await cleanupOrphan(client, bucket, key);
        throw new AppError(409, 'CONFLICT', 'Avatar changed. Refresh and try again.');
      }
    } catch (error) {
      if (!(error instanceof AppError)) await cleanupOrphan(client, bucket, key);
      throw error;
    }
    if (previous.avatarObjectKey) await cleanupOrphan(client, bucket, previous.avatarObjectKey);
    response.json(profileResponse(await currentProfile(request.principal!)));
  });

  router.delete('/avatar', async (request, response) => {
    authorize({
      action: 'account.avatar.remove',
      principal: request.principal!,
      accountId: userId(request),
    });
    const id = userId(request);
    const current = await currentProfile(request.principal!);
    if (!current.avatarObjectKey) {
      response.json(profileResponse(current));
      return;
    }
    const updated = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal: request.principal! },
      (tx) =>
        tx.user.updateMany({
          where: { id, avatarObjectKey: current.avatarObjectKey },
          data: { avatarObjectKey: null },
        }),
    );
    if (updated.count !== 1)
      throw new AppError(409, 'CONFLICT', 'Avatar changed. Refresh and try again.');
    const { client, bucket } = dependencies.storage();
    await cleanupOrphan(client, bucket, current.avatarObjectKey);
    response.json(profileResponse(await currentProfile(request.principal!)));
  });

  return router;
}
