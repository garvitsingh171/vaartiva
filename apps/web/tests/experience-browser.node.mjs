import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';
import { aiSettingsFixture } from './workspace-ai-fixture.mjs';

// Exercise the production CSS and App Router on loopback. All data requests are intercepted.
const home = '/workspaces/studio';
const directory = home + '/meetings';
const selected = directory + '/m0?occurrence=o1';
const routes = {
  landing: '/',
  signin: '/sign-in',
  workspace: home,
  meetings: directory,
  schedule: directory + '/m0',
  join: '/join#token=fixture',
  signup: '/sign-up',
  forgot: '/forgot-password',
  reset: '/reset-password',
  verify: '/verify-email',
  account: '/settings',
  team: home + '/members',
  settings: home + '/settings',
  ai: home + '/settings?view=ai',
  create: '/workspaces/new',
  invite: '/invitations/accept',
  closed: '/account-closed',
  guests: '/meetings/m1/guests',
  management: directory + '/m1',
  live: '/meet/m1',
  detail: directory + '/m2',
  missing: '/missing',
  empty: home,
  member: home,
  long: home,
  fail: home,
  index: '/workspaces',
  knowledge: home + '?view=knowledge',
  collaboration: home + '?view=collaboration',
  integrations: home + '/settings?view=integrations',
  cohost: selected,
  attendee: selected,
};

const profile = {
  id: 'alex',
  displayName: 'Alex Chen',
  email: 'alex@example.test',
  emailVerified: true,
};
const occurrence = {
  id: 'o1',
  meetingId: 'm0',
  title: 'Design critique',
  status: 'SCHEDULED',
  version: 3,
  recurrenceKey: '2027-01-05',
  startsAt: '2027-01-05T04:30:00Z',
  endsAt: '2027-01-05T05:30:00Z',
  timezone: 'Asia/Kolkata',
};
const meetings = [
  'Design critique',
  'Product planning',
  'Research debrief',
  'Prototype review',
  'Weekly sync',
  'Team retrospective',
].map((title, index) => ({
  id: 'm' + index,
  workspaceId: 'studio',
  meetingId: '12345678' + index,
  title,
  version: 1,
  meetingType: index % 2 ? 'INSTANT' : 'SCHEDULED',
  status: ['SCHEDULED', 'IN_PROGRESS'][index] ?? 'ENDED',
  myRole: 'HOST',
  requiresPasscode: true,
  organizerName: profile.displayName,
  createdAt: '2026-12-20T10:00:00Z',
  scheduledAt: index === 0 ? occurrence.startsAt : null,
}));

function fixtures(view) {
  const space = {
    id: 'studio',
    type: 'ORGANIZATION',
    role: ['member', 'cohost'].includes(view) ? 'MEMBER' : 'OWNER',
    createdAt: '2026-02-02T12:30:00Z',
    name: view === 'long' ? 'W'.repeat(100) : 'Fieldwork Studio',
  };
  const guest = {
    createdAt: '2026-12-20T03:10:12Z',
    id: 'guest',
    guestId: 'guest',
    meetingId: 'm1',
    displayName: 'Alex',
    status: 'PENDING',
  };
  const speech = {
    sessionId: 'session',
    meetingId: 'm1',
    policyVersion: 'TEST',
    notice: 'Synthetic consent notice.',
    allowed: true,
    enabled: false,
    canManage: false,
    decision: 'UNKNOWN',
    revision: '0',
  };
  return {
    '/api/auth/get-session':
      view === 'signed'
        ? {
            session: { id: 'session', userId: profile.id },
            user: { id: profile.id, email: profile.email, emailVerified: true },
          }
        : null,
    ...(view === 'assistant' && {
      '/meetings/m1/assistant': {
        session: {
          sessionId: 'session',
          meetingId: 'm1',
          workspaceId: 'studio',
          startedAt: '2026-12-14T10:00:00Z',
          ended: false,
          canManage: false,
          allowed: true,
          state: 'CONNECTED',
          identity: 'ai_session_1',
          generation: 1,
        },
        available: true,
        voiceAvailable: false,
      },
      '/meetings/m1/assistant/speech': speech,
      '/meetings/m1/assistant/context': { ...speech, enabled: true },
      '/meetings/m1/transcription/captions': { partials: [] },
      '/meetings/m1/assistant/interactions': {
        interactions: [
          {
            id: 'i',
            prompt: 'Which prototypes should we review first?',
            response: null,
            status: 'GENERATING',
            sources: [],
            createdAt: '2026-12-14T10:00:03Z',
          },
        ],
      },
    }),
    ...(view === 'providers' && {
      [home + '/integrations']: {
        connections: [],
        connectors: [
          {
            id: 'github',
            name: 'GitHub',
            description: 'Review repositories and propose issues.',
            enabled: true,
            simulation: true,
            capabilities: [{ sideEffect: 'read', description: 'Read selected repositories' }],
          },
          {
            id: 'slack',
            name: 'Slack',
            description: 'Review messages and prepare updates.',
            enabled: false,
            simulation: false,
            capabilities: [{ sideEffect: 'read', description: 'Read authorized channels' }],
          },
          ...[
            ['google-calendar', 'Google Calendar', 'Review upcoming events.'],
            ['google-drive', 'Google Drive', 'Find files shared with your account.'],
            ['google-meet', 'Google Meet', 'Discover completed meetings.'],
            ['gmail', 'Gmail', 'Prepare email drafts.'],
            ['zoom-rtms', 'Zoom', 'Review meeting connections.'],
            ['notion', 'Notion', 'Review accessible pages.'],
            ['jira', 'Jira', 'Prepare issues for review.'],
            ['vaartiva-tasks', 'Vaartiva Tasks', 'Create internal tasks after approval.'],
          ].map(([id, name, description]) => ({
            id,
            name,
            description,
            simulation: !['jira', 'vaartiva-tasks'].includes(id),
            enabled: id !== 'jira',
            ...(id === 'jira' ? { setupIssue: 'CREDENTIALS_REQUIRED' } : {}),
            capabilities: [],
          })),
        ],
      },
      [home + '/action-proposals']: { proposals: [] },
    }),
    ...{
      [home + '/tasks']: {
        counts: { TODO: 1, IN_PROGRESS: 1, DONE: 1, CANCELED: 0 },
        nextCursor: null,
        capabilities: { create: true, manage: true },
        myMembershipId: 'u',
        members: [{ id: 'u', name: profile.displayName }],
        tasks: ['TODO', 'IN_PROGRESS', 'DONE'].map((status, i) => ({
          id: 't' + i,
          title: ['Prepare research questions', 'Review prototypes', 'Invite the team'][i],
          status,
          assignee: i === 1 ? null : { name: profile.displayName, active: true },
          priority: i === 0 ? 'HIGH' : 'MEDIUM',
          capabilities: { transition: true, update: true, manage: true },
        })),
      },
    },
    '/me': profile,
    '/me/settings': { theme: 'SYSTEM', timezone: occurrence.timezone },
    '/me/workspaces/initialize': space,
    '/me/privacy/exports': { items: [] },
    '/workspaces': {
      workspaces: [space, { ...space, id: 'personal', name: 'My workspace', type: 'PERSONAL' }],
      nextCursor: null,
    },
    [home]: space,
    [home + '/settings/ai']: aiSettingsFixture({ canManage: view !== 'member' }),
    [home + '/settings/ai/history']: { changes: [] },
    [directory]: { meetings: view === 'empty' ? [] : meetings, nextCursor: null },
    [directory + '/upcoming']: { occurrences: view === 'empty' ? [] : [occurrence] },
    '/meetings/m0': {
      ...meetings[0],
      myRole: view === 'attendee' ? 'PARTICIPANT' : view === 'cohost' ? 'CO_HOST' : 'HOST',
      schedule: {
        version: 1,
        localDate: occurrence.recurrenceKey,
        localTime: '10:00',
        timezone: occurrence.timezone,
        durationMinutes: 60,
        recurrence: {
          frequency: 'WEEKLY',
          interval: 1,
          end: { type: 'COUNT', count: 4 },
          daysOfWeek: ['TU'],
        },
      },
      occurrences: [occurrence],
    },
    '/meetings/m0/occurrences/o1': occurrence,
    '/meetings/m1/agenda': { items: [], readOnly: false, revision: 1 },
    '/meetings/m1': view === 'restricted' ? { ...meetings[1], myRole: 'PARTICIPANT' } : meetings[1],
    '/meetings/m1/transcription': {
      sessionId: 'session',
      occurrenceId: null,
      requested: false,
      revision: 0,
      canManage: false,
      myDecision: 'UNKNOWN',
      consentRevision: '0',
      activeStreams: 0,
      providerAvailable: false,
      state: 'DISABLED',
      policy: null,
    },
    [home + '/files']: {
      capabilities: { create: true },
      files: [
        {
          id: 'sample-file',
          displayName: 'Workshop brief.pdf',
          sizeBytes: 51200,
          contentType: 'application/pdf',
          status: 'READY',
          uploader: { id: 'alex', name: profile.displayName, active: true },
          createdAt: '2026-12-22T12:00:00Z',
          capabilities: { manage: false },
          commentCount: 2,
        },
      ],
      nextOffset: null,
      maxFileBytes: 5242880,
    },
    [home + '/mentions']: { mentions: [], nextOffset: null },
    '/meetings/m2': meetings[2],
    '/meetings/m2/agenda': { items: [], readOnly: true, revision: 1 },
    '/meetings/m2/decisions': {
      decisions: [],
      nextBefore: null,
      capabilities: { create: false, manage: false },
    },
    [home + '/members']: {
      members: [{ ...profile, userId: profile.id, membershipId: 'u', role: 'OWNER' }],
      nextCursor: null,
    },
    [home + '/invitations']: { invitations: [], nextCursor: null },
    '/me/notifications': { notifications: [], unreadCount: 0, nextCursor: null },
    [home + '/activity']: {
      activities: [
        {
          id: 'a',
          eventType: 'decision.changed',
          meetingId: 'm2',
          workspaceId: 'studio',
          createdAt: '2026-12-25T14:00:00Z',
        },
      ],
      nextCursor: null,
    },
    '/guest/invitations/inspect': { status: 'VALID', meetingTitle: occurrence.title },
    '/guest/invitations/redeem': guest,
    '/guest/admission': guest,
    '/meetings/m1/guests': {
      guests:
        view === 'queue'
          ? [guest, { ...guest, id: 'guest2', guestId: 'guest2', displayName: 'Taylor' }]
          : [],
      nextCursor: null,
    },
    '/meetings/m1/guest-invitations': { invitations: [], nextCursor: null },
    '/meetings/m1/admissions': { admissions: [] },
    [home + '/knowledge/deletions']: { operations: [], nextOffset: null },
    [home + '/knowledge/scopes']: { scopes: [], nextOffset: null },
    [home + '/knowledge/library']: {
      documents:
        view === 'documents'
          ? ['Research notes', 'Fieldwork plan'].map((title, i) => ({
              id: 'doc' + i,
              title,
              category: 'PERSONAL',
              presentation: 'ORIGINAL',
              activeVersionId: 'v' + i,
              createdAt: '2026-12-14T10:00:03Z',
              latestVersion: { id: 'v' + i, number: 1, status: 'READY', sizeBytes: 4282 },
            }))
          : [],
      nextOffset: null,
    },
  };
}

async function preview(t) {
  const server = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '0'],
    {
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: '1',
        API_INTERNAL_URL: 'http://127.0.0.1:49876',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'exit');
      server.kill('SIGTERM');
      await exit;
    }
  });
  let output = '';
  for (const stream of [server.stdout, server.stderr])
    stream.on('data', (chunk) => {
      output += chunk;
    });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && server.exitCode === null) {
    const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (address && output.includes('Ready in')) return address;
    await delay(100);
  }
  assert.fail('Build the web app before running the experience suite.\n' + output);
}

const screenshots = process.env.VAARTIVA_TEST_SCREENSHOTS;
async function inspect(page, name) {
  if (screenshots) await page.screenshot({ path: join(screenshots, name + '.png') });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  assert.deepEqual(
    results.violations.map((v) => [v.id, v.nodes[0].target]),
    [],
    name,
  );
}

async function checkLayout(page, view) {
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, theme);
    for (const width of [1366, 1920, 1440, 1280, 1024, 768, 390, 360]) {
      await page.setViewportSize({ width, height: width === 1366 ? 768 : 844 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(
        overflow <= 0,
        view + ' overflows by ' + overflow + 'px at ' + width + 'px in ' + theme,
      );
      if (view === 'detail' && width <= 390) {
        const wrapped = await page
          .locator('.meeting-work .view-options > *')
          .evaluateAll((controls) =>
            controls
              .filter((control) => {
                const label = document.createRange();
                label.selectNodeContents(control.firstChild);
                return label.getClientRects().length > 1;
              })
              .map((control) => control.textContent),
          );
        assert.deepEqual(wrapped, [], 'Keep mobile meeting controls legible at ' + width);
      }
      if (theme === 'light' && width === 1366) await inspect(page, 'after-' + view);
      if (theme === 'dark' && width === 390) await inspect(page, 'after-' + view + '-dark');
    }
  }
}

test(
  'production pages reflow in both themes and preserve keyboard, admission and scheduling behavior',
  { timeout: 240000 },
  async (t) => {
    const origin = await preview(t);
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext({
      baseURL: origin,
      reducedMotion: 'reduce',
      locale: 'en-US',
      timezoneId: 'Asia/Kolkata',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    const expectedFailures = new Set([origin + routes.missing]);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      if (m.text().startsWith('Failed to load resource') && expectedFailures.has(m.location().url))
        return;
      errors.push(m.text() + ' at ' + m.location().url);
    });
    let data, failOnce, disconnectOnce, calls, pendingSchedule;
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!/^\/(me\b|api\/|privacy\/deletion\/receipt)/.test(url.pathname)) return route.continue();
      const path = url.pathname.replace(/^\/api\/business/, '');
      calls++;
      if (path === '/me' && new URL(route.request().frame().url()).pathname === '/join') {
        expectedFailures.add(url.href);
        return route.fulfill({ status: 401, json: {} });
      }
      if (path === '/api/auth/pending-registration') return route.fulfill({ json: {} });
      if (path.endsWith('/access-links')) return route.fulfill({ json: { links: [] } });
      if (path === directory && route.request().method() === 'POST') {
        return route.fulfill({
          status: 201,
          json: {
            ...meetings[1],
            id: 'instant',
            status: 'SCHEDULED',
            title: route.request().postDataJSON().title,
            invitation: {
              joinUrl: 'https://example.test/join#meeting=fixture',
              passcode: 'TEST-ONLY',
            },
          },
        });
      }
      if (path === '/meetings/m0' && route.request().method() === 'PATCH')
        return route.fulfill({
          json: { ...meetings[0], ...route.request().postDataJSON(), version: 2 },
        });
      if (path.endsWith('/events')) return route.fulfill({ status: 204 });
      if (path === disconnectOnce) {
        disconnectOnce = null;
        expectedFailures.add(url.href);
        return route.abort('internetdisconnected');
      }
      if (path === failOnce) {
        failOnce = null;
        expectedFailures.add(url.href);
        return route.fulfill({ status: 503, json: { error: { message: 'Try again.' } } });
      }
      if (path === directory + '/upcoming' && pendingSchedule) await pendingSchedule.promise;
      if (
        path === home + '/knowledge/library' &&
        url.searchParams.get('query') === 'Missing' &&
        url.searchParams.get('category') === 'MEETING' &&
        url.searchParams.get('status') === 'QUARANTINED'
      )
        return route.fulfill({ json: { documents: [], nextOffset: null } });
      if (Object.hasOwn(data, path)) return route.fulfill({ json: data[path] });
      expectedFailures.add(url.href);
      return route.fulfill({ status: 403, json: { error: { message: 'Access unavailable.' } } });
    });

    const button = (name) => page.getByRole('button', { name, exact: true });
    const enter = (name) => button(name).press('Enter');
    const key = (value) => page.keyboard.press(value);
    const focus = (locator) => locator.and(page.locator(':focus')).waitFor();
    async function visit(view, path = routes[view]) {
      data = fixtures(view);
      calls = 0;
      failOnce = view === 'fail' ? directory + '/upcoming' : null;
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.locator('h1').first().waitFor();
    }

    for (const view of Object.keys(routes)) {
      await t.test(view, async (t) => {
        await visit(view);
        const metrics = await page.evaluate(() => ({
          height: document.body.scrollHeight,
          scriptKiB: Math.round(
            performance
              .getEntriesByType('resource')
              .filter((entry) => entry.initiatorType === 'script' && entry.name.includes('.js'))
              .reduce((total, entry) => total + entry.encodedBodySize, 0) / 1024,
          ),
        }));
        t.diagnostic(JSON.stringify({ view, calls, ...metrics }));
        if (view === 'guests') {
          await page.getByText('No one is waiting.').waitFor();
          await button('Join meeting').waitFor();
          assert.equal(await page.locator('.room-shell').count(), 0);
        }
        if (view === 'index') await page.waitForURL(home);
        if (view === 'member') assert.equal(await button('Create meeting').count(), 0);
        if (view === 'attendee') {
          assert.equal(await button('Manage occurrence').count(), 0);
          assert.equal(await button('Start meeting').count(), 0);
        }
        if (view === 'empty') await page.getByText('No upcoming scheduled meetings.').waitFor();
        if (view === 'fail')
          await page.getByText('Could not load upcoming meetings.', { exact: false }).waitFor();
        await checkLayout(page, view);
        if (view === 'fail') {
          const schedule = page.getByRole('region', { name: 'Meeting schedule' });
          const alert = schedule.getByRole('alert');
          await alert.filter({ hasText: 'Could not load upcoming meetings.' }).waitFor();
          pendingSchedule = Promise.withResolvers();
          try {
            await enter('Retry');
            await schedule.getByText('Loading schedule…').waitFor();
            assert.equal(await schedule.getByText('No upcoming scheduled meetings.').count(), 0);
            await inspect(page, 'key-loading');
          } finally {
            pendingSchedule.resolve();
            pendingSchedule = null;
          }
          await schedule.getByText(occurrence.title).waitFor();
          assert.equal(await alert.count(), 0);
          assert.equal(await page.getByRole('main').getByRole('alert').count(), 0);
        }
        assert.deepEqual(errors.splice(0), [], view);
      });
    }

    await t.test(
      'workspace AI settings navigation, confirmation and member disclosure',
      async () => {
        await visit('settings');
        await page
          .getByRole('navigation', { name: 'Workspace settings', exact: true })
          .getByRole('link', { name: 'AI & Intelligence', exact: true })
          .click();
        await page.getByRole('heading', { name: 'AI & Intelligence', exact: true }).waitFor();
        await page
          .getByRole('switch', { name: 'Vaartiva AI meeting participation', exact: true })
          .check();
        await button('Review and save').click();
        const review = page.getByRole('dialog', { name: 'Confirm AI policy changes', exact: true });
        await review.waitFor();
        await inspect(page, 'ai-settings-confirmation');
        await review.getByRole('button', { name: 'Keep editing', exact: true }).click();
        await button('Discard changes').click();
        await page
          .getByRole('dialog', { name: 'Discard unsaved AI changes', exact: true })
          .getByRole('button', { name: 'Discard changes', exact: true })
          .click();
        await visit('member', routes.ai);
        await page.getByText('You can review these settings.', { exact: false }).waitFor();
        assert.equal(await page.getByRole('switch').count(), 0);
        assert.equal(await button('Review and save').count(), 0);
        await inspect(page, 'ai-settings-member');
      },
    );

    await t.test('workspace navigation, keyboard and forms', async () => {
      await visit('workspace');
      await page.setViewportSize({ width: 360, height: 800 });
      await key('Tab');
      await focus(page.locator('.skip-link'));
      await key('Tab');
      await focus(button('Open navigation'));
      await key('Enter');
      await inspect(page, 'key-nav');
      await key('Escape');
      await focus(button('Open navigation'));
      await page.setViewportSize({ width: 1366, height: 768 });
      const picker = page.locator('.workspace-picker .menu-trigger');
      await picker.press('Enter');
      await inspect(page, 'key-picker');
      await picker.press('ArrowDown');
      await focus(page.locator('.workspace-picker a').first());
      await key('Escape');
      await focus(picker);
      await picker.press('Enter');
      await key('Tab');
      await key('Escape');
      await focus(picker);
      await enter('Notifications, 0 unread');
      await inspect(page, 'key-notifications');
      await key('Escape');
      await focus(button('Notifications, 0 unread'));
      await enter('Create meeting');
      await focus(page.locator('#meeting-title'));
      await inspect(page, 'key-create');
      await key('Escape');
      await focus(button('Create meeting'));
      await enter('Join meeting');
      const link = page.getByLabel('Meeting invitation link');
      await link.fill('https://example.invalid/join#token=gi_' + 'a'.repeat(43));
      await link.press('Enter');
      await page.locator('input[aria-invalid="true"]').waitFor();
      await focus(link);
      await link.fill(origin + '/join#token=gi_' + 'a'.repeat(43));
      const invitationTab = page.waitForEvent('popup');
      await link.press('Enter');
      const invited = await invitationTab;
      await invited.locator('#guest-name').waitFor({ timeout: 10000 });
      assert.equal(await invited.evaluate(() => window.opener === null), true);
      await link.press('Enter');
      assert.equal(context.pages().length, 2);
      await invited.close();
      await enter('Schedule');
      await page.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('WEEKLY');
      await page.getByLabel('Occurrences', { exact: true }).waitFor();
      await page.setViewportSize({ width: 360, height: 800 });
      await inspect(page, 'key-schedule');
      await enter('Close');
      await focus(button('Schedule'));
    });

    await t.test(
      'instant meeting submits once and the one-time invitation closes safely',
      async () => {
        await visit('workspace');
        const active = page
          .getByRole('region', { name: 'In progress' })
          .getByRole('link', { name: meetings[1].title, exact: true });
        assert.equal(await active.getAttribute('href'), directory + '/m1');
        assert.equal(await active.getAttribute('target'), '_blank');
        const submissions = [];
        const record = (request) => {
          if (
            request.method() === 'POST' &&
            new URL(request.url()).pathname === '/api/business' + directory
          )
            submissions.push(request.postDataJSON());
        };
        page.on('request', record);
        try {
          await enter('Create meeting');
          const field = page.locator('#meeting-title');
          await field.fill('  Research review  ');
          await field.press('Enter');
          const invitation = page.getByRole('region', { name: 'Meeting invitation' });
          await focus(invitation);
          assert.deepEqual(submissions, [{ title: 'Research review', requirePasscode: true }]);
          await invitation.getByText('TEST-ONLY', { exact: true }).waitFor();
          await page.setViewportSize({ width: 360, height: 800 });
          await inspect(page, 'key-created');
          await key('Escape');
          await focus(button('Create meeting'));
          assert.equal(await page.getByText('TEST-ONLY', { exact: true }).count(), 0);
          await page.getByRole('link', { name: /Research review/ }).waitFor();
        } finally {
          page.off('request', record);
        }
      },
    );

    await t.test('compact navigation, account menu and workspace search', async () => {
      await visit('workspace');
      await enter('Collapse sidebar');
      await page.locator('.app-shell.compact').waitFor();
      await inspect(page, 'key-compact');
      await enter('Expand sidebar');
      const menu = page.locator('.user-menu .menu-trigger');
      await menu.press('Enter');
      await page.locator('.user-menu').getByRole('link', { name: 'Account settings' }).waitFor();
      await key('Escape');
      await focus(menu);
      await key('Control+k');
      const search = page.getByRole('dialog', { name: 'Find a meeting' }).getByRole('searchbox');
      await focus(search);
      await inspect(page, 'key-search');
      const submit = button('Search');
      assert.ok((await submit.boundingBox()).height < 52, 'Search fits on one line');
      await key('Escape');
      await focus(menu);
      await enter('Find a meeting');
      await search.fill('Design');
      await search.press('Enter');
      await page.waitForURL(directory + '?search=Design');
      await page.getByRole('link', { name: occurrence.title, exact: true }).waitFor();
    });

    await t.test('authorized task board, advanced filters and public assistant', async () => {
      await visit('board', routes.collaboration);
      await page.getByText('Review prototypes', { exact: true }).waitFor();
      await inspect(page, 'key-board');
      await page.setViewportSize({ width: 360, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const filters = page.locator('.task-filters > button');
      await filters.press('Enter');
      await page.getByRole('combobox', { name: 'Priority', exact: true }).waitFor();
      await filters.press('Enter');
      await visit('assistant', routes.live);
      await enter('AI tools');
      await page.getByRole('button', { name: /^Ask Vaartiva Choose/ }).click();
      await page.getByRole('button', { name: /^Ask Vaartiva · public/ }).press('Enter');
      const panel = page.getByRole('region', { name: 'Ask Vaartiva', exact: true });
      await panel.getByText('Which prototypes should we review first?', { exact: false }).waitFor();
      await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await inspect(page, 'key-ai');
      await page.setViewportSize({ width: 360, height: 800 });
      await panel.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await inspect(page, 'key-ai-phone');
    });

    await t.test(
      'pre-join privacy, unavailable processing and cancel without granting',
      async () => {
        await visit('assistant', routes.live);
        await button('Join meeting').waitFor();
        const writes = [];
        const track = (request) => {
          if (
            !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) &&
            request.url().includes('/meetings/m1/')
          )
            writes.push(new URL(request.url()).pathname);
        };
        page.on('request', track);
        try {
          await enter('Meeting privacy');
          const drawer = page.getByRole('dialog', { name: 'Meeting privacy', exact: true });
          await inspect(page, 'key-transcription');
          await drawer.getByText(/Eligibility, provider/).click();
          await drawer.getByText(/An approved transcription notice/).waitFor();
          assert.equal(await button('I agree to transcription').count(), 0);
          await inspect(page, 'key-privacy');
          await enter('AI speech');
          await button('I agree to public AI speech').waitFor();
          await key('Escape');
          await focus(button('Meeting privacy'));
          await enter('AI tools');
          await page.getByRole('dialog', { name: 'AI tools', exact: true }).waitFor();
          assert.ok(!(await drawer.isVisible()));
          await inspect(page, 'key-tools');
          await key('Escape');
          await focus(button('AI tools'));
          assert.deepEqual(writes, []);
        } finally {
          page.off('request', track);
        }
      },
    );
    await t.test('team invitations have a cancellable role-aware dialog', async () => {
      await visit('team');
      await enter('Invite a teammate');
      await page.getByRole('dialog', { name: 'Invite a teammate' }).waitFor();
      await page.getByRole('combobox', { name: 'Role', exact: true }).selectOption('ADMIN');
      await inspect(page, 'key-invite-member');
      await key('Escape');
      await focus(button('Invite a teammate'));
    });
    await t.test('library filter scopes, upload, deletion history recovery and focus', async () => {
      await visit('documents', routes.knowledge);
      await page.getByLabel('Filter document titles').fill('Missing');
      await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('MEETING');
      await page
        .getByRole('combobox', { name: 'Latest upload status' })
        .selectOption('QUARANTINED');
      await enter('Apply filters');
      await page.getByText('No matching titles').waitFor();
      await enter('Clear filters');
      await button('Research notes').waitFor();
      assert.equal(await page.getByLabel('Filter document titles').inputValue(), '');
      await enter('Upload document');
      await page.getByRole('dialog', { name: 'Upload document' }).waitFor();
      await inspect(page, 'key-upload');
      await key('Escape');
      await focus(button('Upload document'));
      await page.setViewportSize({ width: 360, height: 800 });
      failOnce = home + '/knowledge/deletions';
      await enter('Deletion requests');
      await enter('Retry');
      await page.getByText('No deletion requests to show').waitFor();
      await inspect(page, 'key-history');
      await key('Escape');
      await focus(button('Deletion requests'));
    });
    await t.test('populated library and simulated or disabled providers', async () => {
      await visit('documents', routes.knowledge);
      await button('Research notes').waitFor();
      assert.equal(await button('First page').count(), 0);
      await inspect(page, 'key-documents');
      await visit('providers', routes.integrations);
      await button('Connect GitHub').waitFor();
      assert.equal(await button('Connect Slack').count(), 0);
      await page
        .locator('.provider-card')
        .getByText('Simulation', { exact: true })
        .first()
        .waitFor();
      await inspect(page, 'key-providers');
      for (const colorScheme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme });
        await page.waitForFunction(
          (value) => document.documentElement.dataset.theme === value,
          colorScheme,
        );
        const marks = page.locator('.provider-grid .provider-logo');
        assert.equal(await marks.count(), 9);
        await marks.evaluateAll(async (items) =>
          Promise.all(
            items.map(async (item) => {
              const image = new Image();
              image.src = getComputedStyle(item).backgroundImage.slice(5, -2);
              await image.decode();
              if (!image.naturalWidth || item.getBoundingClientRect().width < 32)
                throw Error('Provider image failed');
            }),
          ),
        );
        if (process.env.VAARTIVA_TEST_SCREENSHOTS)
          await page.screenshot({
            fullPage: true,
            path: process.env.VAARTIVA_TEST_SCREENSHOTS + '/provider-grid-' + colorScheme + '.png',
          });
      }
      await page.setViewportSize({ width: 360, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await inspect(page, 'key-providers-phone');
      await page.getByLabel('Filter by availability').selectOption('Disabled');
      assert.equal(await button('Connect GitHub').count(), 0);
      await enter('View Slack details');
      await page
        .getByRole('dialog', { name: 'Slack permissions' })
        .getByText('Disabled by operator configuration.')
        .waitFor();
      await key('Escape');
      await page.getByLabel('Filter by availability').selectOption('Setup required');
      assert.equal(await button('Connect Jira').count(), 0);
      await enter('View Jira details');
      await page
        .getByRole('dialog', { name: 'Jira permissions' })
        .getByText('Provider credentials are missing. Contact your administrator.')
        .waitFor();
      await key('Escape');
      await page.getByLabel('Filter by availability').selectOption('');
      await page.getByLabel('Search integrations').fill('github');
      await enter('Connect GitHub');
      await button('Start simulation').waitFor();
      await inspect(page, 'key-connector-details');
      await key('Escape');
      await focus(button('Connect GitHub'));
    });

    await t.test(
      'details keep workspace filters, attendee management stays in a dialog and old integration links redirect',
      async () => {
        await visit('queue', directory + '?sort=oldest');
        const link = page.getByRole('link', { name: meetings[1].title, exact: true });
        const opened = page.waitForEvent('popup');
        await link.click();
        const details = await opened;
        try {
          const attendees = details.getByRole('button', { name: 'Attendees & invitations' });
          await attendees.waitFor({ timeout: 10000 });
          assert.ok(await details.evaluate(() => window.opener === null));
          await link.click();
          assert.equal(context.pages().length, 2);
          await details.getByRole('region', { name: 'Meeting overview' }).waitFor();
          await attendees.click();
          await details.getByText(/2 pending requests/).waitFor();
          await inspect(details, 'key-attendees');
          await details.keyboard.press('Escape');
          assert.ok(await attendees.evaluate((el) => document.activeElement === el));
          const back = details.getByRole('link', { name: 'Meetings', exact: true });
          assert.match(await back.getAttribute('href'), /sort=oldest/);
          await details.getByRole('button', { name: 'Join meeting', exact: true }).click();
          await details.waitForURL(routes.live);
          const preview = details.getByRole('region', { name: 'Local device preview' });
          await preview.waitFor();
          const additional = page.waitForEvent('popup');
          await link.click();
          const separateHub = await additional;
          try {
            await separateHub
              .getByRole('region', { name: 'Meeting overview' })
              .waitFor({ timeout: 10000 });
            assert.equal(context.pages().length, 3);
            assert.equal(new URL(details.url()).pathname, routes.live);
            assert.equal(await preview.isVisible(), true);
            assert.equal(await separateHub.evaluate(() => window.opener === null), true);
          } finally {
            await separateHub.close();
          }
          assert.equal(context.pages().length, 2);
          assert.equal(new URL(page.url()).pathname, directory);
          await details.goBack();
          await back.click();
          await details.waitForURL(/meetings.*sort=oldest/);
        } finally {
          await details.close();
        }
        assert.equal(new URL(page.url()).searchParams.get('sort'), 'oldest');
        await visit('integrations', home + '?view=integrations');
        await page.waitForURL(routes.integrations);
      },
    );
    await t.test('directory navigation and existing deep links', async () => {
      await visit('meetings');
      failOnce = directory;
      await page.getByRole('combobox', { name: 'Sort by creation' }).selectOption('oldest');
      await enter('Retry');
      await page.getByRole('link', { name: occurrence.title, exact: true }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('sort'), 'oldest');
      await page.getByRole('link', { name: 'Create meeting', exact: true }).click();
      await page.locator('#meeting-title:focus').waitFor();
      await key('Escape');
      await visit('meetings');
      await page.getByRole('searchbox').fill('Research');
      await page.waitForURL(/search=Research/);
      await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('previous');
      await page.waitForURL(/scope=previous/);
      await visit('knowledge', home + '#knowledge-library-heading');
      await page.locator('#knowledge-library-heading').waitFor();
      await visit('collaboration', home + '#files');
      await page.locator('#files').waitFor();
    });

    await t.test(
      'recover decision reads on reconnect and refresh the agenda after an error',
      async () => {
        await visit('detail');
        await enter('Decisions');
        const empty = page.getByText('No decisions yet.');
        await empty.waitFor();
        disconnectOnce = '/meetings/m2/decisions';
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.getByText(/Could not reach the decision register/).waitFor();
        await empty.waitFor();
        await enter('Agenda');
        const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
        const refresh = agenda.getByRole('button', { name: 'Refresh', exact: true });
        failOnce = '/meetings/m2/agenda';
        await refresh.click();
        await agenda.getByText('Try again.').waitFor();
        await refresh.click();
        await agenda.getByText('No agenda items yet.').waitFor();
        assert.equal(await agenda.getByRole('alert').count(), 0);
      },
    );

    await t.test(
      'host decisions outside the room refresh stale requests and respect denial',
      async () => {
        await visit('queue', routes.guests);
        await context.route(
          '**/guests/guest/admit',
          (route) => {
            data['/meetings/m1/guests'].guests.shift();
            expectedFailures.add(route.request().url());
            return route.fulfill({ status: 409, json: { error: { message: 'Stale request' } } });
          },
          { times: 1 },
        );
        await button('Admit').first().click();
        await page.getByText(/another moderator handled/).waitFor();
        await page.getByText(/1 pending request/).waitFor();
        await context.route(
          '**/guests/guest2/deny',
          (route) => {
            data['/meetings/m1/guests'].guests[0].status = 'DENIED';
            return route.fulfill({ json: data['/meetings/m1/guests'].guests[0] });
          },
          { times: 1 },
        );
        await enter('Deny');
        await page.getByText('No one is waiting.').waitFor();
        await context.route(
          '**/meetings/m1/guest-invitations*',
          (route) => {
            expectedFailures.add(route.request().url());
            return route.fulfill({
              status: 403,
              json: { error: { message: 'Host access required.' } },
            });
          },
          { times: 1 },
        );
        await visit('guests');
        await page.getByRole('alert').filter({ hasText: 'Host access required.' }).waitFor();
        assert.equal(await button('Admit').count(), 0);
        assert.equal(await button('Join meeting').count(), 0);
      },
    );
    await t.test('workspace falls back safely if meeting windows are blocked', async () => {
      await visit('workspace');
      await page.evaluate(() => {
        window.open = () => null;
      });
      await page.locator('.live-now a').first().click();
      await page.waitForURL(routes.management);
      assert.equal(context.pages().length, 1);
    });
    await t.test('one host room remains available independently of the guest queue', async () => {
      await visit('queue', routes.guests);
      await page.getByText(/2 pending requests/).waitFor();
      assert.equal(await button('Admit').count(), 2);
      assert.equal(await button('Join meeting').count(), 1);
      assert.equal(await page.locator('.room-shell').count(), 0);
      await button('Join meeting').click();
      assert.equal(context.pages().length, 1);
      await page.waitForURL(routes.live);
      await button('Join meeting').waitFor();
      await page.getByRole('link', { name: 'Cancel' }).click();
      await page.waitForURL(routes.management);
      await visit('restricted', routes.live);
      await page.getByText(/Open your invitation/).waitFor();
      assert.equal(await button('Join meeting').count(), 0);
    });
    await t.test('authenticated brand links retain workspace context', async () => {
      for (const view of [
        'workspace',
        'meetings',
        'management',
        'live',
        'knowledge',
        'collaboration',
        'integrations',
        'settings',
        'team',
        'guests',
      ]) {
        await visit(view);
        const brand = page.getByRole('link', { name: 'Vaartiva', exact: true }).first();
        await brand.waitFor();
        assert.equal(await brand.getAttribute('href'), home, view);
        await brand.click();
        await page.waitForURL(home);
      }
    });
    await t.test('workspace brand, session redirects and versioned meeting edits', async () => {
      await visit('schedule');
      await enter('Edit details');
      await page.getByLabel('Meeting title', { exact: true }).fill('Planning update');
      await enter('Save details');
      await page.getByRole('heading', { name: 'Planning update' }).waitFor();
      await page.getByRole('link', { name: 'Vaartiva', exact: true }).click();
      await page.waitForURL(home);
      await visit('signed', routes.signin);
      await page.waitForURL(home);
      await context.route(
        '**/api/business/meetings/m1',
        (route) => {
          expectedFailures.add(route.request().url());
          return route.fulfill({ status: 401, json: { error: { message: 'Expired session' } } });
        },
        { times: 1 },
      );
      data = fixtures('expired');
      await page.goto(routes.live);
      await page.waitForURL(routes.signin);
    });
    await t.test('account and guest flows', async () => {
      await visit('signin');
      await enter('Show password');
      assert.equal(await page.locator('#password').getAttribute('type'), 'text');
      await enter('Hide password');
      assert.equal(await page.locator('#password').getAttribute('type'), 'password');
      await visit('signup');
      await page.locator('#display-name').fill('Alex');
      await page.locator('[type=email]').fill(profile.email);
      await page.locator('#password').fill('synthetic-input');
      await page.locator('#confirm-password').fill('different');
      await key('Enter');
      await page.locator('#auth-error').waitFor();
      await focus(page.locator('#confirm-password'));
      await visit('account');
      const display = page.getByLabel('Display name');
      await display.fill('Unsaved');
      await enter('Preferences');
      await button('Preview sound').click();
      await page.getByText('Preview played.').waitFor();
      const enabled = page.getByRole('checkbox', { name: 'Enable sounds' });
      await enabled.uncheck();
      assert.ok(await button('Preview sound').isDisabled());
      await enabled.check();
      assert.ok(await display.isHidden());
      await enter('Profile');
      assert.equal(await display.inputValue(), 'Unsaved');
      await visit('join');
      await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException('Denied', 'NotAllowedError');
        };
      });
      await enter('Turn camera on');
      await page.getByText(/Camera access was denied/).waitFor();
      await inspect(page, 'key-denied');
      await page.locator('#guest-name').fill('Alex');
      await enter('Request admission');
      await page.getByText(/Waiting for a meeting host/).waitFor();
      await inspect(page, 'key-waiting');
      assert.equal(await button('Join meeting').count(), 0);
    });

    await t.test('co-host can manage an occurrence without changing the series', async () => {
      await visit('cohost');
      await enter('Manage occurrence');
      const scope = page.getByRole('combobox', { name: 'Edit scope' });
      await scope.waitFor();
      assert.equal(await page.locator('input[type=time]').inputValue(), '10:00');
      await scope.selectOption('SERIES');
      assert.equal(
        await page.getByRole('combobox', { name: 'Repeat', exact: true }).inputValue(),
        'WEEKLY',
      );
      await page.setViewportSize({ width: 360, height: 800 });
      await inspect(page, 'key-edit');
      const confirmation = page.waitForEvent('dialog');
      const cancel = enter('Cancel series');
      await (await confirmation).dismiss();
      await cancel;
      await enter('Close');
      await focus(button('Manage occurrence'));
      await enter('Manage occurrence');
      const submitted = page.waitForRequest((r) => r.method() === 'PATCH');
      await enter('Save changes');
      const body = (await submitted).postDataJSON();
      assert.equal(body.expectedVersion, occurrence.version);
      assert.equal(body.schedule.recurrence, undefined);
      assert.equal(body.schedule.timezone, occurrence.timezone);
      await page.getByText('Schedule updated.', { exact: true }).waitFor();
    });
    await t.test('long names leave room for speaking, hand and microphone status', async () => {
      await visit('landing');
      // Isolate the CSS at the smallest gallery and screen-share sizes without publishing media.
      for (const width of [360, 1366]) {
        await page.setViewportSize({ width, height: 768 });
        const clipped = await page.evaluate(() => {
          const sample = document.createElement('div');
          sample.style.cssText = 'position:fixed; inset:0; visibility:hidden';
          sample.className = 'room-shell-connected';
          sample.innerHTML = `
            <div class="room-live"><div class="sample-grid">
            <article class="room-tile room-tile-speaking" data-hand="true">
              <div class="tile-hand"><span class="room-status" data-icon="hand"><svg></svg></span></div>
              <button class="pin-control"></button>
              <div class="room-camera-placeholder"><span>W</span><small>Camera off</small></div>
              <div class="room-tile-caption">
                <span>${'W'.repeat(100)}</span>
                <small>
                  <span class="room-status" data-icon="activity"><svg></svg></span>
                  <span class="room-status" data-icon="micOff"><svg></svg></span>
                </small>
              </div>
            </article></div></div>`;
          document.body.append(sample);
          const bounds = (selector) => sample.querySelector(selector).getBoundingClientRect();
          try {
            return ['gallery', 'filmstrip'].filter((mode) => {
              sample
                .querySelector('.sample-grid')
                .classList.toggle('room-filmstrip', mode === 'filmstrip');
              sample.querySelector('article').style.cssText =
                mode === 'filmstrip'
                  ? 'flex-basis:150px; height:120px'
                  : 'width:130px; height:155px';
              const tile = bounds('article');
              const badge = bounds('.tile-hand');
              const avatar = bounds('.room-camera-placeholder span');
              return (
                avatar.top < tile.top ||
                badge.left < tile.left ||
                badge.top < tile.top ||
                badge.right > bounds('.pin-control').left ||
                (badge.right > avatar.left && badge.bottom > avatar.top) ||
                bounds('.room-tile-caption > span').right >
                  bounds('.room-tile-caption small').left ||
                bounds('.room-tile-caption small').right > tile.right ||
                bounds('.room-camera-placeholder small').bottom >
                  bounds('.room-tile-caption').top ||
                bounds('.room-tile-caption small').bottom > tile.bottom
              );
            });
          } finally {
            sample.remove();
          }
        });
        assert.deepEqual(clipped, [], 'Status labels must fit at ' + width + 'px');
      }
    });

    await t.test('unavailable browser preferences', async () => {
      await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('Blocked', 'SecurityError');
          },
        });
      });
      await visit('workspace');
      await page.getByRole('heading', { name: 'Fieldwork Studio' }).waitFor();
    });
    assert.deepEqual(errors, []);
  },
);
