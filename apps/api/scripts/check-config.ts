import { checkApiConfiguration } from '../src/config/startup.js';

const { issues } = await checkApiConfiguration(process.env);
console.info(JSON.stringify({ event: 'api.configuration', valid: !issues.length, issues }));
if (issues.length) process.exitCode = 1;
