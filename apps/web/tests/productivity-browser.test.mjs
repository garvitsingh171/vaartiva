import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: five productivity workflows preserve exact review, draft-only messaging, private import and uncertain outcomes';
test(
  name,
  () => runBrowserFixture(new URL('./productivity-browser.node.mjs', import.meta.url), name),
  55000,
);
