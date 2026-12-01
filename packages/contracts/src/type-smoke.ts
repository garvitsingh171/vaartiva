import type { paths as BusinessApiPaths } from '@vaartiva/contracts/business-api';
import type { paths as InternalAiWorkerPaths } from '@vaartiva/contracts/internal/ai-worker';

type BusinessHealthResponse =
  BusinessApiPaths['/health']['get']['responses'][200]['content']['application/json'];
type AiWorkerHealthResponse =
  InternalAiWorkerPaths['/health']['get']['responses'][200]['content']['application/json'];

const businessHealth: BusinessHealthResponse = { status: 'ok', service: 'vaartiva-api' };
const aiWorkerHealth: AiWorkerHealthResponse = { status: 'ok', service: 'vaartiva-ai-worker' };
const businessStatus: 'ok' = businessHealth.status;
const workerStatus: 'ok' = aiWorkerHealth.status;

void businessStatus;
void workerStatus;
