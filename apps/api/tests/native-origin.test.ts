import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { requireSameOrigin } from '../src/auth/require-auth.js';

function check(headers: Record<string, string>) {
  let allowed = false;
  let status = 0;
  const request = { method: 'POST', get: (name: string) => headers[name.toLowerCase()] } as Request;
  const response = {
    status: (value: number) => {
      status = value;
      return response;
    },
    json: () => response,
  } as unknown as Response;
  requireSameOrigin('https://vaartiva.test')(request, response, () => {
    allowed = true;
  });
  return { allowed, status };
}

test('browser requests still need the public origin and native requests need an explicit bearer without cookies', () => {
  assert.equal(check({ origin: 'https://vaartiva.test' }).allowed, true);
  assert.equal(check({ origin: 'https://evil.test' }).status, 403);
  assert.equal(
    check({ origin: 'vaartiva://', authorization: 'Bearer opaque-token' }).allowed,
    true,
  );
  assert.equal(check({ origin: 'vaartiva://' }).status, 403);
  assert.equal(
    check({ origin: 'vaartiva://', authorization: 'Bearer opaque-token', cookie: 'x=y' }).status,
    403,
  );
  assert.equal(
    check({
      origin: 'vaartiva://',
      authorization: 'Bearer opaque-token',
      'sec-fetch-site': 'cross-site',
    }).status,
    403,
  );
});
