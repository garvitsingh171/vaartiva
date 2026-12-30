import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request } from 'express';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { enforceRateLimit } from '../access/rate-limit.js';
import { id } from '../meeting/agenda.routes.js';
import { ActionFailure } from './execution-policy.js';
import { record, string } from './provider-http.js';
const rejected = () => new AppError(401, 'WEBHOOK_REJECTED', 'Webhook authentication failed.');
function equalHex(actual: string, expected: string) {
  return (
    /^[a-f0-9]{64}$/.test(actual) &&
    timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'))
  );
}
export function verifyWebhook(
  provider: 'github' | 'slack',
  raw: Buffer,
  headers: Record<string, string | undefined>,
  secret: string,
  now = Date.now(),
) {
  if (raw.length === 0 || raw.length > 65536 || secret.length < 32) throw rejected();
  if (provider === 'github') {
    const signature = headers['x-hub-signature-256'] ?? '';
    if (
      !signature.startsWith('sha256=') ||
      !equalHex(signature.slice(7), createHmac('sha256', secret).update(raw).digest('hex'))
    )
      throw rejected();
  } else {
    const timestamp = headers['x-slack-request-timestamp'] ?? '',
      signature = headers['x-slack-signature'] ?? '';
    if (
      !/^\d{10}$/.test(timestamp) ||
      Math.abs(now / 1000 - Number(timestamp)) > 300 ||
      !signature.startsWith('v0=') ||
      !equalHex(
        signature.slice(3),
        createHmac('sha256', secret).update(`v0:${timestamp}:`).update(raw).digest('hex'),
      )
    )
      throw rejected();
  }
  let value: unknown;
  try {
    value = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid webhook envelope.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError(400, 'BAD_REQUEST', 'Invalid webhook envelope.');
  return value as Record<string, unknown>;
}
function configuration(provider: 'github' | 'slack') {
  if (process.env.CONNECTOR_WEBHOOKS_ENABLED !== 'true' || process.env.NODE_ENV === 'production')
    throw new AppError(503, 'PROCESSING_DISABLED', 'Webhook delivery is disabled.');
  const live = process.env.CONNECTOR_PROVIDER_MODE === 'live';
  if (
    live &&
    (process.env.CONNECTOR_REAL_WEBHOOKS_ENABLED !== 'true' ||
      !process.env.CONNECTOR_OPERATOR_APPROVAL?.trim())
  )
    throw new AppError(
      503,
      'PROCESSING_DISABLED',
      'Real webhook delivery requires operator approval.',
    );
  const secret = live
    ? process.env[provider === 'github' ? 'GITHUB_WEBHOOK_SECRET' : 'SLACK_SIGNING_SECRET']
    : process.env.CONNECTOR_WEBHOOK_MOCK_SECRET;
  if (!secret || secret.length < 32)
    throw new AppError(503, 'CONFIGURATION_REQUIRED', 'Webhook verification is not configured.');
  return { secret, simulation: !live };
}
interface Binding {
  id: string;
  workspace_id: string;
  owner_id: string;
  connection_id: string;
  resource_id: string;
  configuration: Record<string, unknown>;
  provider_metadata: Record<string, unknown>;
}
const header = (req: Request, name: string) => {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
};
export function createConnectorWebhookRouter(d: { database: PrismaClient }) {
  const r = Router();
  r.use(express.raw({ type: 'application/json', limit: '64kb', inflate: false }));
  r.post('/:provider/:scopeId', async (req, res) => {
    if (req.params.provider !== 'github' && req.params.provider !== 'slack')
      throw new AppError(404, 'NOT_FOUND', 'Webhook unavailable.');
    const provider = req.params.provider,
      config = configuration(provider),
      scopeId = id(req.params.scopeId, 'scope ID');
    if (!Buffer.isBuffer(req.body)) throw new AppError(415, 'BAD_REQUEST', 'Raw JSON is required.');
    await enforceRateLimit(
      d.database,
      `webhook:${createHash('sha256')
        .update(req.socket.remoteAddress ?? 'unknown')
        .digest('hex')}`,
      60000,
      120,
    );
    let body: Record<string, unknown>;
    try {
      body = verifyWebhook(
        provider,
        req.body,
        {
          'x-hub-signature-256': header(req, 'x-hub-signature-256'),
          'x-slack-request-timestamp': header(req, 'x-slack-request-timestamp'),
          'x-slack-signature': header(req, 'x-slack-signature'),
        },
        config.secret,
      );
    } catch (error) {
      await d.database.$queryRaw`SELECT 1 AS ok FROM vaartiva_connector_webhook_denied()`;
      console.warn(
        JSON.stringify({
          event: 'connector.webhook.rejected',
          provider,
          classification: 'AUTHENTICATION_OR_FORMAT',
        }),
      );
      throw error;
    }
    const rows = await d.database.$queryRaw<
        Binding[]
      >`SELECT * FROM vaartiva_connector_ingress_scope(${scopeId}::uuid,${provider})`,
      binding = rows[0];
    if (!binding || binding.provider_metadata.simulation !== config.simulation)
      throw new AppError(404, 'NOT_FOUND', 'Webhook binding unavailable.');
    let delivery: string,
      logical: string | null = null,
      eventType: string,
      metadata: object;
    if (provider === 'slack') {
      if (body.type === 'url_verification') {
        res.json({ challenge: string(body.challenge, 200) });
        return;
      }
      const event = record(body.event);
      if (body.type !== 'event_callback' || event.type !== 'app_uninstalled')
        throw new AppError(400, 'UNSUPPORTED_EVENT', 'Webhook event unsupported.');
      if (body.team_id !== binding.configuration.teamId) throw rejected();
      delivery = string(body.event_id, 200);
      logical = delivery;
      eventType = 'slack.app_uninstalled';
      metadata = { operation: 'invalidate' };
    } else {
      delivery = string(header(req, 'x-github-delivery'), 200);
      if (!/^[A-Za-z0-9_-]{8,200}$/.test(delivery)) throw rejected();
      const installation = record(body.installation);
      if (installation.id !== binding.configuration.installationId) throw rejected();
      const kind = header(req, 'x-github-event');
      if (kind === 'issues') {
        if (
          String(record(body.repository).id) !== binding.resource_id ||
          !record(body.issue).id ||
          typeof body.action !== 'string'
        )
          throw rejected();
        eventType = 'github.issues';
        metadata = { operation: 'refresh', resourceId: binding.resource_id };
      } else if (
        kind === 'installation' &&
        ['deleted', 'suspend'].includes(String(body.action)) &&
        body.issue === undefined &&
        body.repository === undefined
      ) {
        eventType = 'github.installation.revoked';
        metadata = { operation: 'invalidate' };
      } else throw new AppError(400, 'UNSUPPORTED_EVENT', 'Webhook event unsupported.');
    }
    const hash = createHash('sha256').update(req.body).digest('hex');
    try {
      const result = await d.database.$queryRaw<
        { result: { id: string; duplicate: boolean } }[]
      >`SELECT vaartiva_connector_inbox_accept(${scopeId}::uuid,${provider},${delivery},${logical},${eventType},${hash},${JSON.stringify(metadata)}::jsonb) AS result`;
      res.status(202).json({ accepted: true, duplicate: result[0]!.result.duplicate });
    } catch {
      throw new AppError(409, 'INGRESS_UNAVAILABLE', 'Webhook was not durably accepted.');
    }
  });
  r.use(((error, _req, _res, next) => {
    if (error && typeof error === 'object' && error.type === 'encoding.unsupported') {
      next(new AppError(415, 'BAD_REQUEST', 'Compressed webhook requests are unsupported.'));
      return;
    }
    next(
      error instanceof ActionFailure
        ? new AppError(400, 'BAD_REQUEST', 'Invalid webhook metadata.')
        : error,
    );
  }) as import('express').ErrorRequestHandler);
  return r;
}
