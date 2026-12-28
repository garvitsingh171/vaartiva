import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: workspace AI owner workflow preserves confirmation, stale drafts, provider gates and read-only access';
test(
  name,
  () => runBrowserFixture(new URL('./workspace-ai-browser.node.mjs', import.meta.url), name),
  55000,
);
