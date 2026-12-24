import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret, Resource, ResourcePage } from './productivity-contracts.js';
import { providerJson, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
import type { Json } from '@vaartiva/contracts/connectors';
const numberId = (v: unknown) => {
  const id = string(v, 30);
  if (!/^\d+$/.test(id)) throw new ActionFailure('VALIDATION');
  return id;
};
export const jiraDocument = (text: string) => ({
  type: 'doc',
  version: 1,
  content: text
    .split('\n')
    .map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })),
});
export class JiraAdapter extends ProductivityOAuth {
  private headers(secret: ProductivitySecret) {
    return {
      Authorization: `Bearer ${secret.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }
  async sites(secret: ProductivitySecret, signal: AbortSignal): Promise<Resource[]> {
    const r = await providerJson(
      this.transport,
      'https://api.atlassian.com/oauth/token/accessible-resources',
      { headers: this.headers(secret), signal },
    );
    if (!Array.isArray(r) || r.length > 100) throw new ActionFailure('PERMANENT');
    return r.map((v) => {
      const site = record(v),
        url = new URL(string(site.url));
      if (
        url.protocol !== 'https:' ||
        !url.hostname.endsWith('.atlassian.net') ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash ||
        !Array.isArray(site.scopes) ||
        !['read:jira-work', 'write:jira-work'].every((s) =>
          (site.scopes as unknown[]).includes(s),
        ) ||
        !/^[a-f0-9-]{36}$/i.test(String(site.id))
      )
        throw new ActionFailure('AUTHORIZATION');
      return { id: string(site.id), name: string(site.name, 200), url: url.origin };
    });
  }
  private api(site: string, path: string) {
    if (!/^[a-f0-9-]{36}$/i.test(site)) throw new ActionFailure('VALIDATION');
    return `https://api.atlassian.com/ex/jira/${site}/rest/api/3/${path}`;
  }
  async discover(
    secret: ProductivitySecret,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ResourcePage> {
    const sites = await this.sites(secret, signal);
    if (!input.siteId) return { items: sites, nextPage: null };
    const site = sites.find((s) => s.id === input.siteId);
    if (!site) throw new ActionFailure('AUTHORIZATION');
    if (input.issueId) {
      if (!input.projectId) throw new ActionFailure('VALIDATION');
      const project = await this.target(secret, `${site.id}:${numberId(input.projectId)}`, signal);
      const issue = record(
        await providerJson(
          this.transport,
          this.api(
            site.id,
            `issue/${numberId(input.issueId)}?fields=summary,description,project,issuetype`,
          ),
          { headers: this.headers(secret), signal },
        ),
      );
      const fields = record(issue.fields);
      if (record(fields.project).id !== input.projectId) throw new ActionFailure('AUTHORIZATION');
      const key = string(issue.key);
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new ActionFailure('PERMANENT');
      return {
        items: [
          {
            id: string(issue.id),
            name: string(fields.summary, 200),
            description: fields.description as Json,
            url: `${String(project.siteUrl)}/browse/${key}`,
          },
        ],
        nextPage: null,
      };
    }
    const start = input.cursor ? Number(input.cursor) : 0;
    if (!Number.isInteger(start) || start < 0 || start > 900) throw new ActionFailure('VALIDATION');
    const path = !input.projectId
      ? `project/search?maxResults=100&startAt=${start}&action=create`
      : !input.issueTypeId
        ? `issue/createmeta/${numberId(input.projectId)}/issuetypes?maxResults=100&startAt=${start}`
        : `issue/createmeta/${numberId(input.projectId)}/issuetypes/${numberId(input.issueTypeId)}?maxResults=100&startAt=${start}`;
    const r = record(
      await providerJson(this.transport, this.api(site.id, path), {
        headers: this.headers(secret),
        signal,
      }),
    );
    const values = r.values ?? r.issueTypes ?? r.fields;
    if (!Array.isArray(values) || values.length > 100) throw new ActionFailure('PERMANENT');
    return {
      items: values.map((v) => {
        const item = record(v);
        return {
          id: string(item.id ?? item.fieldId),
          name: string(item.name, 200),
          ...(input.issueTypeId
            ? {
                required: item.required === true,
                schema: record(item.schema ?? {}) as Record<string, Json>,
                allowedValues: (Array.isArray(item.allowedValues)
                  ? item.allowedValues.slice(0, 100)
                  : []) as Json[],
              }
            : {}),
          ...(!input.projectId ? { siteId: site.id, projectKey: string(item.key) } : {}),
        };
      }),
      nextPage: r.isLast === false && start < 900 ? String(start + 100) : null,
    };
  }
  async target(secret: ProductivitySecret, id: string, signal: AbortSignal) {
    const [siteId, projectId] = id.split(':');
    const site = (await this.sites(secret, signal)).find((s) => s.id === siteId);
    if (!site || !projectId) throw new ActionFailure('AUTHORIZATION');
    const project = record(
      await providerJson(this.transport, this.api(site.id, `project/${numberId(projectId)}`), {
        headers: this.headers(secret),
        signal,
      }),
    );
    const permission = record(
      await providerJson(
        this.transport,
        this.api(
          site.id,
          `mypermissions?projectId=${projectId}&permissions=BROWSE_PROJECTS,CREATE_ISSUES`,
        ),
        { headers: this.headers(secret), signal },
      ),
    );
    const rights = record(permission.permissions);
    if (
      record(rights.BROWSE_PROJECTS).havePermission !== true ||
      record(rights.CREATE_ISSUES).havePermission !== true ||
      String(project.id) !== projectId
    )
      throw new ActionFailure('AUTHORIZATION');
    return {
      id,
      name: string(project.name),
      projectId,
      projectKey: string(project.key),
      siteId: site.id,
      siteUrl: site.url,
    };
  }
  async validateFields(
    secret: ProductivitySecret,
    input: Record<string, Json>,
    signal: AbortSignal,
  ) {
    const target = await this.target(secret, String(input.destinationId), signal);
    const typeId = numberId(input.issueTypeId),
      typePage = await this.discover(
        secret,
        { siteId: target.siteId, projectId: target.projectId },
        signal,
      );
    if (!typePage.items.some((t) => t.id === typeId)) throw new ActionFailure('VALIDATION');
    const fields: Resource[] = [];
    for (let cursor: string | null = null, count = 0; count < 10; count++) {
      const page = await this.discover(
        secret,
        {
          siteId: target.siteId,
          projectId: target.projectId,
          issueTypeId: typeId,
          ...(cursor ? { cursor } : {}),
        },
        signal,
      );
      fields.push(...page.items);
      cursor = page.nextPage;
      if (!cursor) break;
      if (count === 9) throw new ActionFailure('VALIDATION');
    }
    const values: Record<string, Json> = {
      project: { id: target.projectId },
      issuetype: { id: typeId },
      summary: string(input.title, 200),
      description: jiraDocument(string(input.body, 12000)),
    };
    for (const name of ['priority', 'labels'])
      if (input[name] !== null && input[name] !== undefined) values[name] = input[name]!;
    if (
      Object.keys(values).some(
        (k) => !['project', 'issuetype'].includes(k) && !fields.some((f) => f.id === k),
      )
    )
      throw new ActionFailure('VALIDATION');
    for (const field of fields) {
      if (field.required === true && !Object.hasOwn(values, field.id))
        throw new ActionFailure('VALIDATION');
      if (field.id === 'priority' && values.priority) {
        const id = record(values.priority).id;
        if (
          !Array.isArray(field.allowedValues) ||
          !field.allowedValues.some((v) => record(v).id === id)
        )
          throw new ActionFailure('VALIDATION');
      }
    }
    if (
      values.labels &&
      (!Array.isArray(values.labels) ||
        values.labels.length > 10 ||
        values.labels.some((v) => typeof v !== 'string' || !/^[-A-Za-z0-9_]{1,50}$/.test(v)))
    )
      throw new ActionFailure('VALIDATION');
    return { target, fields: values };
  }
  async create(secret: ProductivitySecret, input: Record<string, Json>, signal: AbortSignal) {
    const { target, fields } = await this.validateFields(secret, input, signal);
    const made = record(
      await providerJson(
        this.transport,
        this.api(String(target.siteId), 'issue'),
        { method: 'POST', headers: this.headers(secret), body: JSON.stringify({ fields }), signal },
        true,
      ),
    );
    const id = numberId(made.id),
      key = string(made.key);
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new ActionFailure('OUTCOME_UNKNOWN');
    const verified = record(
        await providerJson(
          this.transport,
          this.api(
            String(target.siteId),
            `issue/${id}?fields=summary,description,project,issuetype,labels,priority`,
          ),
          { headers: this.headers(secret), signal },
        ),
      ),
      actual = record(verified.fields);
    if (
      verified.id !== id ||
      verified.key !== key ||
      record(actual.project).id !== target.projectId ||
      record(actual.issuetype).id !== input.issueTypeId ||
      actual.summary !== input.title ||
      JSON.stringify(actual.description) !== JSON.stringify(fields.description) ||
      (fields.labels && JSON.stringify(actual.labels) !== JSON.stringify(fields.labels)) ||
      (fields.priority && record(actual.priority).id !== record(fields.priority).id)
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return { resourceId: `${id}:${key}`, url: `${String(target.siteUrl)}/browse/${key}` };
  }
}
