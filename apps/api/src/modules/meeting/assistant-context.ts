import type { EvidenceReference } from '@vaartiva/contracts/knowledge';
import { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import { parseEnvironment } from '../../config/env.js';
import { retrieveLexical, searchInput } from '../knowledge/knowledge-search.js';
import {
  authorizedKnowledgeChunks,
  candidateFields,
  candidateEvidence,
  type KnowledgeCandidate,
} from '../knowledge/knowledge-retrieval.js';
import { resolveEvidence } from '../knowledge/evidence.js';
import { aiState, withAssistant, type AiAuthority } from './assistant.service.js';
import { AppError } from '../../middleware/app-error.js';

export interface ContextItem {
  text: string;
  evidence: EvidenceReference;
  transcript?: { speakerMembershipId: string; startedAt: string; endedAt: string; language: null };
}
export interface ContextBudget {
  total: number;
  output: number;
  instructions: number;
  overhead: number;
}
export interface AssembledContext {
  items: ContextItem[];
  metadata: {
    transcriptAvailability: 'AVAILABLE' | 'ABSENT_OR_RESTRICTED';
    continuity: 'NOT_ESTABLISHED';
    visibility: 'PUBLIC_MEETING';
    estimatedTokens: number;
    tokenLimit: number;
    reservedOutputTokens: number;
    accounting: 'UTF8_BYTES_V1';
    omittedItems: number;
    assemblyDurationMs?: number;
  };
}

/** One UTF-8 byte per token conservatively bounds this text-only provider input.
 * Metadata and JSON escaping count too. Reserve system/serialization/output
 * budgets separately. Whole excerpts are omitted; speaker attribution is intact. */
export function selectContext(
  prompt: string,
  items: ContextItem[],
  budget: ContextBudget,
): AssembledContext {
  const estimate = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  let tokens = budget.instructions + budget.overhead + estimate(prompt);
  if (
    ![budget.total, budget.output, budget.instructions, budget.overhead].every(
      Number.isSafeInteger,
    ) ||
    budget.output < 1 ||
    budget.instructions < 0 ||
    budget.overhead < 0 ||
    tokens + budget.output > budget.total
  )
    throw new Error('Assistant context budget cannot accommodate the question.');
  const selected: ContextItem[] = [],
    seen = new Set<string>();
  let omitted = 0;
  for (const item of items) {
    const key = JSON.stringify(item.evidence);
    if (seen.has(key)) continue;
    seen.add(key);
    const size = estimate(item);
    if (
      selected.length >= 4 ||
      Array.from(item.text).length > 3000 ||
      tokens + size + budget.output > budget.total
    ) {
      omitted++;
      continue;
    }
    tokens += size;
    selected.push(item);
  }
  // Retrieval priority is relevance/recentness; presentation preserves chronology.
  selected.sort(
    (a, b) =>
      (a.transcript?.startedAt ?? '').localeCompare(b.transcript?.startedAt ?? '') ||
      JSON.stringify(a.evidence).localeCompare(JSON.stringify(b.evidence)),
  );
  return {
    items: selected,
    metadata: {
      transcriptAvailability: selected.some((i) => i.transcript)
        ? 'AVAILABLE'
        : 'ABSENT_OR_RESTRICTED',
      continuity: 'NOT_ESTABLISHED',
      visibility: 'PUBLIC_MEETING',
      estimatedTokens: tokens,
      tokenLimit: budget.total,
      reservedOutputTokens: budget.output,
      accounting: 'UTF8_BYTES_V1',
      omittedItems: omitted,
    },
  };
}

/** Receives the authenticated API-issued execution authority, never client ACLs. */
export async function assemblePublicContext(
  db: PrismaClient,
  g: AiAuthority,
  prompt: string,
  providerBounds?: { maxInputBytes: number; maxOutputTokens: number },
): Promise<AssembledContext> {
  const started = performance.now(),
    config = parseEnvironment();
  const check = () => {
    if (performance.now() - started >= config.assistantContextTimeoutMs)
      throw new AppError(503, 'CONTEXT_UNAVAILABLE', 'Context assembly deadline exceeded.');
  };
  const state = await aiState(db, g.principal, g.meetingId, g.sessionId);
  const candidates = await withAssistant(db, g.principal, g.meetingId, async (tx) => {
    check();
    await tx.$queryRaw`SELECT set_config('statement_timeout',${String(config.assistantContextTimeoutMs)},true)`;
    const filter = {
      meetingId: g.meetingId,
      publicSessionId: g.sessionId,
      excludeTranscripts: state.providerId === 'openai',
    };
    const lexical = await retrieveLexical(
      tx,
      state.workspaceId,
      {
        ...searchInput({ query: Array.from(prompt).slice(0, 512).join(''), semantic: false }),
        ...filter,
      },
      'lexical',
    );
    if (filter.excludeTranscripts) return lexical.slice(0, 8);
    const recent = await tx.$queryRaw<KnowledgeCandidate[]>(Prisma.sql`
      SELECT ${candidateFields} ${authorizedKnowledgeChunks(state.workspaceId, { ...filter, transcriptsOnly: true })}
      ORDER BY (vaartiva_transcript_provenance(v.id)->>'startedAt') DESC,d.id,k.index LIMIT 8`);
    return [...recent.slice(0, 2), ...lexical.slice(0, 8), ...recent.slice(2)];
  });
  const items: ContextItem[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    check();
    if (seen.has(candidate.versionId)) continue;
    seen.add(candidate.versionId);
    const evidence = candidateEvidence(candidate);
    if (evidence.type !== 'TRANSCRIPT_SEGMENT' && evidence.type !== 'DOCUMENT_VERSION') continue;
    evidence.citation.end = Math.min(evidence.citation.end, evidence.citation.start + 3000);
    const resolved = await resolveEvidence(db, g.principal, state.workspaceId, evidence);
    if (!resolved.available) continue;
    const t = candidate.transcript;
    if (t && !t.speakerMembershipId) continue;
    items.push({
      text: resolved.text,
      evidence,
      ...(t?.speakerMembershipId
        ? {
            transcript: {
              speakerMembershipId: t.speakerMembershipId,
              startedAt: t.startedAt,
              endedAt: t.endedAt,
              language: null,
            },
          }
        : {}),
    });
  }
  check();
  const baseline = config.assistantContextBudget;
  const result = selectContext(
    prompt,
    items,
    providerBounds
      ? {
          ...baseline,
          total: Math.min(
            baseline.total,
            providerBounds.maxInputBytes + providerBounds.maxOutputTokens,
          ),
          output: providerBounds.maxOutputTokens,
        }
      : baseline,
  );
  result.metadata.assemblyDurationMs = Math.ceil(performance.now() - started);
  return result;
}
