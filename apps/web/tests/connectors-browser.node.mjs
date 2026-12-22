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
  'browser: synthetic OAuth, immutable action review, revocation, privacy and accessible responsive controls',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-connector-browser-'));
    let browser,
      server,
      connections = [],
      proposals = [],
      decisions = 0,
      revocations = 0,
      denied = false;
    const sockets = new Set();
    const definition = {
      id: 'synthetic-notes',
      version: '1.0.0',
      name: 'Synthetic notes (development only)',
      description: 'Deterministic fixture. No external account is connected.',
      enabled: true,
      simulation: true,
      capabilities: [{ id: 'notes.draft', version: '1.0.0', approval: 'owner' }],
    };
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{IntegrationManagement}from '${resolve('src/components/integration-management.tsx')}';import{AgentActionProposal}from '${resolve('src/components/agent-action-proposal.tsx')}';const root=createRoot(document.getElementById('root'));window.show=(mode)=>root.render(<main><h1>Workspace integrations</h1>{mode==='candidate'?<AgentActionProposal workspaceId="workspace" executionId="execution" candidateIndex={0}/>:<IntegrationManagement workspaceId="workspace"/>}</main>);window.show('settings');`,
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
              '<!doctype html><html lang="en"><head><title>Connectors</title><meta name="viewport" content="width=device-width"><style>body{font:16px system-ui;color:#111;background:white;margin:12px}button,select{min-height:44px;margin:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere}article{border:1px solid #777;padding:12px;margin-block:12px}section{max-width:60rem}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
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
        if (denied) return json({ error: { message: 'Access denied.' } }, 403);
        let body = {};
        if (req.method === 'POST') {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          body = JSON.parse(Buffer.concat(chunks).toString());
        }
        const path = req.url.replace('/api/business/workspaces/workspace', '');
        if (path === '/integrations') return json({ connectors: [definition], connections });
        if (path === '/integrations/authorize')
          return json({
            attemptId: 'attempt',
            state: 'synthetic-state',
            simulation: true,
            permissions: ['notes:read', 'notes:draft'],
          });
        if (path === '/integrations/grant') return json({ code: 'synthetic-code' });
        if (path === '/integrations/callback') {
          assert.equal(body.decision, 'allow');
          assert.equal(body.code, 'synthetic-code');
          connections = [
            {
              id: 'connection',
              connectorId: 'synthetic-notes',
              connectorVersion: '1.0.0',
              providerAccount: 'Synthetic local account',
              status: 'CONNECTED',
              scopes: ['notes:read', 'notes:draft'],
              authorizationRevision: 1,
              simulation: true,
            },
          ];
          return json({ connection: connections[0], denied: false });
        }
        if (path === '/action-proposals' && req.method === 'GET') return json({ proposals });
        if (path === '/action-proposals') {
          assert.equal(body.executionId, 'execution');
          assert.equal(body.candidateIndex, 0);
          assert.equal('payload' in body, false);
          proposals = [
            {
              id: 'proposal',
              digest: 'sha256:v1:' + '1'.repeat(64),
              status: 'PENDING',
              executed: false,
              envelope: {
                id: 'proposal',
                connectorId: 'synthetic-notes',
                connectorVersion: '1.0.0',
                capabilityId: 'notes.draft',
                capabilityVersion: '1.0.0',
                agentId: 'decision-analyst',
                agentVersion: '1.0.0',
                purpose: 'decision_analysis',
                providerAccount: 'Synthetic local account',
                payload: { title: 'Synthetic decision', body: 'Only this exact action' },
                expiresAt: new Date(Date.now() + 600000).toISOString(),
              },
            },
          ];
          return json(proposals[0], 201);
        }
        if (path === '/action-proposals/proposal/decision') {
          assert.equal(body.digest, proposals[0].digest);
          decisions++;
          proposals[0].status = body.decision;
          return json(proposals[0]);
        }
        if (path === '/integrations/connection/revoke') {
          revocations++;
          connections[0].status = 'REVOKED';
          return json({ revoked: true, providerRevocation: 'CONFIRMED', simulation: true });
        }
        return json({ error: { message: 'Unknown route' } }, 404);
      });
      server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: 'Connect synthetic fixture' }).click();
      await page.getByRole('button', { name: 'Allow synthetic connection' }).click();
      await page.getByRole('button', { name: 'Disconnect Synthetic local account' }).waitFor();
      await page.evaluate(() => window.show('candidate'));
      await page.getByRole('button', { name: 'Review proposed synthetic note' }).click();
      await page.getByText('Only this exact action', { exact: false }).waitFor();
      assert.equal(await page.locator('script').count(), 1);
      const axe = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(
        axe.violations.map((v) => v.id),
        [],
      );
      await page.getByRole('button', { name: 'Approve exact proposal' }).click();
      await page.getByText('Status: APPROVED. External action has not executed.').waitFor();
      assert.equal(decisions, 1);
      await page.evaluate(() => window.show('settings'));
      await page.getByRole('button', { name: 'Disconnect Synthetic local account' }).click();
      await page.getByText(/blocks future access/).waitFor();
      await page.getByRole('button', { name: 'Confirm disconnection' }).click();
      await page.getByText('Status: REVOKED').waitFor();
      assert.equal(revocations, 1);
      assert.equal(await page.getByRole('button', { name: 'Approve exact proposal' }).count(), 0);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      );
      denied = true;
      await page.getByRole('button', { name: 'Refresh status' }).click();
      await page.getByRole('alert').filter({ hasText: 'Access denied.' }).waitFor();
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
