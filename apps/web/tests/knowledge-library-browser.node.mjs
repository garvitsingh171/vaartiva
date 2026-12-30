import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

test(
  'browser: governed library upload, current permissions, memory approval, evidence and honest deletion status',
  { timeout: 45000 },
  async () => {
    const temp = await mkdtemp(join(tmpdir(), 'vaartiva-governed-browser-'));
    let browser, server;
    const sockets = new Set();
    try {
      const entry = join(temp, 'entry.tsx');
      await writeFile(
        entry,
        `import React from '${resolve('node_modules/react')}';import{createRoot}from '${resolve('node_modules/react-dom/client')}';import{KnowledgeLibrary}from '${resolve('src/components/knowledge-library.tsx')}';import{TranscriptIndexingControls}from '${resolve('src/components/transcript-indexing.tsx')}';function App(){const[target,setTarget]=React.useState();return <main><h1>Knowledge workspace</h1><KnowledgeLibrary workspaceId="workspace"/><button onClick={()=>setTarget({sessionId:'session',segmentId:'segment',revision:2})}>Open corrected transcript evidence</button><button onClick={()=>setTarget({sessionId:'session',segmentId:'segment',revision:3})}>Open unavailable transcript evidence</button><TranscriptIndexingControls workspaceId="workspace" meetingId="meeting" transcriptTarget={target}/></main>}createRoot(document.getElementById('root')!).render(<App/>);`,
      );
      // This Node fixture delegates browser bundling to a separate Bun process.
      const bundler = join(temp, 'build.mjs'),
        bundlePath = join(temp, 'bundle.js');
      await writeFile(
        bundler,
        `const result=await Bun.build({entrypoints:[${JSON.stringify(entry)}],target:'browser',plugins:[{name:'test-resolve',setup(b){b.onResolve({filter:/^react\\/jsx(-dev)?-runtime$/},a=>({path:Bun.resolveSync(a.path,process.cwd())}));}}]});if(!result.success)throw Error(result.logs.join('\\n'));await Bun.write(${JSON.stringify(bundlePath)},result.outputs[0]);`,
      );
      const built = spawnSync('bun', [bundler], {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 20000,
      });
      if (built.status !== 0) throw Error(built.stdout + built.stderr);
      const bundle = await readFile(bundlePath, 'utf8');
      const requests = [],
        upload = Buffer.from('Synthetic library upload 🙂');
      let uploaded,
        deleted = false,
        cleanup = 'PENDING',
        preference = false,
        memories = [],
        decision = null;
      const version = {
        id: 'version',
        number: 1,
        status: 'READY',
        scanStatus: 'CLEAN',
        contentType: 'text/plain',
        sizeBytes: 30,
        displayName: 'source.txt',
        publishedRunId: 'run',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      };
      const document = {
        id: 'doc',
        title: '<script>Private plan</script>',
        scopeId: 'private',
        activeVersionId: 'version',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        visibility: 'PRIVATE',
        category: 'PERSONAL',
        presentation: 'ORIGINAL',
        latestVersion: version,
        permissions: { canWrite: true, canManage: true },
      };
      server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://test');
        if (url.pathname === '/') {
          res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end(
              '<!doctype html><html lang="en"><head><title>Governed knowledge test</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
            );
          return;
        }
        if (url.pathname === '/bundle.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(bundle);
          return;
        }
        const parts = [];
        for await (const part of req) parts.push(part);
        const bytes = Buffer.concat(parts);
        if (url.pathname === '/storage-upload') {
          uploaded = bytes;
          res.writeHead(200).end();
          return;
        }
        const body = bytes.length ? JSON.parse(bytes.toString()) : null;
        requests.push({
          path: url.pathname,
          method: req.method,
          body,
          query: url.searchParams.toString(),
        });
        let value,
          code = 200;
        if (url.pathname.endsWith('/library'))
          value = { documents: deleted ? [] : [document], nextOffset: null };
        else if (url.pathname.endsWith('/files'))
          value = {
            files: [
              { ...version, id: 'file', meetingId: null, occurrenceId: null },
              { ...version, id: 'pending', displayName: 'Pending file', status: 'UPLOADING' },
              { ...version, id: 'meeting-file', displayName: 'Restricted', meetingId: 'another' },
            ],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/versions/from-file')) {
          code =
            requests.filter((r) => r.path.endsWith('/versions/from-file')).length === 1 ? 503 : 202;
          value = code === 503 ? { error: { message: 'Try again.' } } : { version };
        } else if (url.pathname.endsWith('/scopes'))
          value = {
            maxBytes: 10485760,
            scopes: [
              {
                id: 'private',
                visibility: 'PRIVATE',
                meetingId: null,
                permissions: { canWrite: true, canManage: true },
              },
              {
                id: 'org',
                visibility: 'ORGANIZATION',
                meetingId: null,
                permissions: { canWrite: false, canManage: false },
              },
            ],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/documents/doc') && req.method === 'DELETE') {
          deleted = true;
          value = { status: 'DELETING', operationId: 'op' };
          code = 202;
        } else if (url.pathname.endsWith('/documents/doc'))
          value = { ...document, versions: [version], nextOffset: null };
        else if (url.pathname.includes('/versions/transcript-v2/content'))
          value = {
            blocks: [{ index: 0, text: 'Corrected transcript revision two' }],
            nextOffset: null,
          };
        else if (url.pathname.includes('/versions/transcript-v1/content'))
          value = {
            blocks: [{ index: 0, text: '<script>Original transcript 🙂</script>' }],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/transcripts'))
          value = {
            segments: [
              {
                segmentId: 'segment',
                documentId: 'transcript-doc',
                versionId: 'transcript-v2',
                runId: 'run-2',
                revision: 2,
                sessionId: 'session',
                meetingId: 'meeting',
                occurrenceId: null,
                startedAt: '2026-12-13T10:00:00.000Z',
                endedAt: '2026-12-13T10:00:01.000Z',
                retainUntil: '2026-12-13T11:00:00.000Z',
                revisions: [
                  { revision: 2, versionId: 'transcript-v2', runId: 'run-2' },
                  { revision: 1, versionId: 'transcript-v1', runId: 'run-1' },
                ],
              },
            ],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/content'))
          value = {
            runId: 'run',
            blocks: [
              { index: 0, text: '<script>Exact source text</script>', page: null, section: null },
            ],
            nextOffset: null,
          };
        else if (url.pathname.endsWith('/members'))
          value = {
            members: [{ membershipId: 'member-bob', displayName: 'Bob' }],
            nextCursor: null,
          };
        else if (url.pathname.endsWith('/scopes/private/documents')) {
          value = { id: 'doc' };
          code = 201;
        } else if (url.pathname.endsWith('/uploads')) {
          assert.ok(url.pathname.endsWith('/scopes/private/uploads'));
          assert.equal(body.sha256, createHash('sha256').update(upload).digest('hex'));
          value = {
            documentId: 'doc',
            version: { ...version, id: 'uploaded-version', status: 'UPLOAD_PENDING' },
            upload: {
              url: `http://127.0.0.1:${server.address().port}/storage-upload`,
              headers: { 'Content-Type': 'text/plain', 'Content-Length': String(upload.length) },
            },
          };
          code = 201;
        } else if (url.pathname.endsWith('/complete')) {
          assert.equal(uploaded.equals(upload), true);
          value = { version: { ...version, status: 'QUARANTINED' }, runId: 'new-run' };
          code = 202;
        } else if (url.pathname.endsWith('/deletions/op'))
          value = { id: 'op', resourceType: 'DOCUMENT', status: cleanup, accessRemoved: true };
        else if (url.pathname.endsWith('/memory-policy'))
          value = {
            policy: {
              version: 'APPROVED-TEST',
              notice: 'Test notice: explicit memory only; no external processing.',
              personalAllowed: true,
              organizationAllowed: true,
              maxAgeSeconds: 3600,
            },
            preference: preference
              ? { enabled: true, policyVersion: 'APPROVED-TEST', revision: 1 }
              : null,
            externalProcessingAllowed: false,
          };
        else if (url.pathname.endsWith('/memory-preference')) {
          preference = body.enabled;
          value = {
            policy: {
              version: 'APPROVED-TEST',
              notice: 'Test notice: explicit memory only; no external processing.',
              personalAllowed: true,
              organizationAllowed: true,
              maxAgeSeconds: 3600,
            },
            preference: { enabled: preference, policyVersion: 'APPROVED-TEST', revision: 1 },
            externalProcessingAllowed: false,
          };
        } else if (url.pathname.endsWith('/scopes/private/memories')) {
          if (req.method === 'POST') {
            memories = [
              {
                ...body,
                id: 'memory',
                scopeId: 'private',
                revision: 1,
                origin: 'USER_SUPPLIED',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                canManage: true,
              },
            ];
            value = memories[0];
            code = 201;
          } else value = { memories, nextOffset: null };
        } else if (url.pathname.endsWith('/meeting-search'))
          value = {
            results: [
              {
                id: 'meeting',
                resourceType: 'MEETING',
                title: 'Budget review',
                snippet: 'Budget evidence',
                meetingId: 'meeting',
                meetingTitle: 'Budget review',
                meetingDate: new Date().toISOString(),
                occurrenceId: null,
                evidence: {
                  type: 'MEETING_REVISION',
                  meetingId: 'meeting',
                  occurrenceId: null,
                  revision: 1,
                },
                navigation: '/meeting',
              },
            ],
            nextOffset: null,
            semantic: { available: false, degradedReason: 'DISABLED' },
            pagination: 'BOUNDED_LIVE_RANKING',
          };
        else if (url.pathname.endsWith('/evidence/resolve'))
          value = { results: [{ available: false }] };
        else if (url.pathname.endsWith('/meetings') || url.pathname.includes('/meetings?'))
          value = { meetings: [], nextCursor: null };
        else if (url.pathname.endsWith('/consent')) {
          decision = body;
          value = { id: 'receipt', decision: body.decision };
          code = 201;
        } else if (url.pathname.endsWith('/indexing'))
          value = {
            sessionId: 'session',
            occurrenceId: null,
            requested: true,
            revision: 1,
            state: 'BLOCKED',
            reason: 'TRANSCRIPT_SOURCE_UNAVAILABLE',
            producerAvailable: false,
            destination: 'MEETING',
            externalProcessingAllowed: false,
            canManage: true,
            policy: {
              version: 'APPROVED-TEST',
              notice: 'Synthetic participant notice.',
              indexingAllowed: true,
              maxAgeSeconds: 3600,
            },
            myDecisions: decision
              ? [
                  {
                    id: 'receipt',
                    purpose: decision.purpose,
                    decision: decision.decision,
                    policyVersion: decision.policyVersion,
                    decidedAt: new Date().toISOString(),
                  },
                ]
              : [],
          };
        else {
          res.writeHead(404).end(JSON.stringify({ error: { message: 'Unavailable' } }));
          return;
        }
        res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
      });
      server.on('connection', (s) => {
        sockets.add(s);
        s.on('close', () => sockets.delete(s));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      const row = page.getByRole('button', { name: '<script>Private plan</script>', exact: true });
      await row.locator('[data-status]').click();
      await page.getByRole('button', { name: 'Close document' }).click();
      await row.and(page.locator(':focus')).waitFor();
      await row.press('Enter');
      await page.getByRole('button', { name: 'Preview extracted text' }).click();
      await page
        .getByRole('blockquote')
        .filter({ hasText: '<script>Exact source text</script>' })
        .waitFor();
      assert.equal(await page.locator('script').count(), 1);
      await page.getByRole('button', { name: 'Close document' }).click();
      await page.getByRole('button', { name: 'Upload document', exact: true }).click();
      const destination = page.getByLabel('Destination', { exact: true });
      await destination.selectOption('private');
      await page
        .getByLabel('Choose a file or drop it here')
        .setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
      await page.getByText(/Select a nonempty file/).waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Upload', exact: true }).isDisabled(),
        true,
      );
      await page.getByRole('button', { name: 'Remove file' }).click();
      await destination.selectOption('create');
      await page.getByRole('dialog', { name: 'Create new destination' }).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await destination.inputValue(), 'private');
      await page
        .getByLabel('Choose a file or drop it here')
        .setInputFiles({ name: 'source.txt', mimeType: 'text/plain', buffer: upload });
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      await page
        .getByText('Upload complete. Security check pending. You can close this dialog.')
        .waitFor();
      await page
        .getByRole('dialog', { name: 'Upload document' })
        .getByRole('button', { name: 'Dismiss' })
        .click();
      await page.getByRole('button', { name: 'Agent memory', exact: true }).click();
      await page
        .getByText('Test notice: explicit memory only; no external processing.', { exact: false })
        .waitFor();
      assert.equal(
        requests.filter((r) => r.method === 'POST' && r.path.endsWith('/memories')).length,
        0,
      );
      await page.getByRole('button', { name: 'I allow personal memory under this policy' }).click();
      await page.getByLabel('Memory destination').selectOption('private');
      await page.getByLabel('Approved memory content').fill('Prefer concise updates.');
      await page
        .getByLabel('Expires at (your local time)')
        .fill(new Date(Date.now() + 1800000).toISOString().slice(0, 16));
      await page.getByRole('button', { name: 'Approve and save memory' }).click();
      await page.getByText('Approved memory saved.').waitFor();
      assert.deepEqual(memories[0].sources, []);
      await page.getByRole('button', { name: 'Across meetings', exact: true }).click();
      await page.getByLabel('Meeting knowledge query').fill('budget');
      await page.getByRole('button', { name: 'Search meetings', exact: true }).click();
      await page.getByRole('button', { name: 'View exact evidence' }).click();
      await page
        .getByText('This source is unavailable. Refresh the search to check current access.')
        .waitFor();
      await page.getByRole('button', { name: 'I agree to indexing', exact: true }).click();
      await page.getByRole('button', { name: 'Confirm consent' }).click();
      assert.equal(decision.purpose, 'TRANSCRIPT_INDEXING');
      assert.equal(decision.userId, undefined);
      await page.getByText('Indexing permission: blocked', { exact: true }).waitFor();
      await page.getByText('Finalized transcript knowledge', { exact: true }).click();
      await page.getByLabel('Transcript revision', { exact: true }).selectOption('1');
      await page.getByRole('button', { name: 'View exact transcript text' }).click();
      await page
        .getByRole('blockquote')
        .filter({ hasText: '<script>Original transcript 🙂</script>' })
        .waitFor();
      assert.equal(
        requests.some((r) => r.path.includes('/versions/transcript-v1/content')),
        true,
      );
      assert.equal(await page.locator('script').count(), 1);
      await page.getByRole('button', { name: 'Open corrected transcript evidence' }).click();
      await page.getByRole('button', { name: 'View exact transcript text' }).click();
      await page
        .getByRole('blockquote')
        .filter({ hasText: 'Corrected transcript revision two' })
        .waitFor();
      assert.equal(await page.getByLabel('Transcript revision', { exact: true }).inputValue(), '2');
      await page.getByRole('button', { name: 'Open unavailable transcript evidence' }).click();
      await page.getByRole('button', { name: 'View exact transcript text' }).click();
      await page
        .getByText('This exact transcript revision is unavailable.', { exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Disable indexing request', exact: true }).click();
      assert.equal(
        requests.some((r) => r.path.endsWith('/indexing') && r.method === 'PUT'),
        false,
      );
      await page.getByRole('button', { name: 'Keep indexing request' }).click();
      await page.getByRole('button', { name: 'Library', exact: true }).click();
      await page.getByRole('button', { name: 'Use an existing file' }).click();
      const picker = page.getByLabel('File to copy');
      await picker.selectOption('file');
      assert.equal(await picker.locator('option').count(), 2);
      const copy = page.getByRole('button', { name: 'Copy as new version' });
      await copy.click();
      await page.getByRole('dialog', { name: 'Use an existing file' }).getByRole('alert').waitFor();
      await copy.click();
      await page.getByText(/Version submitted/).waitFor();
      const copies = requests.filter((r) => r.path.endsWith('/versions/from-file'));
      assert.equal(copies.length, 2);
      assert.equal(copies[0].body.fileId, 'file');
      assert.ok(copies[0].body.requestId);
      assert.deepEqual(copies[0].body, copies[1].body);
      await page.getByRole('button', { name: 'Delete document', exact: true }).click();
      assert.equal(deleted, false);
      await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click();
      await page.getByText('Access removed. Cleanup is pending.', { exact: true }).waitFor();
      cleanup = 'COMPLETED';
      await page.getByRole('button', { name: 'Refresh cleanup status' }).click();
      await page.getByText('Online cleanup verified.', { exact: true }).waitFor();
      const accessibility = await new AxeBuilder({ page })
        .disableRules(['color-contrast'])
        .analyze();
      assert.deepEqual(accessibility.violations, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      for (const s of sockets) s.destroy();
      if (server) await new Promise((r) => server.close(r));
      await rm(temp, { recursive: true, force: true });
    }
  },
);
