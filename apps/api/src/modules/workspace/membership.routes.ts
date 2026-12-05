import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import {
  acceptWorkspaceInvitation,
  changeOrganizationMemberRole,
  createWorkspaceInvitation,
  inspectWorkspaceInvitation,
  listOrganizationMembers,
  listWorkspaceInvitations,
  removeOrganizationMember,
  resendWorkspaceInvitation,
  revokeWorkspaceInvitation,
} from './membership.service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value: string) {
  if (!uuid.test(value)) throw new AppError(400, 'BAD_REQUEST', 'Invalid identifier.');
  return value;
}

function actor(request: { principal?: { userId: string } }) {
  if (!request.principal) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return request.principal.userId;
}

function input(value: unknown, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be an object.');
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => !allowed.includes(key)) ||
    allowed.some((key) => !(key in record))
  ) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid request fields.');
  }
  return record;
}

function token(value: unknown) {
  if (typeof value !== 'string' || !/^wi_[A-Za-z0-9_-]{43}$/.test(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid invitation token.');
  return value;
}

function page(query: Record<string, unknown>) {
  if (Object.keys(query).some((key) => key !== 'cursor' && key !== 'limit'))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination.');
  const cursor = query.cursor === undefined ? null : query.cursor;
  if (cursor !== null && (typeof cursor !== 'string' || !uuid.test(cursor)))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid pagination cursor.');
  const value = query.limit === undefined ? 25 : Number(query.limit);
  if (
    query.limit !== undefined &&
    (typeof query.limit !== 'string' || !/^[1-9]\d*$/.test(query.limit))
  )
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  if (!Number.isSafeInteger(value) || value < 1 || value > 100)
    throw new AppError(400, 'BAD_REQUEST', 'Invalid page size.');
  return { cursor: cursor as string | null, limit: value };
}

export function createMembershipRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
  sendMail: (
    to: string,
    input: {
      workspaceName: string;
      inviterName: string;
      role: 'ADMIN' | 'MEMBER';
      url: string;
      expiresAt: Date;
    },
  ) => Promise<void>;
}) {
  const workspace = Router();
  const invitation = Router();
  for (const router of [workspace, invitation]) {
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
    router.use(requireSameOrigin(dependencies.publicOrigin));
  }
  workspace.use(requireAuth(dependencies.auth, dependencies.database));

  workspace.get('/:workspaceId/members', async (request, response) => {
    const pagination = page(request.query);
    response.json(
      await listOrganizationMembers(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        pagination.cursor,
        pagination.limit,
      ),
    );
  });
  workspace.patch('/:workspaceId/members/:membershipId', async (request, response) => {
    const body = input(request.body, ['role']);
    if (body.role !== 'MEMBER' && body.role !== 'ADMIN')
      throw new AppError(400, 'BAD_REQUEST', 'Role must be MEMBER or ADMIN.');
    response.json(
      await changeOrganizationMemberRole(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        id(request.params.membershipId),
        body.role,
      ),
    );
  });
  workspace.delete('/:workspaceId/members/:membershipId', async (request, response) => {
    response.json(
      await removeOrganizationMember(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        id(request.params.membershipId),
      ),
    );
  });
  workspace.get('/:workspaceId/invitations', async (request, response) => {
    const pagination = page(request.query);
    response.json(
      await listWorkspaceInvitations(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        pagination.cursor,
        pagination.limit,
      ),
    );
  });
  workspace.post('/:workspaceId/invitations', async (request, response) => {
    const body = input(request.body, ['email', 'role']);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      throw new AppError(400, 'BAD_REQUEST', 'Enter a valid email address.');
    if (body.role !== 'MEMBER' && body.role !== 'ADMIN')
      throw new AppError(400, 'BAD_REQUEST', 'Role must be MEMBER or ADMIN.');
    response
      .status(201)
      .json(
        await createWorkspaceInvitation(
          dependencies.database,
          id(request.params.workspaceId),
          request.principal!,
          email,
          body.role,
          dependencies.publicOrigin,
          dependencies.sendMail,
        ),
      );
  });
  workspace.post('/:workspaceId/invitations/:invitationId/resend', async (request, response) => {
    if (request.body !== undefined && Object.keys(input(request.body, [])).length)
      throw new AppError(400, 'BAD_REQUEST', 'No fields are accepted.');
    response.json(
      await resendWorkspaceInvitation(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        id(request.params.invitationId),
        dependencies.publicOrigin,
        dependencies.sendMail,
      ),
    );
  });
  workspace.delete('/:workspaceId/invitations/:invitationId', async (request, response) => {
    response.json(
      await revokeWorkspaceInvitation(
        dependencies.database,
        id(request.params.workspaceId),
        request.principal!,
        id(request.params.invitationId),
      ),
    );
  });
  invitation.post('/inspect', async (request, response) => {
    await enforceRateLimit(
      dependencies.database,
      `workspace-inspect:${request.socket.remoteAddress ?? 'unknown'}`,
      60_000,
      30,
    );
    const body = input(request.body, ['token']);
    response.json(await inspectWorkspaceInvitation(dependencies.database, token(body.token)));
  });
  invitation.post(
    '/accept',
    requireAuth(dependencies.auth, dependencies.database),
    async (request, response) => {
      await enforceRateLimit(
        dependencies.database,
        `workspace-accept:${actor(request)}`,
        60_000,
        15,
      );
      const body = input(request.body, ['token']);
      response.json(
        await acceptWorkspaceInvitation(
          dependencies.database,
          request.principal!,
          token(body.token),
        ),
      );
    },
  );
  return { workspace, invitation };
}
