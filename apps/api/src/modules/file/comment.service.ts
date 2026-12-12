import { createHash, randomUUID } from 'node:crypto';
import type { FileComment as CommentView } from '@vaartiva/contracts/files';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize, evaluatePolicy } from '../../authorization/policy.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import {
  fileRecord,
  fileEvent,
  fileConflict,
  fileUnavailable,
  withFileScope,
  type FileScope,
  type FileFacts,
  type FileRow,
} from './file.service.js';
const include = {
  author: { select: { id: true, removedAt: true, user: { select: { displayName: true } } } },
  mentions: {
    select: {
      membershipId: true,
      member: { select: { removedAt: true, user: { select: { displayName: true } } } },
    },
  },
} as const;
type Row = Prisma.FileCommentGetPayload<{ include: typeof include }>;
function view(row: Row, facts: FileFacts): CommentView {
  return {
    id: row.id,
    body: row.deletedAt ? null : row.body,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
    author: {
      id: row.author.id,
      name: row.author.user.displayName,
      active: row.author.removedAt === null,
    },
    mentions: row.deletedAt
      ? []
      : row.mentions.map((mention) => ({
          membershipId: mention.membershipId,
          name: mention.member.removedAt ? null : mention.member.user.displayName,
        })),
    capabilities: {
      update:
        !row.deletedAt &&
        evaluatePolicy({
          ...facts.policy,
          action: 'comment.update',
          creatorMembershipId: row.authorMembershipId,
        }).allowed,
    },
  };
}
async function validateMentions(tx: Prisma.TransactionClient, file: FileRow, ids: string[]) {
  if (!ids.length) return;
  const members = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM vaartiva_file_mention_members(${file.id}::uuid,${ids}::uuid[],NULL,0)`;
  if (members.length !== ids.length)
    throw new AppError(
      400,
      'INVALID_MENTION',
      'Choose current members who can access this file. A mention never grants access.',
    );
}
async function lock(tx: Prisma.TransactionClient, fileId: string) {
  const key = `file-comments:${fileId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
}
export function listComments(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  offset: number,
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    await fileRecord(tx, scope, fileId, true);
    const rows = await tx.fileComment.findMany({
      where: { fileId },
      include,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: 21,
    });
    return {
      comments: rows.slice(0, 20).map((row) => view(row, facts)),
      nextOffset: rows.length > 20 ? offset + 20 : null,
    };
  });
}
export async function createComment(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  input: { body: string; mentionMembershipIds: string[]; requestId: string },
) {
  const row = await withFileScope(database, principal, scope, async (tx, facts) => {
    await lock(tx, fileId);
    const file = await fileRecord(tx, scope, fileId, true);
    authorize({ ...facts.policy, action: 'file.comment' }, fileUnavailable());
    const requestDigest = createHash('sha256')
      .update(
        JSON.stringify({
          body: input.body,
          mentionMembershipIds: [...input.mentionMembershipIds].sort(),
        }),
      )
      .digest('hex');
    const existing = await tx.fileComment.findUnique({
      where: { fileId_requestId: { fileId, requestId: input.requestId } },
      include,
    });
    if (existing) {
      if (
        existing.authorMembershipId !== facts.member.id ||
        existing.requestDigest !== requestDigest
      )
        throw fileConflict();
      return view(existing, facts);
    }
    if ((await tx.fileComment.count({ where: { fileId } })) >= 500)
      throw new AppError(409, 'COMMENT_LIMIT', 'This file contains the maximum 500 comments.');
    await validateMentions(tx, file, input.mentionMembershipIds);
    const commentId = randomUUID();
    await tx.fileComment.create({
      data: {
        id: commentId,
        workspaceId: scope.workspaceId,
        fileId,
        authorMembershipId: facts.member.id,
        body: input.body,
        requestId: input.requestId,
        requestDigest,
      },
    });
    for (const membershipId of input.mentionMembershipIds)
      await tx.commentMention.create({
        data: { workspaceId: scope.workspaceId, commentId, membershipId },
      });
    const created = await tx.fileComment.findUniqueOrThrow({ where: { id: commentId }, include });
    await recordAccessChange(tx, {
      workspaceId: scope.workspaceId,
      ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
      actorUserId: principal.userId,
      actorMembershipId: facts.member.id,
      action: 'file.comment.created',
      targetType: 'file_comment',
      targetId: created.id,
      resultingValue: `mentions:${input.mentionMembershipIds.length}`,
    });
    return view(created, facts);
  });
  fileEvent(scope, row, 'comment.changed');
  return row;
}
export async function updateComment(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  commentId: string,
  input: {
    expectedRevision: number;
    body?: string;
    mentionMembershipIds?: string[];
    remove?: true;
  },
) {
  const row = await withFileScope(database, principal, scope, async (tx, facts) => {
    await lock(tx, fileId);
    const file = await fileRecord(tx, scope, fileId, true);
    const current = await tx.fileComment.findFirst({ where: { id: commentId, fileId }, include });
    if (!current) throw fileUnavailable();
    authorize(
      {
        ...facts.policy,
        action: 'comment.update',
        creatorMembershipId: current.authorMembershipId,
      },
      fileUnavailable(),
    );
    if (current.revision !== input.expectedRevision || current.deletedAt) throw fileConflict();
    if (input.mentionMembershipIds) {
      const existingIds = new Set(current.mentions.map((mention) => mention.membershipId));
      await validateMentions(
        tx,
        file,
        input.mentionMembershipIds.filter((id) => !existingIds.has(id)),
      );
      await tx.commentMention.deleteMany({
        where: { commentId, membershipId: { notIn: input.mentionMembershipIds } },
      });
      const before = new Set(current.mentions.map((mention) => mention.membershipId));
      for (const membershipId of input.mentionMembershipIds)
        if (!before.has(membershipId))
          await tx.commentMention.create({
            data: { workspaceId: scope.workspaceId, commentId, membershipId },
          });
    }
    const updated = await tx.fileComment.update({
      where: { id: commentId, revision: input.expectedRevision },
      data: {
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.remove ? { deletedAt: new Date() } : {}),
        revision: { increment: 1 },
      },
      include,
    });
    await recordAccessChange(tx, {
      workspaceId: scope.workspaceId,
      ...(scope.meetingId ? { meetingId: scope.meetingId } : {}),
      actorUserId: principal.userId,
      actorMembershipId: facts.member.id,
      action: input.remove ? 'file.comment.deleted' : 'file.comment.updated',
      targetType: 'file_comment',
      targetId: commentId,
      resultingValue: `revision:${updated.revision}`,
    });
    return view(updated, facts);
  });
  fileEvent(scope, row, 'comment.changed');
  return row;
}
export function mentionableMembers(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  q: string,
  offset: number,
) {
  return withFileScope(database, principal, scope, async (tx) => {
    const file = await fileRecord(tx, scope, fileId, true);
    const members = await tx.$queryRaw<
      { id: string; name: string }[]
    >`SELECT id,name FROM vaartiva_file_mention_members(${file.id}::uuid,NULL,${q},${offset}::integer)`;
    return { members: members.slice(0, 20), nextOffset: members.length > 20 ? offset + 20 : null };
  });
}
export function listMentions(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  offset: number,
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    const mentions = await tx.commentMention.findMany({
      where: {
        membershipId: facts.member.id,
        comment: { deletedAt: null, file: { ...fileScopeWhere(scope), status: 'READY' } },
      },
      select: {
        commentId: true,
        seenAt: true,
        createdAt: true,
        comment: { select: { fileId: true, file: { select: { displayName: true } } } },
      },
      orderBy: [{ createdAt: 'desc' }, { commentId: 'desc' }],
      skip: offset,
      take: 21,
    });
    return {
      mentions: mentions.slice(0, 20).map((mention) => ({
        commentId: mention.commentId,
        fileId: mention.comment.fileId,
        fileName: mention.comment.file.displayName,
        seenAt: mention.seenAt?.toISOString() ?? null,
        createdAt: mention.createdAt.toISOString(),
      })),
      nextOffset: mentions.length > 20 ? offset + 20 : null,
    };
  });
}
export function readMention(
  database: PrismaClient,
  principal: AuthPrincipal,
  scope: FileScope,
  fileId: string,
  commentId: string,
) {
  return withFileScope(database, principal, scope, async (tx, facts) => {
    await fileRecord(tx, scope, fileId, true);
    const mention = await tx.commentMention.findFirst({
      where: { commentId, membershipId: facts.member.id, comment: { fileId, deletedAt: null } },
    });
    if (!mention) throw fileUnavailable();
    if (!mention.seenAt)
      await tx.commentMention.update({
        where: { commentId_membershipId: { commentId, membershipId: facts.member.id } },
        data: { seenAt: new Date() },
      });
    return { seen: true };
  });
}
import { fileScopeWhere } from './file.service.js';
