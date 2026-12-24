import { externalImportHandler } from './external-meeting.service.js';
import { isProductivity } from './productivity-contracts.js';
import { productivityHandler } from './productivity.service.js';
import type { FileStorage } from '../file/file.storage.js';
import { authorizeActionSources } from './action-proposals.js';
import { withIntegration } from './integration-context.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { PrismaClient } from '../../database/client.js';
import type { ProposalEnvelope } from '@vaartiva/contracts/connectors';
import type { Task } from '@vaartiva/contracts/tasks';
import { createTaskInTransaction, changed } from '../task/task.service.js';
import { taskFields } from '../task/task.routes.js';
import { providerCredential } from './provider-connections.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { GitHubSecret } from './github.js';
import { validateEvent, type CalendarEventInput, type CalendarSecret } from './calendar.js';
import { connectorRegistry } from './reference.js';
import { ActionFailure } from './execution-policy.js';
import type { ActionHandler, HandlerResolver } from './execution.service.js';

export function actionHandlers(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  runtime: ProviderRuntime,
  storage?: FileStorage,
): HandlerResolver {
  return (e: ProposalEnvelope): ActionHandler => {
    const cap = connectorRegistry().capability(
      e.connectorId,
      e.connectorVersion,
      e.capabilityId,
      e.capabilityVersion,
    );
    if (cap.execution !== 'approval-gated') throw new ActionFailure('AUTHORIZATION');
    if (e.connectorId === 'google-meet')
      return externalImportHandler(db, p, w, runtime, e, storage);
    if (isProductivity(e.connectorId)) return productivityHandler(db, p, w, runtime, e, storage);
    if (e.connectorId === 'vaartiva-tasks' && e.capabilityId === 'tasks.create') {
      let task: Task | undefined;
      return {
        simulation: false,
        prepare: async () => {
          taskFields(e.payload);
          await withIntegration(db, p, w, 'connector.propose', (tx) =>
            authorizeActionSources(tx, p, w, e.executionId!),
          );
        },
        execute: async () => {
          throw new ActionFailure('PERMANENT');
        },
        reconcile: async () => null,
        atomicExecute: async (
          tx: Prisma.TransactionClient,
          envelope: ProposalEnvelope,
          operationId: string,
        ) => {
          const parsed = taskFields(envelope.payload),
            data = parsed.data;
          if (!parsed.fields.title || !parsed.fields.priority)
            throw new ActionFailure('VALIDATION');
          const scope = {
            workspaceId: w,
            ...(typeof data.meetingId === 'string' ? { meetingId: data.meetingId } : {}),
            ...(typeof data.occurrenceId === 'string' ? { occurrenceId: data.occurrenceId } : {}),
          };
          await tx.$queryRaw`SELECT set_config('vaartiva.meeting_id',${scope.meetingId ?? ''},true),set_config('vaartiva.occurrence_id',${scope.occurrenceId ?? ''},true)`;
          task = await createTaskInTransaction(
            tx,
            p,
            scope,
            {
              title: parsed.fields.title,
              description: parsed.fields.description ?? null,
              priority: parsed.fields.priority,
              dueAt: parsed.fields.dueAt ?? null,
              assigneeMembershipId: parsed.fields.assigneeMembershipId ?? null,
              decisionId: null,
              agendaItemId: null,
            },
            operationId,
          );
          return {
            resourceId: task.id,
            url: null,
            summary: 'Internal task created.',
            simulation: false,
          };
        },
        afterCommit: () => {
          if (task)
            changed(
              {
                workspaceId: w,
                ...(task.meetingId ? { meetingId: task.meetingId } : {}),
                ...(task.occurrenceId ? { occurrenceId: task.occurrenceId } : {}),
              },
              task,
            );
        },
      };
    }
    let github: GitHubSecret | undefined, calendar: CalendarSecret | undefined;
    const prepare = async (envelope: ProposalEnvelope, signal: AbortSignal) => {
      await withIntegration(db, p, w, 'connector.propose', (tx) =>
        authorizeActionSources(tx, p, w, envelope.executionId!),
      );
      const c = await providerCredential(db, p, w, envelope.connectionId, runtime);
      if (c.connection.authorizationRevision !== envelope.authorizationRevision)
        throw new ActionFailure('AUTHORIZATION');
      if (envelope.connectorId === 'github') {
        github = c.secret as unknown as GitHubSecret;
        const input = envelope.payload as unknown as {
          repositoryId: number;
          owner: string;
          repository: string;
        };
        const repo = await runtime.github.target(github, input.repositoryId, signal);
        if (repo.owner !== input.owner || repo.name !== input.repository)
          throw new ActionFailure('AUTHORIZATION');
      } else if (envelope.connectorId === 'google-calendar') {
        calendar = c.secret as unknown as CalendarSecret;
        const input = envelope.payload as unknown as CalendarEventInput;
        validateEvent(input, true);
        const target = await runtime.calendar.target(calendar, input.calendarId, signal);
        if (target.name !== input.calendarName) throw new ActionFailure('AUTHORIZATION');
      } else throw new ActionFailure('AUTHORIZATION');
    };
    return {
      simulation: runtime.transport.mode === 'mock',
      prepare,
      execute: async (envelope, _operation, signal) => {
        if (envelope.connectorId === 'github' && envelope.capabilityId === 'issues.create') {
          const issue = await runtime.github.createIssue(
            github!,
            envelope.payload as unknown as {
              repositoryId: number;
              owner: string;
              repository: string;
              title: string;
              body: string;
            },
            signal,
          );
          return {
            resourceId: String(issue.id),
            url: issue.url,
            summary:
              runtime.transport.mode === 'mock'
                ? 'Simulated GitHub issue creation confirmed.'
                : 'GitHub issue creation confirmed.',
            simulation: runtime.transport.mode === 'mock',
          };
        }
        if (
          envelope.connectorId === 'google-calendar' &&
          envelope.capabilityId === 'events.create'
        ) {
          const event = await runtime.calendar.createEvent(
            calendar!,
            envelope.payload as unknown as CalendarEventInput,
            signal,
          );
          return {
            resourceId: event.id,
            url: event.url,
            summary:
              runtime.transport.mode === 'mock'
                ? 'Simulated event creation confirmed; no invitations sent.'
                : 'Calendar event confirmed. Invitation delivery is not verified.',
            simulation: runtime.transport.mode === 'mock',
          };
        }
        throw new ActionFailure('AUTHORIZATION');
      },
      reconcile: async (envelope, _operation, signal) => {
        const value =
          envelope.connectorId === 'github'
            ? await runtime.github.reconcileIssue(
                github!,
                envelope.payload as unknown as {
                  repositoryId: number;
                  title: string;
                  body: string;
                  operationId: string;
                },
                signal,
              )
            : await runtime.calendar.reconcileEvent(
                calendar!,
                envelope.payload as unknown as CalendarEventInput,
                signal,
              );
        return value
          ? {
              resourceId: String(value.id),
              url: value.url,
              summary:
                runtime.transport.mode === 'mock'
                  ? 'Simulated provider result reconciled.'
                  : 'Provider result reconciled; no second create request sent.',
              simulation: runtime.transport.mode === 'mock',
            }
          : null;
      },
    };
  };
}
