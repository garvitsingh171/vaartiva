import { facilitatorPolicy } from '../../config/env.js';
import type { FacilitatorSnapshot } from '@vaartiva/contracts/facilitator';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import { withAuthorizationContext } from '../../database/authorization-context.js';
import { AppError } from '../../middleware/app-error.js';
import { contextFor } from './agenda.service.js';
import { sourceDigest } from './agent-context.js';
import { recordAccessChange } from '../access/audit.js';
import { detectFacilitatorEvents, type FacilitatorSource } from './facilitator-detector.js';

export async function facilitatorSnapshot(
  db: PrismaClient,
  principal: AuthPrincipal,
  meetingId: string,
  occurrenceId: string | null,
  now = new Date(),
): Promise<FacilitatorSnapshot> {
  const policy = facilitatorPolicy();
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal, meetingId, occurrenceId },
    async (tx) => {
      const c = await contextFor(tx, principal, meetingId, occurrenceId, 'agenda.read');
      // Read permission does not authorize future inference. This path only projects
      // structured facts to a current durable member, and never calls an AI worker.
      if (!c.membership || !c.role) throw new AppError(404, 'NOT_FOUND', 'Reminders unavailable.');
      await contextFor(tx, principal, meetingId, occurrenceId, 'decision.read');
      const occurrence = occurrenceId
        ? await tx.meetingOccurrence.findUnique({
            where: { id: occurrenceId },
            select: { status: true },
          })
        : null;
      const scope = {
        workspaceId: c.meeting.workspaceId,
        meetingId,
        occurrenceId,
        recipientId: principal.userId,
        active:
          c.meeting.status === 'IN_PROGRESS' &&
          !c.scopeClosed &&
          (!occurrence || occurrence.status === 'IN_PROGRESS'),
      };
      const enabled = process.env.FACILITATOR_REMINDERS_ENABLED === 'true' && scope.active;
      const sources: FacilitatorSource[] = [];
      if (enabled) {
        const agenda = await tx.meetingAgenda.findFirst({
          where: { workspaceId: scope.workspaceId, meetingId, occurrenceId },
          select: { id: true, revision: true },
        });
        const common = { workspaceId: scope.workspaceId, meetingId, occurrenceId };
        if (agenda) {
          const items = await tx.agendaItem.findMany({
            where: { agendaId: agenda.id, status: 'IN_PROGRESS' },
            select: { id: true, title: true, status: true, updatedAt: true },
            orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
            take: 50,
          });
          sources.push(
            ...items.map((item) => ({
              ...item,
              ...common,
              kind: 'agenda' as const,
              revision: agenda.revision,
              origin: 'human' as const,
            })),
          );
        }
        const decisions = await tx.meetingDecision.findMany({
          where: { ...common, archivedAt: null, status: { in: ['PROPOSED', 'DEFERRED'] } },
          select: { id: true, title: true, revision: true, status: true, updatedAt: true },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: 50,
        });
        // Current write paths require registered human membership and never accept
        // agent callbacks. Do not add an agent mutation path without provenance.
        sources.push(
          ...decisions.map((item) => ({
            ...item,
            ...common,
            kind: 'decision' as const,
            origin: 'human' as const,
          })),
        );
      }
      const key = `facilitator:${principal.userId}:${meetingId}:${occurrenceId ?? 'meeting'}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0)) IS NULL AS locked`;
      const where = {
        workspaceId: scope.workspaceId,
        recipientId: principal.userId,
        meetingId,
        occurrenceId,
      };
      await tx.facilitatorSuggestion.updateMany({
        where: { ...where, status: 'AVAILABLE', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', updatedAt: now },
      });
      const candidates = enabled
        ? detectFacilitatorEvents(scope, sources, now.getTime(), policy)
        : [];
      const identityFor = (s: (typeof candidates)[number]) =>
        sourceDigest({
          recipientId: principal.userId,
          meetingId,
          occurrenceId,
          source: s.source,
          sourceUpdatedAt: sources
            .find((source) => source.id === s.source.id)
            ?.updatedAt.toISOString(),
        });
      const identities = new Set(candidates.map(identityFor));
      const existing = await tx.facilitatorSuggestion.findMany({
        where: { ...where, status: 'AVAILABLE' },
        take: 100,
      });
      for (const row of existing)
        if (!identities.has(row.identity))
          await tx.facilitatorSuggestion.update({
            where: { id: row.id },
            data: { status: 'INVALIDATED', updatedAt: now },
          });
      const hour = new Date(now.getTime() - 3600000);
      const recent = await tx.facilitatorSuggestion.findMany({
        where: { recipientId: principal.userId, meetingId, createdAt: { gte: hour } },
        orderBy: { createdAt: 'desc' },
        take: policy.hourlyLimit,
      });
      const last = recent[0];
      if (
        enabled &&
        recent.length < policy.hourlyLimit &&
        (!last || now.getTime() - last.createdAt.getTime() >= policy.cooldownMs)
      ) {
        for (const candidate of candidates) {
          const identity = identityFor(candidate);
          if (await tx.facilitatorSuggestion.findUnique({ where: { identity } })) continue;
          if (
            recent.some(
              (r) =>
                r.category === candidate.category &&
                now.getTime() - r.createdAt.getTime() < policy.categoryCooldownMs,
            )
          )
            continue;
          const source = sources.find((s) => s.id === candidate.source.id)!;
          await tx.facilitatorSuggestion.create({
            data: {
              ...where,
              sessionId: principal.sessionId,
              sourceId: source.id,
              sourceKind: source.kind,
              sourceRevision: source.revision,
              sourceUpdatedAt: source.updatedAt,
              category: candidate.category,
              priority: candidate.priority,
              title: candidate.title,
              recommendation: candidate.recommendation,
              identity,
              createdAt: now,
              expiresAt: new Date(candidate.expiresAt),
              updatedAt: now,
            },
          });
          console.info(
            JSON.stringify({
              event: 'facilitator.generated',
              category: candidate.category,
              provenance: 'structured_rule',
            }),
          );
          break;
        }
      }
      const rows = enabled
        ? await tx.facilitatorSuggestion.findMany({
            where: { ...where, status: 'AVAILABLE', expiresAt: { gt: now } },
            orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
            take: 4,
          })
        : [];
      return {
        enabled,
        workspaceId: scope.workspaceId,
        meetingId,
        occurrenceId,
        recipientId: principal.userId,
        suggestions: rows.map((row) => ({
          id: row.id,
          type: 'facilitator.suggestion.v1' as const,
          schemaVersion: 1 as const,
          workspaceId: scope.workspaceId,
          meetingId,
          occurrenceId,
          recipientId: principal.userId,
          audience: 'private' as const,
          category: row.category as 'agenda_attention' | 'unresolved_decision',
          priority: row.priority as 1 | 2,
          title: row.title,
          recommendation: row.recommendation,
          source: {
            kind: row.sourceKind as 'agenda' | 'decision',
            id: row.sourceId,
            revision: row.sourceRevision,
          },
          detectedAt: row.createdAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          provenance: 'structured_rule' as const,
          status: 'available' as const,
          actions: ['acknowledge', 'dismiss'] as ['acknowledge', 'dismiss'],
        })),
        proactiveSpeech: false,
        keywordActivation: false,
      };
    },
  );
}

export async function respondToFacilitatorSuggestion(
  db: PrismaClient,
  p: AuthPrincipal,
  meetingId: string,
  occurrenceId: string | null,
  id: string,
  action: 'acknowledge' | 'dismiss',
) {
  await facilitatorSnapshot(db, p, meetingId, occurrenceId);
  return withAuthorizationContext(
    db,
    { kind: 'registered', principal: p, meetingId, occurrenceId },
    async (tx) => {
      const c = await contextFor(tx, p, meetingId, occurrenceId, 'agenda.read');
      await contextFor(tx, p, meetingId, occurrenceId, 'decision.read');
      const row = await tx.facilitatorSuggestion.findFirst({
        where: {
          id,
          meetingId,
          occurrenceId,
          recipientId: p.userId,
          workspaceId: c.meeting.workspaceId,
        },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Suggestion unavailable.');
      const target = action === 'acknowledge' ? 'ACCEPTED' : 'DISMISSED';
      if (row.status === target) return { id, status: row.status };
      let current = false;
      if (row.sourceKind === 'agenda') {
        await tx.$queryRaw`SELECT i.id FROM agenda_items i JOIN meeting_agendas g ON g.id=i.agenda_id WHERE i.id=${row.sourceId}::uuid FOR SHARE OF i,g`;
        const source = await tx.agendaItem.findFirst({
          where: { id: row.sourceId, meetingId, agenda: { occurrenceId }, status: 'IN_PROGRESS' },
          select: { updatedAt: true, agenda: { select: { revision: true } } },
        });
        current = Boolean(
          source &&
            source.agenda.revision === row.sourceRevision &&
            source.updatedAt.getTime() === row.sourceUpdatedAt.getTime(),
        );
      } else {
        await tx.$queryRaw`SELECT id FROM meeting_decisions WHERE id=${row.sourceId}::uuid FOR SHARE`;
        const source = await tx.meetingDecision.findFirst({
          where: {
            id: row.sourceId,
            meetingId,
            occurrenceId,
            archivedAt: null,
            status: { in: ['PROPOSED', 'DEFERRED'] },
          },
          select: { revision: true, updatedAt: true },
        });
        current = Boolean(
          source &&
            source.revision === row.sourceRevision &&
            source.updatedAt.getTime() === row.sourceUpdatedAt.getTime(),
        );
      }
      if (
        !current ||
        row.status !== 'AVAILABLE' ||
        row.expiresAt <= new Date() ||
        c.scopeClosed ||
        c.meeting.status !== 'IN_PROGRESS'
      )
        throw new AppError(409, 'SUGGESTION_STALE', 'This suggestion is no longer available.');
      const changed = await tx.facilitatorSuggestion.updateMany({
        where: { id, status: 'AVAILABLE', expiresAt: { gt: new Date() } },
        data: { status: target, updatedAt: new Date() },
      });
      if (!changed.count)
        throw new AppError(409, 'SUGGESTION_STALE', 'This suggestion changed. Refresh.');
      await recordAccessChange(tx, {
        workspaceId: c.meeting.workspaceId,
        actorUserId: p.userId,
        meetingId,
        action: `facilitator.${action}`,
        targetType: 'facilitator_suggestion',
        targetId: id,
        requestId: id,
      });
      console.info(JSON.stringify({ event: 'facilitator.outcome', action }));
      return { id, status: target };
    },
  );
}
