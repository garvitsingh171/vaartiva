import assert from 'node:assert/strict';
import test from 'node:test';
import { authClientAddress, parseAuthConfig } from '../src/config/auth.js';

const local = {
  BETTER_AUTH_SECRET: '0123456789abcdef0123456789abcdef',
  BETTER_AUTH_URL: 'http://localhost:3000',
  WEB_APP_URL: 'http://localhost:3000',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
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

test('auth ingress requires a single configured peer and canonical client address', () => {
  for (const address of [
    '',
    '*',
    '::',
    '0.0.0.0',
    '::ffff:0.0.0.0',
    '10.0.0.0/8',
    '10.1.1.1,10.1.1.2',
    'localhost',
    'fe80::1%eth0',
  ]) {
    assert.throws(
      () => parseAuthConfig({ ...local, AUTH_TRUSTED_PROXY_IP: address }, 'development'),
      /AUTH_TRUSTED_PROXY_IP/,
    );
  }
  const { trustedProxyIp } = parseAuthConfig(
    { ...local, AUTH_TRUSTED_PROXY_IP: '::ffff:10.1.1.1' },
    'development',
  );
  assert.equal(trustedProxyIp, '10.1.1.1');
  assert.equal(authClientAddress(undefined, '::ffff:10.1.1.1', '192.0.2.9'), '10.1.1.1');
  assert.equal(authClientAddress(trustedProxyIp, '10.1.1.2', '192.0.2.9'), undefined);
  for (const invalid of [
    undefined,
    '192.0.2.9, 192.0.2.10',
    '192.0.2.9:443',
    ['192.0.2.9'],
    'bad',
  ]) {
    assert.equal(authClientAddress(trustedProxyIp, '10.1.1.1', invalid), undefined);
  }
  assert.equal(
    authClientAddress(trustedProxyIp, '::ffff:10.1.1.1', '2001:db8:0:0::1'),
    '2001:db8::1',
  );
});
