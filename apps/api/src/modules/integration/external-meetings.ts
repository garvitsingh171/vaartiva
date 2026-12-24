import type { ConnectorDefinition } from '@vaartiva/contracts/connectors';
import type {
  ExternalCapabilityStatus,
  ExternalMeetingRef,
  ExternalArtifactRef,
  ExternalParticipantRef,
  ProviderGate,
} from '@vaartiva/contracts/integration-lifecycle';
import type { ProductivitySecret } from './productivity-contracts.js';
import { connectorRegistry } from './reference.js';
import { ActionFailure } from './execution-policy.js';
import { providerScopes } from './productivity-oauth.js';
export interface ExternalMeetingAdapter {
  readonly provider: 'google-meet';
  completed(
    secret: ProductivitySecret,
    connectionId: string,
    spaceId: string,
    pageToken: string | undefined,
    signal: AbortSignal,
  ): Promise<{ items: ExternalMeetingRef[]; nextPage: string | null }>;
  artifacts(
    secret: ProductivitySecret,
    connectionId: string,
    occurrenceId: string,
    pageToken: string | undefined,
    signal: AbortSignal,
  ): Promise<{ items: ExternalArtifactRef[]; nextPage: string | null }>;
  transcript(
    secret: ProductivitySecret,
    artifact: ExternalArtifactRef,
    signal: AbortSignal,
  ): Promise<Buffer>;
}
export function externalDefinitions(): ConnectorDefinition[] {
  const enabled =
    process.env.CONNECTORS_ENABLED === 'true' &&
    process.env.EXTERNAL_MEETINGS_ENABLED === 'true' &&
    process.env.NODE_ENV !== 'production';
  const closed = (properties: Record<string, object>, required = Object.keys(properties)) => ({
    type: 'object',
    additionalProperties: false,
    properties,
    required,
  });
  const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
  const output = closed({
    items: { type: 'array', maxItems: 100, items: { type: 'object' } },
    nextPage: { type: ['string', 'null'] },
  });
  const read = (id: string) => ({
    id,
    version: '1.0.0' as const,
    description: 'Read authorized external meeting metadata only.',
    inputSchema: closed({ spaceId: text(200), occurrenceId: text(200), pageToken: text(500) }, []),
    outputSchema: output,
    requiredScopes: providerScopes['google-meet'],
    agentCapability: 'knowledge_retrieval',
    purpose: 'knowledge',
    sideEffect: 'read' as const,
    risk: 'low' as const,
    approval: 'none' as const,
    execution: 'read-only' as const,
  });
  return [
    {
      id: 'google-meet',
      version: '1.0.0',
      name: 'Google Meet post-meeting artifacts',
      description: 'Separate Meet authorization; real artifact processing remains policy-blocked.',
      authentication: 'oauth2-pkce',
      ownership: ['user'],
      enabled,
      simulation: process.env.CONNECTOR_PROVIDER_MODE !== 'live',
      capabilities: [
        read('meetings.list'),
        read('artifacts.list'),
        {
          id: 'artifacts.import',
          version: '1.0.0',
          description:
            'Import one explicitly approved synthetic transcript into owner-private knowledge.',
          inputSchema: closed({
            spaceId: text(200),
            occurrenceId: text(200),
            artifactId: text(200),
            revision: text(64),
            name: text(200),
            body: text(12000),
            scopeId: text(36),
            policyReference: text(100),
            operationId: text(36),
          }),
          outputSchema: closed({
            resourceId: text(200),
            url: { type: ['string', 'null'] },
            summary: text(500),
            simulation: { type: 'boolean' },
          }),
          requiredScopes: providerScopes['google-meet'],
          agentCapability: 'human_review',
          purpose: 'knowledge_import',
          sideEffect: 'create',
          risk: 'consequential',
          approval: 'owner',
          execution: 'approval-gated',
        },
      ],
    },
    {
      id: 'zoom-rtms',
      version: '1.0.0',
      name: 'Zoom RTMS feasibility',
      description: 'Approval-gated future media; no real RTMS transport exists.',
      authentication: 'synthetic',
      ownership: ['user'],
      enabled: false,
      simulation: true,
      capabilities: [
        {
          id: 'rtms.status',
          version: '1.0.0',
          description: 'Inspect the disabled provider approval gate; never opens a stream.',
          inputSchema: closed({}, []),
          outputSchema: closed({
            allowed: { const: false },
            missing: { type: 'array', items: { type: 'string' } },
          }),
          requiredScopes: [],
          agentCapability: 'human_review',
          purpose: 'provider_review',
          sideEffect: 'read',
          risk: 'low',
          approval: 'none',
          execution: 'read-only',
        },
      ],
    },
  ];
}
export function externalCapabilityStatus(id: string, version = '1.0.0'): ExternalCapabilityStatus {
  if (!['google-meet', 'zoom-rtms'].includes(id) || version !== '1.0.0')
    throw new ActionFailure('VALIDATION');
  const definition = connectorRegistry()
    .list()
    .find((d) => d.id === id && d.version === version);
  if (!definition) throw new ActionFailure('VALIDATION');
  return {
    adapterId: id as ExternalCapabilityStatus['adapterId'],
    version: '1.0.0',
    simulation: definition.simulation,
    discovery: id === 'google-meet' && definition.enabled ? 'ENABLED' : 'DISABLED',
    artifactImport:
      id === 'google-meet'
        ? definition.simulation
          ? 'SYNTHETIC_ONLY'
          : 'POLICY_REQUIRED'
        : 'UNSUPPORTED',
    liveMedia: id === 'zoom-rtms' ? 'APPROVAL_REQUIRED' : 'UNSUPPORTED',
    approvalRequirements:
      id === 'google-meet'
        ? [
            'external-purpose-and-consent-mapping',
            'revoked-artifact-retention',
            'real-account-scope-approval',
          ]
        : [
            'provider-app-authentication',
            'processing-region',
            'consent-and-purpose',
            'retention',
            'resource-budget',
            'owner-activation',
            'real-transport-implementation',
          ],
  };
}
export interface ZoomApprovalConfiguration {
  providerApproval?: string;
  applicationId?: string;
  authenticationReference?: string;
  region?: string;
  approvedRegions?: readonly string[];
  purposes?: readonly string[];
  consentReference?: string;
  retentionReference?: string;
  budgetReference?: string;
  ownerApproval?: string;
}
export function zoomProviderGate(config: ZoomApprovalConfiguration = {}): ProviderGate {
  const missing: string[] = [];
  if (process.env.ZOOM_RTMS_ENABLED !== 'true') missing.push('FEATURE_DISABLED');
  if (process.env.NODE_ENV === 'production') missing.push('PRODUCTION_DISABLED');
  for (const [field, reason] of [
    ['providerApproval', 'PROVIDER_APPROVAL_REQUIRED'],
    ['applicationId', 'OPERATOR_CONFIGURATION_REQUIRED'],
    ['authenticationReference', 'AUTHENTICATION_REQUIRED'],
    ['consentReference', 'CONSENT_POLICY_REQUIRED'],
    ['retentionReference', 'RETENTION_POLICY_REQUIRED'],
    ['budgetReference', 'RESOURCE_BUDGET_REQUIRED'],
    ['ownerApproval', 'OWNER_APPROVAL_REQUIRED'],
  ] as const)
    if (!config[field]) missing.push(reason);
  if (!config.region || !config.approvedRegions?.includes(config.region))
    missing.push('REGION_NOT_APPROVED');
  if (!config.purposes?.includes('external_transcription')) missing.push('PURPOSE_NOT_APPROVED');
  // Configuration diagnostics are not activation approval. No implementation may open a socket.
  missing.push('REAL_TRANSPORT_NOT_IMPLEMENTED');
  return {
    provider: 'zoom-rtms',
    allowed: false,
    status:
      process.env.ZOOM_RTMS_ENABLED !== 'true'
        ? 'DISABLED'
        : missing.length === 1
          ? 'IMPLEMENTATION_REQUIRED'
          : 'APPROVAL_REQUIRED',
    missing,
    realDispatchImplemented: false,
  };
}
export interface SyntheticTrack {
  id: string;
  participant: ExternalParticipantRef;
  kind: 'audio';
  consentReference: string | null;
  sampleRate: 16000;
  channels: 1;
}
/** Deterministic metadata-only fixture; accepts no media bytes and opens no provider connection. */
export class SyntheticExternalSession {
  readonly simulation = true;
  status: 'CREATED' | 'ACTIVE' | 'CANCELLED' | 'FAILED' | 'STOPPED' = 'CREATED';
  private seen = new Set<string>();
  private tracks = new Map<string, SyntheticTrack>();
  private pending: string[] = [];
  constructor(
    readonly occurrenceId: string,
    readonly policyReference: string,
  ) {
    if (!occurrenceId || policyReference !== 'synthetic-external-import-v1')
      throw new ActionFailure('AUTHORIZATION');
  }
  start() {
    if (this.status !== 'CREATED') throw new ActionFailure('VALIDATION');
    this.status = 'ACTIVE';
  }
  event(id: string, track: SyntheticTrack) {
    if (
      this.status !== 'ACTIVE' ||
      track.participant.occurrenceId !== this.occurrenceId ||
      track.participant.vaartivaUserId !== null ||
      track.kind !== 'audio' ||
      track.sampleRate !== 16000 ||
      track.channels !== 1 ||
      !track.consentReference
    )
      throw new ActionFailure('AUTHORIZATION');
    if (this.seen.has(id)) return 'duplicate';
    if (
      !id ||
      id.length > 100 ||
      !track.id ||
      track.id.length > 100 ||
      !track.participant.participantId ||
      this.seen.size >= 1000 ||
      this.pending.length >= 32 ||
      (!this.tracks.has(track.id) && this.tracks.size >= 20)
    ) {
      this.status = 'FAILED';
      throw new ActionFailure('VALIDATION');
    }
    const prior = this.tracks.get(track.id);
    if (prior && prior.participant.participantId !== track.participant.participantId)
      throw new ActionFailure('AUTHORIZATION');
    this.seen.add(id);
    this.tracks.set(track.id, track);
    this.pending.push(id);
    return 'accepted';
  }
  drain() {
    const pending = this.pending;
    this.pending = [];
    return pending;
  }
  stop() {
    if (this.status !== 'ACTIVE') throw new ActionFailure('VALIDATION');
    this.pending = [];
    this.status = 'STOPPED';
  }
  cancel() {
    this.pending = [];
    this.tracks.clear();
    this.status = 'CANCELLED';
  }
}
