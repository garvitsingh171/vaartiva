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
  'browser: explicit consent, pending confirmation, failed revocation retry, tab/reconnect sync and responsive accessibility',
  { timeout: 45000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-consent-'));
    let browser, server;
    const sockets = new Set();
    try {
      const entry = join(temp, 'entry.tsx'),
        out = join(temp, 'bundle.js'),
        builder = join(temp, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{TranscriptionConsent}from '${resolve('src/components/transcription-consent.tsx')}';createRoot(document.getElementById('root')).render(<main><h1>Meeting</h1><h2>Meeting controls</h2><TranscriptionConsent meetingId="meeting"/></main>);`,
      );
      await writeFile(
        builder,
        `const r=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'test-resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!r.success)throw Error(r.logs.join('\\n'));await Bun.write(${JSON.stringify(out)},r.outputs[0]);`,
      );
      const built = spawnSync('bun', [builder], {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 20000,
      });
      if (built.status !== 0) throw Error(built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8'),
        requests = [];
      let state = {
        sessionId: 'session',
        occurrenceId: null,
        requested: false,
        revision: 0,
        canManage: true,
        myDecision: 'UNKNOWN',
        consentRevision: '0',
        activeStreams: 0,
        providerAvailable: false,
        state: 'DISABLED',
        policy: {
          version: 'APPROVED-TEST',
          notice:
            'Only your microphone may be processed by the approved processor. Text stays within this meeting.',
          allowed: true,
          selective: true,
          providerId: 'synthetic-test',
          maxAgeSeconds: 3600,
        },
      };
      let grantResponse,
        releaseGrant,
        failRevoke = true;
      const grantReceived = new Promise((r) => {
        grantResponse = r;
      });
      server = createServer(async (req, res) => {
        if (req.url === '/') {
          res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><title>Consent test</title><style>body{margin:0;background:#fff;color:#111;font:16px system-ui}main{padding:16px;max-width:720px}.transcription-consent{overflow-wrap:anywhere}button{min-height:44px;margin:8px;white-space:normal}button:focus-visible{outline:3px solid #005fcc}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
          return;
        }
        if (req.url === '/bundle.js') {
          res.writeHead(200, { 'content-type': 'application/javascript' }).end(bundle);
          return;
        }
        const parts = [];
        for await (const p of req) parts.push(p);
        const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null;
        if (req.method === 'POST') {
          requests.push(body);
          if (body.decision === 'GRANTED' && requests.length === 1) {
            grantResponse();
            await new Promise((r) => {
              releaseGrant = r;
            });
          }
          if (body.decision === 'WITHDRAWN' && failRevoke) {
            failRevoke = false;
            res.writeHead(503, { 'content-type': 'application/json' }).end(
              JSON.stringify({
                error: { code: 'UNAVAILABLE', message: 'Consent save failed. Retry.' },
              }),
            );
            return;
          }
          if (body.expectedRevision !== state.consentRevision) {
            res
              .writeHead(409, { 'content-type': 'application/json' })
              .end(JSON.stringify({ error: { code: 'CONFLICT', message: 'Consent changed.' } }));
            return;
          }
          state = {
            ...state,
            myDecision: body.decision,
            consentRevision: String(Number(state.consentRevision) + 1),
          };
        }
        res
          .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          .end(JSON.stringify(state));
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
      const context = await browser.newContext({ viewport: { width: 375, height: 850 } }),
        page = await context.newPage(),
        second = await context.newPage(),
        url = `http://127.0.0.1:${server.address().port}`;
      await page.goto(url);
      await second.goto(url);
      await page.getByText('Your consent: Not granted.', { exact: false }).waitFor();
      assert.equal(requests.length, 0);
      assert.equal(await page.locator('input:checked').count(), 0);
      await page.getByRole('button', { name: 'I agree to transcription', exact: true }).focus();
      await page.keyboard.press('Enter');
      assert.equal(requests.length, 0);
      await page.getByRole('button', { name: 'Confirm consent' }).click();
      await grantReceived;
      await page.getByText('Saving. Confirmation pending.', { exact: false }).waitFor();
      assert.equal(
        await page.getByText('Server confirmed transcription consent:', { exact: false }).count(),
        0,
      );
      releaseGrant();
      await page
        .getByRole('button', { name: 'Revoke transcription consent', exact: true })
        .waitFor();
      await second
        .getByRole('button', { name: 'Revoke transcription consent', exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Revoke transcription consent', exact: true }).click();
      await page.getByRole('button', { name: 'Retry consent change', exact: true }).waitFor();
      assert.equal(await page.getByText('consent: Withdrawn', { exact: false }).count(), 0);
      assert.match(await page.getByRole('alert').textContent(), /unconfirmed/);
      await page.getByRole('button', { name: 'Retry consent change', exact: true }).click();
      await page
        .getByText('Server confirmed transcription consent: withdrawn.', { exact: true })
        .waitFor();
      assert.deepEqual(requests[1], requests[2]);
      await second.getByText('Your consent: Withdrawn.', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Decline transcription', exact: true }).click();
      await page
        .getByText('Server confirmed transcription consent: declined.', { exact: true })
        .waitFor();
      await page.reload();
      await page.getByText('Your consent: Declined.', { exact: false }).waitFor();
      state = { ...state, myDecision: 'WITHDRAWN', consentRevision: '4' };
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.getByText('Your consent: Withdrawn.', { exact: false }).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.getByText('Current state is unverified.', { exact: false }).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.getByText('Your consent: Withdrawn.', { exact: false }).waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
      );
      const a11y = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(a11y.violations, []);
      assert.equal(
        requests.every(
          (r) =>
            !('participantId' in r) && !('userId' in r) && typeof r.expectedRevision === 'string',
        ),
        true,
      );
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
