import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { workspaceFileTypes } from '@vaartiva/contracts/files';
import { AppError } from '../../middleware/app-error.js';
export function fileName(value: unknown) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (
    !clean ||
    Array.from(clean).length > 200 ||
    /[\p{Cc}\p{Cf}\\/]/u.test(clean) ||
    ['.', '..'].includes(clean)
  )
    throw new AppError(
      400,
      'INVALID_FILE_NAME',
      'Use a filename of 1 to 200 characters without paths or control characters.',
    );
  return clean;
}
export function fileType(value: unknown) {
  if (typeof value !== 'string' || !workspaceFileTypes.includes(value))
    throw new AppError(400, 'INVALID_FILE_TYPE', 'Supported files: plain text, PDF, PNG and JPEG.');
  return value;
}
export function sha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}
export async function verifyFileBytes(
  bytes: Buffer,
  expected: { sizeBytes: number; contentType: string; sha256: string },
  maxBytes: number,
) {
  if (
    !bytes.length ||
    bytes.length > maxBytes ||
    bytes.length !== expected.sizeBytes ||
    sha256(bytes) !== expected.sha256
  )
    throw new AppError(422, 'FILE_INTEGRITY', 'File bytes do not match the upload declaration.');
  try {
    if (expected.contentType === 'text/plain') {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\0')) throw new Error('Binary content is not plain text.');
    } else if (expected.contentType === 'application/pdf') {
      if (
        !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
        !bytes.subarray(Math.max(0, bytes.length - 1024)).includes(Buffer.from('%%EOF'))
      )
        throw new Error('Invalid PDF signature.');
    } else {
      const image = sharp(bytes, { limitInputPixels: 16777216, failOn: 'error' });
      const meta = await image.metadata();
      if (
        (expected.contentType === 'image/png' && meta.format !== 'png') ||
        (expected.contentType === 'image/jpeg' && meta.format !== 'jpeg')
      )
        throw new Error('Image type mismatch.');
      await image.stats(); // Decode pixels as well as trusting a parseable header.
    }
  } catch {
    throw new AppError(
      422,
      'FILE_CONTENT',
      'File content does not match a supported format. Files are not malware-scanned.',
    );
  }
}
