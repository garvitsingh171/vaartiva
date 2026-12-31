import { parseEnvironment } from '../../config/env.js';
import type { PrismaClient } from '../../database/client.js';
import type { AuthPrincipal } from '../../auth/require-auth.js';
import { withKnowledge, knowledgeVersion, knowledgeUnavailable } from './knowledge.service.js';
import { embeddingConfiguration } from './embedding-processor.js';
import { findActiveWorkspaceMembership } from '../../database/repositories/workspace.repository.js';

export function setDocumentProcessingApproval(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
  policyVersion: string,
  approve: boolean,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeVersion(tx, p, w, d, v, 'knowledge.manage');
    await tx.$queryRaw`SELECT vaartiva_set_embedding_approval(${v}::uuid,${embeddingConfiguration},${policyVersion},${approve}::boolean)`;
    return { approved: approve, configuration: embeddingConfiguration };
  });
}
export function setQueryProcessingApproval(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  policyVersion: string,
  approve: boolean,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await tx.$queryRaw`SELECT vaartiva_set_query_embedding_approval(${w}::uuid,${embeddingConfiguration},${policyVersion},${approve}::boolean)`;
    return { approved: approve, configuration: embeddingConfiguration };
  });
}
export function embeddingUsage(db: PrismaClient, p: AuthPrincipal, w: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const member = await findActiveWorkspaceMembership(tx, p.userId, w);
    if (!member || !['OWNER', 'ADMIN'].includes(member.role)) throw knowledgeUnavailable();
    const summaries =
      await tx.$queryRaw`SELECT operation,status,pricing_version AS "pricingVersion",currency,count(*)::integer AS requests,
  sum(reserved_tokens)::text AS "reservedTokens",sum(reported_tokens)::text AS "reportedTokens",
  sum(estimated_micro_usd)::text AS "estimatedMicroUsd",sum(CASE WHEN status IN ('RESERVED','UNKNOWN') THEN reserved_micro_usd ELSE 0 END)::text AS "unreconciledMicroUsd"
  FROM embedding_usage WHERE workspace_id=${w}::uuid AND created_at>=date_trunc('month',clock_timestamp(),'UTC') GROUP BY operation,status,pricing_version,currency ORDER BY operation,status,pricing_version LIMIT 100`;
    const policy = await tx.embeddingWorkspacePolicy.findFirst({
      where: { workspaceId: w, configurationId: embeddingConfiguration },
      select: { dailyMicroUsd: true, monthlyMicroUsd: true },
    });
    const [consumption] = await tx.$queryRaw<{ daily: string; monthly: string }[]>`
      SELECT COALESCE(sum(CASE WHEN created_at>=date_trunc('day',clock_timestamp(),'UTC') THEN COALESCE(estimated_micro_usd,reserved_micro_usd) ELSE 0 END),0)::text AS daily,
      COALESCE(sum(COALESCE(estimated_micro_usd,reserved_micro_usd)),0)::text AS monthly FROM embedding_usage
      WHERE workspace_id=${w}::uuid AND configuration_id=${embeddingConfiguration} AND created_at>=date_trunc('month',clock_timestamp(),'UTC') AND status<>'CANCELLED'`;
    const jobs = await tx.$queryRaw<
      { status: string; count: number }[]
    >`SELECT j.status,count(*)::integer AS count FROM knowledge_embedding_jobs j
      JOIN knowledge_ingestion_runs r ON r.id=j.run_id JOIN knowledge_document_versions v ON v.id=r.version_id
      JOIN knowledge_documents d ON d.id=v.document_id JOIN knowledge_scopes s ON s.id=d.scope_id
      WHERE s.workspace_id=${w}::uuid GROUP BY j.status ORDER BY j.status`;
    return {
      budget: policy
        ? {
            dailyLimitMicroUsd: policy.dailyMicroUsd.toString(),
            monthlyLimitMicroUsd: policy.monthlyMicroUsd.toString(),
            dailyConsumedMicroUsd: consumption!.daily,
            monthlyConsumedMicroUsd: consumption!.monthly,
          }
        : null,
      visibleJobs: jobs,
      currency: 'USD',
      period: 'UTC_CALENDAR_MONTH',
      costEvidence: 'ESTIMATED_OR_UNKNOWN',
      summaries,
    };
  });
}

export function embeddingProcessingNotice(db: PrismaClient, p: AuthPrincipal, w: string) {
  return withKnowledge(db, p, w, async (tx) => {
    const [row] = await tx.$queryRaw<
      { notice: unknown }[]
    >`SELECT vaartiva_embedding_processing_notice(${w}::uuid,${embeddingConfiguration}) AS notice`;
    const policy = row?.notice ?? null;
    return {
      policy,
      status: !policy
        ? 'WORKSPACE_AUTHORIZATION_REQUIRED'
        : parseEnvironment().embeddingEnabled
          ? 'AVAILABLE_FOR_REVIEW'
          : 'RUNTIME_DISABLED',
    };
  });
}

export function embeddingVersionStatus(
  db: PrismaClient,
  p: AuthPrincipal,
  w: string,
  d: string,
  v: string,
) {
  return withKnowledge(db, p, w, async (tx) => {
    await knowledgeVersion(tx, p, w, d, v);
    const approval = await tx.embeddingProcessingApproval.findUnique({
      where: {
        versionId_configurationId: { versionId: v, configurationId: embeddingConfiguration },
      },
      select: { policyVersion: true, revokedAt: true },
    });
    const [current] = await tx.$queryRaw<{ policy: string | null }[]>`
      SELECT vaartiva_embedding_processing_notice(${w}::uuid,${embeddingConfiguration})->>'policyVersion' AS policy
    `;
    const jobs = await tx.knowledgeEmbeddingJob.findMany({
      where: { configurationId: embeddingConfiguration, knowledgeIngestionRuns: { versionId: v } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      select: { id: true, status: true, attempts: true, failureCode: true, createdAt: true },
    });
    return {
      configuration: embeddingConfiguration,
      approval: {
        approved: approval?.revokedAt === null && approval.policyVersion === current?.policy,
        policyVersion: approval?.policyVersion ?? null,
      },
      jobs,
    };
  });
}
