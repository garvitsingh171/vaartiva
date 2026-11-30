import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/error-handler.js';
import { createApp } from '../src/app.js';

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
