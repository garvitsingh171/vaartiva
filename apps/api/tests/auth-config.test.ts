import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAuthConfig } from '../src/config/auth.js';

const local = {
  BETTER_AUTH_SECRET: '0123456789abcdef0123456789abcdef',
  BETTER_AUTH_URL: 'http://localhost:3000',
  WEB_APP_URL: 'http://localhost:3000',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '55434',
  SMTP_SECURE: 'false',
  EMAIL_FROM: 'Vaartiva <no-reply@vaartiva.local>',
};

test('local authentication uses a single public origin and keeps Google optional', () => {
  const config = parseAuthConfig(local, 'development');
  assert.equal(config.publicOrigin, local.WEB_APP_URL);
  assert.equal(config.google, undefined);
  assert.equal(config.smtp.secure, false);
});

test('authentication startup rejects mismatched origins and incomplete Google setup', () => {
  assert.throws(
    () => parseAuthConfig({ ...local, BETTER_AUTH_URL: 'http://localhost:5000' }, 'development'),
    /must equal/,
  );
  assert.throws(
    () => parseAuthConfig({ ...local, GOOGLE_CLIENT_ID: 'id' }, 'development'),
    /configured together/,
  );
  assert.throws(
    () => parseAuthConfig({ ...local, BETTER_AUTH_SECRET: 'short' }, 'development'),
    /at least 32/,
  );
});

test('production authentication requires HTTPS and SMTP credentials', () => {
  assert.throws(() => parseAuthConfig(local, 'production'), /HTTPS/);
  const secure = {
    ...local,
    BETTER_AUTH_URL: 'https://app.example.test',
    WEB_APP_URL: 'https://app.example.test',
  };
  assert.throws(() => parseAuthConfig(secure, 'production'), /SMTP credentials/);
  assert.equal(
    parseAuthConfig(
      { ...secure, SMTP_USER: 'smtp-user', SMTP_PASSWORD: 'smtp-password' },
      'production',
    ).production,
    true,
  );
});
