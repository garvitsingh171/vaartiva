import { listGitHubIssues } from './github-mcp.js';
import { readFile, stat } from 'node:fs/promises';
import { SignJWT } from 'jose';
import { createPrivateKey } from 'node:crypto';
import { ActionFailure } from './execution-policy.js';
import {
  providerJson,
  providerVoid,
  record,
  string,
  positiveId,
  type ProviderTransport,
} from './provider-http.js';
export interface GitHubSecret {
  accessToken: string;
  refreshToken?: string;
  userAccessToken: string;
  userExpiresAt?: string;
  installationId: number;
  repositoryIds: number[];
  botId: number;
  appId: number;
  expiresAt: string;
  scopes: string[];
}
export interface Repository {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string;
}
export interface GitHubConfiguration {
  clientId: string;
  clientSecret: string;
  appId: number;
  privateKeyFile: string;
  redirectUri: string;
}
const version = '2026-03-10';
const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': version,
  'Content-Type': 'application/json',
});
function repository(value: unknown): Repository {
  const r = record(value),
    owner = record(r.owner);
  const ownerName = string(owner.login, 100),
    repoName = string(r.name, 100);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(ownerName) ||
    !/^[-A-Za-z0-9_.]+$/.test(repoName) ||
    ['.', '..'].includes(repoName) ||
    r.full_name !== `${ownerName}/${repoName}`
  )
    throw new ActionFailure('PERMANENT');
  return {
    id: positiveId(r.id),
    owner: string(owner.login, 100),
    name: string(r.name, 100),
    fullName: string(r.full_name, 201),
    private: r.private === true,
    defaultBranch: string(r.default_branch, 100),
  };
}
export class GitHubAdapter {
  constructor(
    readonly transport: ProviderTransport,
    private readonly config: GitHubConfiguration,
  ) {}
  async appToken() {
    const mode = (await stat(this.config.privateKeyFile)).mode;
    if (mode & 0o077) throw new ActionFailure('AUTHORIZATION');
    const key = createPrivateKey(await readFile(this.config.privateKeyFile, 'utf8'));
    if (key.asymmetricKeyType !== 'rsa') throw new ActionFailure('AUTHORIZATION');
    return new SignJWT({})
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(String(this.config.appId))
      .setIssuedAt(Math.floor(Date.now() / 1000) - 60)
      .setExpirationTime(Math.floor(Date.now() / 1000) + 540)
      .sign(key);
  }
  authorizationUrl(state: string, challenge: string) {
    if (
      !this.config.clientId ||
      !this.config.clientSecret ||
      !Number.isSafeInteger(this.config.appId) ||
      this.config.appId < 1
    )
      throw new ActionFailure('AUTHORIZATION');
    const url = new URL('https://github.com/login/oauth/authorize');
    for (const [k, v] of Object.entries({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }))
      url.searchParams.set(k, v);
    return url.toString();
  }
  async exchange(code: string, verifier: string, signal: AbortSignal) {
    const response = record(
      await providerJson(this.transport, 'https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          code,
          code_verifier: verifier,
          redirect_uri: this.config.redirectUri,
        }),
        signal,
      }),
    );
    if (response.error) throw new ActionFailure('AUTHORIZATION');
    return {
      userExpiresAt:
        response.expires_in === undefined ? undefined : this.userExpiry(response.expires_in),
      userAccessToken: string(response.access_token, 8192),
      refreshToken: typeof response.refresh_token === 'string' ? response.refresh_token : undefined,
    };
  }
  private userExpiry(seconds: unknown) {
    if (!Number.isSafeInteger(seconds) || Number(seconds) < 1 || Number(seconds) > 86400)
      throw new ActionFailure('AUTHORIZATION');
    return new Date(Date.now() + Number(seconds) * 1000).toISOString();
  }
  async refreshUser(secret: GitHubSecret, signal: AbortSignal) {
    if (!secret.userExpiresAt || Date.parse(secret.userExpiresAt) > Date.now() + 60000)
      return {
        userAccessToken: secret.userAccessToken,
        userExpiresAt: secret.userExpiresAt,
        refreshToken: secret.refreshToken,
      };
    if (!secret.refreshToken) throw new ActionFailure('AUTHORIZATION');
    const response = record(
      await providerJson(this.transport, 'https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          grant_type: 'refresh_token',
          refresh_token: secret.refreshToken,
        }),
      }),
    );
    if (response.error) throw new ActionFailure('AUTHORIZATION');
    return {
      userAccessToken: string(response.access_token, 8192),
      refreshToken: string(response.refresh_token, 8192),
      userExpiresAt: this.userExpiry(response.expires_in),
    };
  }
  async refresh(secret: GitHubSecret, signal: AbortSignal): Promise<GitHubSecret> {
    const user = await this.refreshUser(secret, signal);
    return {
      ...(await this.verifyInstallation(
        user.userAccessToken,
        secret.installationId,
        secret.repositoryIds,
        signal,
      )),
      ...user,
    };
  }
  async revoke(secret: GitHubSecret, signal: AbortSignal) {
    await providerVoid(this.transport, 'https://api.github.com/installation/token', {
      method: 'DELETE',
      headers: headers(secret.accessToken),
      signal,
    });
    await providerVoid(
      this.transport,
      `https://api.github.com/applications/${encodeURIComponent(this.config.clientId)}/grant`,
      {
        method: 'DELETE',
        headers: {
          ...headers(''),
          Authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`,
        },
        body: JSON.stringify({ access_token: secret.userAccessToken }),
        signal,
      },
    );
  }
  async installations(userAccessToken: string, signal: AbortSignal) {
    const r = record(
      await providerJson(this.transport, 'https://api.github.com/user/installations?per_page=100', {
        headers: headers(userAccessToken),
        signal,
      }),
    );
    if (!Array.isArray(r.installations) || Number(r.total_count) > 100)
      throw new ActionFailure('VALIDATION');
    return r.installations
      .map((v) => {
        const i = record(v),
          account = record(i.account);
        return {
          id: positiveId(i.id),
          account: string(account.login, 100),
          appId: positiveId(i.app_id),
          suspended: i.suspended_at !== null && i.suspended_at !== undefined,
        };
      })
      .filter((i) => i.appId === this.config.appId && !i.suspended);
  }
  async userRepositories(token: string, installationId: number, signal: AbortSignal, page = 1) {
    const r = record(
      await providerJson(
        this.transport,
        `https://api.github.com/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
        { headers: headers(token), signal },
      ),
    );
    if (!Array.isArray(r.repositories) || r.repositories.length > 100)
      throw new ActionFailure('PERMANENT');
    return {
      items: r.repositories.map(repository),
      nextPage: Number(r.total_count) > page * 100 && page < 10 ? String(page + 1) : null,
    };
  }
  async verifyInstallation(
    userAccessToken: string,
    installationId: number,
    repositoryIds: number[],
    signal: AbortSignal,
  ): Promise<GitHubSecret> {
    const allowed = await this.installations(userAccessToken, signal);
    if (
      !allowed.some((i) => i.id === installationId) ||
      !repositoryIds.length ||
      repositoryIds.length > 100 ||
      new Set(repositoryIds).size !== repositoryIds.length
    )
      throw new ActionFailure('AUTHORIZATION');
    const repos: Repository[] = [];
    for (let p = 1; p <= 10; p++) {
      const r = await this.userRepositories(userAccessToken, installationId, signal, p);
      repos.push(...r.items);
      if (!r.nextPage) break;
    }
    if (!repositoryIds.every((id) => repos.some((r) => r.id === id)))
      throw new ActionFailure('AUTHORIZATION');
    const appJwt = await this.appToken();
    const installation = record(
      await providerJson(
        this.transport,
        `https://api.github.com/app/installations/${installationId}`,
        { headers: headers(appJwt), signal },
      ),
    );
    if (installation.suspended_at || positiveId(installation.app_id) !== this.config.appId)
      throw new ActionFailure('AUTHORIZATION');
    const app = record(
      await providerJson(this.transport, 'https://api.github.com/app', {
        headers: headers(appJwt),
        signal,
      }),
    );
    const bot = record(
      await providerJson(
        this.transport,
        `https://api.github.com/users/${encodeURIComponent(string(app.slug, 100) + '[bot]')}`,
        { headers: headers(userAccessToken), signal },
      ),
    );
    if (bot.type !== 'Bot' || bot.login !== `${string(app.slug, 100)}[bot]`)
      throw new ActionFailure('AUTHORIZATION');
    const credential = record(
      await providerJson(
        this.transport,
        `https://api.github.com/app/installations/${installationId}/access_tokens`,
        {
          method: 'POST',
          headers: headers(appJwt),
          signal,
          body: JSON.stringify({
            repository_ids: repositoryIds,
            permissions: { metadata: 'read', issues: 'write' },
          }),
        },
      ),
    );
    const permissions = record(credential.permissions);
    if (
      permissions.issues !== 'write' ||
      permissions.metadata !== 'read' ||
      !Number.isFinite(Date.parse(String(credential.expires_at)))
    )
      throw new ActionFailure('AUTHORIZATION');
    return {
      accessToken: string(credential.token, 8192),
      userAccessToken,
      installationId,
      repositoryIds,
      botId: positiveId(bot.id),
      appId: this.config.appId,
      expiresAt: string(credential.expires_at),
      scopes: ['metadata:read', 'issues:read', 'issues:write'],
    };
  }
  async repositories(secret: GitHubSecret, signal: AbortSignal, page = 1) {
    const installations = await this.installations(secret.userAccessToken, signal);
    if (!installations.some((i) => i.id === secret.installationId))
      throw new ActionFailure('AUTHORIZATION');
    const r = await this.userRepositories(
      secret.userAccessToken,
      secret.installationId,
      signal,
      page,
    );
    return { ...r, items: r.items.filter((repo) => secret.repositoryIds.includes(repo.id)) };
  }
  async target(secret: GitHubSecret, id: number, signal: AbortSignal) {
    if (!secret.repositoryIds.includes(id)) throw new ActionFailure('AUTHORIZATION');
    for (let page = 1; page <= 10; page++) {
      const r = await this.repositories(secret, signal, page);
      const found = r.items.find((r) => r.id === id);
      if (found) return found;
      if (!r.nextPage) break;
    }
    throw new ActionFailure('AUTHORIZATION');
  }
  async discoverIssues(secret: GitHubSecret, repositoryId: number, signal: AbortSignal, page = 1) {
    if (this.transport.mode !== 'live' || process.env.GITHUB_MCP_ENABLED !== 'true')
      return this.issues(secret, repositoryId, signal, page);
    const repo = await this.target(secret, repositoryId, signal);
    return listGitHubIssues(this.transport, secret.userAccessToken, repo, signal, page);
  }
  async issues(secret: GitHubSecret, repositoryId: number, signal: AbortSignal, page = 1) {
    const repo = await this.target(secret, repositoryId, signal);
    const r = await providerJson(
      this.transport,
      `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues?state=all&per_page=100&page=${page}`,
      { headers: headers(secret.accessToken), signal },
    );
    if (!Array.isArray(r) || r.length > 100) throw new ActionFailure('PERMANENT');
    return {
      items: r.filter((v) => !record(v).pull_request).map((v) => this.issue(record(v), repo)),
      nextPage: r.length === 100 && page < 10 ? String(page + 1) : null,
    };
  }
  private issue(r: Record<string, unknown>, repo: Repository) {
    const number = positiveId(r.number),
      url = string(r.html_url, 500),
      expected = `https://github.com/${repo.owner}/${repo.name}/issues/${number}`;
    if (url !== expected) throw new ActionFailure('PERMANENT');
    return {
      id: positiveId(r.id),
      number,
      title: string(r.title, 256),
      body: typeof r.body === 'string' ? r.body.slice(0, 8000) : '',
      url,
      authorId: positiveId(record(r.user).id),
    };
  }
  async createIssue(
    secret: GitHubSecret,
    input: { repositoryId: number; owner: string; repository: string; title: string; body: string },
    signal: AbortSignal,
  ) {
    const repo = await this.target(secret, input.repositoryId, signal);
    if (repo.owner !== input.owner || repo.name !== input.repository)
      throw new ActionFailure('AUTHORIZATION');
    const r = record(
      await providerJson(
        this.transport,
        `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/issues`,
        {
          method: 'POST',
          headers: headers(secret.accessToken),
          body: JSON.stringify({ title: input.title, body: input.body }),
          signal,
        },
        true,
      ),
    );
    const issue = this.issue(r, repo);
    if (issue.title !== input.title || issue.body !== input.body || issue.authorId !== secret.botId)
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return issue;
  }
  async reconcileIssue(
    secret: GitHubSecret,
    input: { repositoryId: number; title: string; body: string; operationId: string },
    signal: AbortSignal,
  ) {
    const found = [];
    for (let p = 1; p <= 10; p++) {
      const result = await this.issues(secret, input.repositoryId, signal, p);
      found.push(
        ...result.items.filter(
          (i) =>
            i.authorId === secret.botId &&
            i.title === input.title &&
            i.body === input.body &&
            i.body.includes(`Vaartiva operation: ${input.operationId}`),
        ),
      );
      if (!result.nextPage) break;
    }
    return found.length === 1 ? found[0]! : null;
  }
}
