import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: captions, transcript gaps, public Ask, cancellation, reconnect and accessibility';
test(
  name,
  () => runBrowserFixture(new URL('./assistant-browser.node.mjs', import.meta.url), name),
  55000,
);
