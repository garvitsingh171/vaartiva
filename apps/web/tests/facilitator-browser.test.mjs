import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: structured reminders, private dismissal, revocation, navigation and accessibility';
test(
  name,
  () => runBrowserFixture(new URL('./facilitator-browser.node.mjs', import.meta.url), name),
  55000,
);
