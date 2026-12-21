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
  'browser: structured reminders, private dismissal, revocation, navigation and accessibility',
  { timeout: 45000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-facilitator-'));
    const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const scope = { workspaceId: id(1), meetingId: id(2), occurrenceId: null, recipientId: id(3) };
    const suggestion = {
      ...scope,
      id: id(4),
      type: 'facilitator.suggestion.v1',
      schemaVersion: 1,
      audience: 'private',
      category: 'unresolved_decision',
      priority: 2,
      title: 'Synthetic budget proposal',
      recommendation: 'Review this proposal. It is not confirmed.',
      source: { kind: 'decision', id: id(4), revision: 1 },
      detectedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      provenance: 'structured_rule',
      status: 'available',
      actions: ['acknowledge', 'dismiss'],
    };
    let snapshot = {
      ...scope,
      enabled: true,
      suggestions: [suggestion],
      proactiveSpeech: false,
      keywordActivation: false,
    };
    let dismissed = false;
    let denied = false,
      server,
      browser;
    const sockets = new Set(),
      streams = new Set();
    try {
      const entry = join(temp, 'entry.tsx'),
        out = join(temp, 'bundle.js'),
        builder = join(temp, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{MeetingSuggestions}from '${resolve('src/components/meeting-suggestions.tsx')}';const root=createRoot(document.getElementById('root'));window.mount=(id)=>root.render(<main><h1>Meeting</h1><h2>Assistant</h2><MeetingSuggestions key={id} meetingId={id}/></main>);window.mount('${scope.meetingId}');`,
      );
      await writeFile(
        builder,
        `const r=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'test-resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!r.success)throw Error(r.logs.join(' '));await Bun.write(${JSON.stringify(out)},r.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 20000,
      });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      server = createServer((req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Meeting reminders</title><style>body{font:16px system-ui;color:#111;background:#fff;margin:12px}section{overflow-wrap:anywhere}button{min-height:44px;white-space:normal}h4{font-size:1rem}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'application/javascript' }).end(bundle);
        if (req.url.includes('/agenda/events')) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: agenda.reconcile\ndata: {}\n\n');
          streams.add(res);
          res.on('close', () => streams.delete(res));
          return;
        }
        if (req.url.includes('/facilitator')) {
          if (req.method === 'POST') {
            dismissed = true;
            return res
              .writeHead(200, { 'content-type': 'application/json' })
              .end(JSON.stringify({ id: suggestion.id, status: 'DISMISSED' }));
          }
          const peer = req.headers.cookie?.includes('peer=1');
          const current = {
            ...snapshot,
            recipientId: peer ? id(8) : snapshot.recipientId,
            suggestions:
              dismissed && !peer
                ? []
                : snapshot.suggestions.map((s) => ({
                    ...s,
                    recipientId: peer ? id(8) : s.recipientId,
                  })),
          };
          if (denied)
            return res
              .writeHead(403, { 'content-type': 'application/json' })
              .end(JSON.stringify({ error: { message: 'Access revoked.' } }));
          return res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify(current));
        }
        res.writeHead(404).end();
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const peerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage(),
        peer = await peerContext.newPage();
      const url = `http://127.0.0.1:${server.address().port}`;
      await peerContext.addCookies([{ name: 'peer', value: '1', url }]);
      await Promise.all([page.goto(url), peer.goto(url)]);
      await page.getByText(suggestion.title, { exact: true }).waitFor();
      await peer.getByText(suggestion.title, { exact: true }).waitFor();
      await page.getByRole('button', { name: `Dismiss ${suggestion.title.toLowerCase()}` }).click();
      await page.getByText('No current reminders.').waitFor();
      assert.equal(
        await peer.getByText(suggestion.title, { exact: true }).count(),
        1,
        'dismissal is not shared',
      );
      const axe = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(axe.violations, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      denied = true;
      for (const stream of streams) stream.write('data: {}\n\n');
      await peer.getByRole('alert').waitFor({ timeout: 10000 });
      assert.equal(await peer.getByText(suggestion.title, { exact: true }).count(), 0);
      denied = false;
      dismissed = false;
      snapshot = { ...snapshot, enabled: false, suggestions: [] };
      await page.reload();
      await page.getByText('Reminders are disabled or this meeting scope is inactive.').waitFor();
      snapshot = {
        ...snapshot,
        enabled: true,
        suggestions: [{ ...suggestion, title: '<img src=x onerror=alert(1)>' }],
      };
      for (const stream of streams) stream.write('data: {}\n\n');
      await page
        .getByText('<img src=x onerror=alert(1)>', { exact: true })
        .waitFor({ timeout: 10000 });
      assert.equal(await page.locator('section img').count(), 0);
      await page.evaluate((next) => window.mount(next), id(9));
      await page.getByRole('alert').waitFor({ timeout: 10000 });
      assert.equal(
        await page.getByText('<img src=x onerror=alert(1)>', { exact: true }).count(),
        0,
        'wrong-meeting snapshot must fail closed',
      );
      await context.close();
      await peerContext.close();
    } finally {
      await browser?.close();
      for (const s of sockets) s.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
