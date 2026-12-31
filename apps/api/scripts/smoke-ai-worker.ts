import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { checkApiConfiguration } from '../src/config/startup.js';
import {
  checkWorkerConnectivity,
  signWorkerToken,
  workerConfig,
} from '../src/integrations/ai-worker/client.js';

async function readiness() {
  const { values } = parseArgs({
    options: {
      readiness: { type: 'boolean' },
      'embedding-policy': { type: 'string' },
      'embedding-region': { type: 'string' },
      'embedding-project': { type: 'string' },
    },
  });
  const policy = values['embedding-policy'];
  const region = values['embedding-region'];
  const project = values['embedding-project'];
  if (
    Boolean(policy || region || project) &&
    (!policy ||
      !region ||
      !project ||
      !['us', 'eu', 'global'].includes(region) ||
      !policy.startsWith(`APPROVED-${region.toUpperCase()}-`) ||
      !/^proj_[A-Za-z0-9_-]{1,95}$/.test(project))
  )
    throw new Error('Invalid expected binding');

  const { issues, environment } = await checkApiConfiguration(process.env);
  const summary = {
    apiIssues: issues,
    apiFlags: {
      embedding: environment?.embeddingEnabled ?? false,
      managedTranscription: process.env.TRANSCRIPTION_MANAGED_ENABLED === 'true',
      indiaAssistantDeployment: Boolean(process.env.ASSISTANT_OPENAI_DEPLOYMENT_ID),
      specialists: process.env.AGENTS_ENABLED === 'true',
      facilitation: process.env.FACILITATION_ENABLED === 'true',
    },
  };
  try {
    const config = workerConfig();
    const token = await signWorkerToken(config);
    const response = await fetch(`${config.url}/internal/readiness`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok || !response.body) throw new Error('Worker unavailable');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > 8192) throw new Error('Oversized readiness response');
      chunks.push(chunk);
    }
    const worker = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const expected =
      policy && createHash('sha256').update([region, project, policy].join('\n')).digest('hex');
    const matching = !expected
      ? 'NOT_CHECKED'
      : worker.embedding?.policyFingerprint === expected
        ? 'MATCH'
        : 'MISMATCH';
    const embeddingFlagsMatch = summary.apiFlags.embedding === worker.embedding?.enabled;
    // Return a bounded, signed-service configuration projection with no tokens or policy hashes.
    delete worker.embedding?.policyFingerprint;
    console.info(
      JSON.stringify(
        { ...summary, worker, embeddingPolicyBinding: matching, embeddingFlagsMatch },
        null,
        2,
      ),
    );
    if (issues.length || matching === 'MISMATCH' || !embeddingFlagsMatch) process.exitCode = 1;
  } catch {
    console.info(JSON.stringify({ ...summary, worker: 'UNAVAILABLE_OR_UNAUTHORIZED' }, null, 2));
    process.exitCode = 1;
  }
}

try {
  if (process.argv.includes('--readiness')) await readiness();
  else {
    await checkWorkerConnectivity(workerConfig());
    console.log('AI worker authenticated connectivity succeeded.');
  }
} catch {
  console.error('AI worker configuration or authenticated connectivity check failed.');
  process.exitCode = 1;
}
