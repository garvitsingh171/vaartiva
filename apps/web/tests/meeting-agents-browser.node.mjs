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
  'browser: logical AI roster, host controls, private isolation and mobile accessibility',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-agent-roster-')),
      uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    let server,
      browser,
      agents = [],
      denied = false;
    const sockets = new Set();
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{MeetingAgentRosterPanel}from '${resolve('src/components/meeting-agent-roster.tsx')}';createRoot(document.getElementById('root')).render(<main><h1>Meeting participants</h1><h2>Session</h2><h3>Public participants</h3><MeetingAgentRosterPanel meetingId="${uuid(2)}"/></main>);`,
      );
      await writeFile(
        builder,
        `const result=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'test-resolve',setup(b){b.onResolve({filter:new RegExp('^react[/]jsx(-dev)?-runtime$')},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!result.success)throw Error(result.logs.join(' '));await Bun.write(${JSON.stringify(out)},result.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 20000,
      });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      server = createServer(async (req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AI roster</title><style>body{font:16px system-ui;color:#111;background:white;margin:12px}section{overflow-wrap:anywhere}button{min-height:44px;white-space:normal;max-width:100%}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'application/javascript' }).end(bundle);
        if (denied)
          return res
            .writeHead(403, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: 'Access revoked' } }));
        const parts = [];
        for await (const part of req) parts.push(part);
        const b = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
        let data;
        if (req.method === 'POST') {
          const name =
            b.definitionId === 'agenda-facilitator' ? 'Agenda facilitator' : 'Decision facilitator';
          const a = {
            id: uuid(agents.length + 10),
            definitionId: b.definitionId,
            definitionVersion: '1.0.0',
            visibility: 'PUBLIC',
            name,
            status: 'AVAILABLE',
            revision: 1,
            transport: 'shared_public_publisher',
          };
          agents.push(a);
          data = { id: a.id };
        } else if (req.method === 'PUT') {
          const a = agents.find((a) => req.url.endsWith(a.id));
          assert.equal(a.revision, b.expectedRevision);
          a.status = b.enabled ? 'AVAILABLE' : 'STOPPED';
          a.revision++;
          data = { id: a.id };
        } else
          data = {
            enabled: true,
            canManage: true,
            workspaceId: uuid(1),
            meetingId: uuid(2),
            occurrenceId: null,
            agents,
          };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } }),
        page = await context.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: 'Add Agenda facilitator', exact: true }).click();
      await page.getByRole('button', { name: 'Stop Agenda facilitator', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Add Decision facilitator', exact: true }).click();
      await page.getByRole('button', { name: 'Stop Decision facilitator', exact: true }).waitFor();
      assert.equal(agents.length, 2);
      assert.equal(await page.getByText('Knowledge specialist', { exact: false }).count(), 0);
      await page.getByRole('button', { name: 'Stop Agenda facilitator', exact: true }).click();
      await page.getByRole('button', { name: 'Enable Agenda facilitator', exact: true }).waitFor();
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      denied = true;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.getByRole('alert').waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Stop Decision facilitator', exact: true }).count(),
        0,
      );
    } finally {
      await browser?.close();
      for (const s of sockets) s.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
