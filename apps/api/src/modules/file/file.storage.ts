import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { AppError } from '../../middleware/app-error.js';
import { verifyFileBytes } from './file-validation.js';
import { sha256 } from './file-validation.js';
export type FileStorage = { client: S3Client; signingClient?: S3Client; bucket: string };
export function missingObject(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    (('name' in error && ['NotFound', 'NoSuchKey'].includes(String(error.name))) ||
      ('$metadata' in error &&
        typeof error.$metadata === 'object' &&
        error.$metadata !== null &&
        'httpStatusCode' in error.$metadata &&
        error.$metadata.httpStatusCode === 404))
  );
}
export async function readVerifiedObject(
  storage: FileStorage,
  row: { objectKey: string; sizeBytes: number; sha256: string; contentType: string },
  maxBytes: number,
  verify = verifyFileBytes,
) {
  try {
    const object = await storage.client.send(
      new GetObjectCommand({ Bucket: storage.bucket, Key: row.objectKey }),
      { abortSignal: AbortSignal.timeout(45000) },
    );
    if (
      object.ContentLength !== row.sizeBytes ||
      object.ContentLength > maxBytes ||
      object.ContentType !== row.contentType ||
      !object.Body
    )
      throw new AppError(422, 'FILE_INTEGRITY', 'Stored file metadata does not match the upload.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of object.Body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > maxBytes || size > row.sizeBytes)
        throw new AppError(422, 'FILE_INTEGRITY', 'Stored file exceeds its declared size.');
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    await verify(bytes, row, maxBytes);
    return bytes;
  } catch (error) {
    if (missingObject(error))
      throw new AppError(
        409,
        'UPLOAD_MISSING',
        'Upload bytes are not available yet. Retry uploading before finalization.',
      );
    throw error;
  }
}
export async function writeFileObject(
  storage: FileStorage,
  row: { objectKey: string; sizeBytes: number; sha256: string; contentType: string },
  bytes: Buffer,
  maxBytes: number,
  verify = verifyFileBytes,
) {
  await verify(bytes, row, maxBytes);
  try {
    await storage.client.send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: row.objectKey,
        Body: bytes,
        ContentType: row.contentType,
        ContentLength: bytes.length,
        IfNoneMatch: '*',
        Metadata: { sha256: row.sha256 },
      }),
      { abortSignal: AbortSignal.timeout(45000) },
    );
  } catch (error) {
    const precondition =
      typeof error === 'object' &&
      error !== null &&
      '$metadata' in error &&
      typeof error.$metadata === 'object' &&
      error.$metadata !== null &&
      'httpStatusCode' in error.$metadata &&
      error.$metadata.httpStatusCode === 412;
    if (!precondition) throw error;
    // Retry after response loss cannot overwrite; it succeeds only for identical verified bytes.
    await readVerifiedObject(storage, row, maxBytes, verify);
  }
}
/** Integrity only: knowledge content validation belongs to the quarantined worker. */
export async function verifyObjectIntegrity(
  bytes: Buffer,
  expected: { sizeBytes: number; sha256: string },
  maxBytes: number,
) {
  if (
    !bytes.length ||
    bytes.length !== expected.sizeBytes ||
    bytes.length > maxBytes ||
    sha256(bytes) !== expected.sha256
  )
    throw new AppError(422, 'FILE_INTEGRITY', 'File bytes do not match the upload declaration.');
}
export async function deleteFileObject(storage: FileStorage, key: string) {
  await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }));
  try {
    await storage.client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: key }));
  } catch (error) {
    if (missingObject(error)) return;
    throw error;
  }
  throw new Error('File object deletion could not be verified.');
}
