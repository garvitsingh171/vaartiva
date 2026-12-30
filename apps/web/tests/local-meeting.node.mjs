// Explicit opt-in. Creates two synthetic accounts, an organization and a meeting
// on the local development stack. The intended SMTP sink is local Mailpit.
import { chromium } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
if (process.env.VAARTIVA_LOCAL_MEETING !== '1')
  throw Error('Requires the local Vaartiva and Mailpit stack. Set VAARTIVA_LOCAL_MEETING=1.');
function localOrigin(port) {
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('Invalid loopback port');
  return 'http://localhost:' + port;
}
const root = localOrigin(process.env.VAARTIVA_LOCAL_WEB_PORT ?? '3000');
const mail = localOrigin(process.env.VAARTIVA_LOCAL_MAILPIT_PORT ?? '8025');
const inbox = (path) => fetch(mail + '/api/v1/' + path, { redirect: 'error' });
const dir = mkdtempSync(join(tmpdir(), 'vaartiva-meeting-'));
assert.ok((await inbox('info')).ok);
const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
async function call(ctx, path, data) {
  const res = await ctx.request.fetch(root + path, {
    headers: { Origin: root },
    method: data ? 'POST' : 'GET',
    maxRedirects: 0,
    data,
  });
  if (!res.ok()) {
    const action = path.split('/').filter(Boolean).at(-1);
    console.error('Local request failed', action, res.status());
    throw Error('Unexpected response');
  }
  return res.json().catch(() => null);
}
async function user(name) {
  const ctx = await browser.newContext({ baseURL: root, viewport: { width: 1440, height: 940 } });
  ctx.setDefaultTimeout(30000);
  const email = 'ux-' + crypto.randomUUID() + '@example.test',
    password = crypto.randomUUID() + '!Aa5';
  await call(ctx, '/api/auth/sign-up/email', {
    name,
    email,
    password,
    callbackURL: '/verify-email?verified=1',
  });
  for (let i = 0; i < 20; i++) {
    const { messages } = await (await inbox('search?query=to:' + encodeURIComponent(email))).json();
    const hit = messages.find((m) => m.To.some((t) => t.Address === email));
    if (hit) {
      const msg = await (await inbox('message/' + encodeURIComponent(hit.ID))).json();
      const link = msg.Text.split(/\s+/).find((word) =>
        word.startsWith(root + '/api/auth/verify-email?'),
      );
      assert.ok(link);
      assert.equal((await ctx.request.get(link, { maxRedirects: 0 })).status(), 302);
      break;
    }
    await wait(250);
  }
  await call(ctx, '/api/auth/sign-in/email', { email, password });
  return ctx;
}
const snap = async (page, name) =>
  page.screenshot({
    path: join(dir, name + '.png'),
    animations: 'disabled',
    maskColor: '#857780',
    mask: [page.locator('.meeting-links input[readonly],#guest-link')],
  });
const btn = (p, name) => p.getByRole('button', { name, exact: true });
let host, meet, path, sid, p;
try {
  host = await user('Jamie Lane');
  const org = await call(host, '/api/business/workspaces', { name: 'Fieldwork Design' });
  const home = '/workspaces/' + org.id;
  const dash = await host.newPage();
  meet = await call(host, '/api/business' + home + '/meetings', {
    title: 'Design review',
    requirePasscode: false,
  });
  path = '/api/business/meetings/' + meet.id;
  sid = (await call(host, path + '/media-session/start', {})).sessionId;
  const member = await user('Taylor Fox');
  const guest = await browser.newContext({ baseURL: root, viewport: { width: 1024, height: 850 } });
  const v = await member.newPage(),
    g = await guest.newPage();
  for (const tab of [g, v]) {
    tab.setDefaultTimeout(30000);
    tab.on('response', (r) => {
      if (r.status() >= 500)
        console.log(
          'participant response',
          r.status(),
          new URL(r.url()).pathname.split('/').at(-1),
        );
    });
  }
  const join = await call(host, path + '/guest-invitations', {});
  await g.goto(join.url);
  await g.locator('#guest-name').fill('Sam Guest');
  await snap(g, 'guest-preview');
  await btn(g, 'Request admission').click();
  await g
    .getByText(/Waiting for host/i)
    .first()
    .waitFor();
  await snap(g, 'waiting-no-host');
  console.log('guest waiting without host');
  await v.goto(meet.invitation.joinUrl);
  await v.getByText('Taylor Fox').first().waitFor();
  await snap(v, 'invitee');
  await btn(v, 'Request to join').click();
  await v
    .getByText(/Waiting for host/i)
    .first()
    .waitFor();
  const admissions = await call(host, path + '/admissions');
  assert.equal(admissions.admissions.length, 1);
  await call(host, path + '/admissions/' + admissions.admissions[0].id + '/admit', {});
  await btn(v, 'Join meeting').first().waitFor();
  await snap(v, 'admission');
  await v.goto(meet.invitation.joinUrl);
  await v.waitForURL('**/join?meetingId=*&admissionId=*');
  await btn(v, 'Join meeting').first().waitFor();
  await v.reload();
  await btn(v, 'Join meeting').first().waitFor();
  console.log('existing admission survives link reentry and refresh');
  await v.route('**/media-token', (r) => r.abort('connectionfailed'), { times: 1 });
  await btn(v, 'Join meeting').first().click();
  await btn(v, 'Retry connection').waitFor();
  await snap(v, 'retry');
  await btn(v, 'Retry connection').click();
  await v.locator('.room-header').getByText('Connected', { exact: true }).waitFor();
  console.log('registered connected before host after retry');
  await snap(v, 'joined-first');

  await dash.goto(home);
  const open = dash.getByRole('link', { name: 'Open hub' }).first();
  [p] = await Promise.all([host.waitForEvent('page'), open.click()]);
  p.on('response', (r) => {
    if (r.status() >= 400)
      console.log('response', r.status(), new URL(r.url()).pathname.split('/').at(-1));
  });
  await btn(p, 'Join meeting').first().waitFor();
  await snap(p, 'hub');
  await btn(p, 'Join meeting').first().click();
  await p.waitForURL('**/meet/*');
  await p
    .getByText(/On entry/)
    .first()
    .waitFor();
  await snap(p, 'lobby');
  await btn(p, 'Join meeting').first().click();
  const connected = p.locator('.room-header').getByText('Connected', { exact: true });
  await connected.waitFor();
  await snap(p, 'live');
  console.log('host connected');
  await btn(p, 'Participants').first().click();
  const waiting = p.getByRole('region', { name: 'Waiting room' });
  await waiting.getByText('Sam Guest').waitFor();
  await snap(p, 'waiting');
  await btn(waiting, 'Admit').click();
  await btn(g, 'Join meeting').first().waitFor();
  await p.getByText(/Admitted · Not connected/).waitFor();
  await snap(p, 'admitted-absent');
  await btn(g, 'Join meeting').first().click();
  await g.locator('.room-header').getByText('Connected', { exact: true }).waitFor();
  await p.getByText(/In this meeting · 3/).waitFor();
  await snap(p, 'people');
  await p.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await snap(p, 'people-dark');
  await p.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await btn(p, 'Invite and share').first().click();
  await btn(p, 'Create meeting link').waitFor();
  await btn(p, 'Create meeting link').click();
  await btn(p, 'Copy meeting link').waitFor();
  await host.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: root });
  await p.bringToFront();
  await btn(p, 'Copy meeting link').click();
  assert.ok(
    await p.evaluate(
      async () =>
        (await navigator.clipboard.readText()) ===
        document.querySelector('.meeting-links input[readonly]').value,
    ),
  );
  await p.getByText('Meeting link copied.').waitFor();
  const unjoinedEmail = 'test-' + crypto.randomUUID() + '@example.test';
  await p.locator('.meeting-links textarea').fill(unjoinedEmail);
  await btn(p, 'Send invitations').click();
  await p.getByText('Accepted for sending', { exact: false }).first().waitFor();
  await snap(p, 'links');
  assert.ok([403, 404].includes((await member.request.get(path + '/access-links')).status()));
  assert.ok(
    [401, 403, 404].includes(
      (await guest.request.get(path + '/transcription/events?sessionId=' + sid)).status(),
    ),
  );
  await btn(p, 'Show captions').first().click();
  await p
    .locator('.live-captions')
    .getByText(/transcription|captions/i)
    .first()
    .waitFor();
  await btn(p, 'Hide captions').first().click();
  console.log('personal captions and restricted resources checked');
  for (const target of [g, v]) {
    if (!(await btn(target, 'Show captions').first().isVisible()))
      await btn(target, 'More actions').click();
    await btn(target, 'Show captions').first().click();
    await target
      .locator('.live-captions')
      .getByText(/caption|transcription/i)
      .first()
      .waitFor();
    await snap(target, target === g ? 'guest-captions' : 'registered-captions');
  }
  await btn(p, 'Meeting work').first().click();
  await p.locator('.meeting-work').first().waitFor();
  const dock = p.locator('.work-dock .meeting-work');
  await dock.getByPlaceholder('Add an agenda item').fill('Review session goals');
  await btn(dock, 'Add item').click();
  await dock
    .getByText(/Review session goals/)
    .first()
    .waitFor();
  await snap(p, 'work');
  for (const name of ['Notes', 'Decisions', 'Files', 'Tasks', 'Whiteboard', 'Agenda']) {
    const select = dock.locator('.meeting-section-picker select');
    if (await select.isVisible()) await select.selectOption(name);
    else await btn(dock, name).first().click();
    await p.locator('.work-dock [data-tool="' + name + '"]').waitFor();
    await connected.waitFor();
    if (name === 'Notes') {
      await dock.getByLabel('Shared meeting notes').fill('Next step: a short user study.');
    }
    console.log('opened', name);
  }
  await btn(p, 'Polls').first().click();
  await p.getByRole('heading', { name: 'Polls' }).first().waitFor();
  await connected.waitFor();
  console.log('work panels switched');
  const newHub = host.waitForEvent('page', { timeout: 6000 });
  await btn(p, 'Open hub').first().click();
  const other = await newHub;
  await btn(other, 'Return to meeting').waitFor();
  if (
    !(await other
      .getByText(/Review session goals/)
      .first()
      .isVisible())
  ) {
    const agenda = btn(other, 'Agenda').first();
    if (await agenda.isVisible()) await agenda.click();
  }
  await other
    .getByText(/Review session goals/)
    .first()
    .waitFor();
  await snap(other, 'sync');
  await btn(other, 'Notes').first().click();
  await other.waitForFunction(() =>
    document
      .querySelector('textarea[aria-label="Shared meeting notes"]')
      ?.value.includes('short user study'),
  );
  await btn(other, 'Tasks').first().click();
  await btn(other, 'Create task').first().click();
  await other.getByLabel('Task title').fill('Book the design studio');
  await btn(other, 'Save task').first().click();
  await other.getByRole('heading', { name: 'Book the design studio' }).first().waitFor();
  await btn(p, 'Meeting work').first().click();
  await btn(dock, 'Tasks').first().click();
  await dock.getByText('Book the design studio', { exact: true }).first().waitFor();
  await snap(p, 'task');
  console.log('notes and task synchronized across tabs');
  await btn(other, 'Return to meeting').click();
  await connected.waitFor();
  await other.close();
  console.log('people, links, captions and work checked');
  await connected.waitFor();

  await dash.bringToFront();
  const popup = host.waitForEvent('page', { timeout: 4000 }).catch(() => null);
  await open.click();
  const hub = await popup;
  console.log('hub opened', !!hub, 'original still connected', await connected.isVisible());
  {
    assert.ok(hub);
    await hub.getByText('Meeting hub', { exact: true }).first().waitFor();
    await snap(hub, 'separate-hub');
    await connected.waitFor();
    await hub.close();
    await p.bringToFront();
    await p.setViewportSize({ width: 390, height: 844 });
    await btn(p, 'More actions').click();
    const more = host.waitForEvent('page');
    await btn(p, 'Open meeting hub').click();
    const last = await more;
    await btn(last, 'Return to meeting').waitFor();
    await last.close();
    await connected.waitFor();
    await p.setViewportSize({ width: 1440, height: 940 });
    await btn(p, 'Participants').first().click();
    await g.close();
    await p
      .getByText(/Disconnected · 1/)
      .first()
      .waitFor();
    await p.getByText(/In this meeting · 2/).waitFor();
    await p.getByText('Invited by email', { exact: true }).click();
    await p.getByText('Invited — not joined · 1').waitFor();
    await p.locator('.room-people').getByText(unjoinedEmail, { exact: true }).waitFor();
    await snap(p, 'disconnected');
    console.log('narrow overflow hub and guest disconnection passed');
    await btn(p, 'More actions').click();
    const roster = p.waitForResponse((r) => new URL(r.url()).pathname === path + '/agents');
    await btn(p, 'Meeting AI agents').click();
    assert.equal((await roster).status(), 200);
    await connected.waitFor();
    console.log('on-demand agent roster loaded');
  }
  console.log('Meeting checks passed. Evidence in', dir);
} catch (error) {
  const line = error.stack?.split('\n').find((line) => line.includes('local-meeting.node.mjs'));
  console.error('Meeting check failed', error.name, line ?? '');
  process.exitCode = 1;
} finally {
  try {
    if (sid) await call(host, path + '/media-session/end', { expectedSessionId: sid });
  } finally {
    await browser.close();
  }
}
