import type {
  OAuthConfiguration,
  ProductivityId,
  ProductivitySecret,
} from './productivity-contracts.js';
import {
  providerJson,
  providerVoid,
  record,
  string,
  type ProviderTransport,
} from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
export const providerScopes = {
  notion: ['read_content', 'insert_content'],
  slack: ['channels:read', 'chat:write'],
  jira: ['read:jira-work', 'write:jira-work', 'offline_access'],
  'google-drive': ['https://www.googleapis.com/auth/drive.file'],
  gmail: ['https://www.googleapis.com/auth/gmail.compose', 'openid', 'email'],
  'google-meet': ['https://www.googleapis.com/auth/meetings.space.readonly', 'openid', 'email'],
} as const;
export class ProductivityOAuth {
  constructor(
    readonly id: ProductivityId | 'google-meet',
    readonly transport: ProviderTransport,
    readonly config: OAuthConfiguration,
  ) {}
  get scopes(): readonly string[] {
    return providerScopes[this.id];
  }
  authorizationUrl(state: string, challenge: string) {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ActionFailure('AUTHORIZATION');
    const origins = {
      notion: 'https://api.notion.com/v1/oauth/authorize',
      slack: 'https://slack.com/oauth/v2/authorize',
      jira: 'https://auth.atlassian.com/authorize',
      'google-drive': 'https://accounts.google.com/o/oauth2/v2/auth',
      gmail: 'https://accounts.google.com/o/oauth2/v2/auth',
      'google-meet': 'https://accounts.google.com/o/oauth2/v2/auth',
    };
    const url = new URL(origins[this.id]);
    const params: Record<string, string> = {
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      state,
      response_type: 'code',
    };
    if (this.id === 'notion') params.owner = 'user';
    else {
      params.scope = this.scopes.join(this.id === 'slack' ? ',' : ' ');
    }
    if (this.id === 'jira') {
      params.audience = 'api.atlassian.com';
      params.prompt = 'consent';
    }
    if (['google-drive', 'gmail', 'google-meet'].includes(this.id)) {
      params.access_type = 'offline';
      params.prompt = 'consent';
      params.code_challenge = challenge;
      params.code_challenge_method = 'S256';
    }
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    return url.toString();
  }
  async token(
    params: Record<string, string>,
    signal: AbortSignal,
    previous?: ProductivitySecret,
  ): Promise<ProductivitySecret> {
    const google = ['gmail', 'google-drive', 'google-meet'].includes(this.id);
    const endpoint = google
      ? 'https://oauth2.googleapis.com/token'
      : this.id === 'notion'
        ? 'https://api.notion.com/v1/oauth/token'
        : this.id === 'slack'
          ? 'https://slack.com/api/oauth.v2.access'
          : 'https://auth.atlassian.com/oauth/token';
    const basic = ['notion', 'slack'].includes(this.id),
      body = {
        ...params,
        ...(!basic
          ? { client_id: this.config.clientId, client_secret: this.config.clientSecret }
          : {}),
        ...(this.id === 'jira' ? { audience: 'api.atlassian.com' } : {}),
      };
    const json = ['notion', 'jira'].includes(this.id);
    const response = record(
      await providerJson(this.transport, endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded',
          ...(basic
            ? {
                Authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`,
              }
            : {}),
        },
        body: json ? JSON.stringify(body) : new URLSearchParams(body),
        signal,
      }),
    );
    if (response.error || response.ok === false) throw new ActionFailure('AUTHORIZATION');
    const scopes =
      typeof response.scope === 'string'
        ? response.scope.split(/[ ,]+/)
        : (previous?.scopes ?? (this.id === 'notion' ? [...this.scopes] : []));
    // Google may canonicalize email to its equivalent userinfo scope.
    const normalized = scopes.map((s) =>
      s === 'https://www.googleapis.com/auth/userinfo.email' ? 'email' : s,
    );
    if (
      !this.scopes.every((s) => normalized.includes(s)) ||
      normalized.some((s) => !this.scopes.includes(s))
    )
      throw new ActionFailure('AUTHORIZATION');
    const seconds = response.expires_in === undefined ? null : Number(response.expires_in);
    if (seconds !== null && (!Number.isInteger(seconds) || seconds < 60 || seconds > 86400))
      throw new ActionFailure('AUTHORIZATION');
    const secret: ProductivitySecret = {
      accessToken: string(response.access_token, 8192),
      refreshToken:
        typeof response.refresh_token === 'string'
          ? string(response.refresh_token, 8192)
          : previous?.refreshToken,
      scopes: normalized,
      expiresAt:
        seconds === null
          ? '9999-01-01T00:00:00Z'
          : new Date(Date.now() + seconds * 1000).toISOString(),
      accountId: previous?.accountId ?? '',
      accountName: previous?.accountName ?? '',
    };
    if (previous) return secret;
    if (this.id === 'notion') {
      secret.accountId = string(response.workspace_id);
      secret.accountName = string(response.workspace_name, 200);
    } else if (this.id === 'slack') {
      const auth = record(
        await providerJson(this.transport, 'https://slack.com/api/auth.test', {
          headers: { Authorization: `Bearer ${secret.accessToken}` },
          signal,
        }),
      );
      if (auth.ok !== true || auth.team_id !== record(response.team).id || !auth.bot_id)
        throw new ActionFailure('AUTHORIZATION');
      secret.accountId = string(auth.team_id);
      secret.accountName = string(record(response.team).name, 200);
    } else if (this.id === 'jira') {
      const sites = await providerJson(
        this.transport,
        'https://api.atlassian.com/oauth/token/accessible-resources',
        { headers: { Authorization: `Bearer ${secret.accessToken}` }, signal },
      );
      if (!Array.isArray(sites) || !sites.length || sites.length > 100)
        throw new ActionFailure('AUTHORIZATION');
      secret.accountId = 'atlassian-authorized-sites';
      secret.accountName = 'Jira Cloud account';
    } else if (this.id === 'gmail' || this.id === 'google-meet') {
      const account = record(
        await providerJson(this.transport, 'https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${secret.accessToken}` },
          signal,
        }),
      );
      if (account.email_verified !== true) throw new ActionFailure('AUTHORIZATION');
      secret.accountId = string(account.sub);
      secret.accountName = string(account.email, 254);
    } else {
      const account = record(
        await providerJson(
          this.transport,
          'https://www.googleapis.com/drive/v3/about?fields=user(permissionId,displayName)',
          { headers: { Authorization: `Bearer ${secret.accessToken}` }, signal },
        ),
      );
      const user = record(account.user);
      secret.accountId = string(user.permissionId);
      secret.accountName = string(user.displayName, 200);
    }
    return secret;
  }
  exchange(code: string, verifier: string, signal: AbortSignal) {
    return this.token(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.config.redirectUri,
        ...(['gmail', 'google-drive', 'google-meet'].includes(this.id)
          ? { code_verifier: verifier }
          : {}),
      },
      signal,
    );
  }
  refresh(secret: ProductivitySecret, signal: AbortSignal) {
    if (!secret.refreshToken) throw new ActionFailure('AUTHORIZATION');
    return this.token(
      { grant_type: 'refresh_token', refresh_token: secret.refreshToken },
      signal,
      secret,
    );
  }
  async revoke(secret: ProductivitySecret, signal: AbortSignal) {
    if (this.id === 'jira') throw new ActionFailure('PERMANENT'); // No documented grant-revocation endpoint; local revoke still commits.
    if (this.id === 'notion')
      return providerVoid(this.transport, 'https://api.notion.com/v1/oauth/revoke', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ token: secret.accessToken }),
        signal,
      });
    if (this.id === 'slack') {
      const value = record(
        await providerJson(
          this.transport,
          'https://slack.com/api/auth.revoke',
          { method: 'POST', headers: { Authorization: `Bearer ${secret.accessToken}` }, signal },
          true,
        ),
      );
      if (value.ok !== true || value.revoked !== true) throw new ActionFailure('PERMANENT');
      return;
    }
    return providerVoid(this.transport, 'https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: secret.refreshToken ?? secret.accessToken }),
      signal,
    });
  }
}
