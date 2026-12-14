import { expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function runBrowserFixture(fixture, name) {
  // Repeated Chromium page creation can stall when Playwright runs under Bun.
  // Keep browser drivers and their HTTP fixtures in fresh Node processes.
  const result = spawnSync('node', ['--test', '--test-reporter=tap', fileURLToPath(fixture)], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    encoding: 'utf8',
    timeout: 55000,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      `Browser fixture ${fixture.pathname} failed (${result.signal ?? result.status}):\n${result.stdout}\n${result.stderr}`,
      { cause: result.error },
    );
  // A zero exit from an empty, skipped or misnamed child must not pass the suite.
  expect(result.stdout.split('\n')).toContain(`# Subtest: ${name}`);
  expect(result.stdout).toMatch(/^# tests 1$/m);
  expect(result.stdout).toMatch(/^# pass 1$/m);
}
