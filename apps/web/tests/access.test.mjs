import { afterEach, expect, test } from 'bun:test';
import {
  acceptInvitation,
  createInvitation,
  getGuestAdmission,
  redeemGuestInvitation,
} from '../src/lib/access-api.ts';

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
});

test('organization invitation requests use the same-origin business path with minimal fields', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return Response.json(
      path.endsWith('/accept')
        ? { workspaceId: 'workspace-a', membershipId: 'member-b', role: 'MEMBER' }
        : { id: 'invite-a', deliveryStatus: 'SENT' },
    );
  };
  await createInvitation('workspace-a', 'b@example.test', 'MEMBER');
  await acceptInvitation('wi_synthetic');
  expect(calls.map(({ path }) => path)).toEqual([
    '/api/business/workspaces/workspace-a/invitations',
    '/api/business/workspace-invitations/accept',
  ]);
  expect(calls.map(({ init }) => JSON.parse(init.body))).toEqual([
    { email: 'b@example.test', role: 'MEMBER' },
    { token: 'wi_synthetic' },
  ]);
  expect(
    calls.every(({ init }) => init.credentials === 'same-origin' && init.cache === 'no-store'),
  ).toBe(true);
});

test('guest denial stays in guest flow and never redirects to registered sign-in', async () => {
  const calls = [];
  globalThis.window = {
    location: {
      assign: () => {
        throw new Error('Unexpected registered-account redirect');
      },
    },
  };
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    if (path.endsWith('/admission'))
      return Response.json(
        { error: { code: 'GUEST_UNAUTHENTICATED', message: 'Guest session expired.' } },
        { status: 401 },
      );
    return Response.json({ id: 'guest-a', status: 'PENDING' }, { status: 201 });
  };
  await redeemGuestInvitation('gi_synthetic', 'Visitor');
  await expect(getGuestAdmission()).rejects.toThrow('Guest session expired.');
  expect(calls.map(({ path }) => path)).toEqual([
    '/api/business/guest/invitations/redeem',
    '/api/business/guest/admission',
  ]);
  expect(calls[0].init.credentials).toBe('same-origin');
});
