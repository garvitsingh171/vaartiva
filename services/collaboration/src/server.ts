import { Server } from '@hocuspocus/server';
import { authorizeDevelopmentSession, parseConfig } from './config.js';

const config = parseConfig();
const server = new Server({
  name: 'vaartiva-collaboration-dev',
  port: config.port,
  address: config.host,
  async onAuthenticate({ token, documentName }) {
    authorizeDevelopmentSession(config, token, documentName);
  },
});

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await server.destroy();
  } catch (error) {
    console.error('Collaboration shutdown failed:', error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());

try {
  await server.listen();
} catch (error) {
  console.error('Collaboration startup failed:', error);
  process.exitCode = 1;
}
