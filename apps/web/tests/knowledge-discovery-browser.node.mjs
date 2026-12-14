import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

test(
  'browser: notifications, escaped search/citations, processing choice and reviewed redaction',
  { timeout: 45000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-discovery-browser-'));
    let browser, server;
    const sockets = new Set();
    try {
      const entry = join(temp, 'entry.tsx');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{KnowledgeDiscovery}from '${resolve('src/components/knowledge-discovery.tsx')}';import{NotificationCenter}from '${resolve('src/components/notification-center.tsx')}';createRoot(document.getElementById('root')!).render(<main><h1>Workspace</h1><NotificationCenter/><KnowledgeDiscovery workspaceId="workspace"/></main>);`,
      );
      const builder = join(temp, 'build.mjs'),
        bundlePath = join(temp, 'bundle.js');
      await writeFile(
        builder,
        `
        const result = await Bun.build({
          entrypoints: [${JSON.stringify(entry)}], target: 'browser',
          plugins: [{name:'test-link', setup(builder) {
            builder.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/}, args => ({path:Bun.resolveSync(args.path,process.cwd())}));
            builder.onResolve({filter:/^next\\/link$/}, () => ({path:'next-link',namespace:'test-link'}));
            builder.onLoad({filter:/.*/,namespace:'test-link'}, () => ({
              contents:${JSON.stringify(`import React from '${resolve('node_modules/react')}';export default function Link(props){return React.createElement('a',props)}`)},loader:'js'
            }));
          }}]
        });
        if (!result.success) throw Error(result.logs.join('\\n'));
        await Bun.write(${JSON.stringify(bundlePath)},result.outputs[0]);
      `,
      );
      const built = spawnSync('bun', [builder], {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 20000,
      });
      if (built.status !== 0) throw Error(built.stdout + built.stderr);
      const bundle = await readFile(bundlePath, 'utf8');
      const documentId = 'doc',
        versionId = 'version',
        runId = 'run',
        scope = 'destination';
      const hit = {
        documentId,
        versionId,
        scopeId: 'private',
        visibility: 'PRIVATE',
        title: '<script>unsafe title</script>',
        snippet: 'Budget costs',
        canPublish: true,
        citation: { versionId, runId, block: 0, start: 0, end: 25 },
      };
      let unread = 1,
        status = 'DRAFT',
        draft,
        consent = null;
      const requests = [];
      server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://test');
        if (url.pathname === '/') {
          res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><title>Discovery test</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
          return;
        }
        if (url.pathname === '/bundle.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(bundle);
          return;
        }
        if (url.pathname.endsWith('/notifications/events')) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('event: agenda.reconcile\ndata: {}\n\n');
          return;
        }
        const parts = [];
        for await (const part of req) parts.push(part);
        const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null;
        requests.push({ path: url.pathname, body });
        let value;
        if (url.pathname.endsWith('/notifications/read')) {
          unread = 0;
          value = { updated: 1 };
        } else if (url.pathname.endsWith('/notifications'))
          value = {
            notifications: [
              {
                id: 'n',
                readAt: unread ? null : new Date().toISOString(),
                activity: {
                  id: 'activity',
                  eventType: 'task.assigned',
                  workspaceId: 'workspace',
                  meetingId: null,
                  createdAt: new Date().toISOString(),
                },
              },
            ],
            unreadCount: unread,
            nextCursor: null,
          };
        else if (url.pathname.endsWith('/scopes'))
          value = {
            scopes: [{ id: scope, visibility: 'ORGANIZATION', meetingId: null }],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/search'))
          value = {
            results: [hit],
            nextOffset: null,
            semantic: { available: false, degradedReason: 'DISABLED' },
            pagination: 'BOUNDED_LIVE_RANKING',
          };
        else if (url.pathname.endsWith('/evidence/resolve'))
          value = { results: [{ available: true, text: '<script>citation text</script>' }] };
        else if (url.pathname.endsWith('/processing-policy'))
          value = {
            policy: {
              policyVersion: 'APPROVED-TEST',
              notice: 'Test processor notice with purpose and retention.',
              queryApproved: false,
            },
          };
        else if (url.pathname.endsWith('/query-processing')) {
          consent = body;
          value = { approved: body.approve, configuration: 'openai-small-1536-v1' };
        } else if (url.pathname.endsWith('/documents/doc'))
          value = {
            versions: [
              { id: 'older-version', number: 1, status: 'READY', publishedRunId: 'older-run' },
            ],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/content'))
          value = {
            runId: url.pathname.includes('older-version') ? 'older-run' : runId,
            blocks: [{ index: 0, text: 'Budget SECRET marker', page: null, section: null }],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/documents/doc/publications')) {
          if (req.method === 'GET') value = { publications: [], nextOffset: null };
          else {
            draft = {
              id: 'publication',
              sourceDocumentId: documentId,
              sourceVersionId: body.versionId,
              sourceRunId: body.runId,
              destinationScopeId: scope,
              title: body.title,
              text: '[redacted]',
              redactions: body.redactions,
              fingerprint: 'a'.repeat(64),
              status,
              createdAt: new Date().toISOString(),
            };
            value = draft;
          }
        } else if (url.pathname.endsWith('/review')) {
          status = body.decision;
          value = { ...draft, status };
        } else if (url.pathname.endsWith('/publications/publication')) value = { ...draft, status };
        else {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
      });
      server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: 'Notifications, 1 unread' }).click();
      await page.getByRole('button', { name: 'Mark all as read' }).click();
      await page
        .getByRole('button', { name: 'Notifications, 0 unread' })
        .waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Notifications, 0 unread' }).click();
      await page.getByLabel('Search your accessible knowledge').fill('budget');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page
        .getByRole('heading', { name: '<script>unsafe title</script>' })
        .waitFor({ state: 'visible' });
      await page
        .getByRole('status')
        .filter({ hasText: 'Meaning search is unavailable' })
        .waitFor({ state: 'visible' });
      assert.equal(await page.locator('script').count(), 1);
      await page.getByRole('button', { name: 'View cited source' }).click();
      await page.getByRole('blockquote').waitFor({ state: 'visible' });
      assert.equal(
        await page.getByRole('blockquote').textContent(),
        '<script>citation text</script>',
      );
      await page.getByRole('button', { name: 'Search processing privacy choices' }).click();
      await page
        .getByText('Test processor notice with purpose and retention.')
        .waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'I allow this processing' }).click();
      await page.getByText('Your processing choice was recorded.').waitFor({ state: 'visible' });
      assert.deepEqual(consent, { approve: true, policyVersion: 'APPROVED-TEST' });
      await page.getByRole('button', { name: 'Close processing notice' }).click();
      await page.getByRole('button', { name: 'Publish a redacted copy' }).click();
      await page.getByRole('button', { name: 'Load source versions', exact: true }).click();
      await page.getByLabel('Exact source version', { exact: true }).selectOption('older-version');
      await page.getByLabel('Publication title').fill('Sanitized budget');
      await page.getByLabel('Destination', { exact: true }).selectOption(scope);
      await page.getByRole('button', { name: 'Load source for redaction' }).click();
      await page.getByRole('checkbox', { name: 'Remove this whole block' }).check();
      await page.getByRole('button', { name: 'Create sanitized preview' }).click();
      await page.getByText('[redacted]', { exact: true }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Request review' }).click();
      await page.getByRole('button', { name: 'Approve this preview' }).click();
      await page
        .getByText('Publication status: approved', { exact: true })
        .waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Withdraw publication' }).click();
      await page
        .getByText('Publication status: withdrawn', { exact: true })
        .waitFor({ state: 'visible' });
      assert.deepEqual(
        requests.find((r) => r.path.endsWith('/documents/doc/publications') && r.body)?.body
          .redactions,
        [{ block: 0, start: 0, end: 20 }],
      );
      assert.equal(
        requests.find((r) => r.path.endsWith('/documents/doc/publications') && r.body)?.body
          .versionId,
        'older-version',
      );
      const accessibility = await new AxeBuilder({ page })
        .disableRules(['color-contrast'])
        .analyze();
      assert.deepEqual(accessibility.violations, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((resolve) => server.close(resolve));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
