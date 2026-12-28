import { AppError } from '../middleware/app-error.js';

export type Principal =
  | { kind: 'registered'; userId: string }
  | {
      kind: 'guest';
      guestId: string;
      sessionId: string;
      workspaceId: string;
      meetingId: string;
      status: 'PENDING' | 'ADMITTED' | 'DENIED' | 'REVOKED' | 'CANCELLED' | 'EXPIRED';
    };

type Role = 'OWNER' | 'ADMIN' | 'MEMBER';
type InvitationRole = 'ADMIN' | 'MEMBER';

export type PolicyInput =
  | {
      action: 'integration.manage' | 'connector.propose' | 'connector.approve';
      principal: Principal;
      workspaceId: string;
      ownerId: string;
      membership: { userId: string; active: boolean } | null;
    }
  | {
      action: 'memory.read' | 'memory.create' | 'memory.update' | 'memory.delete';
      principal: Principal;
      workspaceId: string;
      visibility: string;
      ownerMembershipId: string;
      membership: { id: string; userId: string; role: Role; active: boolean } | null;
      policyAllowed: boolean;
      preferenceAllowed: boolean;
      sourceAuthorized: boolean;
      eligible: boolean;
    }
  | {
      action: 'knowledge.read' | 'knowledge.write' | 'knowledge.manage' | 'knowledge.publish';
      principal: Principal;
      workspaceId: string;
      visibility: string;
      ownerMembershipId: string;
      ownerActive: boolean;
      membership: { id: string; userId: string; role: Role; active: boolean } | null;
      meetingId: string | null;
      meetingRole: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | null;
      grant: 'READ' | 'WRITE' | null;
    }
  | {
      action:
        | 'account.read'
        | 'account.update'
        | 'account.settings.read'
        | 'account.settings.update'
        | 'account.avatar.read'
        | 'account.avatar.update'
        | 'account.avatar.remove'
        | 'account.deletion.assess'
        | 'account.export.request'
        | 'account.export.read'
        | 'account.export.download'
        | 'account.deletion.request';
      principal: Principal;
      accountId: string;
    }
  | {
      action:
        | 'task.read'
        | 'task.create'
        | 'task.update'
        | 'task.manage'
        | 'task.transition'
        | 'file.read'
        | 'file.create'
        | 'file.manage'
        | 'file.comment'
        | 'comment.update';
      principal: Principal;
      workspaceId: string;
      membership: { userId: string; id: string; role: Role; active: boolean } | null;
      meetingId: string | null;
      meetingRole: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | null;
      creatorMembershipId?: string;
      assigneeMembershipId?: string | null;
      taskStatus?: string;
    }
  | { action: 'workspace.initialize' | 'workspace.create' | 'workspace.list'; principal: Principal }
  | {
      action: 'meeting.create' | 'meeting.list';
      principal: Principal;
      workspaceId: string;
      type: 'PERSONAL' | 'ORGANIZATION';
      membership: { userId: string; role: Role; active: boolean } | null;
    }
  | {
      action: 'meeting.read' | 'meeting.update' | 'meeting.schedule';
      principal: Principal;
      workspaceId: string;
      meetingId: string;
      membership: { userId: string; active: boolean } | null;
      meetingRole: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | null;
      status: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED';
    }
  | {
      action:
        | 'agenda.read'
        | 'agenda.create'
        | 'agenda.update'
        | 'agenda.delete'
        | 'agenda.reorder'
        | 'agenda.manageStatus'
        | 'document.read'
        | 'document.edit'
        | 'document.manage'
        | 'document.connect'
        | 'document.version.read'
        | 'document.version.create'
        | 'document.version.restore'
        | 'poll.read'
        | 'poll.create'
        | 'poll.manage'
        | 'poll.vote'
        | 'decision.read'
        | 'decision.create'
        | 'decision.manage';
      principal: Principal;
      workspaceId: string;
      meetingId: string;
      membership: { userId: string; active: boolean } | null;
      meetingRole: 'HOST' | 'CO_HOST' | 'PARTICIPANT' | null;
      status: 'SCHEDULED' | 'IN_PROGRESS' | 'ENDED' | 'CANCELLED';
      admission?: { active: boolean };
    }
  | {
      action: 'workspace.read' | 'workspace.rename' | 'workspace.ai.read' | 'workspace.ai.manage';
      principal: Principal;
      workspaceId: string;
      type: 'PERSONAL' | 'ORGANIZATION';
      membership: { userId: string; role: Role; active: boolean } | null;
    }
  | {
      action: 'members.read' | 'invitations.read';
      principal: Principal;
      workspaceId: string;
      type: 'PERSONAL' | 'ORGANIZATION';
      membership: { userId: string; role: Role; active: boolean } | null;
    }
  | {
      action: 'members.changeRole' | 'members.remove';
      principal: Principal;
      workspaceId: string;
      type: 'PERSONAL' | 'ORGANIZATION';
      membership: { userId: string; role: Role; active: boolean } | null;
      target: { userId: string; role: Role; active: boolean };
      nextRole?: InvitationRole;
    }
  | {
      action: 'invitations.create' | 'invitations.resend' | 'invitations.revoke';
      principal: Principal;
      workspaceId: string;
      type: 'PERSONAL' | 'ORGANIZATION';
      membership: { userId: string; role: Role; active: boolean } | null;
      invitationRole: InvitationRole;
    }
  | {
      action: 'invitations.accept';
      principal: Principal;
      recipientUserId: string;
      verifiedEmail: string;
      invitationEmail: string;
      issuerRole: Role | null;
      invitationRole: InvitationRole;
      pending: boolean;
    }
  | {
      action:
        | 'meeting.guests.invite'
        | 'meeting.guests.read'
        | 'meeting.guests.manage'
        | 'meeting.guestInvitations.read'
        | 'meeting.guestInvitations.revoke';
      principal: Principal;
      workspaceId: string;
      meetingId: string;
      membership: { userId: string; active: boolean } | null;
      hostAuthority: boolean;
    }
  | {
      action: 'guest.session.read' | 'guest.admission.read' | 'guest.session.revoke';
      principal: Principal;
      guestId: string;
      sessionId: string;
      workspaceId: string;
      meetingId: string;
    };

export type PolicyDecision = { allowed: true } | { allowed: false };
const allow: PolicyDecision = { allowed: true };
const deny: PolicyDecision = { allowed: false };
const roles: readonly Role[] = ['OWNER', 'ADMIN', 'MEMBER'];
const invitationRoles: readonly InvitationRole[] = ['ADMIN', 'MEMBER'];
const guestStatuses: readonly Extract<Principal, { kind: 'guest' }>['status'][] = [
  'PENDING',
  'ADMITTED',
  'DENIED',
  'REVOKED',
  'EXPIRED',
];

export function evaluatePolicy(input: PolicyInput): PolicyDecision {
  if (!input || typeof input !== 'object' || !input.principal || typeof input.action !== 'string')
    return deny;
  const principal = input.principal;
  if (principal.kind !== 'registered' && principal.kind !== 'guest') return deny;
  if (principal.kind === 'registered' && !principal.userId) return deny;
  if (
    principal.kind === 'guest' &&
    (!principal.guestId ||
      !principal.sessionId ||
      !principal.workspaceId ||
      !principal.meetingId ||
      !guestStatuses.includes(principal.status))
  )
    return deny;

  switch (input.action) {
    case 'memory.read':
    case 'memory.create':
    case 'memory.update':
    case 'memory.delete': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role)
      )
        return deny;
      if (!['PRIVATE', 'ORGANIZATION'].includes(input.visibility)) return deny;
      if (input.visibility === 'PRIVATE' && input.membership.id !== input.ownerMembershipId)
        return deny;
      if (
        input.visibility === 'ORGANIZATION' &&
        input.action !== 'memory.read' &&
        !['OWNER', 'ADMIN'].includes(input.membership.role)
      )
        return deny;
      if (input.action === 'memory.delete') return allow;
      return input.policyAllowed &&
        input.sourceAuthorized &&
        input.eligible &&
        (input.visibility !== 'PRIVATE' || input.preferenceAllowed)
        ? allow
        : deny;
    }
    case 'knowledge.read':
    case 'knowledge.write':
    case 'knowledge.publish':
    case 'knowledge.manage': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role)
      )
        return deny;
      if (input.visibility === 'PRIVATE') {
        if (input.meetingId !== null || !input.ownerActive) return deny;
        if (input.membership.id === input.ownerMembershipId) return allow;
        if (input.action === 'knowledge.manage' || input.action === 'knowledge.publish')
          return deny;
        return input.grant === 'WRITE' ||
          (input.action === 'knowledge.read' && input.grant === 'READ')
          ? allow
          : deny;
      }
      if (input.visibility === 'ORGANIZATION' && input.meetingId === null) {
        return !['knowledge.manage', 'knowledge.publish'].includes(input.action) ||
          ['OWNER', 'ADMIN'].includes(input.membership.role)
          ? allow
          : deny;
      }
      if (
        input.visibility === 'MEETING' &&
        input.meetingId &&
        ['HOST', 'CO_HOST', 'PARTICIPANT'].includes(input.meetingRole ?? '')
      ) {
        return !['knowledge.manage', 'knowledge.publish'].includes(input.action) ||
          ['HOST', 'CO_HOST'].includes(input.meetingRole ?? '')
          ? allow
          : deny;
      }
      return deny;
    }
    case 'integration.manage':
    case 'connector.propose':
    case 'connector.approve':
      return principal.kind === 'registered' &&
        principal.userId === input.ownerId &&
        input.membership?.active &&
        input.membership.userId === principal.userId &&
        !!input.workspaceId
        ? allow
        : deny;
    case 'account.read':
    case 'account.update':
    case 'account.settings.read':
    case 'account.settings.update':
    case 'account.avatar.read':
    case 'account.avatar.update':
    case 'account.avatar.remove':
    case 'account.deletion.assess':
    case 'account.export.request':
    case 'account.export.read':
    case 'account.export.download':
    case 'account.deletion.request':
      return principal.kind === 'registered' && principal.userId === input.accountId ? allow : deny;
    case 'file.read':
    case 'file.create':
    case 'file.manage':
    case 'file.comment':
    case 'comment.update':
    case 'task.read':
    case 'task.create':
    case 'task.update':
    case 'task.manage':
    case 'task.transition': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role) ||
        (input.meetingId !== null &&
          !['HOST', 'CO_HOST', 'PARTICIPANT'].includes(input.meetingRole ?? ''))
      )
        return deny;
      if (
        ['task.read', 'task.create', 'file.read', 'file.create', 'file.comment'].includes(
          input.action,
        )
      )
        return allow;
      const manager =
        input.meetingId === null
          ? ['OWNER', 'ADMIN'].includes(input.membership.role)
          : ['HOST', 'CO_HOST'].includes(input.meetingRole ?? '');
      if (manager) return allow;
      if (input.action === 'file.manage' || input.action === 'comment.update')
        return input.creatorMembershipId === input.membership.id ? allow : deny;
      if (input.action === 'task.update')
        return input.creatorMembershipId === input.membership.id ? allow : deny;
      if (input.action === 'task.transition')
        return input.assigneeMembershipId === input.membership.id &&
          !['DONE', 'CANCELED'].includes(input.taskStatus ?? '')
          ? allow
          : deny;
      return deny;
    }
    case 'workspace.initialize':
    case 'workspace.create':
    case 'workspace.list':
      return principal.kind === 'registered' ? allow : deny;
    case 'meeting.create':
    case 'meeting.list': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role)
      )
        return deny;
      if (input.type === 'PERSONAL') return input.membership.role === 'OWNER' ? allow : deny;
      if (input.type !== 'ORGANIZATION') return deny;
      if (input.action === 'meeting.list') return allow;
      return input.membership.role === 'OWNER' || input.membership.role === 'ADMIN' ? allow : deny;
    }
    case 'meeting.read':
    case 'meeting.update':
    case 'meeting.schedule':
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.meetingId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !['HOST', 'CO_HOST', 'PARTICIPANT'].includes(input.meetingRole ?? '')
      )
        return deny;
      if (input.action === 'meeting.read') return allow;
      if (input.action === 'meeting.schedule')
        return ['SCHEDULED', 'IN_PROGRESS'].includes(input.status) &&
          (input.meetingRole === 'HOST' || input.meetingRole === 'CO_HOST')
          ? allow
          : deny;
      return input.status === 'SCHEDULED' &&
        (input.meetingRole === 'HOST' || input.meetingRole === 'CO_HOST')
        ? allow
        : deny;
    case 'poll.read':
    case 'poll.create':
    case 'poll.manage':
    case 'poll.vote':
    case 'agenda.read':
    case 'agenda.create':
    case 'agenda.update':
    case 'agenda.delete':
    case 'agenda.reorder':
    case 'agenda.manageStatus':
    case 'document.read':
    case 'document.edit':
    case 'document.manage':
    case 'document.version.read':
    case 'document.version.create':
    case 'document.version.restore':
    case 'decision.read':
    case 'decision.create':
    case 'decision.manage':
    case 'document.connect': {
      const readOnlyAction =
        input.action === 'agenda.read' ||
        input.action === 'document.read' ||
        input.action === 'decision.read';
      if (
        principal.kind === 'guest' &&
        readOnlyAction &&
        principal.status === 'ADMITTED' &&
        principal.workspaceId === input.workspaceId &&
        principal.meetingId === input.meetingId
      )
        return allow;
      if (
        principal.kind === 'registered' &&
        readOnlyAction &&
        input.admission?.active === true &&
        input.workspaceId &&
        input.meetingId
      )
        return allow;
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.meetingId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !['HOST', 'CO_HOST', 'PARTICIPANT'].includes(input.meetingRole ?? '')
      )
        return deny;
      if (
        readOnlyAction ||
        input.action === 'document.version.read' ||
        input.action === 'poll.read'
      )
        return allow;
      if (input.action === 'poll.vote') return input.status === 'IN_PROGRESS' ? allow : deny;
      if (input.action === 'poll.create' || input.action === 'poll.manage')
        return ['SCHEDULED', 'IN_PROGRESS'].includes(input.status) &&
          ['HOST', 'CO_HOST'].includes(input.meetingRole ?? '')
          ? allow
          : deny;
      if (input.action === 'document.version.restore')
        return input.status === 'IN_PROGRESS' &&
          (input.meetingRole === 'HOST' || input.meetingRole === 'CO_HOST')
          ? allow
          : deny;
      if (
        input.action === 'agenda.create' ||
        input.action === 'agenda.update' ||
        input.action === 'agenda.delete' ||
        input.action === 'agenda.reorder' ||
        input.action === 'agenda.manageStatus' ||
        input.action === 'document.manage' ||
        input.action === 'decision.manage'
      )
        return ['SCHEDULED', 'IN_PROGRESS'].includes(input.status) &&
          (input.meetingRole === 'HOST' || input.meetingRole === 'CO_HOST')
          ? allow
          : deny;
      if (input.action === 'decision.create')
        return ['SCHEDULED', 'IN_PROGRESS'].includes(input.status) ? allow : deny;
      return input.status === 'IN_PROGRESS' ? allow : deny;
    }
    case 'workspace.read':
    case 'workspace.ai.read':
    case 'workspace.ai.manage':
    case 'workspace.rename': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role)
      )
        return deny;
      if (input.type === 'PERSONAL') return input.membership.role === 'OWNER' ? allow : deny;
      if (input.type !== 'ORGANIZATION') return deny;
      if (input.action === 'workspace.read' || input.action === 'workspace.ai.read') return allow;
      // AI governance has no implicit administrator grant. Owners manage only
      // preferences inside separately approved deployment/workspace scope.
      if (input.action === 'workspace.ai.manage')
        return input.membership.role === 'OWNER' ? allow : deny;
      return input.membership.role === 'OWNER' || input.membership.role === 'ADMIN' ? allow : deny;
    }
    case 'members.read':
    case 'invitations.read':
    case 'members.changeRole':
    case 'members.remove':
    case 'invitations.create':
    case 'invitations.resend':
    case 'invitations.revoke': {
      if (
        principal.kind !== 'registered' ||
        !input.workspaceId ||
        input.type !== 'ORGANIZATION' ||
        !input.membership?.active ||
        input.membership.userId !== principal.userId ||
        !roles.includes(input.membership.role)
      )
        return deny;
      const role = input.membership.role;
      if (input.action === 'members.read') return allow;
      if (input.action === 'invitations.read')
        return role === 'OWNER' || role === 'ADMIN' ? allow : deny;
      if (input.action === 'members.changeRole' || input.action === 'members.remove') {
        const target = input.target;
        if (
          !target?.active ||
          target.userId === principal.userId ||
          !roles.includes(target.role) ||
          target.role === 'OWNER'
        )
          return deny;
        if (input.action === 'members.changeRole')
          return role === 'OWNER' &&
            !!input.nextRole &&
            invitationRoles.includes(input.nextRole) &&
            target.role !== input.nextRole
            ? allow
            : deny;
        return role === 'OWNER' || (role === 'ADMIN' && target.role === 'MEMBER') ? allow : deny;
      }
      if (!('invitationRole' in input) || !invitationRoles.includes(input.invitationRole))
        return deny;
      return role === 'OWNER' || (role === 'ADMIN' && input.invitationRole === 'MEMBER')
        ? allow
        : deny;
    }
    case 'invitations.accept':
      return principal.kind === 'registered' &&
        principal.userId === input.recipientUserId &&
        !!input.verifiedEmail &&
        input.verifiedEmail === input.invitationEmail &&
        input.pending &&
        invitationRoles.includes(input.invitationRole) &&
        (input.issuerRole === 'OWNER' ||
          (input.issuerRole === 'ADMIN' && input.invitationRole === 'MEMBER'))
        ? allow
        : deny;
    case 'meeting.guests.invite':
    case 'meeting.guests.read':
    case 'meeting.guests.manage':
    case 'meeting.guestInvitations.read':
    case 'meeting.guestInvitations.revoke':
      return principal.kind === 'registered' &&
        !!input.workspaceId &&
        !!input.meetingId &&
        !!input.membership?.active &&
        input.membership.userId === principal.userId &&
        input.hostAuthority
        ? allow
        : deny;
    case 'guest.session.read':
    case 'guest.admission.read':
    case 'guest.session.revoke':
      return principal.kind === 'guest' &&
        principal.guestId === input.guestId &&
        principal.sessionId === input.sessionId &&
        principal.workspaceId === input.workspaceId &&
        principal.meetingId === input.meetingId
        ? allow
        : deny;
    default:
      return deny;
  }
}

export function authorize(
  input: PolicyInput,
  error: AppError = new AppError(403, 'FORBIDDEN', 'Operation is unavailable.'),
): void {
  if (!evaluatePolicy(input).allowed) throw error;
}
