import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const execute = promisify(execFile);

/** Explicit supplemental test: owns only this labeled, loopback-bound local SFU container. */
export async function assertMediaBrowser({ first, viewer, image }) {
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
      '127.0.0.1:7880:7880',
      '-p',
      '127.0.0.1:7881:7881',
      '-p',
      '127.0.0.1:7882:7882/udp',
      image,
      '--dev',
      '--bind',
      '0.0.0.0',
      '--node-ip',
      '127.0.0.1',
      '--udp-port',
      '7882',
      '--keys',
      'test-media-key: test-media-secret-at-least-32-characters',
    ]);
    running = true;
    const deadline = Date.now() + 15000;
    while (true) {
      try {
        if ((await fetch('http://127.0.0.1:7880')).ok) return;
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
    await Promise.all([
      hostRoom.getByRole('button', { name: 'Connect to meeting', exact: true }).click(),
      attendeeRoom.getByRole('button', { name: 'Connect to meeting', exact: true }).click(),
    ]);
    await Promise.all([
      hostRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor(),
      attendeeRoom.locator('.room-header').getByText('Connected', { exact: true }).waitFor(),
    ]);
    await hostRoom.getByRole('button', { name: 'Turn microphone on', exact: true }).click();
    await hostRoom.getByRole('button', { name: 'Turn microphone off', exact: true }).click();
    await hostRoom.getByRole('button', { name: 'Turn camera on', exact: true }).click();
    await hostRoom.getByRole('button', { name: 'Turn camera off', exact: true }).click();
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
