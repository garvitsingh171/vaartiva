import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';

const name =
  'browser: governed library upload, current permissions, memory approval, evidence and honest deletion status';
test(name, { timeout: 60000 }, () =>
  runBrowserFixture(new URL('./knowledge-library-browser.node.mjs', import.meta.url), name),
);
