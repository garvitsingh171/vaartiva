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
  'browser: integration lifecycle settings preserve private history, audit roles and external approval boundaries',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-lifecycle-'));
    let browser, server;
    const sockets = new Set();
    let approved = false;
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      const connections = [
        {
          id: 'meet',
          connectorId: 'google-meet',
          providerAccount: 'Synthetic Meet owner',
          status: 'CONNECTED',
          simulation: true,
        },
        {
          id: 'calendar',
          connectorId: 'google-calendar',
          providerAccount: 'Synthetic Calendar owner',
          status: 'CONNECTED',
          simulation: true,
        },
      ];
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{IntegrationActivity}from '${resolve('src/components/integration-activity.tsx')}';import{ExternalMeetingImport}from '${resolve('src/components/external-meeting-import.tsx')}';const c=${JSON.stringify(connections)};createRoot(document.getElementById('root')).render(<main><h1>Workspace</h1><h2>Settings</h2><IntegrationActivity workspaceId="workspace" connections={c}/><ExternalMeetingImport workspaceId="workspace" connections={c}/></main>);`,
      );
      await writeFile(
        builder,
        `const r=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!r.success)throw Error(r.logs.join(' '));await Bun.write(${JSON.stringify(out)},r.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], { encoding: 'utf8', timeout: 20000 });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      const payload = {
        spaceId: 'spaces/synthetic-space',
        occurrenceId: 'conferenceRecords/synthetic-occurrence',
        artifactId: 'conferenceRecords/synthetic-occurrence/transcripts/synthetic-transcript',
        body: 'Synthetic authorized evidence',
        scopeId: 'private',
        policyReference: 'synthetic-external-import-v1',
      };
      const proposal = () => ({
        id: 'proposal',
        digest: 'sha256:v1:' + 'a'.repeat(64),
        status: approved ? 'APPROVED' : 'PENDING',
        executed: false,
        envelope: {
          id: 'proposal',
          connectorId: 'google-meet',
          connectorVersion: '1.0.0',
          capabilityId: 'artifacts.import',
          providerAccount: 'Synthetic Meet',
          agentId: 'human',
          agentVersion: '1.0.0',
          purpose: 'knowledge_import',
          sideEffect: 'create',
          risk: 'consequential',
          requiredScopes: [],
          expiresAt: '2099-01-01T00:00:00Z',
          payload,
        },
      });
      server = createServer(async (req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><title>Settings fixtures</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px sans-serif;margin:8px}section{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}section>*{min-width:0;max-width:100%;overflow-wrap:anywhere}label{display:grid;min-width:0}select{width:100%;min-width:0}input,select,button{max-width:100%;box-sizing:border-box}p,pre{overflow-wrap:anywhere}pre{white-space:pre-wrap;word-break:break-all}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'application/javascript' }).end(bundle);
        let raw = '';
        for await (const part of req) raw += part;
        const u = new URL(req.url, 'http://fixture'),
          path = u.pathname;
        let data;
        if (path.endsWith('/health'))
          data = {
            connections: [
              {
                connectionId: 'calendar',
                availability: 'ACTIVE',
                realExecution: 'DISABLED',
                synchronization: 'SUPPORTED',
                scopes: [
                  {
                    id: 'sync',
                    simulation: true,
                    resourceType: 'events',
                    resourceId: 'selected-calendar',
                    status: 'INVALIDATED',
                    lastSuccessAt: null,
                    recordCount: 1,
                    pendingEvents: 0,
                    canSynchronize: true,
                  },
                ],
              },
            ],
          };
        else if (path.endsWith('/external-capabilities'))
          data = {
            adapters: [
              {
                adapterId: 'google-meet',
                discovery: 'ENABLED',
                artifactImport: 'SYNTHETIC_ONLY',
                liveMedia: 'UNSUPPORTED',
              },
            ],
            zoomGate: { status: 'DISABLED', missing: ['CONSENT_POLICY_REQUIRED'] },
          };
        else if (path.endsWith('/integration-activity/history'))
          data = {
            items: [
              {
                proposalId: u.searchParams.has('cursor') ? 'older' : 'history',
                title: 'Synthetic reviewed action',
                connectorId: 'google-meet',
                origin: 'Human owner',
                approvalStatus: 'APPROVED',
                executionStatus: 'RECONCILIATION_REQUIRED',
                createdAt: '2026-12-24T00:00:00Z',
              },
            ],
            nextCursor: u.searchParams.has('cursor') ? null : 'next',
          };
        else if (path.endsWith('/history/history'))
          data = {
            item: { proposalId: 'history', title: 'Synthetic reviewed action', completedAt: null },
            envelope: null,
            digest: null,
          };
        else if (path.endsWith('/audit')) {
          if (u.searchParams.get('security') === 'true')
            return res.writeHead(403, { 'content-type': 'application/json' }).end(
              JSON.stringify({
                error: {
                  code: 'FORBIDDEN',
                  message: 'Security audit access requires an owner or administrator role.',
                },
              }),
            );
          data = { items: [], nextCursor: null };
        } else if (path.endsWith('/knowledge/scopes'))
          data = {
            scopes: [{ id: 'private', visibility: 'PRIVATE', permissions: { canWrite: true } }],
          };
        else if (path.endsWith('/external-meetings/meet'))
          data = u.searchParams.has('occurrenceId')
            ? {
                items: [
                  {
                    id: payload.artifactId,
                    kind: 'transcript',
                    state: 'AVAILABLE',
                    importEligibility: 'SYNTHETIC_ONLY',
                  },
                ],
                nextPage: null,
              }
            : {
                items: [
                  {
                    spaceId: payload.spaceId,
                    occurrenceId: payload.occurrenceId,
                    title: 'Synthetic completed occurrence',
                    endTime: '2026-12-23T10:30:00Z',
                  },
                ],
                nextPage: null,
              };
        else if (path.endsWith('/external-imports')) {
          assert.equal(JSON.parse(raw).scopeId, 'private');
          data = proposal();
        } else if (path.endsWith('/action-proposals/proposal/decision')) {
          assert.equal(JSON.parse(raw).digest, proposal().digest);
          approved = true;
          data = proposal();
        } else if (path.endsWith('/action-proposals')) data = { proposals: [proposal()] };
        else if (path.endsWith('/action-executions')) data = { executions: [] };
        else if (path.endsWith('/sync-scopes/sync/request')) {
          assert.equal(JSON.parse(raw).resynchronize, true);
          data = { queued: true };
        } else
          return res
            .writeHead(404, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: 'Fixture route unavailable' } }));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page
        .getByRole('button', { name: 'Authorize bounded resynchronization', exact: true })
        .click();
      await page.getByRole('button', { name: 'Action history', exact: true }).click();
      await page.getByLabel('History connector').selectOption('google-meet');
      await page.getByLabel(/^Execution status/).selectOption('RECONCILIATION_REQUIRED');
      await page.getByRole('button', { name: 'View action details', exact: true }).click();
      await page
        .getByText(
          'Current source authorization is unavailable; content and result references are redacted.',
        )
        .waitFor();
      await page.getByRole('button', { name: 'Load more actions', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('li strong').length === 2);
      await page.getByRole('button', { name: 'Audit activity', exact: true }).click();
      await page.getByLabel('Privileged security details (owner/admin)').check();
      await page.getByRole('alert').filter({ hasText: 'Security audit access' }).waitFor();
      await page.getByLabel(/^Google Meet connection/).selectOption('meet');
      await page.getByLabel('Explicit Meet space resource').fill(payload.spaceId);
      await page.getByRole('button', { name: 'Discover completed meetings', exact: true }).click();
      await page.getByLabel(/^External meeting occurrence/).selectOption(payload.occurrenceId);
      await page
        .getByRole('button', { name: 'Discover selected meeting artifacts', exact: true })
        .click();
      await page
        .getByLabel(/^External artifact/)
        .first()
        .selectOption(payload.artifactId);
      await page.getByLabel('External artifact private scope').selectOption('private');
      await page
        .getByRole('button', { name: 'Review synthetic artifact import', exact: true })
        .click();
      await page.getByRole('button', { name: /Approve exact proposal/ }).click();
      await page.waitForFunction(() => document.body.textContent.includes('APPROVED'));
      assert.equal(approved, true);
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
        JSON.stringify(
          await page.evaluate(() =>
            [...document.querySelectorAll('body *')]
              .filter((e) => e.getBoundingClientRect().right > innerWidth)
              .map((e) => ({
                tag: e.tagName,
                cl: e.className,
                width: e.getBoundingClientRect().width,
              }))
              .slice(0, 12),
          ),
        ),
      );
      await page.getByRole('button', { name: 'Action history', exact: true }).focus();
      await page.keyboard.press('Tab');
      assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    } finally {
      await browser?.close();
      for (const s of sockets) s.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
