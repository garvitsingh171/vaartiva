import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

test('browser: room chat retry, scroll anchoring, participant filtering and caption display', async (t) => {
  const js = execFileSync(
    'bun',
    ['build', 'tests/meeting-panels.fixture.jsx', '--target=browser'],
    { maxBuffer: 8_000_000 },
  );
  const css = ['../../packages/design-tokens/tokens.css', 'src/app/room.css', 'src/app/call.css']
    .map((p) => readFileSync(p, 'utf8'))
    .join('\n');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(9000);
  const messages = Array.from({ length: 52 }, (_, i) => ({
    id: 'msg' + i,
    authorIdentity: 'g_' + (i % 2),
    createdAt: '2026-12-14T10:00:00Z',
    body: 'Review point ' + i,
    sequence: String(i + 1),
  }));
  const events = messages.slice(0, 32).map((m, i) => ({
    ...m,
    identity: m.authorIdentity,
    kind: 'FINAL',
    text: 'Discussion ' + i,
    startedAt: new Date(Date.parse(m.createdAt) + i * 1000).toISOString(),
  }));
  const posted = [];
  const cursors = [];
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== 'http://127.0.0.1') return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<!doctype html><html lang="en"><meta charset="utf-8"><title>Meeting test</title><style>*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui}button,input,textarea,select{font:inherit}p,h1,h2,h3{margin:0}.overflow-y-auto{overflow-y:auto}[hidden]{display:none!important}.sr-only{position:absolute;overflow:hidden;width:1px;height:1px}svg{width:20px;height:20px}' +
          css +
          '</style><div id="root"></div><script src="/room.js"></script></html>',
      });
    if (url.pathname === '/room.js')
      return route.fulfill({ contentType: 'application/javascript', body: js });
    if (url.pathname.endsWith('/events')) return route.fulfill({ json: { events } });
    if (url.pathname.endsWith('/captions')) return route.fulfill({ json: { partials: [] } });
    if (url.pathname.endsWith('/transcription'))
      return route.fulfill({ json: { requested: true, providerAvailable: true, state: 'ACTIVE' } });
    if (url.pathname !== '/meeting/chat') return route.fulfill({ status: 404 });
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData());
      posted.push(body);
      if (posted.length === 1) return route.fulfill({ status: 503 });
      return route.fulfill({
        json: {
          ...messages.at(-1),
          id: 'final',
          authorIdentity: 'g_0',
          sequence: '53',
          body: body.body,
        },
      });
    }
    if (url.searchParams.has('after')) cursors.push(url.searchParams.get('after'));
    return route.fulfill({
      json: {
        messages: url.searchParams.has('before')
          ? messages.slice(0, 2).reverse()
          : url.searchParams.has('after')
            ? []
            : messages.slice(2).reverse(),
      },
    });
  });
  await page.goto('http://127.0.0.1/');
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name: 'Message' });
  const list = page.locator('.chat-scroll');
  await page.locator('.chat-thread li').nth(49).waitFor();
  await list.evaluate((el) => (el.scrollTop = 0));
  const top = () =>
    page.locator('[data-message="msg2"]').evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await btn('Load older').click();
  await page.locator('[data-message="msg0"]').waitFor();
  assert.ok(Math.abs((await top()) - before) < 2);
  await page.waitForResponse((response) => response.url().includes('/chat?after='));
  assert.equal(cursors[0], '52');
  await input.fill('Test');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal(posted.length, 0);
  const text = '<img src=x> 👋\nhttps://example.invalid/' + 'q'.repeat(900);
  await input.fill(text);
  await input.press('Enter');
  await btn('Retry send').waitFor();
  assert.equal(await input.inputValue(), text);
  await btn('Retry send').click();
  await page.locator('[data-message=final]').waitFor();
  assert.equal(posted.length, 2);
  assert.equal(posted[0].requestId, posted[1].requestId);
  assert.equal(await page.locator('.chat-thread img').count(), 0);
  assert.equal(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  const select = page.getByLabel('Room panel', { exact: true });
  assert.equal(await select.count(), 0);
  await btn('Participants').click();
  const people = page.locator('.people-scroll');
  assert.equal(await people.locator('.person-row').count(), 80);
  assert.equal(await people.locator('.person-actions').count(), 0);
  await people.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.ok(await people.evaluate((el) => el.scrollTop > 0 && el.clientWidth >= el.scrollWidth));
  const search = page.getByRole('searchbox');
  await search.fill('Kim');
  assert.equal(await people.locator('.person-row').count(), 1);
  await btn('Clear search').click();
  await btn('Transcript').click();
  await btn('Show live captions').click();
  await page.getByLabel('Live captions').getByText('Discussion 31', { exact: false }).waitFor();
  const history = page.getByLabel('Finalized segments');
  assert.ok(await history.evaluate((el) => el.scrollHeight > el.clientHeight));
  const query = page.getByRole('searchbox', { name: 'Search loaded transcript' });
  await query.fill('discussion 31');
  assert.equal(await history.getByRole('listitem').count(), 1);
  await query.fill('No matching phrase');
  await page.getByText('0 matching segments in the loaded transcript.').waitFor();
  await page.getByLabel('Live captions').getByText('Discussion 31', { exact: false }).waitFor();
  await query.clear();
  await history.evaluate((el) => (el.scrollTop = 0));
  if (process.env.VAARTIVA_TEST_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.VAARTIVA_TEST_SCREENSHOTS, 'call-transcript-sample.png'),
    });
  await btn('Hide live captions').click();
  assert.equal(await page.locator('.live-captions p:visible').count(), 0);
});
