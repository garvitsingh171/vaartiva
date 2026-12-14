import { test } from 'bun:test';
import { runBrowserFixture } from './browser-fixture.mjs';

const name =
  'browser: explicit consent, pending confirmation, failed revocation retry, tab/reconnect sync and responsive accessibility';
test(name, { timeout: 60000 }, () =>
  runBrowserFixture(new URL('./transcription-consent-browser.node.mjs', import.meta.url), name),
);
