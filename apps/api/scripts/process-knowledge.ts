import pg from 'pg';
import { setTimeout as wait } from 'node:timers/promises';
import { processOneHistoricalNotesProjection } from '../src/modules/knowledge/meeting-search.js';
import { processOnePublication } from '../src/modules/knowledge/publication-processor.js';
import {
  processOneEmbedding,
  invokeEmbeddingWorker,
} from '../src/modules/knowledge/embedding-processor.js';
import { parseMaintenanceEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';
import { knowledgeReadiness, workerConfig } from '../src/integrations/ai-worker/client.js';
import {
  invokeKnowledgeWorker,
  processOneKnowledgeIngestion,
  processOneKnowledgeCleanup,
} from '../src/modules/knowledge/knowledge-processor.js';

async function main() {
  const batch = process.argv[2] ?? '--batch=10';
  const ingestionOnly = process.argv[3] === '--ingestion-only';
  const watch = ingestionOnly && process.argv[4] === '--watch';
  if (
    process.argv.length > (watch ? 5 : ingestionOnly ? 4 : 3) ||
    !/^--batch=([1-9]|[1-4]\d|50)$/.test(batch)
  )
    throw new Error('Use --batch=1..50 [--ingestion-only [--watch]].');
  const url = process.env.PRIVACY_DATABASE_URL;
  const settings = parseMaintenanceEnvironment();
  if (!url) throw new Error('Restricted privacy database is required.');
  let config: ReturnType<typeof workerConfig> | null = null;
  try {
    config = workerConfig();
  } catch {
    /* Unconfigured processing never claims content work. */
  }
  const database = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
  });
  const client = settings.objectStorage ? createObjectStorageClient(settings.objectStorage) : null;
  const storage =
    client && settings.objectStorage ? { client, bucket: settings.objectStorage.bucket } : null;
  try {
    const check = await database.query<{
      privacy: boolean;
      elevated: boolean;
      direct_read: boolean;
    }>(`SELECT pg_has_role(current_user,'vaartiva_privacy','member') AS privacy,
   (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) AS elevated,has_table_privilege(current_user,'public.knowledge_documents','SELECT') AS direct_read FROM pg_roles WHERE rolname=current_user`);
    if (!check.rows[0]?.privacy || check.rows[0].elevated || check.rows[0].direct_read)
      throw new Error('PRIVACY_DATABASE_URL must use the restricted maintenance identity.');
    if (ingestionOnly && (!storage || !config))
      throw new Error('Storage and authenticated worker are required.');
    if (watch && storage && config) {
      if (
        settings.nodeEnv !== 'development' ||
        config.url !== 'http://ai-worker:8000' ||
        settings.embeddingEnabled
      )
        throw new Error('The ingestion watcher requires the local development worker.');
      const worker = config;
      const stop = new AbortController();
      const shutdown = () => stop.abort();
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
      console.info(JSON.stringify({ event: 'knowledge.ingestion.watching' }));
      let delay = 1000;
      let previous: string | undefined;
      while (!stop.signal.aborted) {
        const readiness = await knowledgeReadiness(worker, settings.knowledge.maxBytes);
        if (readiness !== previous) {
          console.info(JSON.stringify({ event: 'knowledge.ingestion.readiness', readiness }));
          previous = readiness;
        }
        if (stop.signal.aborted) break;
        const state =
          readiness === 'READY'
            ? await processOneKnowledgeIngestion(database, storage, (job, bytes) =>
                invokeKnowledgeWorker(worker, job, bytes),
              )
            : 'idle';
        if (state === 'processed') {
          delay = 1000;
          continue;
        }
        try {
          await wait(delay + Math.floor(Math.random() * 250), undefined, { signal: stop.signal });
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        }
        delay = Math.min(15000, delay * 2);
      }
      return;
    }
    const readiness =
      storage && config
        ? await knowledgeReadiness(config, settings.knowledge.maxBytes)
        : 'NOT_CONFIGURED';
    if (readiness !== 'READY') {
      console.warn(JSON.stringify({ event: 'knowledge.ingestion.paused', readiness }));
      if (ingestionOnly) {
        process.exitCode = 1;
        return;
      }
    }
    let processed = 0;
    for (let i = 0; i < Number(batch.slice(8)); i++) {
      if (ingestionOnly && storage && config) {
        const worker = config;
        const result = await processOneKnowledgeIngestion(database, storage, (job, bytes) =>
          invokeKnowledgeWorker(worker, job, bytes),
        );
        if (result === 'idle') break;
        processed++;
        continue;
      }
      const notesProjection = await processOneHistoricalNotesProjection(database).catch(() => {
        // A damaged historical snapshot must not block retention/deletion work.
        // Preserve the checkpoint for recovery; never invent a search projection.
        console.warn(JSON.stringify({ event: 'notes.projection.failed' }));
        return 'idle' as const;
      });
      const transcriptCleanup = await database.query<{ count: number }>(
        'SELECT vaartiva_transcript_reconcile(20) AS count',
      );
      const retention = await database.query<{
        transcription: number;
        ai: number;
        captions: number;
      }>(
        'SELECT vaartiva_transcription_retention(20) AS transcription, vaartiva_ai_retention(20) AS ai, vaartiva_caption_retention(1000) AS captions',
      );
      const memoryCleanup = await database.query<{ count: number }>(
        'SELECT vaartiva_memory_cleanup(20) AS count',
      );
      const reconciled = await database.query<{ count: number }>(
        'SELECT vaartiva_reconcile_knowledge_deletions(20) AS count',
      );
      const publication = storage ? await processOnePublication(database, storage) : 'idle';
      const worker = config;
      const ingestion =
        storage && worker && readiness === 'READY'
          ? await processOneKnowledgeIngestion(database, storage, (job, bytes) =>
              invokeKnowledgeWorker(worker, job, bytes),
            )
          : 'idle';
      const cleanup = storage ? await processOneKnowledgeCleanup(database, storage) : 'idle';
      const embedding =
        settings.embeddingEnabled && worker
          ? await processOneEmbedding(database, (input) => invokeEmbeddingWorker(worker, input))
          : 'idle';
      if (
        notesProjection === 'idle' &&
        retention.rows[0]?.transcription === 0 &&
        retention.rows[0]?.ai === 0 &&
        retention.rows[0]?.captions === 0 &&
        transcriptCleanup.rows[0]?.count === 0 &&
        memoryCleanup.rows[0]?.count === 0 &&
        reconciled.rows[0]?.count === 0 &&
        publication === 'idle' &&
        ingestion === 'idle' &&
        cleanup === 'idle' &&
        embedding === 'idle'
      )
        break;
      processed++;
    }
    console.info(
      JSON.stringify({
        event: 'knowledge.batch.finished',
        processed,
        objectCleanupAvailable: Boolean(storage),
        contentProcessingAvailable: readiness === 'READY',
        readiness,
      }),
    );
  } finally {
    client?.destroy();
    await database.end();
  }
}
void main().catch(() => {
  console.error('Knowledge processing batch failed.');
  process.exitCode = 1;
});
