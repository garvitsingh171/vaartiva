import pg from 'pg';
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
  if (!url || !settings.objectStorage)
    throw new Error('Restricted privacy database and private storage are required.');
  const config = workerConfig();
  const database = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
  });
  const client = createObjectStorageClient(settings.objectStorage);
  const storage = { client, bucket: settings.objectStorage.bucket };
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
      const publication = await processOnePublication(database, storage);
      const ingestion = await processOneKnowledgeIngestion(database, storage, (job, bytes) =>
        invokeKnowledgeWorker(config, job, bytes),
      );
      const cleanup = await processOneKnowledgeCleanup(database, storage);
      const embedding = settings.embeddingEnabled
        ? await processOneEmbedding(database, (input) => invokeEmbeddingWorker(config, input))
        : 'idle';
      if (
        publication === 'idle' &&
        ingestion === 'idle' &&
        cleanup === 'idle' &&
        embedding === 'idle'
      )
        break;
      processed++;
    }
    console.info(JSON.stringify({ event: 'knowledge.batch.finished', processed }));
  } finally {
    client.destroy();
    await database.end();
  }
}
void main().catch(() => {
  console.error('Knowledge processing batch failed.');
  process.exitCode = 1;
});
