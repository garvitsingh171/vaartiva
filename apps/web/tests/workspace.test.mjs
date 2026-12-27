import { afterEach, expect, test } from 'bun:test';
import {
  createOrganization,
  getWorkspace,
  initializePersonalWorkspace,
  listAllWorkspaces,
  rememberWorkspace,
  restoreSelectedWorkspace,
  saveWorkspaceName,
  selectedWorkspaceKey,
} from '../src/lib/workspace-api.ts';

const originalFetch = globalThis.fetch;
const originalStorage = globalThis.localStorage;
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.localStorage = originalStorage;
  globalThis.window = originalWindow;
});

const personal = {
  id: 'personal-a',
  name: 'Personal',
  type: 'PERSONAL',
  role: 'OWNER',
  createdAt: '',
  updatedAt: '',
};
const organization = {
  id: 'organization-a',
  name: 'Team',
  type: 'ORGANIZATION',
  role: 'MEMBER',
  createdAt: '',
  updatedAt: '',
};

test('workspace API uses authenticated same-origin forwarding and follows list pages', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    if (path === '/me/workspaces/initialize') return Response.json(personal);
    if (path.endsWith('?limit=100'))
      return Response.json({ workspaces: [personal], nextCursor: 'next-page' });
    if (path.endsWith('?limit=100&cursor=next-page'))
      return Response.json({ workspaces: [organization], nextCursor: null });
    if (path.endsWith('/organization-a')) return Response.json(organization);
    return Response.json({ error: { message: 'Unexpected request' } }, { status: 400 });
  };
  expect((await initializePersonalWorkspace()).id).toBe(personal.id);
  expect(await listAllWorkspaces()).toEqual([personal, organization]);
  expect((await getWorkspace('organization-a')).role).toBe('MEMBER');
  expect(
    calls.every(({ init }) => init.credentials === 'same-origin' && init.cache === 'no-store'),
  ).toBe(true);
  expect(calls[0].init.method).toBe('POST');
});

test('workspace selection is scoped by account and falls back to personal', () => {
  const stored = new Map();
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  };
  stored.set(selectedWorkspaceKey('account-a'), organization.id);
  expect(restoreSelectedWorkspace('account-a', [personal, organization]).id).toBe(organization.id);
  expect(restoreSelectedWorkspace('account-b', [personal, organization]).id).toBe(personal.id);
  expect(restoreSelectedWorkspace('account-a', [personal]).id).toBe(personal.id);
});

test('blocked browser preferences do not prevent access to an authorized workspace', () => {
  const blocked = () => {
    throw new Error('Storage unavailable');
  };
  globalThis.localStorage = { getItem: blocked, setItem: blocked };
  expect(() => rememberWorkspace('account', organization.id)).not.toThrow();
  expect(restoreSelectedWorkspace('account', [organization, personal])).toEqual(personal);
  expect(restoreSelectedWorkspace('account', [])).toBeUndefined();
});

test('create and rename send only a name; denied rename stays an error', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    if (init.method === 'POST') return Response.json(organization, { status: 201 });
    return Response.json(
      {
        error: { code: 'FORBIDDEN', message: 'Only owners and admins can rename this workspace.' },
      },
      { status: 403 },
    );
  };
  expect((await createOrganization('Team')).name).toBe('Team');
  await expect(saveWorkspaceName(organization.id, 'Changed')).rejects.toThrow(
    'Only owners and admins',
  );
  expect(calls.map(({ init }) => JSON.parse(init.body))).toEqual([
    { name: 'Team' },
    { name: 'Changed' },
  ]);
});
