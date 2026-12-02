import type { PrismaClient } from '../../database/client.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { digestToken, issueToken } from '../access/opaque-token.js';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER';
type InvitationRole = 'ADMIN' | 'MEMBER';
type InvitationMail = (
  to: string,
  input: {
    workspaceName: string;
    inviterName: string;
    role: InvitationRole;
    url: string;
    expiresAt: Date;
  },
) => Promise<void>;

const invitationLifetimeMs = 72 * 60 * 60 * 1000;

export async function lockedOrganization(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
) {
  const rows = await tx.$queryRaw<{ id: string; name: string; type: string }[]>`
    SELECT id, name, type FROM workspaces WHERE id = ${workspaceId}::uuid FOR UPDATE
  `;
  const workspace = rows[0];
  if (!workspace) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
  const actor = await tx.workspaceMember.findFirst({
    where: { workspaceId, userId, removedAt: null },
    select: { id: true, role: true, user: { select: { displayName: true } } },
  });
  if (!actor) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
  if (workspace.type !== 'ORGANIZATION')
    throw new AppError(403, 'FORBIDDEN', 'Organization workspace required.');
  return { workspace, actor };
}

function canIssue(actorRole: Role, invitationRole: InvitationRole) {
  return actorRole === 'OWNER' || (actorRole === 'ADMIN' && invitationRole === 'MEMBER');
}

function requireManager(role: Role) {
  if (role !== 'OWNER' && role !== 'ADMIN')
    throw new AppError(403, 'FORBIDDEN', 'Membership management is unavailable.');
}

function invitationView(invitation: {
  id: string;
  email: string;
  role: Role;
  status: string;
  deliveryStatus: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    status: invitation.status,
    deliveryStatus: invitation.deliveryStatus,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
    updatedAt: invitation.updatedAt.toISOString(),
  };
}

export async function listOrganizationMembers(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  cursor: string | null,
  limit: number,
) {
  return database.$transaction(async (tx) => {
    const { actor } = await lockedOrganization(tx, workspaceId, userId);
    if (
      cursor &&
      !(await tx.workspaceMember.findFirst({
        where: { id: cursor, workspaceId, removedAt: null },
        select: { id: true },
      }))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid member cursor.');
    const members = await tx.workspaceMember.findMany({
      where: { workspaceId, removedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: limit + 1,
      select: {
        id: true,
        userId: true,
        role: true,
        createdAt: true,
        user: { select: { displayName: true, email: true } },
      },
    });
    return {
      members: members.slice(0, limit).map((member) => ({
        membershipId: member.id,
        userId: member.userId,
        displayName: member.user.displayName,
        role: member.role,
        joinedAt: member.createdAt.toISOString(),
        ...(actor.role === 'OWNER' || actor.role === 'ADMIN' ? { email: member.user.email } : {}),
      })),
      nextCursor: members.length > limit ? members[limit - 1].id : null,
    };
  });
}

export async function changeOrganizationMemberRole(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  membershipId: string,
  role: InvitationRole,
) {
  return database.$transaction(async (tx) => {
    const { actor } = await lockedOrganization(tx, workspaceId, userId);
    if (actor.role !== 'OWNER')
      throw new AppError(403, 'FORBIDDEN', 'Only an owner can change member roles.');
    const target = await tx.workspaceMember.findFirst({
      where: { id: membershipId, workspaceId, removedAt: null },
      select: { id: true, userId: true, role: true },
    });
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Member not found.');
    if (target.userId === userId || target.role === 'OWNER' || target.role === role)
      throw new AppError(409, 'CONFLICT', 'This role change is unavailable.');
    const updated = await tx.workspaceMember.update({
      where: { id: target.id },
      data: { role },
      select: { id: true, role: true },
    });
    await recordAccessChange(tx, {
      workspaceId,
      actorUserId: userId,
      actorMembershipId: actor.id,
      action: 'member.role.changed',
      targetType: 'workspace_member',
      targetId: target.id,
      previousValue: target.role,
      resultingValue: role,
    });
    return { membershipId: updated.id, role: updated.role };
  });
}

export async function removeOrganizationMember(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  membershipId: string,
) {
  return database.$transaction(async (tx) => {
    const { actor } = await lockedOrganization(tx, workspaceId, userId);
    requireManager(actor.role);
    const target = await tx.workspaceMember.findFirst({
      where: { id: membershipId, workspaceId, removedAt: null },
      select: { id: true, userId: true, role: true },
    });
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Member not found.');
    if (
      target.userId === userId ||
      target.role === 'OWNER' ||
      (actor.role === 'ADMIN' && target.role !== 'MEMBER')
    ) {
      throw new AppError(403, 'FORBIDDEN', 'This member cannot be removed.');
    }
    await tx.workspaceMember.update({ where: { id: target.id }, data: { removedAt: new Date() } });
    await recordAccessChange(tx, {
      workspaceId,
      actorUserId: userId,
      actorMembershipId: actor.id,
      action: 'member.removed',
      targetType: 'workspace_member',
      targetId: target.id,
      previousValue: target.role,
      resultingValue: 'REMOVED',
    });
    return { membershipId: target.id, removed: true };
  });
}

export async function listWorkspaceInvitations(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  cursor: string | null,
  limit: number,
) {
  return database.$transaction(async (tx) => {
    const { actor } = await lockedOrganization(tx, workspaceId, userId);
    requireManager(actor.role);
    const where = { workspaceId, ...(actor.role === 'ADMIN' ? { role: 'MEMBER' as const } : {}) };
    if (
      cursor &&
      !(await tx.workspaceInvitation.findFirst({
        where: { id: cursor, ...where },
        select: { id: true },
      }))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation cursor.');
    const invitations = await tx.workspaceInvitation.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: limit + 1,
    });
    return {
      invitations: invitations.slice(0, limit).map(invitationView),
      nextCursor: invitations.length > limit ? invitations[limit - 1].id : null,
    };
  });
}

async function markDelivery(
  database: PrismaClient,
  id: string,
  digest: string,
  send: () => Promise<void>,
) {
  let status: 'SENT' | 'FAILED';
  try {
    await send();
    status = 'SENT';
  } catch {
    status = 'FAILED';
  }
  await database.workspaceInvitation.updateMany({
    where: { id, tokenHash: digest, status: 'PENDING' },
    data: { deliveryStatus: status },
  });
  const invitation = await database.workspaceInvitation.findUniqueOrThrow({ where: { id } });
  return invitationView(invitation);
}

export async function createWorkspaceInvitation(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  email: string,
  role: InvitationRole,
  publicOrigin: string,
  sendMail: InvitationMail,
) {
  const { invitation, token, workspaceName, inviterName } = await database.$transaction(
    async (tx) => {
      const { workspace, actor } = await lockedOrganization(tx, workspaceId, userId);
      if (!canIssue(actor.role, role))
        throw new AppError(403, 'FORBIDDEN', 'Your role cannot issue this invitation.');
      const now = new Date();
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, email, status: 'PENDING', expiresAt: { lte: now } },
        data: { status: 'EXPIRED' },
      });
      const existing = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM users WHERE lower(btrim(email)) = ${email} LIMIT 1`;
      if (
        existing[0] &&
        (await tx.workspaceMember.findFirst({
          where: { workspaceId, userId: existing[0].id, removedAt: null },
          select: { id: true },
        }))
      ) {
        throw new AppError(409, 'CONFLICT', 'This account is already a member.');
      }
      if (
        await tx.workspaceInvitation.findFirst({
          where: { workspaceId, email, status: 'PENDING' },
          select: { id: true },
        })
      ) {
        throw new AppError(
          409,
          'CONFLICT',
          'A pending invitation already exists for this address.',
        );
      }
      if (
        (await tx.workspaceInvitation.count({
          where: { workspaceId, createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) } },
        })) >= 20
      ) {
        throw new AppError(429, 'RATE_LIMITED', 'Invitation limit reached. Try later.');
      }
      const issued = issueToken('wi');
      const invitation = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          email,
          role,
          tokenHash: issued.digest,
          invitedByMembershipId: actor.id,
          expiresAt: new Date(now.getTime() + invitationLifetimeMs),
          lastIssuedAt: now,
        },
      });
      await recordAccessChange(tx, {
        workspaceId,
        actorUserId: userId,
        actorMembershipId: actor.id,
        action: 'workspace_invitation.created',
        targetType: 'workspace_invitation',
        targetId: invitation.id,
        resultingValue: role,
      });
      return {
        invitation,
        token: issued.token,
        workspaceName: workspace.name,
        inviterName: actor.user.displayName,
      };
    },
  );
  const url = `${publicOrigin}/invitations/accept#token=${encodeURIComponent(token)}`;
  return markDelivery(database, invitation.id, invitation.tokenHash, () =>
    sendMail(email, { workspaceName, inviterName, role, url, expiresAt: invitation.expiresAt }),
  );
}

export async function resendWorkspaceInvitation(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  invitationId: string,
  publicOrigin: string,
  sendMail: InvitationMail,
) {
  const { invitation, token, workspaceName, inviterName } = await database.$transaction(
    async (tx) => {
      const { workspace, actor } = await lockedOrganization(tx, workspaceId, userId);
      requireManager(actor.role);
      const current = await tx.workspaceInvitation.findFirst({
        where: { id: invitationId, workspaceId },
      });
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Invitation not found.');
      if (!canIssue(actor.role, current.role as InvitationRole))
        throw new AppError(403, 'FORBIDDEN', 'Your role cannot resend this invitation.');
      const now = new Date();
      if (current.status !== 'PENDING' || current.expiresAt <= now)
        throw new AppError(409, 'CONFLICT', 'This invitation is no longer pending.');
      if (
        current.deliveryStatus === 'SENT' &&
        now.getTime() - current.lastIssuedAt.getTime() < 60_000
      ) {
        throw new AppError(429, 'RATE_LIMITED', 'Wait before resending this invitation.');
      }
      const issued = issueToken('wi');
      const invitation = await tx.workspaceInvitation.update({
        where: { id: current.id },
        data: {
          tokenHash: issued.digest,
          expiresAt: new Date(now.getTime() + invitationLifetimeMs),
          lastIssuedAt: now,
          deliveryStatus: 'PENDING',
        },
      });
      await recordAccessChange(tx, {
        workspaceId,
        actorUserId: userId,
        actorMembershipId: actor.id,
        action: 'workspace_invitation.resent',
        targetType: 'workspace_invitation',
        targetId: current.id,
        previousValue: current.deliveryStatus,
        resultingValue: 'PENDING',
      });
      return {
        invitation,
        token: issued.token,
        workspaceName: workspace.name,
        inviterName: actor.user.displayName,
      };
    },
  );
  const url = `${publicOrigin}/invitations/accept#token=${encodeURIComponent(token)}`;
  return markDelivery(database, invitation.id, invitation.tokenHash, () =>
    sendMail(invitation.email, {
      workspaceName,
      inviterName,
      role: invitation.role as InvitationRole,
      url,
      expiresAt: invitation.expiresAt,
    }),
  );
}

export async function revokeWorkspaceInvitation(
  database: PrismaClient,
  workspaceId: string,
  userId: string,
  invitationId: string,
) {
  return database.$transaction(async (tx) => {
    const { actor } = await lockedOrganization(tx, workspaceId, userId);
    requireManager(actor.role);
    const invitation = await tx.workspaceInvitation.findFirst({
      where: { id: invitationId, workspaceId },
    });
    if (!invitation) throw new AppError(404, 'NOT_FOUND', 'Invitation not found.');
    if (!canIssue(actor.role, invitation.role as InvitationRole))
      throw new AppError(403, 'FORBIDDEN', 'Your role cannot revoke this invitation.');
    if (invitation.status !== 'PENDING')
      throw new AppError(409, 'CONFLICT', 'This invitation is no longer pending.');
    const updated = await tx.workspaceInvitation.update({
      where: { id: invitation.id },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedByMembershipId: actor.id,
      },
    });
    await recordAccessChange(tx, {
      workspaceId,
      actorUserId: userId,
      actorMembershipId: actor.id,
      action: 'workspace_invitation.revoked',
      targetType: 'workspace_invitation',
      targetId: invitation.id,
      previousValue: 'PENDING',
      resultingValue: 'REVOKED',
    });
    return invitationView(updated);
  });
}

function invitationDigest(token: string) {
  try {
    return digestToken('wi', token);
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation token.');
  }
}

export async function inspectWorkspaceInvitation(database: PrismaClient, token: string) {
  const invitation = await database.workspaceInvitation.findUnique({
    where: { tokenHash: invitationDigest(token) },
    select: { role: true, status: true, expiresAt: true, workspace: { select: { name: true } } },
  });
  if (!invitation) return { status: 'INVALID' as const };
  return {
    status:
      invitation.status === 'PENDING' && invitation.expiresAt <= new Date()
        ? 'EXPIRED'
        : invitation.status,
    workspaceName: invitation.workspace.name,
    role: invitation.role,
    expiresAt: invitation.expiresAt.toISOString(),
  };
}

export async function acceptWorkspaceInvitation(
  database: PrismaClient,
  userId: string,
  token: string,
) {
  const tokenHash = invitationDigest(token);
  const anchor = await database.workspaceInvitation.findUnique({
    where: { tokenHash },
    select: { id: true, workspaceId: true },
  });
  if (!anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation token.');
  return database.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string; type: string }[]
    >`SELECT id, type FROM workspaces WHERE id = ${anchor.workspaceId}::uuid FOR UPDATE`;
    if (rows[0]?.type !== 'ORGANIZATION')
      throw new AppError(404, 'NOT_FOUND', 'Invitation unavailable.');
    const invitation = await tx.workspaceInvitation.findUnique({ where: { id: anchor.id } });
    if (
      !invitation ||
      invitation.tokenHash !== tokenHash ||
      invitation.status !== 'PENDING' ||
      invitation.expiresAt <= new Date()
    ) {
      throw new AppError(409, 'CONFLICT', 'Invitation is no longer available.');
    }
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerified: true },
    });
    if (!user?.emailVerified || user.email.trim().toLowerCase() !== invitation.email) {
      throw new AppError(403, 'FORBIDDEN', 'Sign in with the verified invited account.');
    }
    const inviter = await tx.workspaceMember.findFirst({
      where: {
        id: invitation.invitedByMembershipId,
        workspaceId: anchor.workspaceId,
        removedAt: null,
      },
      select: { role: true },
    });
    if (!inviter || !canIssue(inviter.role, invitation.role as InvitationRole)) {
      throw new AppError(409, 'CONFLICT', 'The inviter can no longer grant this role.');
    }
    if (
      await tx.workspaceMember.findFirst({
        where: { workspaceId: anchor.workspaceId, userId, removedAt: null },
        select: { id: true },
      })
    ) {
      throw new AppError(409, 'CONFLICT', 'You are already a member of this workspace.');
    }
    const member = await tx.workspaceMember.create({
      data: { workspaceId: anchor.workspaceId, userId, role: invitation.role },
    });
    await tx.workspaceInvitation.update({
      where: { id: invitation.id },
      data: {
        status: 'ACCEPTED',
        acceptedAt: new Date(),
        acceptedByUserId: userId,
      },
    });
    await recordAccessChange(tx, {
      workspaceId: anchor.workspaceId,
      actorUserId: userId,
      actorMembershipId: member.id,
      action: 'workspace_invitation.accepted',
      targetType: 'workspace_invitation',
      targetId: invitation.id,
      previousValue: 'PENDING',
      resultingValue: 'ACCEPTED',
    });
    return { workspaceId: anchor.workspaceId, membershipId: member.id, role: member.role };
  });
}
