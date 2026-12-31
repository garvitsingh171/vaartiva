import { authorizeAgent } from './agent-context.js';
import { agentDefinitions } from '@vaartiva/contracts/agents';
import { AppError } from '../../middleware/app-error.js';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { id, object, occurrence } from './agenda.routes.js';
import { question } from './assistant.service.js';
import {
  requireAgentProvider,
  agentId,
  agentRateLimit,
  queueAgent,
  getAgent,
  cancelAgent,
} from './agent-execution.service.js';

export function createAgentRouter(d: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(d.auth, d.database));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/:workspaceId/agents', async (req, res) => {
    const workspaceId = id(req.params.workspaceId, 'workspace ID');
    await authorizeAgent(d.database, req.principal!, { workspaceId });
    let enabled = true;
    try {
      await requireAgentProvider(d.database, req.principal!, workspaceId);
    } catch {
      enabled = false;
    }
    res.json({
      enabled,
      agents: Object.values(agentDefinitions).map((definition) => ({
        ...definition,
        audience: 'private',
        simulation: process.env.ASSISTANT_PROVIDER !== 'openai',
        enabled,
      })),
    });
  });
  router.post(
    '/:workspaceId/agent-executions',
    requireSameOrigin(d.publicOrigin),
    async (req, res) => {
      const data = object(req.body, [
        'agentId',
        'version',
        'question',
        'meetingId',
        'occurrenceId',
        'audience',
      ]);
      const agent = agentId(data.agentId);
      if (data.version !== '1.0.0' || data.audience !== 'private') {
        throw new AppError(400, 'BAD_REQUEST', 'Specify supported version and private audience.');
      }
      const workspaceId = id(req.params.workspaceId, 'workspace ID');
      await agentRateLimit(d.database, req.principal!, workspaceId);
      res.status(202).json(
        await queueAgent(
          d.database,
          req.principal!,
          {
            workspaceId,
            meetingId:
              data.meetingId === undefined ? null : id(data.meetingId as string, 'meeting ID'),
            occurrenceId: occurrence(data.occurrenceId),
          },
          agent,
          question(data.question),
        ),
      );
    },
  );
  router.get('/:workspaceId/agent-executions/:executionId', async (req, res) =>
    res.json(
      await getAgent(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.executionId, 'execution ID'),
      ),
    ),
  );
  router.post(
    '/:workspaceId/agent-executions/:executionId/cancel',
    requireSameOrigin(d.publicOrigin),
    async (req, res) => {
      object(req.body, []);
      res.json(
        await cancelAgent(
          d.database,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
          id(req.params.executionId, 'execution ID'),
        ),
      );
    },
  );
  return router;
}
