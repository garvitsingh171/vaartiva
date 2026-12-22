import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: synthetic OAuth, immutable action review, revocation, privacy and accessible responsive controls';
test(
  name,
  () => runBrowserFixture(new URL('./connectors-browser.node.mjs', import.meta.url), name),
  55000,
);
