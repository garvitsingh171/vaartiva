import { GoogleMeetAdapter } from './google-meet.js';
import { mockExternalTransport } from './external-mock.js';
import { productivityAdapters, mockProductivityTransport } from './productivity-runtime.js';
import type { ProductivityId, ProductivityAdapter } from './productivity-contracts.js';
import { GitHubAdapter, type GitHubConfiguration } from './github.js';
import { CalendarAdapter } from './calendar.js';
import { liveTransport, type ProviderTransport, record } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
/** Per-runtime local fixture; external provider effects are never represented as real. */
export function createMockProviderTransport(): ProviderTransport {
  const issues = new Map<string, Record<string, unknown>>(),
    events = new Map<string, Record<string, unknown>>();
  return {
    mode: 'mock',
    fetch: async (url, init) => {
      const u = new URL(url),
        body = init.body
          ? Object.fromEntries(
              new URLSearchParams(
                typeof init.body === 'string' && init.body.startsWith('{') ? '' : String(init.body),
              ),
            )
          : {};
      const parsed =
        typeof init.body === 'string' && init.body.startsWith('{')
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : body;
      let result: unknown = {};
      if (u.pathname === '/login/oauth/access_token')
        result = {
          access_token: 'synthetic-github-user',
          refresh_token: 'synthetic-github-refresh',
          expires_in: 28800,
        };
      else if (u.pathname === '/token')
        result = {
          access_token: 'synthetic-calendar-token',
          refresh_token: 'synthetic-calendar-refresh',
          expires_in: 3600,
          scope:
            'https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.owned',
        };
      else if (u.pathname === '/user/installations')
        result = {
          total_count: 1,
          installations: [
            { id: 11, app_id: 1, account: { login: 'synthetic-org' }, suspended_at: null },
          ],
        };
      else if (u.pathname === '/app') result = { id: 1, slug: 'synthetic-vaartiva' };
      else if (u.pathname.startsWith('/users/'))
        result = { id: 99, login: 'synthetic-vaartiva[bot]', type: 'Bot' };
      else if (u.pathname === '/app/installations/11') result = { app_id: 1, suspended_at: null };
      else if (u.pathname === '/app/installations/11/access_tokens')
        result = {
          token: 'synthetic-installation-token',
          expires_at: new Date(Date.now() + 3600000).toISOString(),
          permissions: { metadata: 'read', issues: 'write' },
        };
      else if (u.pathname === '/user/installations/11/repositories')
        result = {
          total_count: 1,
          repositories: [
            {
              id: 101,
              owner: { login: 'synthetic-org' },
              name: 'synthetic-repository',
              full_name: 'synthetic-org/synthetic-repository',
              private: true,
              default_branch: 'main',
            },
          ],
        };
      else if (u.pathname === '/repos/synthetic-org/synthetic-repository/issues') {
        if (init.method === 'POST') {
          if (issues.size >= 1000) return new Response('{}', { status: 429 });
          const number = issues.size + 1;
          result = {
            id: number,
            number,
            title: parsed.title,
            body: parsed.body,
            html_url: `https://github.com/synthetic-org/synthetic-repository/issues/${number}`,
            user: { id: 99 },
          };
          issues.set(String(number), record(result));
        } else {
          const page = Number(u.searchParams.get('page') ?? 1);
          result = [...issues.values()].slice((page - 1) * 100, page * 100);
        }
      } else if (u.pathname === '/calendar/v3/users/me/calendarList')
        result = {
          items: [
            {
              id: 'synthetic-calendar',
              summary: 'Synthetic calendar',
              timeZone: 'Asia/Kolkata',
              accessRole: 'owner',
            },
          ],
        };
      else if (u.pathname === '/calendar/v3/users/me/calendarList/synthetic-calendar')
        result = {
          id: 'synthetic-calendar',
          summary: 'Synthetic calendar',
          timeZone: 'Asia/Kolkata',
          accessRole: 'owner',
        };
      else if (
        u.pathname === '/calendar/v3/calendars/synthetic-calendar/events' &&
        init.method === 'POST'
      ) {
        if (events.size >= 1000) return new Response('{}', { status: 429 });
        if (events.has(String(parsed.id))) return new Response('{}', { status: 409 });
        result = {
          ...parsed,
          status: 'confirmed',
          htmlLink: `https://www.google.com/calendar/event?eid=${String(parsed.id)}`,
        };
        events.set(String(parsed.id), record(result));
      } else if (
        u.pathname === '/calendar/v3/calendars/synthetic-calendar/events' &&
        (!init.method || init.method === 'GET')
      )
        result = {
          items: [...events.values()].map((e) => ({
            id: e.id,
            etag: 'synthetic-etag-1',
            updated: '2026-12-24T00:00:00Z',
            status: e.status,
          })),
          nextSyncToken: 'synthetic-sync-1',
        };
      else if (u.pathname.startsWith('/calendar/v3/calendars/synthetic-calendar/events/')) {
        const found = events.get(u.pathname.split('/').at(-1)!);
        if (!found) return new Response('{}', { status: 404 });
        result = found;
      } else return new Response('{}', { status: 404 });
      return Response.json(result);
    },
  };
}
export interface ProviderRuntime {
  transport: ProviderTransport;
  meet?: GoogleMeetAdapter;
  productivity?: Record<ProductivityId, ProductivityAdapter>;
  github: GitHubAdapter;
  calendar: CalendarAdapter;
  redirect(connectorId: string, workspaceId: string): string;
}
export function createProviderRuntime(
  transport: ProviderTransport,
  github: GitHubConfiguration,
  calendar: { clientId: string; clientSecret: string; redirectUri: string },
): ProviderRuntime {
  return {
    transport,
    meet: new GoogleMeetAdapter('google-meet', transport, {
      clientId: 'synthetic-google-meet',
      clientSecret: 'synthetic-secret',
      redirectUri: calendar.redirectUri,
    }),
    productivity: productivityAdapters(transport, (id) =>
      id === 'github' ? github.redirectUri : calendar.redirectUri,
    ),
    github: new GitHubAdapter(transport, github),
    calendar: new CalendarAdapter(transport, calendar),
    redirect: (id) => (id === 'github' ? github.redirectUri : calendar.redirectUri),
  };
}
/** API process runtime injected once by its router; tests inject their own isolated fixture. */
export async function providerRuntime(
  publicOrigin: string,
  workspaceId: string,
): Promise<ProviderRuntime> {
  if (!['mock', 'live'].includes(process.env.CONNECTOR_PROVIDER_MODE ?? 'mock'))
    throw new ActionFailure('AUTHORIZATION');
  const live = process.env.CONNECTOR_PROVIDER_MODE === 'live';
  if (
    live &&
    (process.env.NODE_ENV === 'production' ||
      process.env.CONNECTOR_REAL_READS_ENABLED !== 'true' ||
      !process.env.CONNECTOR_OPERATOR_APPROVAL?.trim())
  )
    throw new ActionFailure('AUTHORIZATION');
  const origin = new URL(publicOrigin).origin;
  const redirect = (id: string) =>
    `${origin}/api/business/workspaces/${workspaceId}/integrations/providers/${id}/callback`;
  // A signing key is required only for actual GitHub App traffic. Mock app authentication is injected.
  const transport = live
    ? liveTransport
    : mockExternalTransport(mockProductivityTransport(createMockProviderTransport()));
  const github = new GitHubAdapter(transport, {
    appId: live ? Number(process.env.GITHUB_APP_ID) : 1,
    clientId: live ? (process.env.GITHUB_APP_CLIENT_ID ?? '') : 'synthetic-client',
    clientSecret: live ? (process.env.GITHUB_APP_CLIENT_SECRET ?? '') : 'synthetic-secret',
    privateKeyFile: process.env.GITHUB_APP_PRIVATE_KEY_FILE ?? '',
    redirectUri: redirect('github'),
  });
  if (!live) github.appToken = async () => 'synthetic-app-jwt';
  const calendar = new CalendarAdapter(transport, {
    clientId: live ? (process.env.GOOGLE_CALENDAR_CLIENT_ID ?? '') : 'synthetic-client',
    clientSecret: live ? (process.env.GOOGLE_CALENDAR_CLIENT_SECRET ?? '') : 'synthetic-secret',
    redirectUri: redirect('google-calendar'),
  });
  return {
    transport,
    github,
    calendar,
    meet: new GoogleMeetAdapter('google-meet', transport, {
      clientId: live ? (process.env.GOOGLE_MEET_CLIENT_ID ?? '') : 'synthetic-google-meet',
      clientSecret: live ? (process.env.GOOGLE_MEET_CLIENT_SECRET ?? '') : 'synthetic-secret',
      redirectUri: redirect('google-meet'),
    }),
    productivity: productivityAdapters(transport, redirect),
    redirect: (id) => redirect(id),
  };
}
