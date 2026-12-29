import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

export async function assertMeetingBrowser({
  releaseWebPort,
  apiUrl,
  collaborationUrl,
  meetingId,
  workspaceId,
  origin,
  admissionId,
  seedDecision,
}) {
  const started = Date.now();
  await releaseWebPort();
  const web = spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'dev',
      '--hostname',
      '127.0.0.1',
      '--port',
      new URL(origin).port,
    ],
    {
      cwd: new URL('../', import.meta.url),
      env: {
        ...process.env,
        API_INTERNAL_URL: apiUrl,
        NEXT_PUBLIC_COLLABORATION_URL: collaborationUrl.replace('http:', 'ws:'),
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  for (const stream of [web.stdout, web.stderr])
    stream.on('data', (chunk) => {
      output += chunk.toString();
    });
  let browser, endedSession;
  const network = [];
  try {
    const deadline = Date.now() + 60000;
    while (true) {
      if (web.exitCode !== null) assert.fail(output);
      try {
        if (output.includes('Ready in') && (await fetch(`${origin}/sign-in`)).ok) break;
      } catch {
        /* Wait for the child to bind its local listener. */
      }
      if (Date.now() > deadline) assert.fail(`Web did not start: ${output}`);
      await delay(100);
    }
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
        : existsSync('/usr/bin/google-chrome')
          ? { executablePath: '/usr/bin/google-chrome' }
          : {}),
      args: [
        '--no-sandbox',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--mute-audio',
      ],
    });
    const contexts = await Promise.all([
      browser.newContext(),
      browser.newContext(),
      browser.newContext(),
    ]);
    for (const [index, context] of contexts.entries()) {
      const login = await context.request.post(`${origin}/api/auth/sign-in/email`, {
        headers: { Origin: origin },
        data: {
          email: index === 2 ? 'bob@example.test' : 'meeting-host@example.test',
          password: 'correct horse battery staple',
        },
      });
      assert.equal(login.status(), 200, await login.text());
    }
    const [first, second, viewer] = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of [first, second, viewer]) page.setDefaultTimeout(15000);
    for (const page of [first, second, viewer]) {
      page.on('response', (response) => {
        if (response.url().includes('/agenda/events') || response.url().includes('/decisions'))
          network.push({
            url: response.url(),
            status: response.status(),
            encoding: response.headers()['content-encoding'],
          });
      });
      page.on('console', (message) => {
        if (message.type() === 'error') network.push({ console: message.text() });
      });
    }
    for (const context of contexts) await context.grantPermissions(['microphone', 'camera']);
    const errors = [];
    for (const page of [first, second, viewer])
      page.on('pageerror', (error) => errors.push(error.message));
    const url = `${origin}/workspaces/${workspaceId}/meetings/${meetingId}`;
    // Let the attendee recover their admission before the dev server compiles
    // the workspace route and both host clients start their subscriptions.
    await viewer.goto(`${origin}/join?meetingId=${meetingId}&admissionId=${admissionId}`);
    await viewer.getByRole('button', { name: 'Meeting work', exact: true }).click();
    await Promise.all([first.goto(url), second.goto(url)]);
    const choose = async (page, tool) => {
      const work = page.getByRole('group', { name: 'Meeting work', exact: true });
      await work.getByRole('button', { name: tool, exact: true }).click();
    };
    for (const page of [first, second, viewer]) {
      await choose(page, 'Decisions');
      await page.getByRole('region', { name: 'Meeting decision register' }).waitFor();
    }
    const register = first.getByRole('region', { name: 'Meeting decision register' });
    await register.getByRole('button', { name: 'Propose decision', exact: true }).click();
    const form = register.getByRole('form', { name: 'Propose decision' });
    await form.getByLabel('Title (required)').fill('Browser verified decision');
    await form.getByLabel('Description', { exact: true }).fill('Persisted through the real API');
    await form
      .getByLabel('Rationale', { exact: true })
      .fill('Two clients converge after reconnect.');
    await form.getByRole('button', { name: 'Save decision', exact: true }).click();
    const card = first.getByRole('article', { name: 'Decision: Browser verified decision' });
    await card.waitFor();
    const remote = second.getByRole('article', { name: 'Decision: Browser verified decision' });
    await remote.waitFor();
    await viewer.getByRole('article', { name: 'Decision: Browser verified decision' }).waitFor();
    assert.equal(
      await viewer.getByRole('button', { name: 'Propose decision', exact: true }).count(),
      0,
    );
    assert.equal(await viewer.getByRole('button', { name: 'Accept', exact: true }).count(), 0);
    await contexts[1].setOffline(true);
    first.once('dialog', (dialog) => dialog.accept());
    await card.getByRole('button', { name: 'Accept', exact: true }).click();
    await card.getByText('Accepted', { exact: true }).waitFor();
    const reconnectStarted = performance.now();
    await contexts[1].setOffline(false);
    await remote.getByText('Accepted', { exact: true }).waitFor();
    const decisionRecoveryMs = Math.round(performance.now() - reconnectStarted);
    assert.equal(
      await second.getByRole('article', { name: 'Decision: Browser verified decision' }).count(),
      1,
    );
    const board = first.getByRole('region', { name: 'Meeting task board' });
    const remoteBoard = second.getByRole('region', { name: 'Meeting task board' });
    for (const page of [first, second]) await choose(page, 'Tasks');
    await board.getByText('No tasks.', { exact: true }).first().waitFor();
    await choose(first, 'Decisions');
    await card.getByRole('button', { name: 'Create linked task', exact: true }).click();
    const taskForm = board.getByRole('form', { name: 'Create task' });
    await taskForm.getByLabel('Task title').fill('Browser verified task');
    await taskForm.getByLabel('Assignee', { exact: true }).selectOption({ index: 1 });
    await taskForm.getByRole('button', { name: 'Save task', exact: true }).click();
    const task = board.getByRole('article', { name: 'Task: Browser verified task' });
    await task.waitFor();
    const remoteTask = remoteBoard.getByRole('article', { name: 'Task: Browser verified task' });
    await remoteTask.waitFor();
    await task
      .getByLabel('Move Browser verified task', { exact: true })
      .selectOption('IN_PROGRESS');
    await second.waitForFunction(
      () =>
        document.querySelector('[aria-label="Move Browser verified task"]')?.value ===
        'IN_PROGRESS',
    );
    assert.equal(await viewer.getByRole('region', { name: 'Meeting task board' }).count(), 0);
    await board.getByLabel('Search tasks').fill('No matching task');
    await task.waitFor({ state: 'hidden' });
    await board.getByLabel('Search tasks').fill('');
    await task.waitFor();
    for (const page of [first, second]) await choose(page, 'Files');
    const files = first.getByRole('region', { name: 'Meeting files' });
    const remoteFiles = second.getByRole('region', { name: 'Meeting files' });
    await files.getByLabel('Choose file', { exact: true }).setInputFiles({
      name: 'Browser resource.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Real browser workspace file\n'),
    });
    await files.getByRole('button', { name: 'Upload file', exact: true }).click();
    const resource = files.getByRole('article', { name: 'File: Browser resource.txt' });
    await resource.getByRole('button', { name: 'Download file', exact: true }).waitFor();
    await remoteFiles.getByRole('article', { name: 'File: Browser resource.txt' }).waitFor();
    const download = first.waitForEvent('download');
    await resource.getByRole('button', { name: 'Download file', exact: true }).click();
    assert.equal((await download).suggestedFilename(), 'Browser resource.txt');
    await resource.getByRole('button', { name: 'View comments', exact: true }).click();
    const discussion = files.getByRole('region', { name: 'Comments on Browser resource.txt' });
    await discussion
      .getByLabel('Comment', { exact: true })
      .fill('Browser verified file discussion');
    await discussion
      .getByLabel('Find members to mention (at least 2 characters)', { exact: true })
      .fill('Meet');
    const suggestion = discussion
      .getByRole('group', { name: 'Authorized mention suggestions' })
      .getByRole('checkbox')
      .first();
    await suggestion.waitFor();
    await suggestion.check();
    const posting = first.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().includes('/comments'),
    );
    await discussion.getByRole('button', { name: 'Post comment', exact: true }).click();
    const posted = await posting;
    assert.equal(posted.status(), 201, await posted.text());
    await discussion
      .getByRole('article')
      .getByText('Browser verified file discussion', { exact: true })
      .waitFor();
    await remoteFiles
      .getByRole('article', { name: 'File: Browser resource.txt' })
      .getByRole('button', { name: 'View comments', exact: true })
      .click();
    await remoteFiles.getByText('Browser verified file discussion', { exact: true }).waitFor();
    await files.getByRole('complementary', { name: 'File mention indicators' }).waitFor();
    await resource.getByRole('button', { name: 'Rename file', exact: true }).click();
    const rename = files.getByRole('form', { name: 'Rename workspace file' });
    await rename.getByLabel('New file name', { exact: true }).fill('Renamed browser resource.txt');
    await rename.getByRole('button', { name: 'Save file name', exact: true }).click();
    await remoteFiles
      .getByRole('article', { name: 'File: Renamed browser resource.txt' })
      .waitFor();
    for (const page of [first, second, viewer]) await choose(page, 'Whiteboard');
    const whiteboard = first.getByRole('region', { name: 'Meeting whiteboard' });
    const remoteWhiteboard = second.getByRole('region', { name: 'Meeting whiteboard' });
    const viewerWhiteboard = viewer.getByRole('region', { name: 'Meeting whiteboard' });
    await whiteboard.getByRole('button', { name: 'Open whiteboard', exact: true }).click();
    await remoteWhiteboard.getByRole('button', { name: 'Open whiteboard', exact: true }).click();
    await viewerWhiteboard.getByRole('button', { name: 'Open whiteboard', exact: true }).click();
    await viewerWhiteboard.getByText('Read-only whiteboard.', { exact: true }).waitFor();
    const surface = whiteboard.getByRole('img', { name: 'Shared whiteboard drawing surface' });
    await surface.waitFor();
    await surface.scrollIntoViewIfNeeded();
    await first.waitForFunction(
      () =>
        !document.querySelector('[aria-label="Meeting whiteboard"] [aria-label="Drawing color"]')
          ?.disabled,
    );
    await whiteboard.getByLabel('Drawing tool', { exact: true }).selectOption('rectangle');
    const box = await surface.boundingBox();
    assert.ok(box);
    const before = await surface.locator('[data-object]').count();
    await first.mouse.move(box.x + 50, box.y + 50);
    await first.mouse.down();
    await first.mouse.move(box.x + 140, box.y + 120, { steps: 4 });
    await first.mouse.up();
    await second.waitForFunction(
      (count) =>
        document.querySelectorAll('[aria-label="Meeting whiteboard"] [data-object]').length ===
        count,
      before + 1,
    );
    await whiteboard.getByRole('button', { name: 'Move Right', exact: true }).click();
    await whiteboard.getByRole('button', { name: 'Delete selected object', exact: true }).click();
    await second.waitForFunction(
      (count) =>
        document.querySelectorAll('[aria-label="Meeting whiteboard"] [data-object]').length ===
        count,
      before,
    );
    await whiteboard.getByLabel('Drawing tool', { exact: true }).selectOption('text');
    await whiteboard.getByLabel('Canvas text', { exact: true }).fill('Canvas browser text');
    await surface.click({ position: { x: 180, y: 140 } });
    await remoteWhiteboard.locator('svg text').filter({ hasText: 'Canvas browser text' }).waitFor();
    await whiteboard.getByText('Saved to server', { exact: true }).waitFor();
    for (const page of [first, second]) await choose(page, 'Polls');
    const polls = first.getByRole('region', { name: 'Meeting polls' });
    await polls.getByRole('button', { name: 'Create poll', exact: true }).click();
    const pollForm = polls.getByRole('form', { name: 'Create poll' });
    await pollForm.getByLabel('Question', { exact: true }).fill('Browser verified poll');
    await pollForm
      .getByLabel('Options (one per line, 2–10)', { exact: true })
      .fill('Option alpha\nOption beta');
    await pollForm.getByRole('button', { name: 'Save draft poll', exact: true }).click();
    const poll = polls.getByRole('article', { name: 'Poll: Browser verified poll' });
    await poll.getByRole('button', { name: 'Open poll', exact: true }).click();
    await poll.getByLabel('Option alpha', { exact: true }).check();
    await poll.getByRole('button', { name: 'Submit final vote', exact: true }).click();
    await poll
      .getByText('Your final vote was submitted. It cannot be changed.', { exact: true })
      .waitFor();
    const remotePoll = second.getByRole('article', { name: 'Poll: Browser verified poll' });
    await remotePoll
      .getByText('Your final vote was submitted. It cannot be changed.', { exact: true })
      .waitFor();
    assert.equal(await remotePoll.getByRole('button', { name: 'Submit final vote' }).count(), 0);
    await poll.getByRole('button', { name: 'Close poll', exact: true }).click();
    await remotePoll.getByLabel('Poll results', { exact: true }).waitFor();
    assert.ok(
      (await remotePoll.getByLabel('Poll results', { exact: true }).textContent()).includes(
        '1 ballot',
      ),
    );
    await choose(first, 'Decisions');
    const fixtures = [];
    for (let index = 0; index < 22; index++) {
      // Authorized service fixtures keep this pagination test independent of the
      // route's per-user mutation quota, which is exercised by the surrounding suite.
      fixtures.push(await seedDecision(`Pagination fixture ${index}`));
    }
    await register.getByLabel('Search decisions').fill('Pagination fixture');
    await register.getByRole('button', { name: 'Search', exact: true }).click();
    await first.waitForFunction(
      () =>
        document.querySelectorAll('[aria-label="Meeting decision register"] article').length === 20,
    );
    // Hold the older page while a heartbeat invalidates it. The next reconciliation
    // must retain the requested depth instead of publishing just the newest page.
    let releaseOlder;
    const atOlder = first.waitForRequest(
      (request) =>
        request.url().includes(`/meetings/${meetingId}/decisions?`) &&
        new URL(request.url()).searchParams.has('before'),
    );
    const olderReleased = new Promise((resolve) => {
      releaseOlder = resolve;
    });
    let heldOlder = false;
    const decisionRoute = `**/api/business/meetings/${meetingId}/decisions?*`;
    await first.route(decisionRoute, async (route) => {
      if (!heldOlder && new URL(route.request().url()).searchParams.has('before')) {
        heldOlder = true;
        await olderReleased;
      }
      await route.continue();
    });
    await register.getByRole('button', { name: 'Load older decisions' }).click();
    await atOlder;
    await first.evaluate(() => window.dispatchEvent(new Event('vaartiva:meeting-reconcile')));
    releaseOlder();
    await first.waitForFunction(
      () =>
        document.querySelectorAll('[aria-label="Meeting decision register"] article').length === 22,
    );
    await first.unroute(decisionRoute);
    const olderDecision = fixtures[0];
    const updated = await contexts[0].request.patch(
      `${origin}/api/business/meetings/${meetingId}/decisions/${olderDecision.id}`,
      {
        headers: { Origin: origin },
        data: { expectedRevision: olderDecision.revision, description: 'Older page revalidated' },
      },
    );
    assert.equal(updated.status(), 200, await updated.text());
    await first.evaluate(() => window.dispatchEvent(new Event('vaartiva:meeting-reconcile')));
    await register.getByText('Older page revalidated', { exact: true }).waitFor();
    assert.equal(await register.getByRole('article').count(), 22);
    const arrival = await contexts[0].request.post(
      `${origin}/api/business/meetings/${meetingId}/decisions`,
      {
        headers: { Origin: origin },
        data: { title: 'Pagination fixture newest', requestId: randomUUID() },
      },
    );
    assert.equal(arrival.status(), 201, await arrival.text());
    await first.evaluate(() => window.dispatchEvent(new Event('vaartiva:meeting-reconcile')));
    await register
      .getByRole('article', { name: 'Decision: Pagination fixture newest', exact: true })
      .waitFor();
    assert.equal(await register.getByRole('article').count(), 23);
    await register.getByText('Older page revalidated', { exact: true }).waitFor();
    // Filtering changes scope and intentionally resets pagination to the first page.
    await register.getByRole('combobox', { name: /^Status/ }).selectOption('PROPOSED');
    await first.waitForFunction(
      () =>
        document.querySelectorAll('[aria-label="Meeting decision register"] article').length === 20,
    );
    await register.getByRole('combobox', { name: /^Status/ }).selectOption('');
    await register.getByLabel('Search decisions').fill('');
    await register.getByRole('button', { name: 'Search', exact: true }).click();
    // Real text editing and history UI, with both editors connected to the actual daemon.
    for (const page of [first, second]) await choose(page, 'Notes');
    const notes = first.getByRole('textbox', { name: 'Shared meeting notes' });
    await notes.fill('Browser historical notes');
    await second.waitForFunction(
      () =>
        document.querySelector('[aria-label="Shared meeting notes"]')?.value ===
        'Browser historical notes',
    );
    await second.getByRole('textbox', { name: 'Shared meeting notes' }).waitFor();
    await first.getByRole('button', { name: 'Version history', exact: true }).click();
    await first.getByLabel('Checkpoint label (optional)').fill('Browser checkpoint');
    await first.getByRole('button', { name: 'Save checkpoint', exact: true }).click();
    const version = first.getByRole('button', { name: /Browser checkpoint/ });
    await version.waitFor();
    assert.match(
      await version.innerText(),
      /meeting-host/,
      'history displays the authenticated checkpoint creator',
    );
    await notes.fill('Browser newer notes');
    await second.waitForFunction(
      () =>
        document.querySelector('[aria-label="Shared meeting notes"]')?.value ===
        'Browser newer notes',
    );
    await version.click();
    await first
      .getByRole('region', { name: 'Read-only historical notes preview' })
      .getByText('Browser historical notes', { exact: true })
      .waitFor();
    const a11y = await new AxeBuilder({ page: first })
      .include('[aria-label="Meeting tasks"]')
      .include('[aria-label="Meeting polls"]')
      .include('[aria-label="Meeting whiteboard"]')
      .include('[aria-label="Meeting files"]')
      .include('[aria-label="Meeting decision register"]')
      .include('[aria-label="Collaborative meeting notes"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      a11y.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })),
      [],
      'meeting artifacts pass WCAG automated checks',
    );
    first.once('dialog', (dialog) => dialog.accept());
    await first.getByRole('button', { name: 'Restore this version', exact: true }).click();
    await first
      .getByText(/Shared notes were restored/)
      .first()
      .waitFor();
    await second.waitForFunction(
      () =>
        document.querySelector('[aria-label="Shared meeting notes"]')?.value ===
        'Browser historical notes',
    );
    await second.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await second.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      false,
      'mobile web must not overflow',
    );
    await second.keyboard.press('Tab');
    assert.ok(await second.evaluate(() => document.activeElement !== document.body));
    if (process.env.LIVEKIT_TEST_IMAGE) {
      const { assertMediaBrowser } = await import('./meeting-media-browser.assert.mjs');
      await viewer
        .getByRole('dialog', { name: 'Meeting work' })
        .getByRole('button', { name: 'Dismiss' })
        .click();
      const launch = first.getByRole('button', { name: 'Join meeting', exact: true });
      const before = first.context().pages().length;
      await launch.click();
      const lobby = first;
      lobby.setDefaultTimeout(18000);
      await lobby.waitForURL(origin + '/meet/' + meetingId);
      assert.equal(first.context().pages().length, before);
      assert.equal(await lobby.locator('.meeting-work').count(), 0);
      endedSession = await assertMediaBrowser({
        first: lobby,
        workspaceId,
        secondHost: second,
        viewer,
        image: process.env.LIVEKIT_TEST_IMAGE,
      });
      await lobby.getByRole('link', { name: 'Meeting outcomes' }).click();
      await lobby.waitForURL(url);
      await launch.waitFor();
    }
    assert.deepEqual(errors, [], 'browser must not raise React or application errors');
    console.info(
      JSON.stringify({
        event: 'meeting.browser.test',
        clients: 3,
        elapsedMs: Date.now() - started,
        decisionReconnect: 'passed',
        decisionRecoveryMs,
        notesRestore: 'passed',
        mobileWidth: 390,
      }),
    );
    return endedSession;
  } catch (error) {
    if (browser)
      for (const [index, page] of browser
        .contexts()
        .flatMap((context) => context.pages())
        .entries())
        await page
          .screenshot({ path: `/tmp/vaartiva-browser-failure-${index}.png`, fullPage: true })
          .catch(() => undefined);
    console.info(JSON.stringify({ event: 'browser.failure.network', requests: network }));
    throw error;
  } finally {
    await browser?.close();
    if (web.exitCode === null) {
      const exit = once(web, 'exit');
      web.kill('SIGTERM');
      await exit;
    }
  }
}
