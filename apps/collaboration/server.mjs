import { Server } from '@hocuspocus/server';

const token = process.env.COLLABORATION_DEV_TOKEN;

if (!token) {
  throw new Error(
    'COLLABORATION_DEV_TOKEN is required for local development.',
  );
}

const server = new Server({
  name: 'vaartiva-collaboration-dev',

  port: 1234,

  address: '0.0.0.0',

  async onAuthenticate({ token: providedToken, documentName }) {
    if (
      providedToken !== token ||
      !documentName.startsWith('dev-')
    ) {
      throw new Error('Unauthorized development session');
    }
  },
});

await server.listen();