import { createIntegrationActivityRouter } from './modules/integration/activity.routes.js';
import { createConnectorWebhookRouter } from './modules/integration/webhooks.js';
import { createExecutionRouter } from './modules/integration/execution.routes.js';
import { createIntegrationRouter } from './modules/integration/integration.routes.js';
import { createMeetingAgentsRouter } from './modules/meeting/meeting-agents.routes.js';
import { createAgentRouter } from './modules/meeting/agent-execution.routes.js';
import { createPrivateAssistantRouter } from './modules/meeting/private-assistant.routes.js';
import { createAssistantRouters } from './modules/meeting/assistant.routes.js';
import express from 'express';
import {
  createCaptureIngressRouter,
  createTranscriptionRouters,
} from './modules/meeting/transcription.routes.js';
import { createTranscriptIngressRouter } from './modules/knowledge/transcript-ingestion.js';
import { createActivityRouter } from './modules/activity/activity.routes.js';
import { toNodeHandler } from 'better-auth/node';
import type { S3Client } from '@aws-sdk/client-s3';
import { getAuth } from './auth/auth.js';
import type { AuthInstance } from './auth/auth.js';
import { authClientAddress, parseAuthConfig } from './config/auth.js';
import type { AuthConfig } from './config/auth.js';
import { parseEnvironment } from './config/env.js';
import { getAuthDatabaseClient, getDatabaseClient } from './database/client.js';
import type { PrismaClient } from './database/client.js';
import {
  getObjectStorageClient,
  getObjectStorageSigningClient,
} from './integrations/object-storage/client.js';
import { AppError } from './middleware/app-error.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { correlateRequest } from './middleware/request-context.js';
import { createAccountRouter } from './modules/account/account.routes.js';
import { createPrivacyConfirmationSender } from './modules/privacy/confirmation.email.js';
import { createDeletionReceiptRouter } from './modules/privacy/deletion-receipt.routes.js';
import { createMembershipRouters } from './modules/workspace/membership.routes.js';
import { createSmtpTransport } from './auth/email.js';
import { createWorkspaceInvitationSender } from './modules/workspace/invitation.email.js';
import { createGuestRouters } from './modules/guest/guest.routes.js';
import { createMeetingRouters } from './modules/meeting/meeting.routes.js';
import { createAdmissionRouters } from './modules/meeting/admission.routes.js';
import { createMediaRouters } from './modules/meeting/media.routes.js';
import { createEngagementRouters } from './modules/meeting/engagement.routes.js';
import { createDecisionRouters } from './modules/meeting/decision.routes.js';
import { createNotesHistoryRouter } from './modules/meeting/notes-history.routes.js';
import { createAgendaRouter } from './modules/meeting/agenda.routes.js';
import { createCollaborationRouter } from './modules/meeting/collaboration.routes.js';
import { createWorkspaceRouters } from './modules/workspace/workspace.routes.js';
import { createFileRouter } from './modules/file/file.routes.js';
import { createKnowledgeRouter } from './modules/knowledge/knowledge.routes.js';
import { createWhiteboardRouters } from './modules/meeting/whiteboard.routes.js';
import { createPollRouter } from './modules/meeting/poll.routes.js';
import { createTaskRouter } from './modules/task/task.routes.js';
import { createHealthRouter } from './routes/health.routes.js';

interface AppDependencies {
  auth: AuthInstance;
  database: PrismaClient;
  authConfig: AuthConfig;
  storage?: () => { client: S3Client; signingClient?: S3Client; bucket: string };
  sendWorkspaceInvitation?: ReturnType<typeof createWorkspaceInvitationSender>;
  sendPrivacyConfirmation?: ReturnType<typeof createPrivacyConfirmationSender>;
}

function defaultStorage() {
  const config = parseEnvironment().objectStorage;
  if (!config)
    throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Private object storage is unavailable.');
  return {
    client: getObjectStorageClient(),
    signingClient: getObjectStorageSigningClient(),
    bucket: config.bucket,
  };
}

export function createApp(dependencies?: AppDependencies) {
  const app = express();

  app.disable('x-powered-by');
  app.use(correlateRequest);
  const authHandler = dependencies ? toNodeHandler(dependencies.auth) : undefined;
  app.all('/api/auth/*splat', async (request, response, next) => {
    try {
      const config =
        dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
      const clientIp = authClientAddress(
        config.trustedProxyIp,
        request.socket.remoteAddress,
        request.headers['x-vaartiva-client-ip'],
      );
      if (!clientIp) throw new AppError(403, 'FORBIDDEN', 'Authentication ingress unavailable.');
      request.headers['x-vaartiva-client-ip'] = clientIp;
      await (authHandler ?? toNodeHandler(getAuth()))(request, response);
    } catch (error) {
      next(error);
    }
  });
  // Provider signatures cover the original bytes; mount before the JSON parser.
  let connectorWebhooks: ReturnType<typeof createConnectorWebhookRouter> | undefined;
  app.use('/integrations/webhooks', (req, res, next) => {
    if (process.env.CONNECTOR_WEBHOOKS_ENABLED !== 'true' || process.env.NODE_ENV === 'production')
      return next();
    connectorWebhooks ??= createConnectorWebhookRouter({
      database: dependencies?.database ?? getDatabaseClient(),
    });
    connectorWebhooks(req, res, next);
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(
    createHealthRouter(async () => {
      await Promise.all([
        (dependencies?.database ?? getDatabaseClient()).$queryRaw`SELECT 1`,
        getAuthDatabaseClient().$queryRaw`SELECT 1`,
      ]);
    }),
  );
  let assistantRouters: ReturnType<typeof createAssistantRouters> | undefined;
  const assistant = () =>
    (assistantRouters ??= createAssistantRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    }));
  let meetingAgentsRouter: ReturnType<typeof createMeetingAgentsRouter> | undefined;
  app.use('/meetings', (req, res, next) => {
    if (!/^\/[^/]+\/agents(?:\/|$)/.test(req.path)) return next();
    try {
      meetingAgentsRouter ??= createMeetingAgentsRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      meetingAgentsRouter(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/meetings', (req, res, next) => {
    if (!/^\/[^/]+\/assistant(?:\/|$)/.test(req.path)) return next();
    try {
      assistant().meeting(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (req, res, next) => {
    if (!/^\/meetings\/[^/]+\/assistant\/presence$/.test(req.path)) return next();
    try {
      assistant().guest(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/internal/assistant', (req, res, next) => {
    try {
      assistant().internal(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let captureIngress: ReturnType<typeof createCaptureIngressRouter> | undefined;
  app.use('/internal/transcripts/capture', (req, res, next) => {
    try {
      captureIngress ??= createCaptureIngressRouter(dependencies?.database ?? getDatabaseClient());
      captureIngress(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let transcriptionRouters: ReturnType<typeof createTranscriptionRouters> | undefined;
  const transcription = () =>
    (transcriptionRouters ??= createTranscriptionRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    }));
  app.use('/meetings', (req, res, next) => {
    if (!/^\/[^/]+\/transcription(?:\/|$)/.test(req.path)) return next();
    try {
      transcription().meeting(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (req, res, next) => {
    if (!/^\/meetings\/[^/]+\/transcription(?:\/|$)/.test(req.path)) return next();
    try {
      transcription().guest(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let transcriptIngress: ReturnType<typeof createTranscriptIngressRouter> | undefined;
  app.use('/internal/transcripts', (req, res, next) => {
    try {
      transcriptIngress ??= createTranscriptIngressRouter(
        dependencies?.database ?? getDatabaseClient(),
        dependencies?.storage ?? defaultStorage,
      );
      transcriptIngress(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let collaborationRouter: ReturnType<typeof createCollaborationRouter> | undefined;
  app.use('/internal/collaboration', (request, response, next) => {
    try {
      collaborationRouter ??= createCollaborationRouter(
        dependencies?.database ?? getDatabaseClient(),
      );
      collaborationRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let receiptRouter: ReturnType<typeof createDeletionReceiptRouter> | undefined;
  app.use('/privacy/deletion', (request, response, next) => {
    try {
      const authConfig =
        dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
      receiptRouter ??= createDeletionReceiptRouter(
        dependencies?.database ?? getDatabaseClient(),
        authConfig.publicOrigin,
      );
      receiptRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let guestRouters: ReturnType<typeof createGuestRouters> | undefined;
  function guestRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    guestRouters ??= createGuestRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
      production: authConfig.production,
    });
    return guestRouters;
  }
  app.use('/meetings', (request, response, next) => {
    try {
      guestRoutes().host(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (request, response, next) => {
    try {
      guestRoutes().guest(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let admissionRouters: ReturnType<typeof createAdmissionRouters> | undefined;
  function admissionRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    admissionRouters ??= createAdmissionRouters({
      sendMeetingInvitation: async (to, url) => {
        const result = await createSmtpTransport(authConfig).sendMail({
          from: authConfig.smtp.from,
          to,
          subject: 'You’re invited to a Vaartiva meeting',
          text:
            'Sign in or register with this email address, then open the link within 24 hours to request admission. Ask your host for the passcode if required.\n\n' +
            url,
        });
        if (!result.accepted.length) throw new Error('Invitation not accepted.');
      },
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
    });
    return admissionRouters;
  }
  app.use('/meeting-invitations', (request, response, next) => {
    try {
      admissionRoutes().invitation(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/meetings', (request, response, next) => {
    try {
      admissionRoutes().meeting(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let mediaRouters: ReturnType<typeof createMediaRouters> | undefined;
  function mediaRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    mediaRouters ??= createMediaRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
    });
    return mediaRouters;
  }
  app.use('/meetings', (request, response, next) => {
    try {
      mediaRoutes().meeting(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (request, response, next) => {
    try {
      mediaRoutes().guest(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let engagementRouters: ReturnType<typeof createEngagementRouters> | undefined;
  function engagementRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    engagementRouters ??= createEngagementRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
    });
    return engagementRouters;
  }
  app.use('/meetings', (request, response, next) =>
    engagementRoutes().meeting(request, response, next),
  );
  app.use('/guest', (request, response, next) => engagementRoutes().guest(request, response, next));
  let decisionRouters: ReturnType<typeof createDecisionRouters> | undefined;
  function decisions() {
    decisionRouters ??= createDecisionRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    });
    return decisionRouters;
  }
  app.use('/meetings', (request, response, next) => {
    try {
      decisions().meeting(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (request, response, next) => {
    try {
      decisions().guest(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let historyRouter: ReturnType<typeof createNotesHistoryRouter> | undefined;
  app.use('/meetings', (request, response, next) => {
    try {
      historyRouter ??= createNotesHistoryRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      historyRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let agendaRouter: ReturnType<typeof createAgendaRouter> | undefined;
  app.use('/meetings', (request, response, next) => {
    try {
      const authConfig =
        dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
      agendaRouter ??= createAgendaRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin: authConfig.publicOrigin,
      });
      agendaRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let meetingRouters: ReturnType<typeof createMeetingRouters> | undefined;
  function meetingRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    meetingRouters ??= createMeetingRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
    });
    return meetingRouters;
  }
  app.use('/meetings', (request, response, next) => {
    try {
      meetingRoutes().meeting(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    try {
      meetingRoutes().workspace(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let whiteboardRouters: ReturnType<typeof createWhiteboardRouters> | undefined;
  const whiteboards = () =>
    (whiteboardRouters ??= createWhiteboardRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
    }));
  app.use('/meetings', (request, response, next) => {
    try {
      whiteboards().meeting(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/guest', (request, response, next) => {
    try {
      whiteboards().guest(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let pollRouter: ReturnType<typeof createPollRouter> | undefined;
  app.use('/meetings', (request, response, next) => {
    try {
      pollRouter ??= createPollRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      pollRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let activityRouter: ReturnType<typeof createActivityRouter> | undefined;
  app.use((request, response, next) => {
    if (
      !request.path.startsWith('/me/notifications') &&
      !/^\/workspaces\/[^/]+\/activity$/.test(request.path)
    )
      return next();
    activityRouter ??= createActivityRouter({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    });
    activityRouter(request, response, next);
  });
  let integrationActivity: ReturnType<typeof createIntegrationActivityRouter> | undefined;
  app.use('/workspaces', (req, res, next) => {
    if (!/^\/[^/]+\/integration-activity(?:\/|$)/.test(req.path)) return next();
    integrationActivity ??= createIntegrationActivityRouter({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    });
    integrationActivity(req, res, next);
  });
  let executionRouter: ReturnType<typeof createExecutionRouter> | undefined;
  app.use('/workspaces', (req, res, next) => {
    if (
      !/^\/[^/]+\/(?:action-executions|action-proposals\/from-candidate|integrations\/(?:providers|internal-tasks|source-options)|integrations\/[^/]+\/(?:resources|read|provider-refresh|provider-revoke|source-proposal))(?:\/|$)/.test(
        req.path,
      )
    )
      return next();
    try {
      executionRouter ??= createExecutionRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      executionRouter(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let integrationRouter: ReturnType<typeof createIntegrationRouter> | undefined;
  app.use('/workspaces', (req, res, next) => {
    if (!/^\/[^/]+\/(?:integrations|action-proposals)(?:\/|$)/.test(req.path)) return next();
    try {
      integrationRouter ??= createIntegrationRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      integrationRouter(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  let agentRouter: ReturnType<typeof createAgentRouter> | undefined;
  let privateAssistantRouter: ReturnType<typeof createPrivateAssistantRouter> | undefined;
  app.use('/workspaces', (request, response, next) => {
    if (!/^\/[^/]+\/private-assistant(\/|$)/.test(request.path)) return next();
    try {
      privateAssistantRouter ??= createPrivateAssistantRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      privateAssistantRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    if (!/^\/[^/]+\/(agents|agent-executions)(\/|$)/.test(request.path)) return next();
    try {
      const authConfig =
        dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
      agentRouter ??= createAgentRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin: authConfig.publicOrigin,
      });
      agentRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let knowledgeRouter: ReturnType<typeof createKnowledgeRouter> | undefined;
  app.use('/workspaces', (request, response, next) => {
    try {
      knowledgeRouter ??= createKnowledgeRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
        storage: dependencies?.storage ?? defaultStorage,
      });
      knowledgeRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let fileRouter: ReturnType<typeof createFileRouter> | undefined;
  app.use('/workspaces', (request, response, next) => {
    try {
      fileRouter ??= createFileRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
        storage: dependencies?.storage ?? defaultStorage,
      });
      fileRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let taskRouter: ReturnType<typeof createTaskRouter> | undefined;
  app.use('/workspaces', (request, response, next) => {
    try {
      taskRouter ??= createTaskRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
      });
      taskRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let membershipRouters: ReturnType<typeof createMembershipRouters> | undefined;
  function membershipRoutes() {
    const authConfig =
      dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv);
    membershipRouters ??= createMembershipRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin: authConfig.publicOrigin,
      sendMail:
        dependencies?.sendWorkspaceInvitation ?? createWorkspaceInvitationSender(authConfig),
    });
    return membershipRouters;
  }
  app.use('/workspace-invitations', (request, response, next) => {
    try {
      membershipRoutes().invitation(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    try {
      membershipRoutes().workspace(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let workspaceRouters: ReturnType<typeof createWorkspaceRouters> | undefined;
  function routes() {
    workspaceRouters ??= createWorkspaceRouters({
      auth: dependencies?.auth ?? getAuth(),
      database: dependencies?.database ?? getDatabaseClient(),
      publicOrigin:
        dependencies?.authConfig.publicOrigin ??
        parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
    });
    return workspaceRouters;
  }
  app.use('/me/workspaces', (request, response, next) => {
    try {
      routes().personal(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use('/workspaces', (request, response, next) => {
    try {
      routes().workspace(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  let accountRouter: ReturnType<typeof createAccountRouter> | undefined;
  app.use('/me', (request, response, next) => {
    try {
      accountRouter ??= createAccountRouter({
        auth: dependencies?.auth ?? getAuth(),
        database: dependencies?.database ?? getDatabaseClient(),
        publicOrigin:
          dependencies?.authConfig.publicOrigin ??
          parseAuthConfig(process.env, parseEnvironment().nodeEnv).publicOrigin,
        storage: dependencies?.storage ?? defaultStorage,
        sendPrivacyConfirmation:
          dependencies?.sendPrivacyConfirmation ??
          createPrivacyConfirmationSender(
            dependencies?.authConfig ?? parseAuthConfig(process.env, parseEnvironment().nodeEnv),
          ),
      });
      accountRouter(request, response, next);
    } catch (error) {
      next(error);
    }
  });
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
