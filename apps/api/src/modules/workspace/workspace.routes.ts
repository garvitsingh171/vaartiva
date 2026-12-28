import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { object } from '../meeting/agenda.routes.js';
import {
  workspaceAiSettings,
  saveWorkspaceAiSettings,
  workspaceAiPatch,
  workspaceAiHistory,
} from './workspace-ai.service.js';
import {
  createOrganizationWorkspace,
  initializePersonalWorkspace,
  listWorkspaces,
  renameWorkspace,
  requireActiveWorkspaceMembership,
} from './workspace.service.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function workspaceId(value: string): string {
  if (!uuid.test(value)) throw new AppError(400, 'BAD_REQUEST', 'Workspace ID must be a UUID.');
  return value;
}

function objectPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'BAD_REQUEST', 'Request body must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function namePayload(value: unknown): string {
  const input = objectPayload(value);
  if (Object.keys(input).length !== 1 || !Object.hasOwn(input, 'name')) {
    throw new AppError(400, 'BAD_REQUEST', 'Provide only a workspace name.');
  }
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || Array.from(name).length > 100 || /[\p{Cc}]/u.test(name)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Workspace name must be 1 to 100 characters without control characters.',
    );
  }
  return name;
}

function pageQuery(value: unknown, defaultValue: number, max: number): number {
  if (value === undefined) return defaultValue;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new AppError(400, 'BAD_REQUEST', 'Pagination values must be positive integers.');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > max) {
    throw new AppError(400, 'BAD_REQUEST', 'Pagination value is out of range.');
  }
  return parsed;
}

export function createWorkspaceRouters(dependencies: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const personal = Router();
  const workspace = Router();
  for (const router of [personal, workspace]) {
    router.use((_request, response, next) => {
      response.set('Cache-Control', 'private, no-store');
      next();
    });
    router.use(requireAuth(dependencies.auth, dependencies.database));
    router.use(requireSameOrigin(dependencies.publicOrigin));
  }

  personal.post('/initialize', async (request, response) => {
    if (request.body !== undefined && Object.keys(objectPayload(request.body)).length !== 0) {
      throw new AppError(400, 'BAD_REQUEST', 'Workspace initialization accepts no fields.');
    }
    response.json(await initializePersonalWorkspace(dependencies.database, request.principal!));
  });

  workspace.get('/', async (request, response) => {
    if (Object.keys(request.query).some((key) => key !== 'cursor' && key !== 'limit')) {
      throw new AppError(400, 'BAD_REQUEST', 'Unsupported pagination field.');
    }
    const limit = pageQuery(request.query.limit, 25, 100);
    const cursor = request.query.cursor;
    if (cursor !== undefined && (typeof cursor !== 'string' || !uuid.test(cursor))) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid workspace cursor.');
    }
    response.json(
      await listWorkspaces(dependencies.database, request.principal!, cursor ?? null, limit),
    );
  });

  workspace.post('/', async (request, response) => {
    const name = namePayload(request.body);
    const result = await createOrganizationWorkspace(
      dependencies.database,
      request.principal!,
      name,
    );
    response.status(201).json(result);
  });

  workspace.get('/:workspaceId', async (request, response) => {
    const id = workspaceId(request.params.workspaceId);
    const result = await withAuthorizationContext(
      dependencies.database,
      { kind: 'registered', principal: request.principal!, workspaceId: id },
      (tx) => requireActiveWorkspaceMembership(tx, request.principal!, id),
    );
    response.json(result.workspace);
  });

  workspace.patch('/:workspaceId', async (request, response) => {
    const id = workspaceId(request.params.workspaceId);
    const name = namePayload(request.body);
    response.json(await renameWorkspace(dependencies.database, request.principal!, id, name));
  });

  workspace.get('/:workspaceId/settings/ai', async (request, response) => {
    const id = workspaceId(request.params.workspaceId);
    object(request.query, []);
    await enforceRateLimit(
      dependencies.database,
      `workspace-ai-read:${request.principal!.userId}`,
      60000,
      60,
    );
    response.json(await workspaceAiSettings(dependencies.database, request.principal!, id));
  });
  workspace.patch('/:workspaceId/settings/ai', async (request, response) => {
    const id = workspaceId(request.params.workspaceId);
    object(request.query, []);
    const patch = workspaceAiPatch(request.body);
    await enforceRateLimit(
      dependencies.database,
      `workspace-ai-write:${request.principal!.userId}`,
      60000,
      12,
    );
    response.json(
      await saveWorkspaceAiSettings(dependencies.database, request.principal!, id, patch),
    );
  });
  workspace.get('/:workspaceId/settings/ai/history', async (request, response) => {
    const id = workspaceId(request.params.workspaceId);
    object(request.query, []);
    await enforceRateLimit(
      dependencies.database,
      `workspace-ai-history:${request.principal!.userId}`,
      60000,
      30,
    );
    response.json(await workspaceAiHistory(dependencies.database, request.principal!, id));
  });

  return { personal, workspace };
}
