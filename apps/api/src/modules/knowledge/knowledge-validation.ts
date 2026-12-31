import { createHash } from 'node:crypto';
import {
  pipelineVersion,
  knowledgeMediaTypes,
  type PipelineConfig,
  type IngestionResult,
} from '@vaartiva/contracts/knowledge';
import { parseMaintenanceEnvironment } from '../../config/env.js';
import { AppError } from '../../middleware/app-error.js';
import { fileName } from '../file/file-validation.js';
import { id, object } from '../meeting/agenda.routes.js';

export function processingConfig(): { config: PipelineConfig; configHash: string } {
  const { targetChars, maxChars, overlapChars } = parseMaintenanceEnvironment().knowledge;
  const config = { algorithm: pipelineVersion, maxChars, overlapChars, targetChars };
  return { config, configHash: digest(JSON.stringify(config)) };
}
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function normalizeSource(value: string) {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}
export function knowledgeUploadFields(value: unknown) {
  const data = object(value, ['displayName', 'contentType', 'sizeBytes', 'sha256', 'requestId']);
  if (typeof data.contentType !== 'string' || !knowledgeMediaTypes.includes(data.contentType))
    throw new AppError(
      400,
      'INVALID_FILE_TYPE',
      'Supported formats: UTF-8 text, Markdown, PDF and DOCX.',
    );
  if (
    typeof data.sizeBytes !== 'number' ||
    !Number.isSafeInteger(data.sizeBytes) ||
    data.sizeBytes < 1 ||
    data.sizeBytes > parseMaintenanceEnvironment().knowledge.maxBytes
  )
    throw new AppError(400, 'INVALID_FILE_SIZE', 'File exceeds the configured upload limits.');
  if (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256))
    throw new AppError(400, 'BAD_REQUEST', 'A SHA-256 digest is required.');
  const displayName = fileName(data.displayName);
  const extensions: Record<string, string[]> = {
    'text/plain': ['txt', 'csv'],
    'text/markdown': ['md', 'markdown'],
    'application/pdf': ['pdf'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  };
  if (!extensions[data.contentType]?.includes(displayName.split('.').at(-1)?.toLowerCase() ?? ''))
    throw new AppError(
      400,
      'INVALID_FILE_TYPE',
      'Filename extension must match the declared format.',
    );
  return {
    displayName,
    contentType: data.contentType,
    sizeBytes: data.sizeBytes,
    sha256: data.sha256,
    requestId: id(typeof data.requestId === 'string' ? data.requestId : undefined, 'request ID'),
  };
}
export type UploadFields = ReturnType<typeof knowledgeUploadFields>;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/** Bound and validate every coordinate and hash before entering the publication transaction. */
export function validateIngestionResult(
  value: unknown,
  expected: {
    versionId: string;
    sha256: string;
    contentType: string;
    config: PipelineConfig;
  },
): IngestionResult {
  const invalid = () => new Error('INVALID_RESULT');
  if (
    !record(value) ||
    value.versionId !== expected.versionId ||
    value.sha256 !== expected.sha256 ||
    value.algorithm !== pipelineVersion ||
    value.detectedType !== expected.contentType ||
    !Array.isArray(value.blocks) ||
    !value.blocks.length ||
    value.blocks.length > 10000 ||
    !Array.isArray(value.chunks) ||
    !value.chunks.length ||
    value.chunks.length > 10000
  )
    throw invalid();
  const blocks = value.blocks.map((block: unknown, index: number) => {
    if (
      !record(block) ||
      block.index !== index ||
      typeof block.text !== 'string' ||
      Array.from(block.text).length > 2000000 ||
      (block.page !== null && (!integer(block.page) || block.page < 1 || block.page > 1000)) ||
      (block.section !== null && (typeof block.section !== 'string' || block.section.length > 200))
    )
      throw invalid();
    return { index, text: block.text, page: block.page, section: block.section };
  });
  if (blocks.reduce((sum, b) => sum + Array.from(b.text).length, 0) > 2000000) throw invalid();
  const codePoints = blocks.map((b) => Array.from(b.text));
  const lengths = codePoints.map((b) => b.length);
  const chunks = value.chunks.map((chunk: unknown, index: number) => {
    if (
      !record(chunk) ||
      chunk.index !== index ||
      typeof chunk.text !== 'string' ||
      !chunk.text.trim() ||
      Array.from(chunk.text).length > expected.config.maxChars ||
      chunk.contentHash !== digest(chunk.text) ||
      !Array.isArray(chunk.spans) ||
      !chunk.spans.length ||
      chunk.spans.length > 10000
    )
      throw invalid();
    const spans = chunk.spans.map((span: unknown) => {
      if (
        !record(span) ||
        !integer(span.block) ||
        !integer(span.start) ||
        !integer(span.end) ||
        span.block >= blocks.length ||
        span.end <= span.start ||
        span.end > lengths[span.block]!
      )
        throw invalid();
      return { block: span.block, start: span.start, end: span.end };
    });
    const sourceText = spans
      .map((span) => normalizeSource(codePoints[span.block]!.slice(span.start, span.end).join('')))
      .join('\n\n');
    if (
      sourceText !== chunk.text ||
      spans.some(
        (span, i) =>
          i > 0 &&
          (span.block < spans[i - 1]!.block ||
            (span.block === spans[i - 1]!.block && span.start < spans[i - 1]!.end)),
      )
    )
      throw invalid();
    return { index, text: chunk.text, contentHash: chunk.contentHash, spans };
  });
  return {
    versionId: expected.versionId,
    sha256: expected.sha256,
    algorithm: pipelineVersion,
    detectedType: expected.contentType,
    blocks,
    chunks,
  };
}
