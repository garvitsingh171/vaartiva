import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const execute = promisify(execFile);

/** Explicit supplemental test: owns only this labeled, loopback-bound local SFU container. */
export async function assertMediaBrowser({ first, secondHost, viewer, image }) {
  const name = `vaartiva-media-test-${process.pid}`;
  const run = async () => {
    await execute('docker', [
      'run',
      '--detach',
      '--rm',
      '--name',
      name,
      '--label',
      'vaartiva.test=resilience',
      '-p',
      '127.0.0.1:57880:7880',
      '-p',
      '127.0.0.1:57881:7881',
      '-p',
      '127.0.0.1:57882:57882/udp',
      image,
      '--dev',
      '--bind',
      '0.0.0.0',
      '--node-ip',
      '127.0.0.1',
      '--udp-port',
      '57882',
      '--keys',
      'test-media-key: test-media-secret-at-least-32-characters',
    ]);
    running = true;
    const deadline = Date.now() + 15000;
    while (true) {
      try {
        if ((await fetch('http://127.0.0.1:57880')).ok) return;
      } catch {
        /* Wait for this container's listener. */
      }
      if (Date.now() > deadline) throw new Error('Local test SFU did not become ready.');
      await delay(100);
    }
  };
  let running = false;
  try {
    await run();
    running = true;
    const hostRoom = first.getByRole('region', { name: 'Meeting room', exact: true });
    const attendeeRoom = viewer.getByRole('region', { name: 'Meeting room', exact: true });
    for (const device of ['camera', 'microphone']) {
      const preview = hostRoom.getByRole('region', { name: 'Local device preview' });
      await preview.getByRole('button', { name: 'Turn ' + device + ' on', exact: true }).click();
      await preview.getByRole('button', { name: 'Turn ' + device + ' off', exact: true }).click();
    }
    await hostRoom.getByText(/On entry · Camera off · Microphone off/).waitFor();
    await hostRoom.getByRole('button', { name: 'Join meeting', exact: true }).click();
    await hostRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor();
    await hostRoom.locator('.room-tile').first().waitFor();
    assert.equal(await hostRoom.locator('.room-tile').count(), 1);
    const capture = async (page, name) => {
      if (process.env.VAARTIVA_TEST_SCREENSHOTS)
        await page.screenshot({
          style:
            '#devtools-indicator{visibility:hidden!important} .room-hint{display:none!important} *{animation:none!important}',
          path: process.env.VAARTIVA_TEST_SCREENSHOTS + '/call-' + name + '.png',
        });
    };
    const button = (root, name) => root.getByRole('button', { name, exact: true });
    await capture(first, 'solo');
    // Use the host's other signed-in device. A third tab would share the HTTP/1
    // connection pool with the details page and the live room's event streams.
    await secondHost.goto(first.url());
    const secondRoom = secondHost.getByRole('region', { name: 'Meeting room', exact: true });
    const join = button(secondRoom, 'Join meeting');
    const denied = secondHost.getByRole('heading', { name: 'Unable to join', exact: true });
    await join.or(denied).waitFor();
    assert.ok(await join.isVisible(), 'The second host could not access the lobby');
    const [claim] = await Promise.all([
      secondHost.waitForResponse((response) => response.url().endsWith('/media-token')),
      join.click(),
    ]);
    assert.equal(
      claim.status(),
      409,
      'The active host must keep ownership until a switch is confirmed',
    );
    await button(secondRoom, 'Switch to this device').waitFor();
    await button(secondRoom, 'Cancel').click();
    await join.waitFor();
    await hostRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor();
    await secondHost.close();
    await attendeeRoom.getByRole('button', { name: 'Join meeting', exact: true }).click();
    await Promise.all([
      hostRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor(),
      attendeeRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor(),
    ]);
    for (const [page, room] of [
      [first, hostRoom],
      [viewer, attendeeRoom],
    ]) {
      await room.locator('.room-tile').nth(1).waitFor();
      if (page === first) {
        // Use only a generated canvas stream. Never request the test machine's display.
        await page.evaluate(() => {
          const canvas = document.createElement('canvas');
          canvas.width = 960;
          canvas.height = 540;
          const ctx = canvas.getContext('2d');
          Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
            configurable: true,
            value: async () => {
              const stream = canvas.captureStream(10);
              const draw = () => {
                if (!stream.active) return;
                ctx.fillStyle = '#113238';
                ctx.fillRect(0, 0, 960, 540);
                ctx.fillStyle = '#ffb693';
                ctx.font = '500 48px sans-serif';
                ctx.fillText('Planning session', 80, 120);
                ctx.fillStyle = '#F9F6EF';
                ctx.font = '32px sans-serif';
                ctx.fillText('01   Welcome and introductions', 80, 240);
                ctx.fillText('02   Product review', 80, 312);
                ctx.fillText('03   Next steps', 80, 384);
                requestAnimationFrame(draw);
              };
              draw();
              return stream;
            },
          });
        });
        await room.getByRole('button', { name: 'Share screen', exact: true }).click();
        await room.getByText('You are sharing your screen', { exact: true }).waitFor();
        await attendeeRoom.locator('.room-presentation video').waitFor();
        await page.waitForFunction(
          () => document.querySelector('.room-presentation video')?.videoWidth > 0,
        );
        await capture(first, 'sharing');
        await button(room, 'Chat').click();
        await capture(first, 'share-chat');
        await button(room, 'Hide panel').click();
        for (const [width, height] of [
          [390, 844],
          [853, 480],
          [1366, 768],
        ]) {
          await page.setViewportSize({ width, height });
          const fits = await page.evaluate(
            () =>
              document.documentElement.scrollHeight <= innerHeight &&
              document.documentElement.scrollWidth <= innerWidth &&
              document.querySelector('.room-controls').getBoundingClientRect().bottom <=
                innerHeight &&
              document.querySelector('.room-presentation').getBoundingClientRect().height > 0,
          );
          assert.ok(fits, 'Presentation fits at ' + width);
        }
        await page.setViewportSize({ width: 1280, height: 720 });
        await room.getByRole('button', { name: 'Stop sharing', exact: true }).click();
        await room.locator('.room-presentation').waitFor({ state: 'hidden' });
      }
      if (page === first) {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await button(room, 'Raise hand').click();
        await button(room, 'Lower hand').waitFor();
        await attendeeRoom.locator('.tile-hand').waitFor();
        await capture(first, 'hand');
        await button(attendeeRoom, 'Raise hand').click();
        await room.locator('.tile-hand').nth(1).waitFor();
        await room.locator('.hand-notice').waitFor();
        assert.equal(await room.locator('.room-tools:visible').count(), 0);
        await button(room, 'Participants').click();
        await room.locator('.person-row').nth(1).waitFor();
        await capture(first, 'people');
        await button(attendeeRoom, 'Lower hand').click();
        await button(room, 'Lower hand').click();
        await room.locator('.tile-hand').first().waitFor({ state: 'hidden' });
        await button(room, 'Hide panel').click();
        await button(room, 'Chat').click();
        await room.locator('.room-chat-panel .room-empty').waitFor();
        await capture(first, 'empty');
        const draft = room.getByRole('textbox', { name: 'Message', exact: true });
        await draft.fill('Here is the updated agenda.');
        await draft.press('Shift+Enter');
        await draft.pressSequentially('Please review the timing.');
        await draft.press('Enter');
        await room.locator('.chat-thread li').first().waitFor();
        await attendeeRoom.locator('[data-action=chat] .room-count').waitFor();
        await button(attendeeRoom, 'Chat').click();
        await attendeeRoom
          .locator('.chat-thread')
          .getByText(/review the timing/)
          .waitFor();
        await attendeeRoom
          .getByRole('textbox', { name: 'Message', exact: true })
          .fill('Looks good. I can cover the last item. 👋');
        await button(attendeeRoom, 'Send').click();
        await button(attendeeRoom, 'Hide panel').click();
        await room
          .locator('.chat-thread')
          .getByText(/Looks good/)
          .waitFor();
        await capture(first, 'conversation');
        await button(room, 'Hide panel').click();
        await button(room, 'Assistant').click();
        const panels = room.getByLabel('Room panel', { exact: true });
        await room.locator('.room-tool-dock').waitFor();
        await button(room, 'Ask Vaartiva · public meeting questions').waitFor();
        await capture(first, 'Assistant');
        await button(room, 'Ask Vaartiva · public meeting questions').click();
        const publicQuestion = room.getByRole('textbox', { name: 'Public question for Vaartiva' });
        await publicQuestion.waitFor();
        await capture(first, 'public');
        await button(room, 'Private personal assistant · only you').click();
        await room.getByRole('region', { name: 'Private personal assistant' }).waitFor();
        await capture(first, 'private');
        await button(room, 'Meeting privacy').click();
        await capture(first, 'Meeting');
        assert.equal(await room.getByRole('dialog').count(), 0);
        await button(room, 'Show captions').click();
        await button(room, 'Hide captions').waitFor();
        await panels.selectOption('transcript');
        await capture(first, 'Captions');
        await button(room, 'Hide captions').click();
        await button(room, 'Hide panel').click();
        const sample = await room.locator('.room-tile').first().elementHandle();
        await room.getByRole('button', { name: /^Pin / }).last().click();
        await room.locator('[data-pinned=true]').waitFor();
        await capture(first, 'pinned');
        await room.getByRole('button', { name: /^Unpin / }).click();
        await room.getByRole('button', { name: 'Meeting work', exact: true }).click();
        await room.getByRole('region', { name: 'Agenda', exact: true }).waitFor();
        const switcher = room.getByLabel('Room panel', { exact: true });
        await capture(first, 'work');
        await switcher.selectOption('chat');
        await room.getByRole('textbox', { name: 'Message', exact: true }).waitFor();
        await switcher.selectOption('work');
        await room.getByRole('region', { name: 'Agenda', exact: true }).waitFor();
        await room.getByRole('button', { name: 'Hide panel' }).click();
        assert.ok(await sample.evaluate((element) => element.isConnected));
      }
      await room.getByRole('button', { name: 'Chat', exact: true }).click();
      await room.getByRole('textbox', { name: 'Message', exact: true }).fill('Unsent draft');
      await room.getByRole('button', { name: 'Participants', exact: true }).click();
      assert.equal(await room.getByRole('textbox', { name: 'Message', exact: true }).count(), 0);
      await room.getByRole('button', { name: 'Chat', exact: true }).click();
      assert.equal(
        await room.getByRole('textbox', { name: 'Message', exact: true }).inputValue(),
        'Unsent draft',
      );
      const tile = await room.locator('.room-tile').first().elementHandle();
      await room.getByRole('button', { name: 'Hide panel', exact: true }).click();
      assert.equal(await room.getByRole('textbox', { name: 'Message', exact: true }).count(), 0);
      assert.ok(await tile.evaluate((element) => element.isConnected));
      await room.locator('.room-tile').nth(1).waitFor();
      await room.getByRole('button', { name: 'Chat', exact: true }).click();
      assert.equal(
        await room.getByRole('textbox', { name: 'Message', exact: true }).inputValue(),
        'Unsent draft',
      );
      for (const [name, label] of [['Devices & sharing', 'Devices and sharing']]) {
        const more = room.getByRole('button', { name: 'More actions', exact: true });
        if (name === 'Devices & sharing') await more.click();
        const trigger = room.getByRole('button', { name, exact: true });
        await trigger.click();
        const modal = room.getByRole('dialog', { name: label });
        await modal.waitFor();
        await page.keyboard.press('Escape');
        await modal.waitFor({ state: 'hidden' });
        assert.ok(
          await (name === 'Devices & sharing' ? more : trigger).evaluate(
            (element) => document.activeElement === element,
          ),
        );
        assert.ok(await tile.evaluate((element) => element.isConnected));
      }
      const privacy = button(room, 'Meeting privacy');
      await privacy.click();
      assert.equal(await room.getByRole('dialog').count(), 0);
      await room.locator('.room-tool-dock').waitFor();
      await page.keyboard.press('Escape');
      assert.ok(await privacy.evaluate((el) => el === document.activeElement));
      await button(room, 'Chat').click();
      const original = page.viewportSize();
      for (const [width, height] of [
        [360, 800],
        [390, 844],
        [768, 1024],
        [1024, 768],
        [1280, 720],
        [1366, 768],
        [1440, 900],
        [1920, 1080],
        [1024, 576],
        [853, 480],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const measurements = await page.evaluate(() => {
          const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
          const bar = rect('.room-controls'),
            stage = rect('.room-stage'),
            head = rect('.room-header');
          return {
            scroll: document.documentElement.scrollHeight - innerHeight,
            overlap: Math.max(head.bottom - stage.top, stage.bottom - bar.top),
            bottom: bar.bottom - innerHeight,
            panelOverlap: innerWidth > 650 && rect('.room-tools').left < stage.right - 1,
            clipped: Array.from(document.querySelectorAll('.room-controls>.room-control')).some(
              (b) =>
                b.getBoundingClientRect().bottom > innerHeight ||
                b.getBoundingClientRect().left < 0 ||
                b.getBoundingClientRect().right > innerWidth,
            ),
          };
        });
        assert.ok(
          measurements.scroll <= 0 &&
            measurements.overlap <= 1 &&
            measurements.bottom <= 1 &&
            !measurements.panelOverlap &&
            !measurements.clipped,
          width + 'px ' + JSON.stringify(measurements),
        );
        if (page === first && [390, 1366, 853].includes(width)) await capture(page, String(width));
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
          'Live room fits ' + width,
        );
        assert.equal(
          await room.getByRole('button', { name: 'Leave meeting', exact: true }).isVisible(),
          true,
        );
      }
      await page.setViewportSize(original);
      await room.getByRole('button', { name: 'Participants', exact: true }).click();
      if (page === first) {
        const { origin, pathname } = new URL(first.url());
        const base = origin + '/api/business/meetings/' + pathname.split('/').at(-1);
        const send = (path) =>
          first.context().request.post(base + path, { headers: { Origin: origin }, data: {} });
        const issued = await send('/guest-invitations');
        assert.equal(issued.status(), 201);
        const guest = await first.context().browser().newContext();
        try {
          const visitor = await guest.newPage();
          visitor.setDefaultTimeout(15000);
          const invite = new URL((await issued.json()).url);
          await visitor.goto(origin + invite.pathname + invite.hash);
          await visitor.locator('#guest-name').fill('Casey');
          await button(visitor, 'Turn camera on').click();
          await button(visitor, 'Turn camera off').waitFor();
          const preview = await visitor.locator('video').elementHandle();
          const redemption = visitor.waitForResponse((res) =>
            res.url().endsWith('/invitations/redeem'),
          );
          await visitor.getByRole('button', { name: 'Request admission' }).click();
          const guestId = (await (await redemption).json()).id;
          await visitor.getByText(/Waiting for a meeting host/).waitFor();
          assert.ok(await preview.evaluate((el) => el.isConnected && el.srcObject?.active));
          assert.equal(await visitor.locator('.room-shell').count(), 0);
          await button(visitor, 'Turn camera off').click();
          await button(visitor, 'Turn camera on').waitFor({ state: 'visible' });
          await visitor
            .locator('button[aria-label="Turn camera on"]:disabled')
            .waitFor({ state: 'hidden' });
          await capture(visitor, 'guest');
          await visitor.setViewportSize({ width: 390, height: 844 });
          await capture(visitor, 'guest-phone');
          await visitor.setViewportSize({ width: 1280, height: 720 });
          for (const path of ['/guests?limit=100', '/admissions']) {
            const result = await first.context().request.get(base + path);
            assert.equal(result.status(), 200, 'Host can list ' + path);
            if (path.startsWith('/guests'))
              assert.ok(
                (await result.json()).guests.some(
                  (g) => g.id === guestId && g.status === 'PENDING',
                ),
              );
          }
          await button(room, 'Review requests').waitFor();
          await capture(first, 'arrival');
          await button(room, 'Review requests').click();
          const waiting = room.getByRole('region', { name: 'Waiting room' });
          await waiting.getByText('Casey').waitFor();
          await capture(first, 'waiting');
          await waiting.getByRole('button', { name: 'Admit', exact: true }).click();
          await visitor.getByText(/Admitted as a guest/).waitFor();
          assert.equal(await visitor.locator('.room-shell-connected').count(), 0);
          await button(visitor, 'Join meeting').click();
          const guestRoom = visitor.getByRole('region', { name: 'Meeting room', exact: true });
          await guestRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor();
          await button(guestRoom, 'Raise hand').click();
          assert.equal(await guestRoom.getByRole('button', { name: 'Waiting room' }).count(), 0);
          await room.locator('.tile-hand').waitFor();
          await button(room, 'Participants').click();
          await room.getByRole('searchbox').fill('Casey');
          await button(room, 'Actions for Casey').click();
          await room.locator('.person-actions').getByRole('button', { name: 'Lower hand' }).click();
          await button(guestRoom, 'Raise hand').waitFor();
          await button(guestRoom, 'Chat').click();
          await guestRoom
            .getByRole('textbox', { name: 'Message', exact: true })
            .fill('Thank you for inviting me.');
          await button(guestRoom, 'Send').click();
          await room.locator('[data-action=chat] .room-count').waitFor();
          await button(room, 'Chat').click();
          await room.locator('.chat-thread').getByText('Thank you for inviting me.').waitFor();
          await button(guestRoom, 'Leave meeting').click();
          assert.equal((await send('/guests/' + guestId + '/revoke')).status(), 200);
        } finally {
          await guest.close();
        }
        await room.getByRole('button', { name: 'Hide panel' }).click();
        await capture(first, 'pair');
        for (const cancel of [true, false]) {
          const invitation = await send('/guest-invitations');
          assert.equal(invitation.status(), 201);
          const pending = await first.context().browser().newContext();
          try {
            const visitor = await pending.newPage();
            const invite = new URL((await invitation.json()).url);
            await visitor.goto(origin + invite.pathname + invite.hash);
            await visitor.locator('#guest-name').fill(cancel ? 'Morgan' : 'Riley');
            await button(visitor, 'Request admission').click();
            await visitor.getByText(/Waiting for a meeting host/).waitFor();
            const toast = room.locator('.queue-toast');
            await toast.getByText(cancel ? 'Morgan' : 'Riley', { exact: true }).waitFor();
            if (cancel) {
              await button(visitor, 'Cancel request').click();
              await visitor.getByText('Request cancelled', { exact: true }).waitFor();
            } else {
              await button(toast, 'Deny').click();
              await visitor.getByText(/declined your request/).waitFor();
            }
            await toast.waitFor({ state: 'hidden' });
            assert.equal(await visitor.locator('.room-shell').count(), 0);
          } finally {
            await pending.close();
          }
        }
      } else assert.equal(await room.getByRole('button', { name: 'Waiting room' }).count(), 0);
    }
    await button(hostRoom, 'Turn camera on').click();
    await attendeeRoom.locator('.room-tile[data-camera=true] video').waitFor();
    await button(hostRoom, 'Raise hand').click();
    // Chromium's fake mic emits short, intermittent beeps. Feed a sustained
    // test signal through the real WebRTC sender and LiveKit speaker detector.
    await first.evaluate(async () => {
      const audio = new AudioContext();
      await audio.resume();
      const destination = audio.createMediaStreamDestination();
      const signal = audio.createOscillator();
      const volume = audio.createGain();
      volume.gain.value = 0.22;
      signal.connect(volume).connect(destination);
      signal.start();
      const devices = navigator.mediaDevices;
      const original = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async (options) =>
        options?.audio && !options.video ? destination.stream : original(options);
      window.addEventListener(
        'stop-test-signal',
        () => {
          devices.getUserMedia = original;
          signal.stop();
          void audio.close();
        },
        { once: true },
      );
    });
    await button(hostRoom, 'Turn microphone on').click();
    await attendeeRoom.locator('.room-tile-speaking .tile-hand').waitFor();
    assert.ok(
      await attendeeRoom
        .locator('.room-track-media video')
        .evaluate(
          (video) =>
            Math.abs(video.clientHeight - video.closest('.room-track-media').clientHeight) <= 1,
        ),
      'Remote camera fills its media area',
    );
    await capture(viewer, 'speaker');
    await button(hostRoom, 'Turn microphone off').click();
    await first.evaluate(() => window.dispatchEvent(new Event('stop-test-signal')));
    await button(hostRoom, 'Lower hand').click();
    await button(hostRoom, 'Turn camera off').click();
    await button(hostRoom, 'Participants').click();
    await execute('docker', ['kill', name]);
    running = false;
    await hostRoom
      .locator('.room-header')
      .getByText('Reconnecting…', { exact: true })
      .waitFor({ timeout: 30000 });
    const started = performance.now();
    await run();
    running = true;
    await Promise.all([
      hostRoom
        .locator('.room-header')
        .getByText('Connected', { exact: true })
        .waitFor({ timeout: 60000 }),
      attendeeRoom
        .locator('.room-header')
        .getByText('Connected', { exact: true })
        .waitFor({ timeout: 60000 }),
    ]);
    assert.equal(
      await hostRoom.getByRole('button', { name: 'Turn microphone on', exact: true }).count(),
      1,
      'muted microphone stays muted',
    );
    assert.equal(
      await hostRoom.getByRole('button', { name: 'Turn camera on', exact: true }).count(),
      1,
      'disabled camera stays disabled',
    );
    await first.waitForFunction(
      () => document.querySelectorAll('.room-gallery .room-tile').length === 2,
    );
    await viewer.waitForFunction(
      () => document.querySelectorAll('.room-gallery .room-tile').length === 2,
    );
    await hostRoom.getByRole('region', { name: 'Participants and raised hands' }).waitFor();
    const recoveryMs = Math.round(performance.now() - started);
    for (const [page, room] of [
      [first, hostRoom],
      [viewer, attendeeRoom],
    ]) {
      const released = page.waitForResponse((response) =>
        response.url().includes('/media-connection/release'),
      );
      await room.getByRole('button', { name: 'Leave meeting', exact: true }).click();
      assert.equal((await released).status(), 200);
      await page.getByRole('heading', { name: 'You left the meeting' }).waitFor();
    }
    console.info(
      JSON.stringify({
        event: 'media.browser.test',
        clients: 2,
        server: image,
        recoveryMs,
        microphone: 'muted',
        camera: 'off',
        participants: 2,
      }),
    );
  } finally {
    if (running) await execute('docker', ['stop', '--timeout', '1', name]);
  }
}
