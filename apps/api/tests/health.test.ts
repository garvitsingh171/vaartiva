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

test('readiness hides failures, bounds waits, and recovers without changing liveness', async () => {
  const { createHealthRouter } = await import('../src/routes/health.routes.js');
  const { default: express } = await import('express');
  let calls = 0;
  let finish!: () => void;
  const app = express().use(
    createHealthRouter(async () => {
      calls++;
      if (calls === 1) throw new Error('secret-database-detail');
      if (calls === 2)
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
    }, 25),
  );
  const failed = await request(app).get('/ready').expect(503);
  assert.deepEqual(failed.body, { status: 'unavailable' });
  await request(app).get('/ready').expect(503);
  await request(app).get('/ready').expect(503);
  assert.equal(calls, 2);
  await request(app).get('/health').expect(200);
  finish();
  await request(app).get('/ready').expect(200, { status: 'ready' });
});
