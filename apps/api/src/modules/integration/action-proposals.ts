import { createHash } from 'node:crypto';
import type { Json } from '@vaartiva/contracts/connectors';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import type { Prisma } from '../../database/generated/prisma/client.js';
import type { PrismaClient } from '../../database/client.js';
import { AppError } from '../../middleware/app-error.js';
import { taskFields } from '../task/task.routes.js';
import { knowledgeFacts } from '../knowledge/knowledge.service.js';
import { withIntegration, connection, missing } from './integration-context.js';
import { createProposal } from './proposal.service.js';
import { connectorRegistry } from './reference.js';
import { providerCredential } from './provider-connections.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { GitHubSecret } from './github.js';
import type { CalendarEventInput, CalendarSecret } from './calendar.js';

/** Additional action parameters are explicit human choices, never inferred owners, dates or destinations. */
export async function createActionProposal(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  input: {
    connectionId: string;
    executionId: string;
    requestId: string;
    candidateIndex: number;
    capabilityId: string;
    parameters: Record<string, unknown>;
  },
  runtime: ProviderRuntime,
) {
  const execution = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    tx.agentExecution.findFirst({
      where: {
        id: input.executionId,
        workspaceId: w,
        requesterId: p.userId,
        status: 'COMPLETED',
        delegationId: null,
      },
    }),
  );
  if (!execution) throw missing();
  const candidate = (
    execution.output as {
      candidates?: { title: string; proposed_decision: string | null }[];
    } | null
  )?.candidates?.[input.candidateIndex];
  if (
    !Number.isInteger(input.candidateIndex) ||
    input.candidateIndex < 0 ||
    input.candidateIndex > 7 ||
    !candidate?.proposed_decision
  )
    throw new AppError(409, 'NO_ACTION_CANDIDATE', 'Select an actionable advisory candidate.');
  const target = await withIntegration(db, p, w, 'connector.propose', (tx) =>
    connection(tx, p, w, input.connectionId),
  );
  let payload: Record<string, unknown>;
  if (target.connectorId === 'vaartiva-tasks' && input.capabilityId === 'tasks.create') {
    const parsed = taskFields({
      title: candidate.title,
      description: candidate.proposed_decision,
      ...input.parameters,
    });
    // Exact closed schema below rejects unsupported decision/agenda relationships too.
    payload = {
      ...input.parameters,
      title: candidate.title,
      description: candidate.proposed_decision,
    };
    if (
      (payload.meetingId !== null && payload.meetingId !== execution.meetingId) ||
      (payload.occurrenceId !== null && payload.occurrenceId !== execution.occurrenceId)
    )
      throw new AppError(403, 'FORBIDDEN', 'Task meeting scope must match the source execution.');
    if (parsed.fields.assigneeMembershipId)
      await withIntegration(db, p, w, 'connector.propose', async (tx) => {
        const member = await tx.workspaceMember.findFirst({
          where: { id: parsed.fields.assigneeMembershipId!, workspaceId: w, removedAt: null },
        });
        if (!member) throw missing();
      });
  } else if (target.connectorId === 'github' && input.capabilityId === 'issues.create') {
    const { secret } = await providerCredential(db, p, w, target.id, runtime);
    const repo = await runtime.github.target(
      secret as unknown as GitHubSecret,
      Number(input.parameters.repositoryId),
      AbortSignal.timeout(15000),
    );
    payload = {
      ...input.parameters,
      repositoryId: repo.id,
      owner: repo.owner,
      repository: repo.name,
      title: candidate.title,
      body: `${candidate.proposed_decision}\n\nVaartiva operation: ${input.requestId}`,
      operationId: input.requestId,
    };
  } else if (target.connectorId === 'google-calendar' && input.capabilityId === 'events.create') {
    const { secret } = await providerCredential(db, p, w, target.id, runtime);
    const calendar = await runtime.calendar.target(
      secret as unknown as CalendarSecret,
      String(input.parameters.calendarId),
      AbortSignal.timeout(15000),
    );
    payload = {
      ...input.parameters,
      calendarId: calendar.id,
      calendarName: calendar.name,
      title: candidate.title,
      description: candidate.proposed_decision,
      eventId: createHash('sha256')
        .update(`vaartiva.calendar.v1\0${target.id}\0${input.requestId}`)
        .digest('hex'),
      availability: 'NOT_CHECKED',
    };
    payload.availability = await runtime.calendar.availability(
      secret as unknown as CalendarSecret,
      payload as unknown as CalendarEventInput,
      AbortSignal.timeout(5000),
    );
  } else throw new AppError(400, 'BAD_REQUEST', 'Unsupported registered action.');
  connectorRegistry().validate(target.connectorId, input.capabilityId, 'input', payload);
  // Existing publication authority is separate from source read permission.
  await withIntegration(db, p, w, 'connector.propose', (tx) =>
    authorizeActionSources(tx, p, w, execution.id),
  );
  return createProposal(db, p, w, { ...input, payload: payload as Json });
}

export async function authorizeActionSources(
  tx: Prisma.TransactionClient,
  p: AuthPrincipal,
  w: string,
  executionId: string,
) {
  const execution = await tx.agentExecution.findFirst({
    where: {
      id: executionId,
      workspaceId: w,
      requesterId: p.userId,
      status: 'COMPLETED',
      delegationId: null,
    },
  });
  if (!execution) throw missing();
  for (const item of execution.sources as unknown as { evidence: { documentId: string } }[]) {
    const document = await tx.knowledgeDocument.findUnique({
      where: { id: item.evidence.documentId },
      select: { scopeId: true },
    });
    if (!document) throw missing();
    await knowledgeFacts(tx, p, w, document.scopeId, 'knowledge.publish');
  }
}
