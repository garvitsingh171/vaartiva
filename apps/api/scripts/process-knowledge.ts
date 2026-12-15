import pg from 'pg';
import { processOneHistoricalNotesProjection } from '../src/modules/knowledge/meeting-search.js';
import { processOnePublication } from '../src/modules/knowledge/publication-processor.js';
import {
  processOneEmbedding,
  invokeEmbeddingWorker,
} from '../src/modules/knowledge/embedding-processor.js';
import { parseEnvironment } from '../src/config/env.js';
import { createObjectStorageClient } from '../src/integrations/object-storage/client.js';
import { workerConfig } from '../src/integrations/ai-worker/client.js';
import {
  invokeKnowledgeWorker,
  processOneKnowledgeIngestion,
  processOneKnowledgeCleanup,
} from '../src/modules/knowledge/knowledge-processor.js';

async function main() {
  const batch = process.argv[2] ?? '--batch=10';
  if (process.argv.length > 3 || !/^--batch=([1-9]|[1-4]\d|50)$/.test(batch))
    throw new Error('Use --batch=1..50.');
  const url = process.env.PRIVACY_DATABASE_URL;
  const settings = parseEnvironment();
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
    let processed = 0;
    for (let i = 0; i < Number(batch.slice(8)); i++) {
      const notesProjection = await processOneHistoricalNotesProjection(database).catch(() => {
        // A damaged historical snapshot must not block retention/deletion work.
        // Preserve the checkpoint for recovery; never invent a search projection.
        console.warn(JSON.stringify({ event: 'notes.projection.failed' }));
        return 'idle' as const;
      });
      const transcriptCleanup = await database.query<{ count: number }>(
        'SELECT vaartiva_transcript_reconcile(20) AS count',
      );
      await database.query('SELECT vaartiva_transcription_retention(20)');
      await database.query('SELECT vaartiva_ai_retention(20)');
      await database.query('SELECT vaartiva_caption_retention(1000)');
      const memoryCleanup = await database.query<{ count: number }>(
        'SELECT vaartiva_memory_cleanup(20) AS count',
      );
      const reconciled = await database.query<{ count: number }>(
        'SELECT vaartiva_reconcile_knowledge_deletions(20) AS count',
      );
      const publication = storage ? await processOnePublication(database, storage) : 'idle';
      const worker = config;
      const ingestion =
        storage && worker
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
        contentProcessingAvailable: Boolean(config),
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
