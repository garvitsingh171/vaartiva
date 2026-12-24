import { NotionAdapter } from './notion.js';
import { SlackAdapter } from './slack.js';
import { JiraAdapter } from './jira.js';
import { GmailAdapter } from './gmail.js';
import { DriveAdapter } from './drive.js';
import { providerScopes } from './productivity-oauth.js';
import {
  productivityIds,
  type ProductivityAdapter,
  type ProductivityId,
} from './productivity-contracts.js';
import { record, type ProviderTransport } from './provider-http.js';
const pageId = '11111111-1111-4111-8111-111111111111',
  siteId = '22222222-2222-4222-8222-222222222222';
export function productivityAdapters(
  transport: ProviderTransport,
  redirect: (id: string) => string,
): Record<ProductivityId, ProductivityAdapter> {
  const classes = {
    notion: NotionAdapter,
    slack: SlackAdapter,
    jira: JiraAdapter,
    gmail: GmailAdapter,
    'google-drive': DriveAdapter,
  };
  return Object.fromEntries(
    productivityIds.map((id) => {
      const prefix = id.replaceAll('-', '_').toUpperCase();
      return [
        id,
        new classes[id](id, transport, {
          clientId:
            transport.mode === 'mock'
              ? `synthetic-${id}`
              : (process.env[`${prefix}_CLIENT_ID`] ?? ''),
          clientSecret:
            transport.mode === 'mock'
              ? 'synthetic-secret'
              : (process.env[`${prefix}_CLIENT_SECRET`] ?? ''),
          redirectUri: redirect(id),
        }),
      ];
    }),
  ) as unknown as Record<ProductivityId, ProductivityAdapter>;
}
export function mockProductivityTransport(fallback: ProviderTransport): ProviderTransport {
  const pages = new Map<string, Record<string, unknown>>(),
    issues = new Map<string, Record<string, unknown>>(),
    drafts = new Map<string, Record<string, unknown>>();
  let posts = 0;
  const notionPage = (id: string, title: string) => ({
    object: 'page',
    id,
    archived: false,
    in_trash: false,
    url: `https://www.notion.so/${id.replaceAll('-', '')}`,
    properties: { title: { title: [{ text: { content: title } }] } },
  });
  const site = {
    id: siteId,
    name: 'Synthetic Jira site',
    url: 'https://synthetic.atlassian.net',
    scopes: ['read:jira-work', 'write:jira-work'],
  };
  const channel = {
    id: 'C01',
    name: 'synthetic-team',
    is_private: false,
    is_archived: false,
    is_member: true,
    is_shared: false,
    is_ext_shared: false,
    is_org_shared: false,
  };
  const file = (id: string) => ({
    id,
    name: id === 'native-doc' ? 'Synthetic native document' : 'synthetic.txt',
    mimeType: id === 'native-doc' ? 'application/vnd.google-apps.document' : 'text/plain',
    ...(id === 'native-doc'
      ? {}
      : { size: String(Buffer.byteLength('Synthetic approved Drive source.\n')) }),
    version: '1',
    modifiedTime: '2026-12-24T00:00:00Z',
    trashed: false,
    capabilities: { canDownload: true },
  });
  return {
    mode: 'mock',
    fetch: async (url, init) => {
      const u = new URL(url),
        p = u.pathname,
        body =
          typeof init.body === 'string' && init.body.startsWith('{')
            ? record(JSON.parse(init.body))
            : Object.fromEntries(new URLSearchParams(String(init.body ?? '')));
      let value: unknown;
      if (p === '/v1/oauth/token')
        value = {
          access_token: 'synthetic-notion',
          workspace_id: 'synthetic-notion-workspace',
          workspace_name: 'Synthetic Notion workspace',
          refresh_token: 'synthetic-refresh',
        };
      else if (p === '/api/oauth.v2.access')
        value = {
          ok: true,
          access_token: 'synthetic-slack',
          scope: providerScopes.slack.join(','),
          team: { id: 'T01', name: 'Synthetic Slack' },
          refresh_token: 'synthetic-refresh',
          expires_in: 3600,
        };
      else if (u.hostname === 'auth.atlassian.com' && p === '/oauth/token')
        value = {
          access_token: 'synthetic-jira',
          refresh_token: 'synthetic-refresh',
          expires_in: 3600,
          scope: providerScopes.jira.join(' '),
        };
      else if (
        p === '/token' &&
        ['synthetic-google-drive', 'synthetic-gmail'].includes(String(body.client_id))
      )
        value = {
          access_token: body.client_id,
          refresh_token: 'synthetic-refresh',
          expires_in: 3600,
          scope:
            providerScopes[body.client_id === 'synthetic-gmail' ? 'gmail' : 'google-drive'].join(
              ' ',
            ),
        };
      else if (p === '/api/auth.test') value = { ok: true, team_id: 'T01', bot_id: 'B01' };
      else if (p === '/api/auth.revoke') value = { ok: true, revoked: true };
      else if (p === '/v1/oauth/revoke' || p === '/revoke')
        return new Response(null, { status: 200 });
      else if (p === '/v1/userinfo')
        value = {
          sub: 'synthetic-mail-account',
          email: 'synthetic@example.test',
          email_verified: true,
        };
      else if (p === '/drive/v3/about')
        value = {
          user: { permissionId: 'synthetic-drive-account', displayName: 'Synthetic Drive account' },
        };
      else if (p === '/v1/search')
        value = {
          results: [notionPage(pageId, 'Synthetic notes parent')],
          has_more: false,
          next_cursor: null,
        };
      else if (p === '/v1/pages' && init.method === 'POST') {
        if (++posts > 100) return new Response('{}', { status: 429 });
        const id = `33333333-3333-4333-8333-${String(posts).padStart(12, '0')}`;
        const titleParts = record(record(body.properties).title).title;
        const title = Array.isArray(titleParts)
          ? String(record(record(titleParts[0]).text).content)
          : '';
        const page = {
          ...notionPage(id, title),
          parent: body.parent,
          children: body.children,
        };
        pages.set(id, page);
        value = page;
      } else if (p.startsWith('/v1/pages/'))
        value = p.endsWith(pageId)
          ? notionPage(pageId, 'Synthetic notes parent')
          : (pages.get(p.split('/').at(-1)!) ?? null);
      else if (/^\/v1\/blocks\/[^/]+\/children$/.test(p)) {
        const page = pages.get(p.split('/')[3]!);
        value = page ? { results: page.children, has_more: false } : null;
      } else if (p === '/api/conversations.list')
        value = { ok: true, channels: [channel], response_metadata: { next_cursor: '' } };
      else if (p === '/api/conversations.info')
        value =
          u.searchParams.get('channel') === 'C01'
            ? { ok: true, channel }
            : { ok: false, error: 'channel_not_found' };
      else if (p === '/api/chat.postMessage') {
        if (++posts > 100) return new Response('{}', { status: 429 });
        value = {
          ok: true,
          channel: body.channel,
          ts: `1234567890.${String(posts).padStart(6, '0')}`,
          message: { text: body.text, bot_id: 'B01' },
        };
      } else if (p === '/oauth/token/accessible-resources') value = [site];
      else if (p.endsWith('/project/search'))
        value = { values: [{ id: '100', key: 'SYN', name: 'Synthetic project' }], isLast: true };
      else if (p.endsWith('/project/100'))
        value = { id: '100', key: 'SYN', name: 'Synthetic project' };
      else if (p.endsWith('/mypermissions'))
        value = {
          permissions: {
            BROWSE_PROJECTS: { havePermission: true },
            CREATE_ISSUES: { havePermission: true },
          },
        };
      else if (p.endsWith('/issue/createmeta/100/issuetypes'))
        value = { issueTypes: [{ id: '10', name: 'Task' }], isLast: true };
      else if (p.endsWith('/issue/createmeta/100/issuetypes/10'))
        value = {
          fields: ['project', 'issuetype', 'summary', 'description', 'labels', 'priority'].map(
            (id) => ({
              fieldId: id,
              name: id,
              required: ['project', 'issuetype', 'summary'].includes(id),
              schema: { type: id === 'labels' ? 'array' : 'string' },
              allowedValues: id === 'priority' ? [{ id: '3', name: 'Medium' }] : [],
            }),
          ),
          isLast: true,
        };
      else if (p.endsWith('/issue') && init.method === 'POST') {
        if (++posts > 100) return new Response('{}', { status: 429 });
        const id = String(10000 + posts);
        value = { id, key: `SYN-${posts}`, fields: body.fields };
        issues.set(id, record(value));
      } else if (/\/issue\/\d+$/.test(p)) value = issues.get(p.split('/').at(-1)!) ?? null;
      else if (p === '/gmail/v1/users/me/drafts' && init.method === 'POST') {
        if (++posts > 100) return new Response('{}', { status: 429 });
        const id = `draft-${posts}`;
        value = {
          id,
          message: { raw: record(body.message).raw, labelIds: ['DRAFT'], id: `message-${posts}` },
        };
        drafts.set(id, record(value));
      } else if (/^\/gmail\/v1\/users\/me\/drafts\/[-A-Za-z0-9_]+$/.test(p))
        value = drafts.get(p.split('/').at(-1)!) ?? null;
      else if (p === '/drive/v3/files')
        value = { files: [file('synthetic-file'), file('native-doc')] };
      else if (
        (p === '/drive/v3/files/synthetic-file' && u.searchParams.get('alt') === 'media') ||
        p === '/drive/v3/files/native-doc/export'
      )
        return new Response('Synthetic approved Drive source.\n', {
          headers: { 'Content-Type': 'text/plain' },
        });
      else if (p === '/drive/v3/files/synthetic-file') value = file('synthetic-file');
      else if (p === '/drive/v3/files/native-doc') value = file('native-doc');
      else return fallback.fetch(url, init);
      return value === null || value === undefined
        ? new Response('{}', { status: 404 })
        : Response.json(value);
    },
  };
}
