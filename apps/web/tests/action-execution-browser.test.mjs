import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: approved task, GitHub and Calendar actions show truthful queued, uncertain and reconciled outcomes';
test(
  name,
  () => runBrowserFixture(new URL('./action-execution-browser.node.mjs', import.meta.url), name),
  55000,
);
