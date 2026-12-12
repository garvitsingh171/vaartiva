import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluatePolicy } from '../src/authorization/policy.js';
import type { PolicyInput, Principal } from '../src/authorization/policy.js';

const owner: Principal = { kind: 'registered', userId: 'user-a' };
const other: Principal = { kind: 'registered', userId: 'user-b' };
const guest: Principal = {
  kind: 'guest',
  guestId: 'guest-a',
  sessionId: 'session-a',
  workspaceId: 'workspace-a',
  meetingId: 'meeting-a',
  status: 'PENDING',
};
const membership = { userId: 'user-a', role: 'OWNER' as const, active: true };
const workspace = {
  principal: owner,
  workspaceId: 'workspace-a',
  type: 'ORGANIZATION' as const,
  membership,
};

const cases: [string, PolicyInput, boolean][] = [
  [
    'personal owner creates meeting',
    { action: 'meeting.create', ...workspace, type: 'PERSONAL' },
    true,
  ],
  ['organization owner creates meeting', { action: 'meeting.create', ...workspace }, true],
  [
    'organization admin creates meeting',
    { action: 'meeting.create', ...workspace, membership: { ...membership, role: 'ADMIN' } },
    true,
  ],
  [
    'organization member cannot create meeting',
    { action: 'meeting.create', ...workspace, membership: { ...membership, role: 'MEMBER' } },
    false,
  ],
  [
    'organization member lists meeting grants',
    { action: 'meeting.list', ...workspace, membership: { ...membership, role: 'MEMBER' } },
    true,
  ],
  [
    'removed member cannot create meeting',
    { action: 'meeting.create', ...workspace, membership: { ...membership, active: false } },
    false,
  ],
  [
    'other user cannot list meetings',
    { action: 'meeting.list', ...workspace, principal: other },
    false,
  ],
  [
    'guest cannot create meeting',
    { action: 'meeting.create', ...workspace, principal: guest },
    false,
  ],
  [
    'host reads meeting',
    {
      action: 'meeting.read',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'HOST',
      status: 'SCHEDULED',
    },
    true,
  ],
  [
    'participant reads meeting',
    {
      action: 'meeting.read',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'PARTICIPANT',
      status: 'SCHEDULED',
    },
    true,
  ],
  [
    'missing roster grant denies read',
    {
      action: 'meeting.read',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: null,
      status: 'SCHEDULED',
    },
    false,
  ],
  [
    'host edits scheduled meeting',
    {
      action: 'meeting.update',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'HOST',
      status: 'SCHEDULED',
    },
    true,
  ],
  [
    'cohost edits scheduled meeting',
    {
      action: 'meeting.update',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'CO_HOST',
      status: 'SCHEDULED',
    },
    true,
  ],
  [
    'participant cannot edit meeting',
    {
      action: 'meeting.update',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'PARTICIPANT',
      status: 'SCHEDULED',
    },
    false,
  ],
  [
    'ended meeting cannot be edited',
    {
      action: 'meeting.update',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'HOST',
      status: 'ENDED',
    },
    false,
  ],
  [
    'removed host cannot edit meeting',
    {
      action: 'meeting.update',
      ...workspace,
      meetingId: 'meeting-a',
      meetingRole: 'HOST',
      status: 'SCHEDULED',
      membership: { ...membership, active: false },
    },
    false,
  ],
  ['own account', { action: 'account.read', principal: owner, accountId: 'user-a' }, true],
  ['other account', { action: 'account.update', principal: owner, accountId: 'user-b' }, false],
  [
    'guest account',
    { action: 'account.settings.read', principal: guest, accountId: 'user-a' },
    false,
  ],
  [
    'avatar owner',
    { action: 'account.avatar.update', principal: owner, accountId: 'user-a' },
    true,
  ],
  ['workspace create', { action: 'workspace.create', principal: owner }, true],
  ['guest workspace create', { action: 'workspace.create', principal: guest }, false],
  ['workspace list', { action: 'workspace.list', principal: owner }, true],
  ['workspace read', { action: 'workspace.read', ...workspace }, true],
  [
    'removed member',
    { action: 'workspace.read', ...workspace, membership: { ...membership, active: false } },
    false,
  ],
  ['other membership', { action: 'workspace.read', ...workspace, principal: other }, false],
  [
    'member rename',
    { action: 'workspace.rename', ...workspace, membership: { ...membership, role: 'MEMBER' } },
    false,
  ],
  [
    'admin rename',
    { action: 'workspace.rename', ...workspace, membership: { ...membership, role: 'ADMIN' } },
    true,
  ],
  [
    'personal member',
    {
      action: 'workspace.read',
      ...workspace,
      type: 'PERSONAL',
      membership: { ...membership, role: 'MEMBER' },
    },
    false,
  ],
  [
    'member directory',
    { action: 'members.read', ...workspace, membership: { ...membership, role: 'MEMBER' } },
    true,
  ],
  [
    'member invite admin',
    {
      action: 'invitations.create',
      ...workspace,
      membership: { ...membership, role: 'MEMBER' },
      invitationRole: 'ADMIN',
    },
    false,
  ],
  [
    'admin invite member',
    {
      action: 'invitations.create',
      ...workspace,
      membership: { ...membership, role: 'ADMIN' },
      invitationRole: 'MEMBER',
    },
    true,
  ],
  [
    'admin invite admin',
    {
      action: 'invitations.create',
      ...workspace,
      membership: { ...membership, role: 'ADMIN' },
      invitationRole: 'ADMIN',
    },
    false,
  ],
  [
    'owner change role',
    {
      action: 'members.changeRole',
      ...workspace,
      target: { userId: 'user-b', role: 'MEMBER', active: true },
      nextRole: 'ADMIN',
    },
    true,
  ],
  [
    'self change role',
    {
      action: 'members.changeRole',
      ...workspace,
      target: { userId: 'user-a', role: 'ADMIN', active: true },
      nextRole: 'MEMBER',
    },
    false,
  ],
  [
    'owner removal',
    {
      action: 'members.remove',
      ...workspace,
      target: { userId: 'user-b', role: 'OWNER', active: true },
    },
    false,
  ],
  [
    'valid acceptance',
    {
      action: 'invitations.accept',
      principal: owner,
      recipientUserId: 'user-a',
      verifiedEmail: 'a@example.test',
      invitationEmail: 'a@example.test',
      issuerRole: 'ADMIN',
      invitationRole: 'MEMBER',
      pending: true,
    },
    true,
  ],
  [
    'wrong recipient',
    {
      action: 'invitations.accept',
      principal: owner,
      recipientUserId: 'user-b',
      verifiedEmail: 'a@example.test',
      invitationEmail: 'a@example.test',
      issuerRole: 'OWNER',
      invitationRole: 'MEMBER',
      pending: true,
    },
    false,
  ],
  [
    'demoted issuer',
    {
      action: 'invitations.accept',
      principal: owner,
      recipientUserId: 'user-a',
      verifiedEmail: 'a@example.test',
      invitationEmail: 'a@example.test',
      issuerRole: 'MEMBER',
      invitationRole: 'MEMBER',
      pending: true,
    },
    false,
  ],
  [
    'meeting host',
    {
      action: 'meeting.guests.manage',
      principal: owner,
      workspaceId: 'workspace-a',
      meetingId: 'meeting-a',
      membership: { userId: 'user-a', active: true },
      hostAuthority: true,
    },
    true,
  ],
  [
    'meeting nonhost',
    {
      action: 'meeting.guests.manage',
      principal: owner,
      workspaceId: 'workspace-a',
      meetingId: 'meeting-a',
      membership: { userId: 'user-a', active: true },
      hostAuthority: false,
    },
    false,
  ],
  [
    'cross meeting guest',
    {
      action: 'guest.admission.read',
      principal: guest,
      guestId: 'guest-a',
      sessionId: 'session-a',
      workspaceId: 'workspace-a',
      meetingId: 'meeting-b',
    },
    false,
  ],
  [
    'own guest session',
    {
      action: 'guest.session.read',
      principal: guest,
      guestId: 'guest-a',
      sessionId: 'session-a',
      workspaceId: 'workspace-a',
      meetingId: 'meeting-a',
    },
    true,
  ],
];

for (const [name, input, expected] of cases) {
  test(`authorization: ${name}`, () => assert.equal(evaluatePolicy(input).allowed, expected));
}

test('authorization denies unknown actions and malformed principals at runtime', () => {
  const input = { action: 'knowledge.read', principal: owner } as unknown as PolicyInput;
  assert.equal(evaluatePolicy(input).allowed, false);
  assert.equal(
    evaluatePolicy({
      action: 'workspace.create',
      principal: { kind: 'service', userId: 'user-a' },
    } as unknown as PolicyInput).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ action: 'workspace.read', ...workspace, membership: null }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      action: 'members.read',
      ...workspace,
      membership: { ...membership, role: 'SUPERUSER' },
    } as unknown as PolicyInput).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      action: 'invitations.create',
      ...workspace,
      invitationRole: 'OWNER',
    } as unknown as PolicyInput).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({
      action: 'guest.session.read',
      principal: { ...guest, status: 'UNKNOWN' },
      guestId: guest.guestId,
      sessionId: guest.sessionId,
      workspaceId: guest.workspaceId,
      meetingId: guest.meetingId,
    } as unknown as PolicyInput).allowed,
    false,
  );
});

test('agenda and document policy is meeting-scoped and read-only after a meeting ends', () => {
  const base = {
    principal: owner,
    workspaceId: 'workspace-a',
    meetingId: 'meeting-a',
    membership: { userId: owner.userId, active: true },
    meetingRole: 'HOST' as const,
    status: 'IN_PROGRESS' as const,
  };
  assert.equal(evaluatePolicy({ action: 'agenda.reorder', ...base }).allowed, true);
  assert.equal(evaluatePolicy({ action: 'document.edit', ...base }).allowed, true);
  assert.equal(
    evaluatePolicy({ action: 'agenda.reorder', ...base, status: 'ENDED' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ action: 'document.edit', ...base, status: 'ENDED' }).allowed,
    false,
  );
  assert.equal(evaluatePolicy({ action: 'document.read', ...base, status: 'ENDED' }).allowed, true);
  assert.equal(evaluatePolicy({ action: 'document.connect', ...base }).allowed, true);
  assert.equal(
    evaluatePolicy({ action: 'document.connect', ...base, status: 'ENDED' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ action: 'document.connect', ...base, status: 'SCHEDULED' }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ action: 'agenda.read', ...base, meetingRole: null }).allowed,
    false,
  );
  assert.equal(
    evaluatePolicy({ action: 'agenda.create', ...base, meetingRole: 'PARTICIPANT' }).allowed,
    false,
  );
});

test('currently admitted attendees and guests can only read their meeting work', () => {
  const admittedRegistered = {
    action: 'agenda.read' as const,
    principal: other,
    workspaceId: 'workspace-a',
    meetingId: 'meeting-a',
    membership: null,
    meetingRole: null,
    status: 'IN_PROGRESS' as const,
    admission: { active: true },
  };
  assert.equal(evaluatePolicy(admittedRegistered).allowed, true);
  assert.equal(evaluatePolicy({ ...admittedRegistered, action: 'document.read' }).allowed, true);
  assert.equal(evaluatePolicy({ ...admittedRegistered, action: 'agenda.create' }).allowed, false);
  assert.equal(
    evaluatePolicy({ ...admittedRegistered, admission: { active: false } }).allowed,
    false,
  );

  const admittedGuest: Principal = { ...guest, status: 'ADMITTED' };
  const guestRead = {
    action: 'document.read' as const,
    principal: admittedGuest,
    workspaceId: 'workspace-a',
    meetingId: 'meeting-a',
    membership: null,
    meetingRole: null,
    status: 'IN_PROGRESS' as const,
  };
  assert.equal(evaluatePolicy(guestRead).allowed, true);
  assert.equal(evaluatePolicy({ ...guestRead, action: 'agenda.read' }).allowed, true);
  assert.equal(evaluatePolicy({ ...guestRead, action: 'document.connect' }).allowed, false);
  assert.equal(evaluatePolicy({ ...guestRead, meetingId: 'meeting-b' }).allowed, false);
  assert.equal(
    evaluatePolicy({ ...guestRead, principal: { ...guest, status: 'REVOKED' } }).allowed,
    false,
  );
});

test('every implemented policy action has an explicit registered or guest boundary', () => {
  const inventory: PolicyInput[] = [
    ...(
      [
        'account.read',
        'account.update',
        'account.settings.read',
        'account.settings.update',
        'account.avatar.read',
        'account.avatar.update',
        'account.avatar.remove',
        'account.deletion.assess',
      ] as const
    ).map((action) => ({ action, principal: owner, accountId: owner.userId })),
    ...(['workspace.initialize', 'workspace.create', 'workspace.list'] as const).map((action) => ({
      action,
      principal: owner,
    })),
    ...(['workspace.read', 'workspace.rename'] as const).map((action) => ({
      action,
      ...workspace,
    })),
    ...(['members.read', 'invitations.read'] as const).map((action) => ({ action, ...workspace })),
    ...(['members.changeRole', 'members.remove'] as const).map((action) => ({
      action,
      ...workspace,
      target: { userId: 'user-b', role: 'MEMBER' as const, active: true },
      nextRole: 'ADMIN' as const,
    })),
    ...(['invitations.create', 'invitations.resend', 'invitations.revoke'] as const).map(
      (action) => ({ action, ...workspace, invitationRole: 'MEMBER' as const }),
    ),
    {
      action: 'invitations.accept',
      principal: owner,
      recipientUserId: owner.userId,
      verifiedEmail: 'a@example.test',
      invitationEmail: 'a@example.test',
      issuerRole: 'OWNER',
      invitationRole: 'MEMBER',
      pending: true,
    },
    ...(
      [
        'meeting.guests.invite',
        'meeting.guests.read',
        'meeting.guests.manage',
        'meeting.guestInvitations.read',
        'meeting.guestInvitations.revoke',
      ] as const
    ).map((action) => ({
      action,
      principal: owner,
      workspaceId: 'workspace-a',
      meetingId: 'meeting-a',
      membership: { userId: owner.userId, active: true },
      hostAuthority: true,
    })),
    ...(['guest.session.read', 'guest.admission.read', 'guest.session.revoke'] as const).map(
      (action) => ({
        action,
        principal: guest,
        guestId: guest.guestId,
        sessionId: guest.sessionId,
        workspaceId: guest.workspaceId,
        meetingId: guest.meetingId,
      }),
    ),
  ];
  for (const input of inventory) {
    assert.equal(evaluatePolicy(input).allowed, true, input.action);
    assert.equal(
      evaluatePolicy({ ...input, principal: input.principal.kind === 'guest' ? owner : guest })
        .allowed,
      false,
      input.action,
    );
  }
});

test('notes history and decisions preserve distinct durable, admitted and manager audiences', () => {
  const facts = {
    principal: owner,
    workspaceId: 'workspace-a',
    meetingId: 'meeting-a',
    membership: { userId: 'user-a', active: true },
    meetingRole: 'PARTICIPANT' as const,
    status: 'IN_PROGRESS' as const,
  };
  for (const action of [
    'document.version.read',
    'document.version.create',
    'decision.read',
    'decision.create',
  ] as const)
    assert.equal(evaluatePolicy({ ...facts, action }).allowed, true, action);
  for (const action of ['document.version.restore', 'decision.manage'] as const)
    assert.equal(evaluatePolicy({ ...facts, action }).allowed, false, action);
  const admitted = { ...facts, membership: null, meetingRole: null, admission: { active: true } };
  assert.equal(evaluatePolicy({ ...admitted, action: 'decision.read' }).allowed, true);
  assert.equal(evaluatePolicy({ ...admitted, action: 'document.version.read' }).allowed, false);
  assert.equal(evaluatePolicy({ ...admitted, action: 'decision.create' }).allowed, false);
  const restricted = {
    ...facts,
    principal: { ...guest, status: 'ADMITTED' as const },
    membership: null,
    meetingRole: null,
  };
  assert.equal(evaluatePolicy({ ...restricted, action: 'decision.read' }).allowed, true);
  assert.equal(evaluatePolicy({ ...restricted, action: 'document.version.read' }).allowed, false);
  assert.equal(
    evaluatePolicy({ ...facts, meetingRole: 'HOST', action: 'document.version.restore' }).allowed,
    true,
  );
  for (const status of ['SCHEDULED', 'ENDED', 'CANCELLED'] as const)
    assert.equal(
      evaluatePolicy({ ...facts, meetingRole: 'HOST', status, action: 'document.version.restore' })
        .allowed,
      false,
      status,
    );
  assert.equal(
    evaluatePolicy({ ...facts, meetingRole: 'HOST', status: 'ENDED', action: 'decision.manage' })
      .allowed,
    false,
  );
});
