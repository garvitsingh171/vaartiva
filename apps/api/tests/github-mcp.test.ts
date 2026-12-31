import test from 'node:test';
import assert from 'node:assert/strict';
import { listGitHubIssues } from '../src/modules/integration/github-mcp.js';
import type { ProviderTransport } from '../src/modules/integration/provider-http.js';
const repo = {
  id: 1,
  name: 'team',
  owner: 'demo',
  fullName: 'demo/team',
  defaultBranch: 'main',
  private: true,
};
for (const mode of ['json', 'sse', 'cursor', 'missing', 'foreign', 'failed', 'wrong-id']) {
  test('GitHub MCP read-only discovery and output validation / ' + mode, async () => {
    const methods: string[] = [];
    const transport: ProviderTransport = {
      mode: 'mock',
      async fetch(url, init) {
        assert.equal(url, 'https://api.githubcopilot.com/mcp/');
        assert.equal(init.redirect, 'error');
        const headers = new Headers(init.headers);
        assert.equal(headers.get('x-mcp-readonly'), 'true');
        assert.equal(headers.get('authorization'), 'Bearer synthetic');
        if (methods.length) assert.equal(headers.get('mcp-session-id'), 'local');
        if (init.method === 'DELETE') {
          methods.push('cleanup');
          return new Response(null, { status: 204 });
        }
        const { id, method, params } = JSON.parse(String(init.body));
        methods.push(method);
        const response = (result: unknown) =>
          Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'mcp-session-id': 'local' } });
        if (id === 1)
          return response({ capabilities: { tools: {} }, protocolVersion: params.protocolVersion });
        if (!id) return new Response(null, { status: 202 });
        if (id === 2)
          return response({
            tools: [
              {
                name: mode === 'missing' ? 'issue_write' : 'list_issues',
                inputSchema: { type: 'object' },
              },
            ],
          });
        assert.deepEqual(params, {
          name: 'list_issues',
          arguments: {
            owner: 'demo',
            repo: 'team',
            ...(id === 4 ? { after: 'page-two' } : {}),
            perPage: 30,
            state: 'OPEN',
          },
        });
        const issue = {
          number: mode === 'cursor' && id === 3 ? 1 : 2,
          title: 'Check build',
          url: mode === 'foreign' ? 'https://github.com/other/team/issues/2' : undefined,
        };
        const result = {
          isError: mode === 'failed',
          content: [{ type: 'text', text: JSON.stringify({ issues: [issue] }) }],
        };
        if (mode === 'cursor')
          return response({
            structuredContent: {
              issues: [issue],
              pageInfo: { hasNextPage: id === 3, endCursor: 'page-two' },
            },
          });
        if (mode === 'wrong-id') return Response.json({ id: 0, jsonrpc: '2.0', result });
        if (mode === 'sse')
          return new Response(
            'data: ' + JSON.stringify({ id, jsonrpc: '2.0', result }) + '\r\n\r\n',
            { headers: { 'content-type': 'text/event-stream' } },
          );
        return response(result);
      },
    };
    const result = listGitHubIssues(
      transport,
      'synthetic',
      repo,
      AbortSignal.timeout(3000),
      mode === 'cursor' ? 2 : 1,
    );
    if (['json', 'sse', 'cursor'].includes(mode))
      assert.equal((await result).items[0]?.url, 'https://github.com/demo/team/issues/2');
    else await assert.rejects(result, /Action provider/);
    assert.deepEqual(methods, [
      'initialize',
      'notifications/initialized',
      'tools/list',
      ...(mode === 'missing' ? [] : ['tools/call']),
      ...(mode === 'cursor' ? ['tools/call'] : []),
      'cleanup',
    ]);
  });
}
