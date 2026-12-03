import { checkWorkerConnectivity, workerConfig } from '../src/integrations/ai-worker/client.js';

try {
  await checkWorkerConnectivity(workerConfig());
  console.log('AI worker authenticated connectivity succeeded.');
} catch {
  console.error('AI worker authenticated connectivity failed.');
  process.exitCode = 1;
}
