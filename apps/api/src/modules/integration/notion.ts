import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret, Resource, ResourcePage } from './productivity-contracts.js';
import { providerJson, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
import type { Json } from '@vaartiva/contracts/connectors';
export function notionBlocks(text: string) {
  if (!text || text.length > 12000) throw new ActionFailure('VALIDATION');
  const lines = text.split('\n');
  if (lines.length > 90) throw new ActionFailure('VALIDATION');
  return lines.map((line) => {
    let type = 'paragraph',
      content = line;
    if (/^#{1,3} /.test(line)) {
      const heading = line.indexOf(' ');
      type = `heading_${heading}`;
      content = line.slice(heading + 1);
    } else if (/^[-*] /.test(line)) {
      type = 'bulleted_list_item';
      content = line.slice(2);
    } else if (/^\d+\. /.test(line)) {
      type = 'numbered_list_item';
      content = line.replace(/^\d+\. /, '');
    }
    if (content.length > 2000 || /[\u0000-\u0008]/.test(content))
      throw new ActionFailure('VALIDATION');
    return {
      object: 'block',
      type,
      [type]: { rich_text: content ? [{ type: 'text', text: { content } }] : [] },
    };
  });
}
export class NotionAdapter extends ProductivityOAuth {
  private headers(secret: ProductivitySecret) {
    return {
      Authorization: `Bearer ${secret.accessToken}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2026-12-01',
    };
  }
  private page(value: unknown): Resource {
    const p = record(value);
    if (p.object !== 'page' || p.archived === true || p.in_trash === true)
      throw new ActionFailure('AUTHORIZATION');
    const title = record(record(p.properties).title ?? record(p.properties).Name).title;
    return {
      id: string(p.id),
      name: Array.isArray(title)
        ? title.map((v) => String(record(record(v).text).content ?? '')).join('')
        : 'Untitled page',
      url: this.url(p.url),
      workspaceReference: 'selected-connection',
    };
  }
  private url(value: unknown) {
    const url = new URL(string(value, 500));
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !(
        url.hostname === 'notion.so' ||
        url.hostname.endsWith('.notion.so') ||
        url.hostname === 'notion.site' ||
        url.hostname.endsWith('.notion.site')
      )
    )
      throw new ActionFailure('PERMANENT');
    return url.toString();
  }
  async discover(
    secret: ProductivitySecret,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ResourcePage> {
    const r = record(
      await providerJson(this.transport, 'https://api.notion.com/v1/search', {
        method: 'POST',
        headers: this.headers(secret),
        body: JSON.stringify({
          filter: { value: 'page', property: 'object' },
          page_size: 100,
          ...(input.cursor ? { start_cursor: string(input.cursor, 500) } : {}),
        }),
        signal,
      }),
    );
    if (!Array.isArray(r.results) || r.results.length > 100) throw new ActionFailure('PERMANENT');
    return {
      items: r.results
        .filter((v) => !record(v).archived && !record(v).in_trash)
        .map((v) => this.page(v)),
      nextPage: r.has_more === true ? string(r.next_cursor, 500) : null,
    };
  }
  async target(secret: ProductivitySecret, id: string, signal: AbortSignal) {
    if (!/^[a-f0-9-]{32,36}$/i.test(id)) throw new ActionFailure('VALIDATION');
    const resource = this.page(
      await providerJson(this.transport, `https://api.notion.com/v1/pages/${id}`, {
        headers: this.headers(secret),
        signal,
      }),
    );
    if (resource.id.replaceAll('-', '') !== id.replaceAll('-', ''))
      throw new ActionFailure('AUTHORIZATION');
    return resource;
  }
  async create(secret: ProductivitySecret, input: Record<string, Json>, signal: AbortSignal) {
    await this.target(secret, String(input.destinationId), signal);
    const title = string(input.title, 200),
      text = string(input.body, 12000);
    const r = record(
      await providerJson(
        this.transport,
        'https://api.notion.com/v1/pages',
        {
          method: 'POST',
          headers: this.headers(secret),
          body: JSON.stringify({
            parent: { page_id: input.destinationId },
            properties: {
              title: { type: 'title', title: [{ type: 'text', text: { content: title } }] },
            },
            children: notionBlocks(text),
          }),
          signal,
        },
        true,
      ),
    );
    const page = this.page(r);
    if (record(r.parent).page_id !== input.destinationId || page.name !== title)
      throw new ActionFailure('OUTCOME_UNKNOWN');
    const blocks = record(
      await providerJson(
        this.transport,
        `https://api.notion.com/v1/blocks/${page.id}/children?page_size=100`,
        { headers: this.headers(secret), signal },
      ),
    );
    if (
      blocks.has_more === true ||
      !Array.isArray(blocks.results) ||
      blocks.results.length !== notionBlocks(text).length
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    const actual = blocks.results.map((v) => {
      const b = record(v),
        part = record(b[String(b.type)]);
      return {
        object: 'block',
        type: b.type,
        [String(b.type)]: {
          rich_text: Array.isArray(part.rich_text)
            ? part.rich_text.map((t) => ({
                type: 'text',
                text: { content: record(record(t).text).content },
              }))
            : [],
        },
      };
    });
    if (JSON.stringify(actual) !== JSON.stringify(notionBlocks(text)))
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return { resourceId: page.id, url: String(page.url) };
  }
}
