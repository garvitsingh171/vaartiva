import assert from 'node:assert/strict';

for (const [url, service] of [
  ['http://localhost:5000/health', 'vaartiva-api'],
  ['http://localhost:8000/health', 'vaartiva-ai-worker'],
]) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.service, service);
  console.info(`${service}: healthy`);
}
for (const url of [
  'http://localhost:3000/sign-in',
  'http://localhost:8025/readyz',
  'http://localhost:7880/',
]) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, url);
  console.info(`${new URL(url).origin}: available`);
}
await new Promise((resolve, reject) => {
  const ws = new WebSocket('ws://localhost:1234');
  const timer = setTimeout(() => {
    ws.close();
    reject(new Error('Collaboration upgrade timed out.'));
  }, 5000);
  ws.addEventListener(
    'open',
    () => {
      clearTimeout(timer);
      ws.close();
      resolve();
    },
    { once: true },
  );
  ws.addEventListener(
    'error',
    () => {
      clearTimeout(timer);
      reject(new Error('Collaboration upgrade failed.'));
    },
    { once: true },
  );
});
console.info(
  'Collaboration: WebSocket upgrade passed (document authorization is tested separately).',
);
