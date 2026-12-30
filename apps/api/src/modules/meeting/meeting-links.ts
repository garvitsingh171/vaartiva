import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { recordAccessChange } from '../access/audit.js';
import { issueToken } from '../access/opaque-token.js';
import { hostContext } from './admission.service.js';
import { invitationUrl } from './meeting-credentials.js';

type AccessLink = {
  id: string;
  recipient: string | null;
  delivery: string;
  expiresAt: Date;
  revokedAt: Date | null;
  awaitingRequest: boolean;
};
type Send = (address: string, url: string) => Promise<void>;
export function meetingLinks(database: PrismaClient, principal: AuthPrincipal, meetingId: string) {
  const context = { kind: 'registered' as const, principal, meetingId };
  async function list() {
    return withAuthorizationContext(database, context, async (tx) => {
      await hostContext(tx, meetingId, principal);
      return tx.$queryRaw<AccessLink[]>`
        WITH recent AS (
          SELECT * FROM meeting_access_links WHERE meeting_id=${meetingId}::uuid
          ORDER BY created_at DESC, id DESC LIMIT 100
        ), requested AS (
          -- Never infer a connection from a request. Moderators can enter without one.
          SELECT lower(trim(u.email)) AS email
          FROM admission_requests a JOIN users u ON u.id=a.user_id
          WHERE a.meeting_id=${meetingId}::uuid
            AND a.occurrence_id IS NOT DISTINCT FROM vaartiva_joinable_occurrence(${meetingId}::uuid)
          UNION ALL
          SELECT lower(trim(u.email)) FROM meeting_participants p
          JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.id=p.workspace_member_id
          JOIN users u ON u.id=m.user_id
          WHERE p.meeting_id=${meetingId}::uuid AND p.role IN ('HOST','CO_HOST')
        )
        SELECT id,recipient,delivery,expires_at AS "expiresAt",revoked_at AS "revokedAt",
          CASE WHEN recipient IS NOT NULL AND delivery='ACCEPTED'
            AND revoked_at IS NULL AND expires_at>statement_timestamp()
          THEN NOT EXISTS (SELECT FROM requested WHERE email=recipient)
            AND EXISTS (
              SELECT FROM meetings m JOIN workspace_members wm
                ON wm.workspace_id=m.workspace_id AND wm.id=recent.issuer_id AND wm.removed_at IS NULL
              WHERE m.id=recent.meeting_id AND m.status IN ('SCHEDULED','IN_PROGRESS')
                AND (m.created_by_membership_id=wm.id OR EXISTS (
                  SELECT FROM meeting_participants p WHERE p.meeting_id=m.id
                    AND p.workspace_member_id=wm.id AND p.role IN ('HOST','CO_HOST')
                ))
            )
          ELSE false END AS "awaitingRequest"
        FROM recent ORDER BY created_at DESC, id DESC`;
    });
  }
  async function revoke(id: string) {
    await withAuthorizationContext(database, context, async (tx) => {
      const { meeting, membershipId } = await hostContext(tx, meetingId, principal);
      const changed = await tx.$executeRaw`UPDATE meeting_access_links SET revoked_at=now()
      WHERE id=${id}::uuid AND meeting_id=${meetingId}::uuid AND revoked_at IS NULL`;
      if (changed)
        await recordAccessChange(tx, {
          workspaceId: meeting.workspaceId,
          actorUserId: principal.userId,
          actorMembershipId: membershipId,
          meetingId,
          action: 'meeting.link.revoked',
          targetType: 'meeting_access_link',
          targetId: id,
          resultingValue: 'REVOKED',
        });
    });
  }
  async function issue(recipient: string | null, origin: string, send: Send, replaceId?: string) {
    const issued = issueToken('mi');
    const url = invitationUrl(origin, issued.token);
    const id = await withAuthorizationContext(database, context, async (tx) => {
      const { meeting, membershipId } = await hostContext(tx, meetingId, principal);
      if (!['IN_PROGRESS', 'SCHEDULED'].includes(meeting.status))
        throw new AppError(409, 'CONFLICT', 'Meeting is closed.');
      if (replaceId) {
        const changed =
          await tx.$executeRaw`UPDATE meeting_access_links SET revoked_at=now() WHERE id=${replaceId}::uuid AND meeting_id=${meetingId}::uuid AND revoked_at IS NULL AND recipient=${recipient}`;
        if (!changed)
          throw new AppError(409, 'CONFLICT', 'This invitation has changed. Refresh to continue.');
        await recordAccessChange(tx, {
          workspaceId: meeting.workspaceId,
          actorUserId: principal.userId,
          actorMembershipId: membershipId,
          meetingId,
          action: 'meeting.link.revoked',
          targetType: 'meeting_access_link',
          targetId: replaceId,
          resultingValue: 'REVOKED',
        });
      } else if (recipient) {
        const active = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM meeting_access_links WHERE meeting_id=${meetingId}::uuid AND recipient=${recipient} AND revoked_at IS NULL AND expires_at>now() LIMIT 1`;
        if (active.length)
          throw new AppError(
            409,
            'CONFLICT',
            'An invitation is already active. Use Resend to replace it.',
          );
      }
      const [link] = await tx.$queryRaw<
        { id: string }[]
      >`INSERT INTO meeting_access_links(workspace_id,meeting_id,issuer_id,digest,recipient,expires_at)
      VALUES(${meeting.workspaceId}::uuid,${meetingId}::uuid,${membershipId}::uuid,${issued.digest},${recipient},now()+interval '24 hours') RETURNING id`;
      if (!link) throw new Error('Meeting invitation was not created.');
      await recordAccessChange(tx, {
        workspaceId: meeting.workspaceId,
        actorUserId: principal.userId,
        actorMembershipId: membershipId,
        meetingId,
        action: 'meeting.link.created',
        targetType: 'meeting_access_link',
        targetId: link.id,
        resultingValue: 'PENDING',
      });
      return link.id;
    });
    if (!recipient) return { id, url };
    // SMTP acceptance is not proof of inbox delivery. Never log or return the recipient link.
    const delivery = await send(recipient, url).then(
      () => 'ACCEPTED',
      () => 'FAILED',
    );
    await withAuthorizationContext(database, context, async (tx) => {
      await tx.$executeRaw`UPDATE meeting_access_links SET delivery=${delivery} WHERE id=${id}::uuid AND revoked_at IS NULL`;
    });
    return { id, delivery };
  }
  return { issue, list, revoke };
}
