import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/error-handler.js';
import { createApp } from '../src/app.js';
import { correlateRequest, currentRequestId } from '../src/middleware/request-context.js';
import { recordAccessChange } from '../src/modules/access/audit.js';
import type { Prisma } from '../src/database/generated/prisma/client.js';

test('request correlation is server generated and present on errors', async () => {
  const app = createApp();
  const supplied = '11111111-1111-4111-8111-111111111111';
  const [first, second] = await Promise.all([
    request(app).get('/missing').set('X-Request-Id', supplied),
    request(app).post('/missing').set('Content-Type', 'application/json').send('{'),
  ]);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(first.headers['x-request-id'], uuid);
  assert.match(second.headers['x-request-id'], uuid);
  assert.notEqual(first.headers['x-request-id'], supplied);
  assert.notEqual(first.headers['x-request-id'], second.headers['x-request-id']);
});

test('concurrent request contexts reach transactional access audit independently', async () => {
  const app = express();
  app.use(correlateRequest);
  app.get('/', async (_request, response) => {
    const requestId = currentRequestId();
    await new Promise((resolve) => setTimeout(resolve, 5));
    let persisted = '';
    const tx = {
      accessAudit: {
        create: async ({ data }: { data: { requestId: string } }) => {
          persisted = data.requestId;
        },
      },
    } as unknown as Prisma.TransactionClient;
    await recordAccessChange(tx, {
      workspaceId: 'workspace',
      action: 'test',
      targetType: 'test',
      targetId: 'target',
      requestId: 'untrusted-override',
    });
    response.json({ requestId, persisted });
  });
  const responses = await Promise.all(Array.from({ length: 8 }, () => request(app).get('/')));
  assert.equal(new Set(responses.map((item) => item.headers['x-request-id'])).size, 8);
  for (const item of responses) {
    assert.equal(item.body.requestId, item.headers['x-request-id']);
    assert.equal(item.body.persisted, item.headers['x-request-id']);
  }
  assert.equal(currentRequestId(), undefined);
});

test('unknown routes return the not found contract', async () => {
  const response = await request(createApp()).get('/missing');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, {
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
    },
  });
});

test('malformed JSON returns a client error', async () => {
  const response = await request(createApp())
    .post('/missing')
    .set('Content-Type', 'application/json')
    .send('{"unfinished":');

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'BAD_REQUEST');
});

test('oversized JSON keeps the payload-too-large status', async () => {
  const response = await request(createApp())
    .post('/missing')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ value: 'x'.repeat(1_048_577) }));

  assert.equal(response.status, 413);
  assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
});

test('unexpected errors return a generic response without exposing internal details', async () => {
  const app = express();
  app.get('/failure', (_request, _response, next) => {
    next(new Error('database password should remain private'));
  });
  app.use(errorHandler);

  const response = await request(app).get('/failure');

  assert.equal(response.status, 500);
  assert.deepEqual(response.body, {
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  });
  assert.equal(JSON.stringify(response.body).includes('database password'), false);
});
