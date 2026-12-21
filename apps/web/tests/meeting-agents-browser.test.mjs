import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: logical AI roster, host controls, private isolation and mobile accessibility';
test(
  name,
  () => runBrowserFixture(new URL('./meeting-agents-browser.node.mjs', import.meta.url), name),
  55000,
);
