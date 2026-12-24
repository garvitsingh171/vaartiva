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
  'browser: approved task, GitHub and Calendar actions show truthful queued, uncertain and reconciled outcomes',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-actions-browser-'));
    let browser,
      server,
      proposals = [],
      executions = [],
      creates = 0,
      reconciles = 0;
    const sockets = new Set();
    const ids = ['vaartiva-tasks', 'github', 'google-calendar'];
    const connections = ids.map((connectorId) => ({
      id: connectorId,
      connectorId,
      connectorVersion: '1.0.0',
      providerAccount: connectorId,
      status: 'CONNECTED',
      scopes: [],
      simulation: connectorId !== 'vaartiva-tasks',
    }));
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{AgentActionProposal}from '${resolve('src/components/agent-action-proposal.tsx')}';const root=createRoot(document.getElementById('root'));let key=0;window.show=()=>root.render(<main><h1>Actions</h1><AgentActionProposal key={key++} workspaceId="workspace" executionId="source" candidateIndex={0}/></main>);window.show();`,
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
              '<!doctype html><html lang="en"><head><title>Actions</title><meta name="viewport" content="width=device-width"><style>body{font:16px system-ui;color:#111;background:white;margin:12px}button,input,select{min-height:44px;max-width:100%;margin:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{max-width:60rem}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
        const json = (v, status = 200) =>
          res
            .writeHead(status, {
              'content-type': 'application/json',
              'cache-control': 'private,no-store',
            })
            .end(JSON.stringify(v));
        let body = {};
        if (req.method === 'POST') {
          const chunks = [];
          for await (const part of req) chunks.push(part);
          body = JSON.parse(Buffer.concat(chunks).toString());
        }
        const path = req.url.replace('/api/business/workspaces/workspace', '');
        if (path === '/integrations')
          return json({ connectors: ids.map((id) => ({ id, enabled: true })), connections });
        if (path === '/tasks')
          return json({ members: [{ id: 'member', name: 'Synthetic teammate' }] });
        if (path === '/action-proposals') return json({ proposals });
        if (path === '/action-executions') return json({ executions });
        if (path === '/integrations/github/resources')
          return json({
            items: [{ id: 101, fullName: 'synthetic-org/synthetic-repository' }],
            nextPage: null,
          });
        if (path === '/integrations/google-calendar/resources')
          return json({
            items: [{ id: 'synthetic-calendar', name: 'Synthetic calendar' }],
            nextPage: null,
          });
        if (path === '/action-proposals/from-candidate') {
          assert.equal(body.executionId, 'source');
          assert.equal(body.candidateIndex, 0);
          assert.equal('payload' in body, false);
          const p = {
            id: 'proposal-' + proposals.length,
            digest: 'sha256:v1:' + 'a'.repeat(64),
            status: 'PENDING',
            executed: false,
            envelope: {
              connectorId: body.connectionId,
              connectorVersion: '1.0.0',
              capabilityId: body.capabilityId,
              capabilityVersion: '1.0.0',
              providerAccount: body.connectionId,
              agentId: 'decision-analyst',
              agentVersion: '1.0.0',
              purpose: 'decision_analysis',
              sideEffect: 'create',
              risk: 'consequential',
              expiresAt: '2027-04-01T00:10:00Z',
              payload: {
                title: 'Exact synthetic action',
                description: '<script>untrusted</script>',
                ...body.parameters,
              },
            },
          };
          proposals.push(p);
          return json(p, 201);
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
              result: null,
              simulation: p.envelope.connectorId !== 'vaartiva-tasks',
              reconciliationRequired: false,
            });
          return json(p);
        }
        const operation = /^\/action-executions\/([^/]+)\/(process|cancel|reconcile)$/.exec(path);
        if (operation) {
          assert.deepEqual(body, {});
          const row = executions.find((e) => e.id === operation[1]);
          row.attempts++;
          if (operation[2] === 'process') {
            creates++;
            row.status = row.simulation ? 'RECONCILIATION_REQUIRED' : 'SUCCEEDED';
            row.reconciliationRequired = row.simulation;
          }
          if (operation[2] === 'reconcile') {
            reconciles++;
            row.status = 'SUCCEEDED';
            row.reconciliationRequired = false;
          }
          if (operation[2] === 'cancel') row.status = 'CANCELLED';
          if (row.status === 'SUCCEEDED')
            row.result = {
              resourceId: 'verified-resource',
              url: null,
              summary: row.simulation
                ? 'Simulated provider result reconciled.'
                : 'Internal task created.',
              simulation: row.simulation,
            };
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
      for (const connector of ids) {
        if (connector !== 'vaartiva-tasks') await page.evaluate(() => window.show());
        await page.getByLabel('Private connection').selectOption(connector);
        if (connector === 'vaartiva-tasks')
          await page
            .getByLabel('Assignee (optional)')
            .selectOption({ label: 'Synthetic teammate' });
        if (connector === 'github')
          await page.getByLabel('Explicit destination').selectOption('101');
        if (connector === 'google-calendar') {
          await page.getByLabel('Explicit destination').selectOption('synthetic-calendar');
          await page
            .getByLabel('Start timestamp with UTC offset')
            .fill('2027-04-06T09:00:00+05:30');
          await page.getByLabel('End timestamp with UTC offset').fill('2027-04-06T10:00:00+05:30');
          await page.getByLabel('IANA timezone').fill('Asia/Kolkata');
          await page.getByLabel('Attendee emails').fill('synthetic@example.test');
          await page.getByLabel('Invitation notification choice').selectOption('none');
        }
        await page.getByRole('button', { name: 'Review exact action proposal' }).click();
        await page.getByText('Exact synthetic action', { exact: false }).waitFor();
        assert.equal(await page.locator('script').count(), 1);
        if (connector === 'google-calendar') {
          assert.ok((await page.locator('pre').textContent()).includes('"sendUpdates": "none"'));
          assert.ok((await page.locator('pre').textContent()).includes('Asia/Kolkata'));
        }
        await page.getByRole('button', { name: 'Approve exact proposal' }).click();
        await page.getByText('Status: QUEUED.', { exact: false }).waitFor();
        assert.equal(await page.getByText('Verified resource:', { exact: false }).count(), 0);
        await page.getByRole('button', { name: 'Run approved action' }).click();
        if (connector !== 'vaartiva-tasks') {
          await page.getByText('The request may have succeeded.', { exact: false }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'Run approved action' }).count(), 0);
          await page.getByRole('button', { name: 'Check provider outcome' }).click();
          await page.getByText('Simulated provider result reconciled.', { exact: true }).waitFor();
        }
        await page.getByText('Verified resource: verified-resource', { exact: true }).waitFor();
        assert.deepEqual(
          (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id),
          [],
        );
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        );
      }
      assert.equal(creates, 3);
      assert.equal(reconciles, 2);
      await page.evaluate(() => window.show());
      await page.getByRole('button', { name: 'Review exact action proposal' }).click();
      await page.getByRole('button', { name: 'Approve exact proposal' }).click();
      await page.getByRole('button', { name: 'Cancel execution' }).click();
      await page.getByText('Status: CANCELLED.', { exact: false }).waitFor();
      assert.equal(creates, 3);
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
