import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { providerRuntime } from '../src/modules/integration/provider-runtime.js';
import {
  productivityAdapters,
  mockProductivityTransport,
} from '../src/modules/integration/productivity-runtime.js';
import { productivityDefinitions } from '../src/modules/integration/productivity-definitions.js';
import {
  productivityIds,
  type ProductivitySecret,
} from '../src/modules/integration/productivity-contracts.js';
import { ConnectorRegistry } from '../src/modules/integration/registry.js';
import {
  providerJson,
  type ProviderTransport,
  record,
} from '../src/modules/integration/provider-http.js';
import { notionBlocks } from '../src/modules/integration/notion.js';
import { slackText } from '../src/modules/integration/slack.js';
import { draftMime, emailAddresses } from '../src/modules/integration/gmail.js';
import { DriveAdapter } from '../src/modules/integration/drive.js';
import { JiraAdapter } from '../src/modules/integration/jira.js';
import type { Json } from '@vaartiva/contracts/connectors';
const signal = () => AbortSignal.timeout(10000);
const base = () => ({
  title: 'Synthetic reviewed source',
  body: '# Heading\nPlain paragraph\n- An action',
  operationId: randomUUID(),
});
async function setup() {
  const runtime = await providerRuntime('http://app.test', randomUUID());
  return runtime.productivity!;
}
for (const id of productivityIds)
  test(`${id}: OAuth exchange, authorized discovery and exact provider operation`, async () => {
    const adapter = (await setup())[id],
      secret = await adapter.exchange('synthetic-code', 'verifier', signal());
    assert.equal(secret.scopes.includes('https://mail.google.com/'), false);
    assert.ok(secret.accountId);
    assert.ok(!adapter.authorizationUrl('state', 'challenge').includes('access_token'));
    let input: Record<string, Json> = { ...base() };
    if (id === 'jira') {
      const sites = await adapter.discover(secret, {}, signal()),
        projects = await adapter.discover(secret, { siteId: sites.items[0]!.id }, signal());
      input = {
        ...input,
        destinationId: `${sites.items[0]!.id}:${projects.items[0]!.id}`,
        issueTypeId: '10',
        priority: null,
        labels: [],
      };
    } else {
      const resources = await adapter.discover(secret, {}, signal());
      assert.ok(resources.items.length);
      input.destinationId = resources.items[0]!.id;
    }
    const target = await adapter.target(secret, String(input.destinationId), signal());
    input.destinationName = target.name;
    if (id === 'gmail') {
      input = {
        ...input,
        sender: secret.accountName,
        to: ['recipient@example.test'],
        cc: [],
        bcc: ['blind@example.test'],
        createdAt: '2026-12-24T00:00:00Z',
      };
      const raw = Buffer.from(await draftMime(input, secret.accountName), 'base64url').toString();
      assert.match(raw, /Bcc: blind@example.test/);
      assert.match(raw, /Subject: Synthetic reviewed source/);
    }
    if (id === 'google-drive') {
      const downloaded = await (adapter as DriveAdapter).download(secret, target, signal());
      assert.match(downloaded.bytes.toString(), /Synthetic approved Drive/);
      const native = await adapter.target(secret, 'native-doc', signal());
      assert.equal(
        (await (adapter as DriveAdapter).download(secret, native, signal())).contentType,
        'text/plain',
      );
    } else {
      const result = await adapter.create(secret, input, signal());
      assert.ok(result.resourceId);
      if (id === 'gmail') assert.equal(result.url, null);
    }
    if (secret.refreshToken)
      assert.equal((await adapter.refresh(secret, signal())).accountId, secret.accountId);
  });
test('all registered productivity write capabilities require owner approval; live features default disabled', () => {
  const registry = new ConnectorRegistry();
  for (const definition of productivityDefinitions()) {
    registry.register(definition);
    assert.equal(definition.enabled, false);
    for (const cap of definition.capabilities)
      if (cap.sideEffect !== 'read') {
        assert.equal(cap.execution, 'approval-gated');
        assert.equal(cap.approval, 'owner');
      }
  }
  assert.equal(
    productivityDefinitions()
      .find((d) => d.id === 'gmail')!
      .capabilities.some((c) => c.id.includes('send')),
    false,
  );
});
test('Notion bounds conversion, Slack rejects mentions, Gmail rejects header injection and provider sends', async () => {
  assert.deepEqual(
    notionBlocks('# Heading\n- Action').map((v) => v.type),
    ['heading_1', 'bulleted_list_item'],
  );
  assert.throws(() => notionBlocks('a'.repeat(2001)));
  assert.throws(() => notionBlocks('x\n'.repeat(100)));
  for (const value of ['<!channel>', '<@U123>', '@everyone please', '<https://evil.test|click>'])
    assert.throws(() => slackText(value));
  assert.throws(() => emailAddresses(['person@example.test\r\nBcc: victim@example.test']));
  await assert.rejects(
    draftMime(
      {
        ...base(),
        title: 'Subject\r\nBcc: victim@example.test',
        to: ['recipient@example.test'],
        cc: [],
        bcc: [],
        createdAt: '2026-12-24T00:00:00Z',
      },
      'synthetic@example.test',
    ),
  );
  let calls = 0;
  const transport: ProviderTransport = {
    mode: 'mock',
    fetch: async () => {
      calls++;
      return Response.json({ id: 'bad' });
    },
  };
  for (const path of [
    '/gmail/v1/users/me/messages/send',
    '/gmail/v1/users/me/drafts/send',
    '/gmail/v1/users/me/messages',
    '/gmail/v1/users/me/drafts',
  ])
    await assert.rejects(
      providerJson(
        transport,
        `https://gmail.googleapis.com${path}`,
        { method: path.endsWith('/drafts') ? 'GET' : 'POST' },
        true,
      ),
    );
  assert.equal(calls, 0);
});
test('Jira metadata, Slack membership and Drive type/revision restrictions fail closed', async () => {
  const baseTransport = mockProductivityTransport({
    mode: 'mock',
    fetch: async () => new Response('{}', { status: 404 }),
  });
  const changed: ProviderTransport = {
    mode: 'mock',
    fetch: async (url, init) => {
      const response = await baseTransport.fetch(url, init),
        value = await response.json();
      if (url.includes('/issuetypes/10')) {
        const r = record(value);
        return Response.json({
          ...r,
          fields: [
            ...(r.fields as unknown[]),
            {
              fieldId: 'customfield_100',
              name: 'Required custom field',
              required: true,
              schema: { type: 'string' },
            },
          ],
        });
      }
      if (url.includes('conversations.info'))
        return Response.json({
          ok: true,
          channel: {
            id: 'C01',
            name: 'Secret',
            is_private: true,
            is_member: true,
            is_archived: false,
          },
        });
      if (url.includes('/drive/v3/files/synthetic-file'))
        return Response.json({
          id: 'synthetic-file',
          name: 'shortcut',
          mimeType: 'application/vnd.google-apps.shortcut',
          version: '1',
          modifiedTime: 'now',
          capabilities: { canDownload: true },
          shortcutDetails: { targetId: 'forbidden' },
        });
      return Response.json(value);
    },
  };
  const adapters = productivityAdapters(changed, (id) => `https://app.test/${id}`);
  const secret: ProductivitySecret = {
    accessToken: 'synthetic',
    scopes: [],
    expiresAt: '9999-01-01T00:00:00Z',
    accountId: 'T01',
    accountName: 'Synthetic',
  };
  await assert.rejects(
    (adapters.jira as JiraAdapter).validateFields(
      secret,
      {
        ...base(),
        destinationId: '22222222-2222-4222-8222-222222222222:100',
        issueTypeId: '10',
        labels: [],
        priority: null,
      },
      signal(),
    ),
  );
  await assert.rejects(adapters.slack.target(secret, 'C01', signal()));
  await assert.rejects(adapters['google-drive'].target(secret, 'synthetic-file', signal()));
});
