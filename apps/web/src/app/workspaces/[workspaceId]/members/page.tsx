'use client';

import { SurfaceDialog } from '../../../../components/surface-dialog';
import { Icon } from '../../../../components/icon';
import { WorkspaceShell } from '../../../../components/workspace-shell';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { accountRequest, type Profile } from '../../../../lib/account-api';
import {
  createInvitation,
  listInvitations,
  listMembers,
  removeMember,
  resendInvitation,
  revokeInvitation,
  setMemberRole,
  type Invitation,
  type Member,
} from '../../../../lib/access-api';
import { getWorkspace, type Workspace } from '../../../../lib/workspace-api';

export default function MembersPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return <MembersExperience key={workspaceId} workspaceId={workspaceId} />;
}

function MembersExperience({ workspaceId }: { workspaceId: string }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'ADMIN' | 'MEMBER'>('MEMBER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([getWorkspace(workspaceId), accountRequest<Profile>(''), listMembers(workspaceId)])
      .then(async ([space, current, page]) => {
        if (!active) return;
        setWorkspace(space);
        setProfile(current);
        setMembers(page.members);
        if (space.role !== 'MEMBER') {
          const page = await listInvitations(workspaceId);
          if (active) setInvitations(page.invitations);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load members.');
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);
  const canManage = workspace?.role === 'OWNER' || workspace?.role === 'ADMIN';
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const [memberPage, invitationPage] = await Promise.all([
      listMembers(workspaceId),
      listInvitations(workspaceId),
    ]);
    setMembers(memberPage.members);
    setInvitations(invitationPage.invitations);
  }
  return (
    <WorkspaceShell current={workspace} view="members" displayName={profile?.displayName}>
      <header className="collection-head">
        <div>
          <h1>Members and invitations</h1>
          {workspace && <p>People with access to {workspace.name}</p>}
        </div>
        {canManage && (
          <button
            className="primary-button"
            disabled={busy}
            aria-haspopup="dialog"
            onClick={() => {
              setError('');
              setInviting(true);
            }}
          >
            <Icon name="plus" />
            Invite a teammate
          </button>
        )}
      </header>
      {!workspace && !error && <p role="status">Loading directory…</p>}
      {error && !inviting && (
        <p className="form-error mt-5" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="form-success mt-5" role="status">
          {notice}
        </p>
      )}
      {workspace && (
        <section className="settings-card mt-8" aria-label="Member directory">
          <h2 className="text-xl font-semibold">Current members</h2>
          <ul className="mt-4 space-y-4">
            {members.map((member) => {
              const self = member.userId === profile?.id;
              const canRemove =
                canManage &&
                !self &&
                member.role !== 'OWNER' &&
                (workspace?.role === 'OWNER' || member.role === 'MEMBER');
              return (
                <li
                  key={member.membershipId}
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4"
                >
                  <div>
                    <div className="directory-member">
                      <span aria-hidden="true" className="avatar">
                        {Array.from(member.displayName.trim())[0]?.toUpperCase()}
                      </span>
                      <div>
                        <strong>{member.displayName}</strong> {self && <small>(you)</small>}
                        <p className="text-sm text-muted-foreground">
                          {member.email && member.email + ' · '}
                          {member.role.toLowerCase()}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {workspace?.role === 'OWNER' && !self && member.role !== 'OWNER' && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            if (
                              !window.confirm(
                                (member.role === 'ADMIN'
                                  ? 'Remove administrator access for '
                                  : 'Grant administrator access to ') +
                                  member.displayName +
                                  '?',
                              )
                            )
                              return;
                            await setMemberRole(
                              workspaceId,
                              member.membershipId,
                              member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN',
                            );
                            await refresh();
                            setNotice('Role updated.');
                          })
                        }
                      >
                        {member.role === 'ADMIN' ? 'Make member' : 'Make admin'}
                      </button>
                    )}
                    {canRemove && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(`Remove ${member.displayName} from this organization?`)
                          )
                            void run(async () => {
                              await removeMember(workspaceId, member.membershipId);
                              await refresh();
                              setNotice('Member removed.');
                            });
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {!workspace && !error && <p role="status">Loading members…</p>}
        </section>
      )}
      {canManage && (
        <section className="settings-card mt-8" aria-label="Invitations">
          <SurfaceDialog
            label="Invite a teammate"
            open={inviting}
            busy={busy}
            onDismiss={() => setInviting(false)}
          >
            <h2>Invite a teammate</h2>
            <p className="text-sm text-muted-foreground">
              Invite someone to join {workspace?.name} by email.
            </p>
            {error && (
              <p className="form-error mt-4" role="alert">
                {error}
              </p>
            )}
            <form
              className="form-stack mt-4"
              onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const result = await createInvitation(workspaceId, email.trim(), role);
                  setEmail('');
                  setInviting(false);
                  await refresh();
                  setNotice(
                    result.deliveryStatus === 'SENT'
                      ? 'Invitation sent.'
                      : 'Invitation saved, but email delivery failed. Retry below.',
                  );
                });
              }}
            >
              <label htmlFor="invite-email">Email address</label>
              <input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
              <label htmlFor="invite-role">Role</label>
              <select
                id="invite-role"
                value={role}
                onChange={(event) => setRole(event.target.value as 'ADMIN' | 'MEMBER')}
              >
                <option value="MEMBER">Member</option>
                {workspace?.role === 'OWNER' && <option value="ADMIN">Admin</option>}
              </select>
              <button className="primary-button" disabled={busy}>
                Send invitation
              </button>
            </form>
          </SurfaceDialog>
          <h2 className="text-xl font-semibold">Invitation history</h2>
          {invitations?.length === 0 && !error && (
            <p className="muted text-sm mt-3">No invitations yet.</p>
          )}
          <ul className="mt-3 space-y-3">
            {invitations?.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap justify-between gap-3 border-t border-border pt-3 text-sm"
              >
                <div>
                  <strong>{invitation.email}</strong>
                  <p>
                    {invitation.role} · {invitation.status} · Email{' '}
                    {invitation.deliveryStatus.toLowerCase()}
                  </p>
                </div>
                {invitation.status === 'PENDING' &&
                  (workspace?.role === 'OWNER' || invitation.role === 'MEMBER') && (
                    <div className="flex gap-3">
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await resendInvitation(workspaceId, invitation.id);
                            await refresh();
                            setNotice('Invitation resent.');
                          })
                        }
                      >
                        Resend
                      </button>
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await revokeInvitation(workspaceId, invitation.id);
                            await refresh();
                            setNotice('Invitation revoked.');
                          })
                        }
                      >
                        Revoke
                      </button>
                    </div>
                  )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </WorkspaceShell>
  );
}
