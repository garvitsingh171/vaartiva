import type { ConnectorCapability, ConnectorDefinition } from '@vaartiva/contracts/connectors';
import { productivityIds } from './productivity-contracts.js';
import { providerScopes } from './productivity-oauth.js';
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const closed = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const base = {
  destinationId: text(200),
  destinationName: text(200),
  title: text(200),
  body: text(12000),
  operationId: text(36),
};
const commonRead = closed(
  {
    cursor: text(500),
    siteId: text(36),
    projectId: text(30),
    issueTypeId: text(30),
    fileId: text(200),
    issueId: text(30),
  },
  [],
);
const outcome = closed({
  resourceId: text(200),
  url: { type: ['string', 'null'] },
  summary: text(500),
  simulation: { type: 'boolean' },
});
const schema = {
  notion: closed(base),
  slack: closed({ ...base, body: text(4000) }),
  jira: closed({
    ...base,
    issueTypeId: text(30),
    priority: { anyOf: [closed({ id: text(30) }), { type: 'null' }] },
    labels: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', pattern: '^[-A-Za-z0-9_]{1,50}$' },
    },
  }),
  gmail: closed({
    ...base,
    sender: text(254),
    to: { type: 'array', minItems: 1, maxItems: 20, items: text(254) },
    cc: { type: 'array', maxItems: 20, items: text(254) },
    bcc: { type: 'array', maxItems: 20, items: text(254) },
    createdAt: text(50),
  }),
  'google-drive': closed({
    fileId: text(200),
    name: text(200),
    mimeType: text(200),
    revision: text(100),
    scopeId: text(36),
    operationId: text(36),
  }),
};
const readCaps = {
  notion: ['pages.list'],
  slack: ['channels.list'],
  jira: ['sites.list', 'projects.list', 'issue-types.list', 'fields.list', 'issues.read'],
  'google-drive': ['files.list', 'files.get'],
  gmail: [],
};
const writeCaps = {
  notion: ['notes.publish'],
  slack: ['summary.publish', 'actions.notify'],
  jira: ['issues.create'],
  'google-drive': ['files.import'],
  gmail: ['drafts.create'],
};
export function productivityDefinitions(): ConnectorDefinition[] {
  const enabled =
      process.env.CONNECTORS_ENABLED === 'true' &&
      process.env.PRODUCTIVITY_CONNECTORS_ENABLED === 'true',
    simulation = process.env.CONNECTOR_PROVIDER_MODE !== 'live';
  return productivityIds.map((id) => {
    const capabilities: ConnectorCapability[] = [
      ...readCaps[id].map((cap) => ({
        id: cap,
        version: '1.0.0' as const,
        description: `Read authorized ${cap}`,
        inputSchema: commonRead,
        outputSchema: closed({
          items: { type: 'array', maxItems: 100, items: { type: 'object' } },
          nextPage: { type: ['string', 'null'] },
        }),
        requiredScopes: [...providerScopes[id]],
        agentCapability: 'knowledge_retrieval',
        purpose: 'knowledge',
        sideEffect: 'read' as const,
        approval: 'none' as const,
        execution: 'read-only' as const,
        risk: 'low' as const,
      })),
      ...writeCaps[id].map((cap) => ({
        id: cap,
        version: '1.0.0' as const,
        description:
          id === 'gmail'
            ? 'Create reviewed draft only; never send'
            : id === 'google-drive'
              ? 'Import explicitly selected private snapshot through scanning'
              : `Approved ${cap}`,
        inputSchema: schema[id],
        outputSchema: outcome,
        requiredScopes: [...providerScopes[id]],
        agentCapability: 'human_review',
        purpose: id === 'google-drive' ? 'knowledge_import' : 'external_publication',
        sideEffect: id === 'slack' ? ('communicate' as const) : ('create' as const),
        approval: 'owner' as const,
        execution: 'approval-gated' as const,
        risk: 'consequential' as const,
      })),
    ];
    return {
      id,
      version: '1.0.0',
      name: `${{ notion: 'Notion', 'google-drive': 'Google Drive', slack: 'Slack', jira: 'Jira Cloud', gmail: 'Gmail drafts' }[id]}${simulation ? ' (simulation)' : ''}`,
      description:
        id === 'gmail'
          ? 'External mailbox transfer: creates drafts only, never sends.'
          : id === 'google-drive'
            ? 'Explicit app-authorized file snapshots, private storage and existing scanning.'
            : 'Explicit human approval and independently eligible source/destination required.',
      authentication: ['google-drive', 'gmail'].includes(id)
        ? 'oauth2-pkce'
        : 'oauth2-authorization-code',
      ownership: ['user'],
      enabled:
        enabled &&
        (process.env.NODE_ENV !== 'production' ||
          (!simulation && ['gmail', 'google-drive'].includes(id))),
      simulation,
      capabilities,
    };
  });
}
