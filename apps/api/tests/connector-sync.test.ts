import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyWebhook } from '../src/modules/integration/webhooks.js';
import { syncPage, CursorInvalid } from '../src/modules/integration/sync-providers.js';
import { providerRuntime } from '../src/modules/integration/provider-runtime.js';
const key = 'synthetic-webhook-secret-with-32-bytes';
const raw = Buffer.from('{"type":"event_callback","event_id":"Ev01"}');
test('webhooks verify exact raw bytes with provider-specific signatures and timestamp replay bounds', () => {
  const github = {
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(raw).digest('hex'),
  };
  assert.equal(verifyWebhook('github', raw, github, key).event_id, 'Ev01');
  assert.throws(() => verifyWebhook('github', Buffer.concat([raw, Buffer.from(' ')]), github, key));
  assert.throws(() =>
    verifyWebhook('github', raw, { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, key),
  );
  const now = 1766577600000,
    timestamp = String(Math.floor(now / 1000));
  const slack = {
    'x-slack-request-timestamp': timestamp,
    'x-slack-signature':
      'v0=' + createHmac('sha256', key).update(`v0:${timestamp}:`).update(raw).digest('hex'),
  };
  assert.equal(verifyWebhook('slack', raw, slack, key, now).event_id, 'Ev01');
  assert.throws(() => verifyWebhook('slack', raw, slack, key, now + 301000));
  assert.throws(() => verifyWebhook('github', raw, slack, key));
  assert.throws(() => verifyWebhook('slack', Buffer.alloc(65537), slack, key, now));
});
test('Calendar incremental cursor preserves opaque tokens across pages, detects 410 and performs no mutation', async () => {
  const runtime = await providerRuntime('http://app.test', '00000000-0000-4000-8000-000000000001'),
    original = runtime.transport.fetch;
  const requests: URL[] = [];
  runtime.transport.fetch = async (url, init) => {
    if (url.includes('/events?')) {
      assert.ok(!init.method || init.method === 'GET');
      const u = new URL(url);
      requests.push(u);
      if (u.searchParams.get('syncToken') === 'expired') return new Response('{}', { status: 410 });
      return Response.json(
        u.searchParams.has('pageToken')
          ? { items: [{ id: 'removed', status: 'cancelled' }], nextSyncToken: 'opaque-next+/=' }
          : {
              items: [{ id: 'event', etag: 'etag', updated: '2026-12-24T00:00:00Z' }],
              nextPageToken: 'opaque-page+/=',
            },
      );
    }
    return original(url, init);
  };
  const secret = {
    accessToken: 'synthetic-calendar-token',
    scopes: [],
    expiresAt: '9999-01-01T00:00:00Z',
  };
  const one = await syncPage(
    runtime,
    'google-calendar',
    'synthetic-calendar',
    secret,
    { syncToken: 'opaque-base+/=' },
    AbortSignal.timeout(5000),
  );
  assert.equal(one.cursor.syncToken, 'opaque-base+/=');
  assert.equal(one.cursor.pageToken, 'opaque-page+/=');
  const two = await syncPage(
    runtime,
    'google-calendar',
    'synthetic-calendar',
    secret,
    one.cursor,
    AbortSignal.timeout(5000),
  );
  assert.equal(two.cursor.syncToken, 'opaque-next+/=');
  assert.equal(two.records[0]!.deleted, true);
  assert.equal(requests[1]!.searchParams.get('syncToken'), 'opaque-base+/=');
  await assert.rejects(
    syncPage(
      runtime,
      'google-calendar',
      'synthetic-calendar',
      secret,
      { syncToken: 'expired' },
      AbortSignal.timeout(5000),
    ),
    CursorInvalid,
  );
});
