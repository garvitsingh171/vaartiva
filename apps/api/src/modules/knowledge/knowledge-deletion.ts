import type { KnowledgeDeletionStatus } from '@vaartiva/contracts/knowledge';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withKnowledge, knowledgeUnavailable } from './knowledge.service.js';
export function deleteMemory(db: PrismaClient, p: AuthPrincipal, w: string, memoryId: string) {
  return withKnowledge(db, p, w, async (tx) => {
    // SQL authorizes even a revoked/expired memory without exposing its content.
    const [row] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT vaartiva_request_memory_deletion(${memoryId}::uuid) AS id`;
    const [bound] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM knowledge_deletion_operations WHERE id=${row!.id}::uuid AND workspace_id=${w}::uuid`;
    if (!bound) throw knowledgeUnavailable();
    return { status: 'DELETING', operationId: bound.id };
  });
}
export function deletionStatus(db: PrismaClient, p: AuthPrincipal, w: string, op: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const [row] = await tx.$queryRaw<
      { progress: KnowledgeDeletionStatus }[]
    >`SELECT vaartiva_get_deletion_progress(${op}::uuid,${w}::uuid) AS progress`;
    if (!row?.progress) throw knowledgeUnavailable();
    return row.progress;
  });
}
export async function retryDeletion(db: PrismaClient, p: AuthPrincipal, w: string, op: string) {
  await withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_retry_knowledge_deletion(${op}::uuid,${w}::uuid)`;
  });
  return deletionStatus(db, p, w, op);
}

export function listDeletionOperations(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  offset: number,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const rows = await tx.$queryRaw<
      { progress: KnowledgeDeletionStatus }[]
    >`SELECT vaartiva_get_deletion_progress(id,${w}::uuid) AS progress FROM knowledge_deletion_operations WHERE workspace_id=${w}::uuid ORDER BY requested_at DESC,id DESC LIMIT 21 OFFSET ${offset}`;
    return {
      operations: rows.slice(0, 20).map((r) => r.progress),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
