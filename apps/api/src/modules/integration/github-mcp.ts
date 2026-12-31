import { ActionFailure } from './execution-policy.js';
import { page, positiveId, record, string, type ProviderTransport } from './provider-http.js';
import type { Repository } from './github.js';

const endpoint = 'https://api.githubcopilot.com/mcp/';
const protocol = '2025-06-18';
const invalid = () => new ActionFailure('PERMANENT');

// Streamable HTTP permits a single JSON reply or a stream of server-sent events.
// Stop reading at the matching result. Never dispatch server-initiated requests.
async function reply(response: Response, id: number) {
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const stream = response.headers.get('content-type')?.startsWith('text/event-stream');
  const decoder = new TextDecoder();
  let buffer = '',
    bytes = 0;
  function result(raw: string) {
    const value = record(JSON.parse(raw));
    if (value.jsonrpc !== '2.0' || value.id !== id || value.error || value.method) throw invalid();
    return record(value.result);
  }
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 512 * 1024) throw invalid();
      buffer += decoder.decode(chunk.value, { stream: true });
      if (!stream) continue;
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop()!;
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        const message = record(JSON.parse(data));
        if (message.id === undefined && typeof message.method === 'string') continue;
        return result(data);
      }
    }
    if (stream) throw invalid();
    return result(buffer + decoder.decode());
  } catch {
    throw invalid();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

// The caller resolves the repository from the user's current installation first.
// This client is deliberately read-only, even when the underlying App can write.
export async function listGitHubIssues(
  transport: ProviderTransport,
  token: string,
  repo: Repository,
  signal: AbortSignal,
  pageNumber: number,
) {
  const requestedPage = page(pageNumber);
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    'X-MCP-Readonly': 'true',
    'X-MCP-Tools': 'list_issues',
  };
  async function send(method: string, params: Record<string, unknown>, id?: number) {
    const response = await transport.fetch(endpoint, {
      method: 'POST',
      headers: { ...headers },
      signal,
      redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ActionFailure(
        response.status === 429
          ? 'RATE_LIMITED'
          : [401, 403].includes(response.status)
            ? 'AUTHORIZATION'
            : 'TRANSIENT',
      );
    }
    if (id === 1) {
      const session = response.headers.get('mcp-session-id');
      if (session) {
        if (!/^[!-~]{1,256}$/.test(session)) throw invalid();
        headers['Mcp-Session-Id'] = session;
      }
    }
    if (id === undefined) {
      await response.body?.cancel();
      if (response.status !== 202) throw invalid();
      return {};
    }
    return reply(response, id);
  }
  try {
    const init = await send(
      'initialize',
      {
        protocolVersion: protocol,
        capabilities: {},
        clientInfo: { name: 'vaartiva', version: '1.0.0' },
      },
      1,
    );
    if (init.protocolVersion !== protocol || !record(init.capabilities).tools) throw invalid();
    headers['MCP-Protocol-Version'] = protocol;
    await send('notifications/initialized', {});
    const { tools } = await send('tools/list', {}, 2);
    if (
      !Array.isArray(tools) ||
      !tools.some((t) => t?.name === 'list_issues' && t.inputSchema?.type === 'object')
    )
      throw invalid();
    // The public connector accepts page numbers. GitHub's MCP tool uses cursors.
    // Follow only this session's cursors within the caller's original deadline.
    let after: string | undefined;
    for (let current = 1; current <= requestedPage; current++) {
      const result = await send(
        'tools/call',
        {
          name: 'list_issues',
          arguments: {
            owner: repo.owner,
            repo: repo.name,
            ...(after ? { after } : {}),
            perPage: 30,
            state: 'OPEN',
          },
        },
        current + 2,
      );
      if (result.isError) throw invalid();
      const first = Array.isArray(result.content) ? result.content[0] : null;
      const data =
        result.structuredContent ??
        (first?.type === 'text' ? JSON.parse(string(first.text, 512 * 1024)) : null);
      const issues = Array.isArray(data) ? data : record(data).issues;
      if (!Array.isArray(issues) || issues.length > 30) throw invalid();
      const items = issues.map((item) => {
        const issue = record(item);
        const number = positiveId(issue.number);
        const url = `https://github.com/${repo.owner}/${repo.name}/issues/${number}`;
        if ((issue.url ?? issue.html_url ?? url) !== url || issue.pull_request) throw invalid();
        return { number, title: string(issue.title, 256), url };
      });
      const info = Array.isArray(data) ? undefined : record(data).pageInfo;
      const more = info !== undefined && record(info).hasNextPage === true;
      if (current === requestedPage)
        return { items, nextPage: more && current < 10 ? String(current + 1) : null };
      if (!more) return { items: [], nextPage: null };
      after = string(record(info).endCursor, 1024);
    }
    throw invalid();
  } catch (error) {
    if (error instanceof ActionFailure) throw error;
    throw invalid();
  } finally {
    if (headers['Mcp-Session-Id'] && !signal.aborted)
      await transport
        .fetch(endpoint, { method: 'DELETE', headers, signal, redirect: 'error' })
        .then((r) => r.body?.cancel())
        .catch(() => undefined);
  }
}
