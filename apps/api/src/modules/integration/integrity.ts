import { createHash } from 'node:crypto';
import type { ProposalEnvelope } from '@vaartiva/contracts/connectors';
/** Bounded JSON subset: finite safe integers, valid Unicode, plain objects only.
 * UTF-16 key order; arrays retain order. No date coercion or Unicode normalization. */
export function canonicalJson(value: unknown, depth = 0): string {
  if (depth > 32) throw new Error('Unsupported canonical value.');
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return JSON.stringify(value);
  if (typeof value === 'string') {
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value))
      throw new Error('Unsupported canonical string.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw new Error('Unsupported sparse array.');
    return '[' + value.map((v) => canonicalJson(v, depth + 1)).join(',') + ']';
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            canonicalJson(k, depth + 1) + ':' + canonicalJson(Reflect.get(value, k), depth + 1),
        )
        .join(',') +
      '}'
    );
  }
  throw new Error('Unsupported canonical value.');
}
export function proposalDigest(envelope: ProposalEnvelope) {
  const canonical = canonicalJson(envelope);
  if (Buffer.byteLength(canonical) > 20000) throw new Error('Proposal too large.');
  return (
    'sha256:v1:' +
    createHash('sha256')
      .update('vaartiva.action-proposal.v1\0')
      .update(canonical, 'utf8')
      .digest('hex')
  );
}
