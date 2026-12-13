import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { Prisma } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';
import { knowledgeUnavailable, withKnowledge } from './knowledge.service.js';

export interface LibraryFilter {
  query: string;
  category: 'ALL' | 'PERSONAL' | 'SHARED' | 'ORGANIZATION' | 'MEETING' | 'PUBLISHED';
  status?: string;
  offset: number;
}
export function libraryFilter(value: Record<string, unknown>): LibraryFilter {
  const category = value.category ?? 'ALL';
  const query = value.query ?? '';
  const offset = value.offset === undefined ? 0 : Number(value.offset);
  if (
    Object.keys(value).some((k) => !['query', 'category', 'status', 'offset'].includes(k)) ||
    typeof query !== 'string' ||
    Array.from(query).length > 200 ||
    /[\u0000-\u001f\u007f]/u.test(query) ||
    typeof category !== 'string' ||
    !['ALL', 'PERSONAL', 'SHARED', 'ORGANIZATION', 'MEETING', 'PUBLISHED'].includes(category) ||
    (value.offset !== undefined &&
      typeof value.offset !== 'number' &&
      (typeof value.offset !== 'string' || !/^(0|[1-9]\d*)$/.test(value.offset))) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 10000 ||
    (value.status !== undefined &&
      (typeof value.status !== 'string' ||
        !['UPLOAD_PENDING', 'QUARANTINED', 'READY', 'FAILED', 'REJECTED', 'EXPIRED'].includes(
          String(value.status),
        )))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Choose supported library filters.');
  return {
    query: query.trim(),
    category: category as LibraryFilter['category'],
    ...(value.status === undefined ? {} : { status: String(value.status) }),
    offset,
  };
}

export function listKnowledgeLibrary(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: LibraryFilter,
) {
  return withKnowledge(db, p, w, async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (!member) throw knowledgeUnavailable();
    const rows = await tx.$queryRaw<
      {
        id: string;
        title: string;
        scopeId: string;
        activeVersionId: string | null;
        presentation: 'ORIGINAL' | 'PUBLISHED_DERIVATIVE';
        visibility: string;
        category: string;
        createdAt: Date;
        updatedAt: Date;
        latestVersion: {
          id: string;
          number: number;
          status: string;
          scanStatus: string;
          contentType: string;
          sizeBytes: number;
        } | null;
        permissions: { canWrite: boolean; canManage: boolean };
      }[]
    >(Prisma.sql`
      SELECT d.id,d.title,d.scope_id AS "scopeId",d.active_version_id AS "activeVersionId",
        vaartiva_knowledge_presentation(d.id) AS presentation,
        s.visibility,CASE WHEN s.visibility='PRIVATE' THEN CASE WHEN s.owner_membership_id=${member.id}::uuid THEN 'PERSONAL' ELSE 'SHARED' END ELSE s.visibility END AS category,
        d.created_at AS "createdAt",d.updated_at AS "updatedAt",
        CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('id',v.id,'number',v.number,'status',v.status,'scanStatus',v.scan_status,'contentType',v.content_type,'sizeBytes',v.size_bytes) END AS "latestVersion",
        jsonb_build_object('canWrite',vaartiva_knowledge_document_access(d.id,'write'),'canManage',vaartiva_knowledge_document_access(d.id,'manage')) AS permissions
      FROM knowledge_documents d JOIN knowledge_scopes s ON s.id=d.scope_id
      LEFT JOIN LATERAL (SELECT x.* FROM knowledge_document_versions x WHERE x.document_id=d.id ORDER BY x.number DESC LIMIT 1) v ON true
      WHERE s.workspace_id=${w}::uuid AND d.deleted_at IS NULL AND vaartiva_knowledge_document_access(d.id,'read')
      ${input.query ? Prisma.sql`AND strpos(lower(d.title),lower(${input.query}))>0` : Prisma.empty}
      ${input.category === 'PUBLISHED' ? Prisma.sql`AND vaartiva_knowledge_presentation(d.id)='PUBLISHED_DERIVATIVE'` : Prisma.empty}
      ${input.status ? Prisma.sql`AND v.status=${input.status}` : Prisma.empty}
      ${input.category === 'PERSONAL' ? Prisma.sql`AND s.visibility='PRIVATE' AND s.owner_membership_id=${member.id}::uuid` : Prisma.empty}
      ${input.category === 'SHARED' ? Prisma.sql`AND s.visibility='PRIVATE' AND s.owner_membership_id<>${member.id}::uuid` : Prisma.empty}
      ${['ORGANIZATION', 'MEETING'].includes(input.category) ? Prisma.sql`AND s.visibility=${input.category}` : Prisma.empty}
      ORDER BY d.created_at DESC,d.id DESC LIMIT 21 OFFSET ${input.offset}`);
    return {
      documents: rows.slice(0, 20).map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      })),
      nextOffset: rows.length > 20 ? input.offset + 20 : null,
    };
  });
}
