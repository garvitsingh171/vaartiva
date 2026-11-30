import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';

test('GET /health returns the public liveness contract without framework headers', async () => {
  const response = await request(createApp()).get('/health');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /application\/json/);
  assert.deepEqual(response.body, {
    status: 'ok',
    service: 'vaartiva-api',
  });
  assert.equal(response.headers['x-powered-by'], undefined);
});
