import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
test(
  'browser: five productivity workflows preserve exact review, draft-only messaging, private import and uncertain outcomes',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-productivity-browser-'));
    let browser,
      server,
      proposals = [],
      executions = [],
      posts = 0;
    const sockets = new Set();
    const ids = ['notion', 'google-drive', 'slack', 'jira', 'gmail'];
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      const connections = ids.map((id) => ({
        id,
        connectorId: id,
        connectorVersion: '1.0.0',
        providerAccount: `Synthetic ${id}`,
        status: 'CONNECTED',
        scopes: [],
        simulation: true,
      }));
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{ProductivityActions}from '${resolve('src/components/productivity-actions.tsx')}';const root=createRoot(document.getElementById('root'));const connections=${JSON.stringify(connections)};let key=0;window.show=()=>root.render(<main><h1>Workspace</h1><h2>Productivity settings</h2><ProductivityActions key={key++} workspaceId="workspace" connections={connections}/></main>);window.show();`,
      );
      await writeFile(
        builder,
        `const r=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!r.success)throw Error(r.logs.join(' '));await Bun.write(${JSON.stringify(out)},r.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], { encoding: 'utf8', timeout: 20000 });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      server = createServer(async (req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><title>Productivity</title><meta name="viewport" content="width=device-width"><style>body{font:16px system-ui;color:#111;background:white;margin:12px}input,select,button{min-height:44px;max-width:100%;margin:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{max-width:60rem}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
        const json = (value, status = 200) =>
          res
            .writeHead(status, {
              'content-type': 'application/json',
              'cache-control': 'private,no-store',
            })
            .end(JSON.stringify(value));
        let body = {};
        if (req.method === 'POST') {
          const chunks = [];
          for await (const part of req) chunks.push(part);
          body = JSON.parse(Buffer.concat(chunks).toString());
        }
        const url = new URL(req.url, 'http://app.test'),
          path = url.pathname.replace('/api/business/workspaces/workspace', '');
        if (path === '/integrations/source-options') {
          const kind = url.searchParams.get('kind');
          return json({
            items: [
              {
                source: { kind, id: `source-${kind}`, revision: '1' },
                title: `Synthetic ${kind} source`,
                preview: 'Exact reviewed <script>untrusted</script> source body',
              },
            ],
            limit: 20,
          });
        }
        if (path === '/knowledge/scopes')
          return json({
            scopes: [
              { id: 'private-scope', visibility: 'PRIVATE', permissions: { canWrite: true } },
            ],
          });
        if (path === '/knowledge/documents/imported-document')
          return json({ versions: [{ status: 'READY', scanStatus: 'CLEAN' }] });
        if (path === '/action-executions') return json({ executions });
        const resources = /^\/integrations\/([^/]+)\/resources$/.exec(path);
        if (resources) {
          const id = resources[1];
          const items =
            id === 'notion'
              ? [{ id: 'parent', name: 'Synthetic notes parent' }]
              : id === 'google-drive'
                ? [
                    {
                      id: 'file',
                      name: 'synthetic.txt',
                      mimeType: 'text/plain',
                      revision: '1',
                      sizeBytes: 32,
                    },
                  ]
                : id === 'slack'
                  ? [{ id: 'channel', name: 'Synthetic channel' }]
                  : id === 'gmail'
                    ? [{ id: 'mail-account', name: 'synthetic@example.test' }]
                    : url.searchParams.has('issueTypeId')
                      ? [{ id: 'summary', name: 'Summary', required: true }]
                      : url.searchParams.has('projectId')
                        ? [{ id: 'type', name: 'Task' }]
                        : url.searchParams.has('siteId')
                          ? [{ id: 'project', name: 'Synthetic project' }]
                          : [{ id: 'site', name: 'Synthetic Jira site' }];
          return json({ items, nextPage: null });
        }
        const propose = /^\/integrations\/([^/]+)\/source-proposal$/.exec(path);
        if (propose) {
          assert.equal('payload' in body, false);
          const connectorId = propose[1];
          if (connectorId === 'gmail') {
            assert.deepEqual(body.parameters.to, ['recipient@example.test']);
            assert.deepEqual(body.parameters.bcc, ['blind@example.test']);
          }
          const proposal = {
            id: `proposal-${proposals.length}`,
            status: 'PENDING',
            digest: 'sha256:v1:' + 'a'.repeat(64),
            executed: false,
            envelope: {
              connectorId,
              connectorVersion: '1.0.0',
              capabilityId: body.capabilityId,
              capabilityVersion: '1.0.0',
              agentId: 'human',
              agentVersion: '1.0.0',
              purpose: connectorId === 'google-drive' ? 'knowledge_import' : 'external_publication',
              providerAccount: `Synthetic ${connectorId}`,
              sideEffect: 'create',
              risk: 'consequential',
              expiresAt: '2027-04-01T00:10:00Z',
              source: body.source,
              payload:
                connectorId === 'google-drive'
                  ? {
                      fileId: 'file',
                      name: 'synthetic.txt',
                      scopeId: body.source.scopeId,
                      revision: '1',
                    }
                  : {
                      title: 'Exact reviewed title',
                      body: 'Exact reviewed <script>untrusted</script> source body',
                      ...body.parameters,
                      ...(connectorId === 'gmail' ? { sender: 'synthetic@example.test' } : {}),
                    },
            },
          };
          proposals.push(proposal);
          return json(proposal, 201);
        }
        const decision = /^\/action-proposals\/([^/]+)\/decision$/.exec(path);
        if (decision) {
          const p = proposals.find((p) => p.id === decision[1]);
          assert.equal(body.digest, p.digest);
          p.status = body.decision;
          if (p.status === 'APPROVED')
            executions.push({
              id: p.id,
              proposalId: p.id,
              status: 'QUEUED',
              attempts: 0,
              simulation: true,
              reconciliationRequired: false,
              result: null,
            });
          return json(p);
        }
        const command = /^\/action-executions\/([^/]+)\/(process|reconcile|cancel)$/.exec(path);
        if (command) {
          assert.deepEqual(body, {});
          const row = executions.find((e) => e.id === command[1]),
            proposal = proposals.find((p) => p.id === row.id);
          row.attempts++;
          if (command[2] === 'process') {
            posts++;
            row.status =
              proposal.envelope.connectorId === 'slack' ? 'RECONCILIATION_REQUIRED' : 'SUCCEEDED';
            row.reconciliationRequired = row.status === 'RECONCILIATION_REQUIRED';
            if (row.status === 'SUCCEEDED')
              row.result = {
                resourceId:
                  proposal.envelope.connectorId === 'google-drive'
                    ? 'imported-document'
                    : 'provider-resource',
                url: null,
                summary:
                  proposal.envelope.connectorId === 'gmail'
                    ? 'Simulated Gmail draft created. No email was sent.'
                    : 'Simulated provider result confirmed.',
                simulation: true,
              };
          }
          return json({ outcome: row.status.toLowerCase(), executions });
        }
        return json({ error: { message: 'Unknown fixture route' } }, 404);
      });
      server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } }),
        page = await context.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      for (const id of ids) {
        if (id !== 'notion') await page.evaluate(() => window.show());
        await page.getByLabel('Productivity connection').selectOption(id);
        if (id === 'google-drive') {
          await page.getByLabel('Drive document', { exact: false }).selectOption('file');
          await page
            .getByLabel('Private import scope', { exact: false })
            .selectOption('private-scope');
        } else {
          if (id === 'slack')
            await page.getByLabel('Source kind', { exact: false }).selectOption('task');
          const kind = id === 'jira' || id === 'slack' ? 'task' : 'notes';
          await page
            .getByLabel('Authorized source', { exact: false })
            .selectOption(`source-${kind}`);
          if (id === 'jira') {
            await page.getByLabel('Jira site', { exact: false }).selectOption('site');
            await page.getByLabel('Jira project', { exact: false }).selectOption('project');
            await page.getByLabel('Jira issue type', { exact: false }).selectOption('type');
          } else
            await page
              .getByLabel('Publication destination', { exact: false })
              .selectOption(
                id === 'notion' ? 'parent' : id === 'slack' ? 'channel' : 'mail-account',
              );
          if (id === 'gmail') {
            await page.getByLabel('To recipients', { exact: false }).fill('recipient@example.test');
            await page.getByLabel('BCC recipients', { exact: false }).fill('blind@example.test');
            await page.getByText('Approval creates a Gmail draft.', { exact: false }).waitFor();
          }
        }
        await page.getByRole('button', { name: 'Review exact productivity proposal' }).click();
        await page.getByRole('button', { name: 'Approve exact proposal' }).waitFor();
        assert.equal(await page.locator('script').count(), 1);
        if (id === 'gmail') {
          const preview = await page.locator('article pre').textContent();
          assert.ok(preview.includes('blind@example.test'));
          assert.ok(preview.includes('sender'));
        }
        await page.getByRole('button', { name: 'Approve exact proposal' }).click();
        await page.getByRole('button', { name: 'Run approved action' }).click();
        if (id === 'slack') {
          await page.getByText('The request may have succeeded.', { exact: false }).waitFor();
          await page.getByRole('button', { name: 'Check provider outcome' }).click();
          assert.equal(await page.getByRole('button', { name: 'Run approved action' }).count(), 0);
          assert.equal(await page.getByText('Verified resource:', { exact: false }).count(), 0);
        } else {
          await page.getByText('Verified resource:', { exact: false }).waitFor();
          if (id === 'gmail')
            await page.getByText('No email was sent.', { exact: false }).waitFor();
          if (id === 'google-drive')
            await page
              .getByText('Imported snapshot processed and scanned clean.', { exact: false })
              .waitFor();
        }
        assert.deepEqual(
          (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
          [],
        );
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
      }
      assert.equal(posts, 5);
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
