import type { ProviderTransport } from './provider-http.js';
import { providerScopes } from './productivity-oauth.js';
/** Fixed synthetic metadata/content; no mock data is represented as a real meeting. */
export function mockExternalTransport(base: ProviderTransport): ProviderTransport {
  return {
    mode: 'mock',
    fetch: async (url, init) => {
      const u = new URL(url),
        auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      if (
        u.hostname === 'oauth2.googleapis.com' &&
        u.pathname === '/token' &&
        String(init.body).includes('synthetic-google-meet')
      )
        return Response.json({
          access_token: 'synthetic-meet',
          refresh_token: 'synthetic-meet-refresh',
          expires_in: 3600,
          scope: providerScopes['google-meet'].join(' '),
        });
      if (u.hostname === 'openidconnect.googleapis.com' && auth === 'Bearer synthetic-meet')
        return Response.json({
          sub: 'synthetic-meet-account',
          email: 'synthetic-meet@example.test',
          email_verified: true,
        });
      if (u.hostname !== 'meet.googleapis.com') return base.fetch(url, init);
      if (auth !== 'Bearer synthetic-meet') return new Response('{}', { status: 401 });
      const occurrence = {
        name: 'conferenceRecords/synthetic-occurrence',
        space: 'spaces/synthetic-space',
        startTime: '2026-12-23T10:00:00Z',
        endTime: '2026-12-23T10:30:00Z',
      };
      const transcript = {
        name: occurrence.name + '/transcripts/synthetic-transcript',
        state: 'FILE_GENERATED',
        startTime: occurrence.startTime,
        endTime: occurrence.endTime,
      };
      let result: object;
      if (u.pathname === '/v2/spaces/synthetic-space') result = { name: 'spaces/synthetic-space' };
      else if (
        u.pathname === '/v2/conferenceRecords' &&
        u.searchParams.get('filter') === 'space.name = "spaces/synthetic-space"'
      )
        result = { conferenceRecords: [occurrence] };
      else if (u.pathname === '/v2/' + occurrence.name) result = occurrence;
      else if (u.pathname === '/v2/' + occurrence.name + '/transcripts')
        result = { transcripts: [transcript] };
      else if (u.pathname === '/v2/' + occurrence.name + '/recordings')
        result = {
          recordings: [
            {
              name: occurrence.name + '/recordings/synthetic-recording',
              state: 'FILE_GENERATED',
              endTime: occurrence.endTime,
            },
          ],
        };
      else if (u.pathname === '/v2/' + transcript.name) result = transcript;
      else if (u.pathname === '/v2/' + transcript.name + '/entries')
        result = {
          transcriptEntries: [
            {
              name: transcript.name + '/entries/one',
              participant: occurrence.name + '/participants/external-participant',
              text: 'Synthetic authorized post-meeting evidence.',
              startTime: occurrence.startTime,
              endTime: occurrence.endTime,
            },
          ],
        };
      else return new Response('{}', { status: 404 });
      return Response.json(result);
    },
  };
}
