import { providerJson, record, string } from './provider-http.js';
import type { ProviderRuntime } from './provider-runtime.js';
import type { GitHubSecret } from './github.js';
import type { CalendarSecret } from './calendar.js';
import { ActionFailure } from './execution-policy.js';
export interface SyncCursor {
  syncToken?: string;
  pageToken?: string;
  page?: number;
}
export interface SyncRecord {
  id: string;
  revision: string;
  modifiedAt: Date;
  deleted: boolean;
}
export interface SyncPage {
  records: SyncRecord[];
  cursor: SyncCursor;
  more: boolean;
  full: boolean;
}
export class CursorInvalid extends Error {}
function timestamp(value: unknown) {
  const parsed = new Date(string(value, 50));
  if (!Number.isFinite(parsed.getTime())) throw new ActionFailure('PERMANENT');
  return parsed;
}
/** Only explicitly selected resources; no payload/body persistence and no provider writes. */
export async function syncPage(
  runtime: ProviderRuntime,
  connector: string,
  resource: string,
  secret: object,
  cursor: SyncCursor,
  signal: AbortSignal,
): Promise<SyncPage> {
  if (connector === 'github') {
    const auth = secret as GitHubSecret,
      repo = await runtime.github.target(auth, Number(resource), signal);
    const page = cursor.page ?? 1;
    if (!Number.isInteger(page) || page < 1 || page > 10) throw new ActionFailure('VALIDATION');
    const result = await providerJson(
      runtime.transport,
      `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues?state=all&sort=created&direction=asc&per_page=100&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal,
      },
    );
    if (!Array.isArray(result) || result.length > 100) throw new ActionFailure('PERMANENT');
    return {
      records: result
        .filter((v) => !record(v).pull_request)
        .map((v) => {
          const row = record(v),
            modifiedAt = timestamp(row.updated_at);
          return {
            id: string(String(row.id), 256),
            revision: modifiedAt.toISOString(),
            modifiedAt,
            deleted: row.deleted === true,
          };
        }),
      cursor: result.length === 100 ? { page: page + 1 } : {},
      more: result.length === 100,
      full: true,
    };
  }
  if (connector !== 'google-calendar') throw new ActionFailure('AUTHORIZATION');
  const auth = secret as CalendarSecret;
  await runtime.calendar.target(auth, resource, signal);
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(resource)}/events`,
  );
  url.searchParams.set('maxResults', '100');
  url.searchParams.set('showDeleted', 'true');
  url.searchParams.set('fields', 'items(id,etag,updated,status),nextPageToken,nextSyncToken');
  if (cursor.syncToken) url.searchParams.set('syncToken', string(cursor.syncToken, 8192));
  if (cursor.pageToken) url.searchParams.set('pageToken', string(cursor.pageToken, 8192));
  // A narrow transport wrapper classifies only this documented token-expiration status.
  let expired = false;
  const result = record(
    await providerJson(
      {
        mode: runtime.transport.mode,
        fetch: async (u, init) => {
          const response = await runtime.transport.fetch(u, init);
          if (response.status === 410) {
            expired = true;
            await response.body?.cancel();
            throw new CursorInvalid();
          }
          return response;
        },
      },
      url.toString(),
      { headers: { Authorization: `Bearer ${auth.accessToken}` }, signal },
    ).catch((e: unknown) => {
      // providerJson normalizes transport failures; preserve the flag without provider-controlled messages.
      if (expired) throw new CursorInvalid();
      throw e;
    }),
  );
  if (!Array.isArray(result.items ?? []) || ((result.items ?? []) as unknown[]).length > 100)
    throw new ActionFailure('PERMANENT');
  const more = typeof result.nextPageToken === 'string';
  if (!more && typeof result.nextSyncToken !== 'string') throw new ActionFailure('PERMANENT');
  return {
    records: ((result.items ?? []) as unknown[]).map((v) => {
      const row = record(v),
        deleted = row.status === 'cancelled';
      return {
        id: string(row.id, 256),
        revision: typeof row.etag === 'string' ? string(row.etag) : 'cancelled',
        modifiedAt: row.updated ? timestamp(row.updated) : new Date(0),
        deleted,
      };
    }),
    cursor: more
      ? {
          ...(cursor.syncToken ? { syncToken: cursor.syncToken } : {}),
          pageToken: string(result.nextPageToken, 8192),
        }
      : { syncToken: string(result.nextSyncToken, 8192) },
    more,
    full: !cursor.syncToken,
  };
}
