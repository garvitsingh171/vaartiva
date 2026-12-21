import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: private conversation streaming, cancellation, evidence, deletion and identity cleanup';
test(
  name,
  () => runBrowserFixture(new URL('./private-assistant-browser.node.mjs', import.meta.url), name),
  55000,
);
