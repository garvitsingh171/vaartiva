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
  'browser: private conversation streaming, cancellation, evidence, deletion and identity cleanup',
  { timeout: 45000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vaartiva-private-browser-'));
    const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const scope = {
      workspaceId: id(1),
      meetingId: id(2),
      occurrenceId: null,
      ownerId: id(3),
      audience: 'private',
    };
    let cid = null,
      messages = [],
      server,
      browser,
      denied = false,
      identity = scope.ownerId;
    const sockets = new Set(),
      streams = new Set(),
      requests = [];
    const snapshot = () => ({ ...scope, id: cid, messages });
    const publish = () => {
      for (const res of streams)
        res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
    };
    try {
      const entry = join(dir, 'entry.tsx'),
        out = join(dir, 'bundle.js'),
        builder = join(dir, 'build.mjs');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{PrivateAssistant}from '${resolve('src/components/private-assistant.tsx')}';function Test(){const [enabled,setEnabled]=React.useState(true);React.useEffect(()=>{window.setPrivateReadAloud=setEnabled;},[]);return <main><h1>Meeting</h1><h2>Assistant</h2><PrivateAssistant workspaceId="${scope.workspaceId}" meetingId="${scope.meetingId}" readAloudActive={enabled}/></main>;}createRoot(document.getElementById('root')).render(<Test/>);`,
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
      server = createServer(async (req, res) => {
        if (req.url === '/')
          return res
            .writeHead(200, { 'content-type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Private assistant</title><style>body{font:16px system-ui;color:#111;background:white;margin:12px}button{min-height:44px;white-space:normal}section{overflow-wrap:anywhere}textarea,select{box-sizing:border-box;max-width:100%;width:100%;min-height:44px}ol{max-height:240px;overflow:auto}label{display:block}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
        if (req.url === '/bundle.js')
          return res.writeHead(200, { 'content-type': 'application/javascript' }).end(bundle);
        requests.push(req.url);
        if (req.url === '/api/business/me')
          return res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ id: identity }));
        const parts = [];
        for await (const p of req) parts.push(p);
        const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
        if (denied)
          return res
            .writeHead(403, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: 'Access revoked' } }));
        if (req.url.endsWith('/events')) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
          streams.add(res);
          res.on('close', () => streams.delete(res));
          return;
        }
        let data;
        if (req.url.includes('/evidence/resolve'))
          data = { results: [{ available: true, text: 'Authorized synthetic private evidence' }] };
        else if (req.method === 'DELETE') {
          messages = [];
          cid = null;
          data = { deleted: true };
        } else if (req.url.endsWith('/cancel')) {
          const mid = req.url.split('/').at(-2);
          messages = messages.map((m) => (m.id === mid ? { ...m, status: 'CANCELLED' } : m));
          publish();
          data = { cancelled: true };
        } else if (req.url.endsWith('/messages')) {
          assert.ok(body.requestId);
          assert.equal(body.question.includes('private'), true);
          messages.push({
            id: body.requestId,
            question: body.question,
            destination: body.destination,
            representation: null,
            createdAt: new Date().toISOString(),
            status: 'PROCESSING',
            response: null,
            sources: [],
            agentId: 'knowledge-specialist',
            simulation: true,
          });
          data = { id: body.requestId };
          publish();
        } else if (req.method === 'POST') {
          cid = body.requestId;
          assert.equal(body.meetingId, scope.meetingId);
          data = { id: cid };
        } else
          data = {
            enabled: true,
            conversations: cid
              ? [
                  {
                    id: cid,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                  },
                ]
              : [],
          };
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
      await page.addInitScript(() => {
        window.playback = { local: false, utterances: [], stops: 0 };
        const remote = { name: 'Remote voice', localService: false, lang: 'en-IN' };
        const local = { name: 'On-device voice', localService: true, lang: 'en-IN' };
        Object.defineProperty(window, 'SpeechSynthesisUtterance', {
          value: class {
            constructor(text) {
              this.text = text;
            }
          },
        });
        Object.defineProperty(window, 'speechSynthesis', {
          value: {
            getVoices: () => (window.playback.local ? [remote, local] : [remote]),
            speak: (utterance) => window.playback.utterances.push(utterance),
            cancel: () => (window.playback.stops += 1),
          },
        });
      });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.getByRole('button', { name: 'New private conversation' }).click();
      await page.getByLabel('Private question', { exact: true }).waitFor();
      await page.getByLabel('Private question', { exact: true }).fill('First private question');
      await page.getByRole('button', { name: 'Send privately', exact: true }).click();
      await page.getByRole('button', { name: 'Stop private response', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Stop private response', exact: true }).click();
      await page.getByText('CANCELLED', { exact: true }).waitFor();
      await page
        .getByLabel('Request a private text whisper (synthetic local mode)', { exact: true })
        .check();
      await page.getByLabel('Private question', { exact: true }).fill('Second private question');
      await page.getByRole('button', { name: 'Send privately', exact: true }).click();
      await page.getByText('You, privately: Second private question', { exact: true }).waitFor();
      messages = messages.map((m, i) =>
        i === 1
          ? {
              ...m,
              status: 'COMPLETED',
              response: {
                status: 'answered',
                claims: [
                  {
                    text: '<img src=x onerror=alert(1)> Private synthetic answer',
                    evidence: ['source-0'],
                  },
                ],
                limitations: [],
              },
              sources: [
                {
                  reference: 'source-0',
                  evidence: {
                    type: 'DOCUMENT_VERSION',
                    documentId: id(4),
                    citation: { versionId: id(5), runId: id(6), block: 0, start: 0, end: 10 },
                  },
                },
              ],
            }
          : m,
      );
      publish();
      await page
        .getByText('<img src=x onerror=alert(1)> Private synthetic answer', { exact: true })
        .waitFor();
      assert.equal(await page.locator('section img').count(), 0);
      await page.getByText('Private whisper · only you', { exact: true }).waitFor();
      assert.equal(messages[1].destination, 'PRIVATE_WHISPER_TEXT');
      const readAloud = page.getByRole('button', { name: 'Read aloud on this device' });
      assert.equal(await page.evaluate(() => window.playback.utterances.length), 0);
      await readAloud.click();
      await page.getByText('Install an on-device voice', { exact: false }).waitFor();
      assert.equal(await page.evaluate(() => window.playback.utterances.length), 0);
      await page.evaluate(() => {
        window.playback.local = true;
      });
      await readAloud.click();
      const stopAudio = page.getByRole('button', { name: 'Stop read-aloud' });
      await stopAudio.waitFor();
      assert.equal(
        await page.evaluate(() => window.playback.utterances[0].voice.localService),
        true,
      );
      assert.equal(
        await page.evaluate(() => window.playback.utterances[0].text),
        '<img src=x onerror=alert(1)> Private synthetic answer',
      );
      await stopAudio.click();
      assert.equal(await page.evaluate(() => window.playback.stops), 1);
      await readAloud.click();
      await page.evaluate(() => window.setPrivateReadAloud(false));
      await page
        .getByText('Mute your microphone and stop screen sharing', { exact: false })
        .waitFor();
      await page.waitForFunction(() => window.playback.stops === 2);
      await page.evaluate(() => window.setPrivateReadAloud(true));
      await readAloud.click();
      await page.getByRole('button', { name: 'View private evidence 0', exact: true }).click();
      await page.getByText('Authorized synthetic private evidence', { exact: true }).waitFor();
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations, []);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      assert.ok(
        !requests.some((url) => url.includes('/assistant/interactions')),
        'no private input reaches public Ask',
      );
      const prior = { ...snapshot() };
      identity = id(9);
      await page.getByRole('alert').waitFor({ timeout: 10000 });
      assert.equal(await page.getByText('Private synthetic answer', { exact: false }).count(), 0);
      assert.equal(await page.evaluate(() => window.playback.stops), 3);
      for (const res of streams) res.write(`event: snapshot\ndata: ${JSON.stringify(prior)}\n\n`);
      assert.equal(
        await page.getByText('Private synthetic answer', { exact: false }).count(),
        0,
        'closed streams cannot restore private content after identity loss',
      );
      identity = scope.ownerId;
      await page.getByRole('button', { name: 'Retry private assistant' }).click();
      await page.getByRole('combobox', { name: /^Private conversation/ }).selectOption(cid);
      await page
        .getByText('<img src=x onerror=alert(1)> Private synthetic answer', { exact: true })
        .waitFor();
      const deletion = page.getByRole('button', {
        name: 'Delete this private conversation and stop its responses',
      });
      page.once('dialog', (dialog) => dialog.dismiss());
      await deletion.click();
      assert.ok(messages.length > 0);
      page.once('dialog', (dialog) => dialog.accept());
      await page
        .getByRole('button', { name: 'Delete this private conversation and stop its responses' })
        .click();
      await page.getByLabel('Private question', { exact: true }).waitFor({ state: 'detached' });
      assert.equal(messages.length, 0);
      denied = true;
      await page.getByRole('button', { name: 'New private conversation' }).click();
      await page.getByRole('alert').waitFor();
    } finally {
      await browser?.close();
      for (const s of sockets) s.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
