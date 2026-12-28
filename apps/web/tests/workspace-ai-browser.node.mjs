import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { aiSettingsFixture } from './workspace-ai-fixture.mjs';

test(
  'browser: workspace AI owner workflow preserves confirmation, stale drafts, provider gates and read-only access',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-workspace-ai-browser-'));
    let browser, server;
    const sockets = new Set();
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs'),
        router = join(dir, 'router.js');
      await writeFile(
        router,
        'export function useRouter(){return {push:(url)=>{window.lastNavigation=url}}}',
      );
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{WorkspaceAiSettings}from '${resolve('src/components/workspace-ai-settings.tsx')}';const root=createRoot(document.getElementById('root'));let key=0;window.show=()=>root.render(<main><a href="/elsewhere">General settings</a><WorkspaceAiSettings key={key++} workspaceId="studio"/></main>);window.show();`,
      );
      await writeFile(
        builder,
        `const r=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'test-resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));b.onResolve({filter:/^next\\/navigation$/},()=>({path:${JSON.stringify(router)}}));}}]});if(!r.success)throw Error(r.logs.join(' '));await Bun.write(${JSON.stringify(out)},r.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], { encoding: 'utf8', timeout: 20000 });
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      let data = aiSettingsFixture(),
        writes = [],
        fail = false,
        hold = null;
      server = createServer(async (req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Workspace AI</title><meta name="viewport" content="width=device-width"><style>body{font:16px system-ui;background:white;color:#111;margin:12px}main{max-width:960px}button,input{min-height:44px}input[type=checkbox]{width:24px}p{overflow-wrap:anywhere}dialog{max-width:calc(100vw - 64px)}.ai-setting-row{display:flex;gap:24px;justify-content:space-between}button{margin:8px}.ai-retention-grid{display:grid;gap:24px}small{display:block}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
        const json = (value, status = 200) =>
          res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (req.url.endsWith('/history')) return json({ changes: [] });
        if (req.method === 'PATCH') {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          writes.push(body);
          if (hold) await hold.promise;
          if (fail) {
            fail = false;
            return json({ error: { message: 'Synthetic save failure.' } }, 503);
          }
          if (body.expectedRevision !== data.revision)
            return json({ error: { message: 'Saved settings changed.' } }, 409);
          assert.equal(body.confirmed, true);
          assert.deepEqual(Object.keys(body).sort(), ['changes', 'confirmed', 'expectedRevision']);
          data = {
            ...data,
            status: 'LOCAL_SYNTHETIC',
            revision: data.revision + 1,
            version: 'APPROVED-local-test',
            preferences: { ...data.preferences, ...body.changes },
            updatedAt: '2026-12-27T10:00:00Z',
          };
          return json(data);
        }
        return json(data);
      });
      server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${server.address().port}`;
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ reducedMotion: 'reduce' });
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      await page.goto(origin);
      const choice = page.getByRole('switch', {
        name: 'Vaartiva AI meeting participation',
        exact: true,
      });
      await choice.waitFor();
      assert.equal(await choice.isChecked(), false);
      assert.equal(await choice.isEnabled(), true);
      assert.equal(
        await page
          .getByRole('switch', { name: 'Live captions and transcription', exact: true })
          .isEnabled(),
        false,
      );
      await page.getByText('Synthetic testing · not generative AI', { exact: false }).waitFor();
      await choice.check();
      assert.equal(writes.length, 0);
      await page.getByRole('button', { name: 'Review and save', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Confirm AI policy changes', exact: true });
      await dialog.waitFor();
      assert.equal(writes.length, 0);
      hold = Promise.withResolvers();
      await dialog.getByRole('button', { name: 'Confirm and save', exact: true }).click();
      await page.getByText('Waiting for server confirmation…', { exact: true }).waitFor();
      assert.equal(
        await dialog.getByRole('button', { name: 'Saving…', exact: true }).isDisabled(),
        true,
      );
      hold.resolve();
      hold = null;
      await page.getByText('AI preferences saved.', { exact: false }).waitFor();
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0].changes, { publicAiAllowed: true });
      assert.equal(await choice.isChecked(), true);
      await choice.uncheck();
      await page.getByRole('link', { name: 'General settings', exact: true }).click();
      await page.getByRole('dialog', { name: 'Discard unsaved AI changes', exact: true }).waitFor();
      await page
        .getByRole('dialog', { name: 'Discard unsaved AI changes', exact: true })
        .getByRole('button', { name: 'Keep editing', exact: true })
        .click();
      assert.equal(await choice.isChecked(), false);
      // Simulate another owner's edit after the draft was based on revision 1.
      data.revision++;
      await page.getByRole('button', { name: 'Review and save', exact: true }).click();
      await dialog.getByRole('button', { name: 'Confirm and save', exact: true }).click();
      await page.getByRole('button', { name: 'Reload saved settings', exact: true }).waitFor();
      assert.equal(await choice.isChecked(), false);
      await page.getByRole('button', { name: 'Reload saved settings', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Discard unsaved AI changes', exact: true })
        .getByRole('button', { name: 'Discard changes', exact: true })
        .click();
      await page.waitForFunction(
        () => document.querySelector('#ai-publicAiAllowed').checked === true,
      );
      await choice.uncheck();
      fail = true;
      await page.getByRole('button', { name: 'Review and save', exact: true }).click();
      await dialog.getByRole('button', { name: 'Confirm and save', exact: true }).click();
      await page.getByText('Synthetic save failure.', { exact: false }).waitFor();
      assert.equal(await choice.isChecked(), false);
      await page.getByRole('button', { name: 'Retry availability', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('#ai-publicAiAllowed').disabled);
      assert.equal(await choice.isChecked(), false);
      await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
      await page
        .getByRole('dialog', { name: 'Discard unsaved AI changes', exact: true })
        .getByRole('button', { name: 'Discard changes', exact: true })
        .click();
      const axe = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(
        axe.violations.map((v) => [v.id, v.nodes[0].target]),
        [],
      );
      // Authoritative read-only state removes modification controls, regardless of cached role.
      data = aiSettingsFixture({ canManage: false });
      await page.evaluate(() => window.show());
      await page.getByText('You can review these settings.', { exact: false }).waitFor();
      assert.equal(await page.getByRole('switch').count(), 0);
      assert.equal(
        await page.getByRole('button', { name: 'Review and save', exact: true }).count(),
        0,
      );
      for (const width of [1366, 390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
        );
      }
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((resolve) => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
