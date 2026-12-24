import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret, Resource, ResourcePage } from './productivity-contracts.js';
import { providerJson, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
import type { Json } from '@vaartiva/contracts/connectors';
export function slackText(value: unknown) {
  const text = string(value, 4000);
  if (/<[^>]*>|@(channel|here|everyone)\b|<[@!#]/i.test(text))
    throw new ActionFailure('VALIDATION');
  return text;
}
export class SlackAdapter extends ProductivityOAuth {
  private async call(
    secret: ProductivitySecret,
    method: string,
    signal: AbortSignal,
    body?: object,
  ) {
    const r = record(
      await providerJson(
        this.transport,
        `https://slack.com/api/${method}`,
        {
          method: body ? 'POST' : 'GET',
          headers: {
            Authorization: `Bearer ${secret.accessToken}`,
            'Content-Type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
        },
        method === 'chat.postMessage',
      ),
    );
    if (r.ok !== true)
      throw new ActionFailure(
        [
          'invalid_auth',
          'token_revoked',
          'missing_scope',
          'channel_not_found',
          'not_in_channel',
        ].includes(String(r.error))
          ? 'AUTHORIZATION'
          : r.error === 'ratelimited'
            ? 'RATE_LIMITED'
            : method === 'chat.postMessage'
              ? 'OUTCOME_UNKNOWN'
              : 'PERMANENT',
      );
    return r;
  }
  private channel(value: unknown): Resource {
    const c = record(value);
    if (
      c.is_private !== false ||
      c.is_archived !== false ||
      c.is_member !== true ||
      c.is_im === true ||
      c.is_mpim === true ||
      c.is_ext_shared === true ||
      c.is_org_shared === true ||
      c.is_shared === true
    )
      throw new ActionFailure('AUTHORIZATION');
    return { id: string(c.id), name: string(c.name), type: 'public-member-channel' };
  }
  async discover(
    secret: ProductivitySecret,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ResourcePage> {
    const cursor = input.cursor ? `&cursor=${encodeURIComponent(string(input.cursor, 500))}` : '';
    const r = await this.call(
      secret,
      `conversations.list?types=public_channel&exclude_archived=true&limit=100${cursor}`,
      signal,
    );
    if (!Array.isArray(r.channels) || r.channels.length > 100) throw new ActionFailure('PERMANENT');
    const items: Resource[] = [];
    for (const c of r.channels) {
      try {
        items.push(this.channel(c));
      } catch {
        /*Ineligible channels are not destinations.*/
      }
    }
    return { items, nextPage: String(record(r.response_metadata ?? {}).next_cursor ?? '') || null };
  }
  async target(secret: ProductivitySecret, id: string, signal: AbortSignal) {
    if (!/^C[A-Z0-9]{2,30}$/.test(id)) throw new ActionFailure('VALIDATION');
    const r = await this.call(secret, `conversations.info?channel=${id}`, signal);
    const channel = this.channel(r.channel);
    if (channel.id !== id) throw new ActionFailure('AUTHORIZATION');
    const auth = await this.call(secret, 'auth.test', signal);
    if (auth.team_id !== secret.accountId) throw new ActionFailure('AUTHORIZATION');
    return channel;
  }
  async create(secret: ProductivitySecret, input: Record<string, Json>, signal: AbortSignal) {
    const channel = await this.target(secret, String(input.destinationId), signal),
      text = slackText(input.body);
    const r = await this.call(secret, 'chat.postMessage', signal, {
      channel: channel.id,
      text,
      mrkdwn: false,
      parse: 'none',
      link_names: false,
      unfurl_links: false,
      unfurl_media: false,
    });
    const message = record(r.message);
    if (
      r.channel !== channel.id ||
      message.text !== text ||
      !message.bot_id ||
      !/^\d+\.\d+$/.test(String(r.ts))
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return { resourceId: `${channel.id}:${string(r.ts)}`, url: null };
  }
}
