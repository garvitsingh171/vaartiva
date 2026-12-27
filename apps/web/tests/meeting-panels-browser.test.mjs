import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: room chat retry, scroll anchoring, participant filtering and caption display';
test(
  name,
  () => runBrowserFixture(new URL('./meeting-panels-browser.node.mjs', import.meta.url), name),
  55000,
);
