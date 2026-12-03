import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { authorize } from '../../authorization/policy.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { randomUUID } from 'node:crypto';
import { AppError } from '../../middleware/app-error.js';

export interface WorkspaceView {
  id: string;
  name: string;
  type: 'PERSONAL' | 'ORGANIZATION';
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
  createdAt: string;
  updatedAt: string;
}

const workspaceSelect = {
  id: true,
  name: true,
  type: true,
  createdAt: true,
  updatedAt: true,
} as const;

type WorkspaceRecord = {
  id: string;
  name: string;
  type: 'PERSONAL' | 'ORGANIZATION';
  createdAt: Date;
  updatedAt: Date;
};

function view(workspace: WorkspaceRecord, role: WorkspaceView['role']): WorkspaceView {
  return {
    id: workspace.id,
    name: workspace.name,
    type: workspace.type,
    role,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString(),
  };
}

function audit(action: string, userId: string, workspace: WorkspaceView) {
  console.info(
    JSON.stringify({
      event: action,
      actorUserId: userId,
      workspaceId: workspace.id,
      workspaceType: workspace.type,
      role: workspace.role,
      at: new Date().toISOString(),
    }),
  );
}

export async function initializePersonalWorkspace(
  database: PrismaClient,
  principal: AuthPrincipal,
) {
  const userId = principal.userId;
  authorize({ action: 'workspace.initialize', principal });
  const newWorkspaceId = randomUUID();
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId: newWorkspaceId, purpose: 'workspace_create' },
    async (tx) => {
      // This lock serializes provisioning for one canonical user across API replicas.
      const eligible = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users
      WHERE id = ${userId}::uuid AND email_verified = true
        AND EXISTS (SELECT 1 FROM auth_accounts WHERE user_id = ${userId}::uuid)
      FOR UPDATE
    `;
      if (eligible.length !== 1) {
        throw new AppError(403, 'FORBIDDEN', 'A verified registered account is required.');
      }
      const existing = await tx.workspaceMember.findFirst({
        where: { userId, removedAt: null, workspace: { type: 'PERSONAL' } },
        select: { role: true, workspace: { select: workspaceSelect } },
      });
      if (existing) {
        if (existing.role !== 'OWNER')
          throw new AppError(403, 'FORBIDDEN', 'Workspace unavailable.');
        return { workspace: view(existing.workspace, 'OWNER'), created: false };
      }
      const workspace = await tx.workspace.create({
        data: {
          id: newWorkspaceId,
          name: 'Personal Workspace',
          type: 'PERSONAL',
          members: { create: { userId, role: 'OWNER' } },
        },
        select: workspaceSelect,
      });
      return { workspace: view(workspace, 'OWNER'), created: true };
    },
  );
  if (result.created) audit('workspace.personal.created', userId, result.workspace);
  return result.workspace;
}

export async function createOrganizationWorkspace(
  database: PrismaClient,
  principal: AuthPrincipal,
  name: string,
) {
  const userId = principal.userId;
  authorize({ action: 'workspace.create', principal });
  const newWorkspaceId = randomUUID();
  const workspace = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId: newWorkspaceId, purpose: 'workspace_create' },
    async (tx) =>
      tx.workspace.create({
        data: {
          id: newWorkspaceId,
          name,
          type: 'ORGANIZATION',
          members: { create: { userId, role: 'OWNER' } },
        },
        select: workspaceSelect,
      }),
  );
  const result = view(workspace, 'OWNER');
  audit('workspace.organization.created', userId, result);
  return result;
}

export async function listWorkspaces(
  database: PrismaClient,
  principal: AuthPrincipal,
  cursor: string | null,
  limit: number,
) {
  const userId = principal.userId;
  authorize({ action: 'workspace.list', principal });
  return withAuthorizationContext(database, { kind: 'registered', principal }, async (tx) => {
    if (cursor) {
      const anchor = await tx.workspaceMember.findFirst({
        where: { id: cursor, userId, removedAt: null },
        select: { id: true },
      });
      if (!anchor) throw new AppError(400, 'BAD_REQUEST', 'Invalid workspace cursor.');
    }
    const members = await tx.workspaceMember.findMany({
      where: { userId, removedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      take: limit + 1,
      select: { id: true, userId: true, role: true, workspace: { select: workspaceSelect } },
    });
    const hasMore = members.length > limit;
    const workspaces = members
      .slice(0, limit)
      .filter((member) => member.workspace.type !== 'PERSONAL' || member.role === 'OWNER')
      .map((member) => view(member.workspace, member.role));
    return { workspaces, nextCursor: hasMore ? members[limit - 1].id : null };
  });
}

export async function requireActiveWorkspaceMembership(
  database: Pick<PrismaClient, 'workspaceMember'>,
  principal: AuthPrincipal,
  workspaceId: string,
) {
  const userId = principal.userId;
  const member = await database.workspaceMember.findFirst({
    where: { userId, workspaceId, removedAt: null },
    select: { id: true, userId: true, role: true, workspace: { select: workspaceSelect } },
  });
  if (!member || (member.workspace.type === 'PERSONAL' && member.role !== 'OWNER')) {
    throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
  }
  authorize(
    {
      action: 'workspace.read',
      principal,
      workspaceId,
      type: member.workspace.type,
      membership: { userId: member.userId, role: member.role, active: true },
    },
    new AppError(404, 'NOT_FOUND', 'Workspace not found.'),
  );
  return { membershipId: member.id, workspace: view(member.workspace, member.role) };
}

export async function renameWorkspace(
  database: PrismaClient,
  principal: AuthPrincipal,
  workspaceId: string,
  name: string,
) {
  const userId = principal.userId;
  const result = await withAuthorizationContext(
    database,
    { kind: 'registered', principal, workspaceId },
    async (tx) => {
      // Membership mutations lock this workspace first; take the same lock before authorizing a write.
      const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM workspaces WHERE id = ${workspaceId}::uuid FOR UPDATE
    `;
      if (locked.length !== 1) throw new AppError(404, 'NOT_FOUND', 'Workspace not found.');
      const { workspace } = await requireActiveWorkspaceMembership(tx, principal, workspaceId);
      authorize(
        {
          action: 'workspace.rename',
          principal,
          workspaceId,
          type: workspace.type,
          membership: { userId, role: workspace.role, active: true },
        },
        new AppError(403, 'FORBIDDEN', 'Your workspace role cannot change its name.'),
      );
      const updated = await tx.workspace.update({
        where: { id: workspaceId },
        data: { name },
        select: workspaceSelect,
      });
      return view(updated, workspace.role);
    },
  );
  audit('workspace.renamed', userId, result);
  return result;
}
