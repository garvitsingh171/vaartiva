import { parseMaintenanceEnvironment } from '../src/config/env.js';
import { verifyStorage } from './verify-storage.js';

if (process.env.OBJECT_STORAGE_ALLOW_R2_SMOKE !== '1') {
  throw new Error(
    'Set OBJECT_STORAGE_ALLOW_R2_SMOKE=1 to authorize the R2 upload/download/delete smoke test.',
  );
}
const config = parseMaintenanceEnvironment().objectStorage;
if (!config || config.provider !== 'r2') {
  throw new Error('The R2 smoke test requires OBJECT_STORAGE_PROVIDER=r2.');
}
await verifyStorage(config);
console.info('R2 storage smoke test passed.');
