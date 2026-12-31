import type { ConnectorDefinition, ConnectorCapability } from '@vaartiva/contracts/connectors';
import { taskPriorities } from '@vaartiva/contracts/tasks';
const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const nullableId = { anyOf: [{ type: 'string', pattern: '^[0-9a-fA-F-]{36}$' }, { type: 'null' }] };
const closed = (properties: Record<string, object>, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const outcome = closed({
  resourceId: text(200),
  url: { type: ['string', 'null'] },
  summary: text(500),
  simulation: { type: 'boolean' },
});
const capability = (
  id: string,
  description: string,
  inputSchema: object,
  requiredScopes: string[],
  write: boolean,
): ConnectorCapability => ({
  id,
  description,
  version: '1.0.0',
  inputSchema,
  outputSchema: write
    ? outcome
    : closed({
        items: { type: 'array', maxItems: 100, items: { type: 'object' } },
        nextPage: { type: ['string', 'null'] },
      }),
  requiredScopes,
  agentCapability: write ? 'structured_analysis' : 'knowledge_retrieval',
  purpose: write ? 'decision_analysis' : 'knowledge',
  sideEffect: write ? 'create' : 'read',
  approval: write ? 'owner' : 'none',
  execution: write ? 'approval-gated' : 'read-only',
  risk: write ? 'consequential' : 'low',
});
export const calendarScopes = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events.owned',
];
export const taskActionSchema = closed({
  title: text(200),
  description: { type: ['string', 'null'], maxLength: 2000 },
  priority: { enum: [...taskPriorities] },
  dueAt: { type: ['string', 'null'] },
  assigneeMembershipId: nullableId,
  meetingId: nullableId,
  occurrenceId: nullableId,
});
export const issueActionSchema = closed({
  repositoryId: { type: 'integer', minimum: 1 },
  owner: text(100),
  repository: text(100),
  title: text(200),
  body: text(8000),
  operationId: { type: 'string', pattern: '^[0-9a-f-]{36}$' },
});
export const calendarActionSchema = closed({
  calendarId: text(256),
  calendarName: text(200),
  title: text(200),
  description: { type: 'string', maxLength: 2000 },
  start: text(50),
  end: text(50),
  timezone: text(100),
  attendees: {
    type: 'array',
    maxItems: 20,
    uniqueItems: true,
    items: { type: 'string', maxLength: 254 },
  },
  location: { type: 'string', maxLength: 500 },
  sendUpdates: { enum: ['all', 'externalOnly', 'none'] },
  eventId: { type: 'string', pattern: '^[0-9a-f]{64}$' },
  availability: { enum: ['NOT_CHECKED', 'FREE', 'BUSY'] },
});
export function actionDefinitions(): ConnectorDefinition[] {
  const enabled = process.env.CONNECTORS_ENABLED === 'true';
  const simulation = process.env.CONNECTOR_PROVIDER_MODE !== 'live';
  return [
    {
      id: 'vaartiva-tasks',
      version: '1.0.0',
      name: 'Vaartiva tasks',
      description: 'Creates an approved task through the existing task board.',
      authentication: 'internal',
      ownership: ['user'],
      enabled,
      simulation: false,
      capabilities: [
        capability('tasks.create', 'Create an internal task', taskActionSchema, [], true),
      ],
    },
    {
      id: 'github',
      version: '1.0.0',
      name: simulation ? 'GitHub App (simulation)' : 'GitHub App',
      description: simulation
        ? 'Synthetic GitHub resources. No real account is connected.'
        : 'GitHub App installation with explicit repository restrictions.',
      authentication: 'github-app',
      ownership: ['user'],
      enabled: enabled && (!simulation || process.env.NODE_ENV !== 'production'),
      simulation,
      capabilities: [
        capability(
          'repositories.list',
          'List permitted repositories',
          closed({ page: { type: 'integer', minimum: 1, maximum: 10 } }, []),
          ['metadata:read'],
          false,
        ),
        capability(
          'issues.list',
          'Read issues in a permitted repository',
          closed(
            {
              repositoryId: { type: 'integer', minimum: 1 },
              page: { type: 'integer', minimum: 1, maximum: 10 },
            },
            ['repositoryId'],
          ),
          ['issues:read'],
          false,
        ),
        capability(
          'issues.create',
          'Create an approved GitHub issue',
          issueActionSchema,
          ['metadata:read', 'issues:write'],
          true,
        ),
      ],
    },
    {
      id: 'google-calendar',
      version: '1.0.0',
      name: simulation ? 'Google Calendar (simulation)' : 'Google Calendar',
      description: simulation
        ? 'Synthetic calendars. No real event or invitation is sent.'
        : 'Creates approved one-time events on explicitly selected owned calendars.',
      authentication: 'oauth2-pkce',
      ownership: ['user'],
      enabled: enabled && (!simulation || process.env.NODE_ENV !== 'production'),
      simulation,
      capabilities: [
        capability(
          'calendars.list',
          'List owned calendars',
          closed({ pageToken: { type: 'string', maxLength: 500 } }, []),
          [calendarScopes[0]!],
          false,
        ),
        capability(
          'events.create',
          'Schedule an approved event and notification behavior',
          calendarActionSchema,
          calendarScopes,
          true,
        ),
      ],
    },
  ];
}
