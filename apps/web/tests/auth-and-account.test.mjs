import { afterEach, expect, test } from 'bun:test';
import { validateAuthForm } from '../src/lib/auth-validation.ts';
import { accountRequest } from '../src/lib/account-api.ts';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
});

test('registration rejects blank names, short passwords, and mismatched confirmation', () => {
  const fields = { name: ' ', password: 'long enough password', confirm: 'long enough password' };
  expect(validateAuthForm('sign-up', fields)).toBe('Enter your display name.');
  expect(
    validateAuthForm('sign-up', { ...fields, name: 'A', password: 'short', confirm: 'short' }),
  ).toBe('Password must be at least 12 characters.');
  expect(validateAuthForm('sign-up', { ...fields, name: 'A', confirm: 'different password' })).toBe(
    'Passwords do not match.',
  );
  expect(validateAuthForm('sign-up', { ...fields, name: 'A' })).toBeNull();
});

test('password reset requires a token and matching new password', () => {
  const fields = { name: '', password: 'long enough password', confirm: 'long enough password' };
  expect(validateAuthForm('reset-password', fields)).toContain('missing its token');
  expect(validateAuthForm('reset-password', { ...fields, token: 'token' })).toBeNull();
});

test('account client redirects when the verified session expires', async () => {
  let destination = '';
  globalThis.window = {
    location: {
      assign: (path) => {
        destination = path;
      },
    },
  };
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  await expect(accountRequest('')).rejects.toThrow('session has expired');
  expect(destination).toBe('/sign-in');
});

test('account client surfaces sanitized business API errors', async () => {
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ error: { code: 'BAD_REQUEST', message: 'Choose a supported theme.' } }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  await expect(accountRequest('/settings')).rejects.toThrow('Choose a supported theme.');
});
