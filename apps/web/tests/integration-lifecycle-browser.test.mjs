import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';
const name =
  'browser: integration lifecycle settings preserve private history, audit roles and external approval boundaries';
test(
  name,
  () =>
    runBrowserFixture(new URL('./integration-lifecycle-browser.node.mjs', import.meta.url), name),
  55000,
);
