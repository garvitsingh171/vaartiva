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
  'browser: captions, transcript gaps, public Ask, cancellation, reconnect and accessibility',
  { timeout: 45000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-assistant-'));
    let browser, server;
    const sockets = new Set();
    try {
      const entry = join(temp, 'entry.tsx'),
        out = join(temp, 'bundle.js'),
        builder = join(temp, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{MeetingAssistant}from '${resolve('src/components/meeting-assistant.tsx')}';import{AssistantSpeechConsent}from '${resolve('src/components/assistant-speech-consent.tsx')}';const names={r_speaker:'Speaker'};const identity=()=>{};const admitted=new URLSearchParams(location.search).has('admitted');createRoot(document.getElementById('root')).render(<main><h1>Meeting</h1><h2>Assistant</h2><AssistantSpeechConsent meetingId="meeting"/><MeetingAssistant meetingId="meeting" names={names} onIdentity={identity} captureSessionId={admitted?'session':undefined} section={admitted?'captions':undefined}/></main>);`,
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
      assert.equal(built.status, 0, built.stdout + built.stderr);
      const bundle = await readFile(out, 'utf8');
      let partials = [
          {
            id: 'segment',
            streamId: 'stream',
            revision: 1,
            identity: 'r_speaker',
            text: 'interim words',
            startedAt: '2026-12-14T10:00:00Z',
            endedAt: '2026-12-14T10:00:01Z',
            expiresAt: '2099-01-01T00:00:00Z',
          },
        ],
        events = [],
        interactions = [],
        submissions = 0;
      let voiceRequested = false;
      let admitted = false;
      let historyRequests = 0;
      let allowEvidence = false;
      let speech = {
        sessionId: 'session',
        meetingId: 'meeting',
        policyVersion: 'APPROVED-TEST',
        notice: 'Synthetic public speech notice.',
        allowed: true,
        enabled: false,
        canManage: true,
        decision: 'UNKNOWN',
        revision: '0',
      };
      let contextConsent = {
        ...speech,
        canManage: false,
        enabled: true,
        notice: 'Synthetic transcript context notice.',
      };
      let release, entered;
      const received = new Promise((r) => (entered = r));
      server = createServer(async (req, res) => {
        if (req.url === '/' || req.url === '/?admitted') {
          res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Assistant</title><style>body{margin:0;color:#111;background:white;font:16px system-ui}main{max-width:720px;padding:12px}section{overflow-wrap:anywhere}button{min-height:44px;margin:4px;white-space:normal}textarea{box-sizing:border-box;width:100%}ol{max-height:220px;overflow-y:auto}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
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
        let data;
        if (req.url.endsWith('/assistant/context')) {
          if (req.method === 'POST') {
            assert.equal(body.expectedRevision, contextConsent.revision);
            contextConsent = {
              ...contextConsent,
              decision: body.decision,
              revision: String(Number(contextConsent.revision) + 1),
            };
          }
          data = contextConsent;
        } else if (req.url.endsWith('/assistant/speech')) {
          if (req.method === 'POST') {
            assert.equal(body.expectedRevision, speech.revision);
            speech = {
              ...speech,
              decision: body.decision,
              revision: String(Number(speech.revision) + 1),
            };
          } else if (req.method === 'PUT') speech = { ...speech, enabled: body.enabled };
          data = speech;
        } else if (req.url.endsWith('/assistant') && admitted) {
          res.writeHead(404).end();
          return;
        } else if (req.url.endsWith('/assistant'))
          data = {
            session: {
              sessionId: 'session',
              meetingId: 'meeting',
              workspaceId: 'workspace',
              startedAt: '2026-12-14T10:00:00Z',
              ended: false,
              canManage: false,
              allowed: true,
              state: 'CONNECTED',
              identity: 'ai_session_1',
              generation: 1,
            },
            available: true,
            voiceAvailable: speech.enabled,
          };
        else if (req.url.includes('/transcription/events')) {
          historyRequests += 1;
          data = { events };
        } else if (req.url.includes('/transcription/captions'))
          data = admitted
            ? { historyAvailable: false, partials: [], finals: [events[0]] }
            : { historyAvailable: true, partials };
        else if (req.url.endsWith('/transcription'))
          data = { requested: true, providerAvailable: true, state: 'ACTIVE' };
        else if (req.url.includes('/cancel')) {
          interactions = interactions.map((i) => ({ ...i, status: 'CANCELLED', response: null }));
          data = { requestId: body.requestId };
        } else if (req.url.includes('/interactions') && req.method === 'POST') {
          submissions++;
          voiceRequested = body.voiceRequested === true;
          entered();
          await new Promise((r) => (release = r));
          interactions = [
            {
              id: body.requestId,
              prompt: body.question,
              response: null,
              status: 'GENERATING',
              canCancel: true,
              createdAt: '2026-12-14T10:00:03Z',
              sources: [],
            },
          ];
          data = { requestId: body.requestId };
        } else if (req.url.includes('/interactions')) data = { interactions };
        else if (req.url.includes('/evidence/resolve')) {
          if (allowEvidence) {
            res.writeHead(200, { 'content-type': 'application/json' }).end(
              JSON.stringify({
                results: [{ available: true, text: 'Authorized synthetic excerpt' }],
              }),
            );
            return;
          }
          res
            .writeHead(403, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: 'Evidence denied' } }));
          return;
        } else {
          res.writeHead(404).end();
          return;
        }
        res
          .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          .end(JSON.stringify(data));
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
      const context = await browser.newContext({ viewport: { width: 375, height: 850 } });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: 'I agree to public AI speech', exact: true }).click();
      await page.getByRole('button', { name: 'Confirm consent' }).click();
      await page
        .getByRole('button', { name: 'Revoke public AI speech consent', exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Enable meeting AI speech', exact: true }).click();
      await page.getByRole('button', { name: 'Show captions', exact: true }).click();
      await page.getByText('interim words', { exact: false }).waitFor();
      partials = [{ ...partials[0], revision: 2, text: 'updated interim' }];
      await page.getByText('updated interim', { exact: false }).waitFor();
      assert.equal(await page.getByText('interim words', { exact: false }).count(), 0);
      events = [
        {
          ...partials[0],
          kind: 'FINAL',
          text: 'Finalized words',
          createdAt: '2026-12-14T10:00:02Z',
        },
        {
          id: 'gap',
          kind: 'GAP',
          identity: 'r_speaker',
          text: null,
          startedAt: null,
          endedAt: null,
          createdAt: '2026-12-14T10:00:03Z',
          reason: 'CONSENT_REVOKED',
        },
      ];
      partials = [];
      await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
      await page
        .getByText('Transcription interrupted; some speech is unavailable.', { exact: true })
        .waitFor();
      assert.equal(await page.getByText('updated interim', { exact: false }).count(), 0);
      events.push(
        ...Array.from({ length: 24 }, (_, i) => ({
          id: `history-${i}`,
          kind: 'FINAL',
          identity: 'r_speaker',
          text: `History line ${i}`,
          startedAt: new Date(Date.parse('2026-12-14T10:00:10Z') + i * 1000).toISOString(),
          endedAt: new Date(Date.parse('2026-12-14T10:00:11Z') + i * 1000).toISOString(),
          createdAt: new Date(Date.parse('2026-12-14T10:00:12Z') + i * 1000).toISOString(),
        })),
      );
      const transcript = page.getByRole('list', { name: 'Finalized segments', exact: true });
      await transcript.getByText('History line 23', { exact: true }).waitFor();
      await transcript.evaluate((e) => {
        e.scrollTop = 0;
        e.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
      events.push({
        ...events.at(-1),
        id: 'new-live',
        text: 'Newest live line',
        startedAt: '2026-12-14T10:01:00Z',
        endedAt: '2026-12-14T10:01:01Z',
        createdAt: '2026-12-14T10:01:02Z',
      });
      const follow = page.getByRole('button', {
        name: 'New transcript available · Return to live',
        exact: true,
      });
      await follow.waitFor();
      assert.equal(await transcript.evaluate((e) => e.scrollTop), 0);
      await follow.click();
      assert.ok((await transcript.evaluate((e) => e.scrollTop)) > 0);
      await page.getByRole('button', { name: /^Ask Vaartiva · public/ }).click();
      await page
        .getByRole('button', { name: 'I agree to public AI transcript context', exact: true })
        .click();
      await page.getByRole('button', { name: 'Confirm consent' }).click();
      await page
        .getByRole('button', { name: 'Revoke public AI transcript context consent', exact: true })
        .waitFor();
      assert.equal(contextConsent.decision, 'GRANTED');
      await page.getByLabel('Public question for Vaartiva').fill('Explicit public question');
      await page.getByLabel('Speak this response to everyone').check();
      const send = page.getByRole('button', { name: 'Ask Vaartiva publicly', exact: true });
      await send.click();
      await received;
      assert.equal(
        await page
          .getByRole('button', { name: /^Ask Vaartiva · public/ })
          .getAttribute('aria-pressed'),
        'true',
        await page.locator('body').innerText(),
      );
      assert.equal(await page.locator('form button[type="submit"]').isDisabled(), true);
      release();
      await page.getByText('Thinking…', { exact: true }).waitFor();
      assert.equal(submissions, 1);
      assert.equal(voiceRequested, true);
      interactions = interactions.map((i) => ({ ...i, response: 'Incremental public text' }));
      await page.getByText('Incremental public text', { exact: true }).waitFor();
      await page.getByText('Responding…', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Cancel request', exact: true }).click();
      await page.getByText('Cancelled', { exact: true }).waitFor();
      interactions = interactions.map((i) => ({
        ...i,
        id: 'completed',
        status: 'COMPLETED',
        response: '<img src=x onerror=alert(1)> Safe text',
        sources: [
          { type: 'KNOWLEDGE_CHUNK', documentId: 'doc', versionId: 'v', runId: 'r', chunkIndex: 0 },
        ],
      }));
      await page.getByText('<img src=x onerror=alert(1)> Safe text', { exact: true }).waitFor();
      assert.equal(await page.locator('img').count(), 0);
      await page.getByRole('button', { name: 'View evidence 1' }).click();
      await page.getByText('Evidence could not be authorized.', { exact: true }).waitFor();
      allowEvidence = true;
      await page.getByRole('button', { name: 'View evidence 1' }).click();
      const excerpt = page.getByText('Authorized synthetic excerpt', { exact: true });
      await excerpt.waitFor();
      const savedInteractions = interactions;
      interactions = interactions.map((i) => ({ ...i, response: null, sources: [] }));
      await excerpt.waitFor({ state: 'detached' });
      interactions = savedInteractions;
      await page.reload();
      await page.getByRole('button', { name: /^Ask Vaartiva · public/ }).click();
      await page.getByText('<img src=x onerror=alert(1)> Safe text', { exact: true }).waitFor();
      assert.equal(submissions, 1);
      await page.getByRole('button', { name: 'Open transcript', exact: true }).click();
      await page
        .getByText('Transcription interrupted; some speech is unavailable.', { exact: true })
        .waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      await page
        .getByRole('button', { name: 'Revoke public AI speech consent', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'I agree to public AI speech', exact: true })
        .waitFor();
      assert.equal(speech.decision, 'WITHDRAWN');
      await page
        .getByRole('button', { name: 'Revoke public AI transcript context consent', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'I agree to public AI transcript context', exact: true })
        .waitFor();
      assert.equal(contextConsent.decision, 'WITHDRAWN');
      const a11y = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(a11y.violations, []);
      admitted = true;
      await page.goto(`http://127.0.0.1:${server.address().port}/?admitted`);
      const historyBefore = historyRequests;
      await page.getByRole('button', { name: 'Show captions', exact: true }).click();
      await page.locator('[aria-label="Live captions"]').getByText('Finalized words').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Open transcript' }).count(), 0);
      assert.equal(historyRequests, historyBefore);
    } finally {
      await browser?.close();
      for (const socket of sockets) socket.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
