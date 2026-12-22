import type { ErrorRequestHandler } from 'express';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { recordConnectorDenial } from '../access/security-event.js';
import { refreshConnection } from './credential-lifecycle.js';
import { proposeAgentCandidate, listProposals, decideProposal } from './proposal.service.js';
import { Router } from 'express';
import type { AuthInstance } from '../../auth/auth.js';
import { requireAuth, requireSameOrigin } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id, object } from '../meeting/agenda.routes.js';
import {
  listConnections,
  initiateConnection,
  grantReferenceCode,
  completeConnection,
  revokeConnection,
} from './integration.service.js';

export function createIntegrationRouter(d: {
  auth: AuthInstance;
  database: PrismaClient;
  publicOrigin: string;
}) {
  const router = Router();
  router.use(requireAuth(d.auth, d.database), requireSameOrigin(d.publicOrigin));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  router.get('/:workspaceId/integrations', async (req, res) =>
    res.json(
      await listConnections(d.database, req.principal!, id(req.params.workspaceId, 'workspace ID')),
    ),
  );
  router.post('/:workspaceId/integrations/authorize', async (req, res) => {
    object(req.body, []);
    await enforceRateLimit(d.database, `connector:${req.principal!.userId}`, 60000, 10);
    res
      .status(201)
      .json(
        await initiateConnection(
          d.database,
          req.principal!,
          id(req.params.workspaceId, 'workspace ID'),
        ),
      );
  });
  router.post('/:workspaceId/integrations/grant', async (req, res) => {
    const data = object(req.body, ['attemptId', 'state']);
    if (typeof data.state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.state))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid authorization state.');
    res.json(
      await grantReferenceCode(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(data.attemptId as string, 'attempt ID'),
        data.state,
      ),
    );
  });
  router.post('/:workspaceId/integrations/callback', async (req, res) => {
    const data = object(req.body, ['attemptId', 'state', 'decision', 'code']);
    if (
      typeof data.state !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(data.state) ||
      !['allow', 'deny'].includes(String(data.decision)) ||
      (data.decision === 'allow' && data.code === undefined) ||
      (data.code !== undefined &&
        (typeof data.code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.code)))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid authorization response.');
    res.json(
      await completeConnection(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(data.attemptId as string, 'attempt ID'),
        data.state,
        data.decision as 'allow' | 'deny',
        typeof data.code === 'string' ? data.code : undefined,
      ),
    );
  });
  router.post('/:workspaceId/integrations/:connectionId/revoke', async (req, res) => {
    object(req.body, []);
    res.json(
      await revokeConnection(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.connectionId, 'connection ID'),
      ),
    );
  });
  router.post('/:workspaceId/integrations/:connectionId/refresh', async (req, res) => {
    object(req.body, []);
    await enforceRateLimit(d.database, `connector-refresh:${req.principal!.userId}`, 60000, 10);
    res.json(
      await refreshConnection(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.connectionId, 'connection ID'),
      ),
    );
  });
  router.get('/:workspaceId/action-proposals', async (req, res) =>
    res.json(
      await listProposals(d.database, req.principal!, id(req.params.workspaceId, 'workspace ID')),
    ),
  );
  router.post('/:workspaceId/action-proposals', async (req, res) => {
    const data = object(req.body, ['connectionId', 'executionId', 'requestId', 'candidateIndex']);
    if (!Number.isInteger(data.candidateIndex))
      throw new AppError(400, 'BAD_REQUEST', 'Invalid action candidate.');
    await enforceRateLimit(d.database, `connector-proposal:${req.principal!.userId}`, 60000, 20);
    res.status(201).json(
      await proposeAgentCandidate(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        {
          connectionId: id(data.connectionId as string, 'connection ID'),
          executionId: id(data.executionId as string, 'execution ID'),
          requestId: id(data.requestId as string, 'request ID'),
          candidateIndex: data.candidateIndex as number,
        },
      ),
    );
  });
  router.post('/:workspaceId/action-proposals/:proposalId/decision', async (req, res) => {
    const data = object(req.body, ['digest', 'decision']);
    if (
      typeof data.digest !== 'string' ||
      !/^sha256:v1:[a-f0-9]{64}$/.test(data.digest) ||
      !['APPROVED', 'REJECTED'].includes(String(data.decision))
    )
      throw new AppError(400, 'BAD_REQUEST', 'Invalid approval decision.');
    res.json(
      await decideProposal(
        d.database,
        req.principal!,
        id(req.params.workspaceId, 'workspace ID'),
        id(req.params.proposalId, 'proposal ID'),
        data.digest,
        data.decision as 'APPROVED' | 'REJECTED',
      ),
    );
  });
  const auditDenial: ErrorRequestHandler = async (error, req, _res, next) => {
    try {
      if (req.principal && error instanceof AppError && [400, 403, 404, 409].includes(error.status))
        await withAuthorizationContext(
          d.database,
          { kind: 'registered', principal: req.principal },
          (tx) => recordConnectorDenial(tx, req.principal!.userId),
        );
      next(error);
    } catch (auditError) {
      next(auditError);
    }
  };
  router.use(auditDenial);
  return router;
}
