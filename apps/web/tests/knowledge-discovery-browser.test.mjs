import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';

const name =
  'browser: notifications, escaped search/citations, processing choice and reviewed redaction';
test(name, { timeout: 60000 }, () =>
  runBrowserFixture(new URL('./knowledge-discovery-browser.node.mjs', import.meta.url), name),
);
