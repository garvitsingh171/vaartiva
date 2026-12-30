export declare const knowledgeMediaTypes: readonly string[];
export declare const pipelineVersion: 'vaartiva-text-v1';
export interface PipelineConfig {
  algorithm: typeof pipelineVersion;
  targetChars: number;
  maxChars: number;
  overlapChars: number;
}
export interface SourceBlock {
  index: number;
  text: string;
  page: number | null;
  section: string | null;
}
export interface SourceSpan {
  block: number;
  start: number;
  end: number;
}
export interface KnowledgeChunk {
  index: number;
  text: string;
  contentHash: string;
  spans: SourceSpan[];
}
export interface IngestionResult {
  versionId: string;
  sha256: string;
  algorithm: typeof pipelineVersion;
  detectedType: string;
  blocks: SourceBlock[];
  chunks: KnowledgeChunk[];
}
export interface CitationReference {
  versionId: string;
  runId: string;
  block: number;
  start: number;
  end: number;
}
export interface KnowledgeSearchResult {
  evidence?: EvidenceReference;
  documentId: string;
  versionId: string;
  scopeId: string;
  visibility: string;
  title: string;
  snippet: string;
  canPublish: boolean;
  citation: CitationReference;
}
export interface KnowledgeSearchResponse {
  results: KnowledgeSearchResult[];
  nextOffset: number | null;
  semantic: { available: boolean; degradedReason: string | null };
  pagination: 'BOUNDED_LIVE_RANKING';
}
export interface KnowledgePermissions {
  canWrite: boolean;
  canManage: boolean;
}
export interface KnowledgeScopeView {
  name?: string | null;
  id: string;
  visibility: string;
  meetingId: string | null;
  permissions: KnowledgePermissions;
}
export interface KnowledgeVersionView {
  uploadedByYou?: boolean;
  processing?: { status: string; attempts: number; failureCode: string | null } | null;
  id: string;
  number: number;
  status: string;
  scanStatus: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
  publishedRunId: string | null;
  createdAt: string;
  expiresAt: string;
}
export interface KnowledgeLibraryDocument {
  presentation: 'ORIGINAL' | 'PUBLISHED_DERIVATIVE';
  id: string;
  scopeId: string;
  title: string;
  activeVersionId: string | null;
  createdAt: string;
  updatedAt: string;
  visibility: string;
  category: 'PERSONAL' | 'SHARED' | 'ORGANIZATION' | 'MEETING';
  latestVersion: Pick<
    KnowledgeVersionView,
    'id' | 'number' | 'status' | 'scanStatus' | 'contentType' | 'sizeBytes'
  > | null;
  permissions: KnowledgePermissions;
}
export interface KnowledgeLibraryPage {
  documents: KnowledgeLibraryDocument[];
  nextOffset: number | null;
}
export interface KnowledgeDocumentDetail {
  destination?: string | null;
  updatedAt?: string;
  id: string;
  scopeId: string;
  title: string;
  activeVersionId: string | null;
  visibility: string;
  permissions: KnowledgePermissions;
  versions: KnowledgeVersionView[];
  nextOffset: number | null;
}
export interface KnowledgePublicationView {
  id: string;
  sourceDocumentId: string;
  sourceVersionId: string;
  sourceRunId: string;
  destinationScopeId: string;
  title: string;
  text: string | null;
  redactions: SourceSpan[];
  fingerprint: string;
  status:
    | 'DRAFT'
    | 'IN_REVIEW'
    | 'APPROVED'
    | 'PROCESSING'
    | 'PUBLISHED'
    | 'REJECTED'
    | 'FAILED'
    | 'WITHDRAWN';
  derivativeDocumentId: string | null;
  derivativeVersionId: string | null;
  failureCode: string | null;
  createdAt: string;
  format: 'text/plain';
  coordinateSystem: 'unicode-code-points';
  approvalPolicy: 'SOURCE_AND_DESTINATION_MANAGERS';
}

export interface TranscriptIndexingStatus {
  sessionId: string | null;
  occurrenceId: string | null;
  requested: boolean;
  revision: number;
  state: 'DISABLED' | 'BLOCKED' | 'AWAITING_CONSENT' | 'ACTIVE' | 'STOPPED';
  reason: string | null;
  producerAvailable: boolean;
  destination: 'MEETING';
  externalProcessingAllowed: false;
  canManage: boolean;
  policy: {
    version: string;
    notice: string;
    indexingAllowed: boolean;
    maxAgeSeconds: number | null;
  } | null;
  myDecisions: {
    id: string;
    revision: string;
    previousDecision: string;
    purpose: string;
    decision: string;
    policyVersion: string;
    decidedAt: string;
  }[];
}

/** Locators only; every resolution reauthorizes the exact current source. */
export type EvidenceReference =
  | {
      type: 'TRANSCRIPT_SEGMENT';
      meetingId: string;
      occurrenceId: string | null;
      sessionId: string;
      segmentId: string;
      revision: number;
      citation: CitationReference;
    }
  | { type: 'MEETING_REVISION'; meetingId: string; occurrenceId: null; revision: number }
  | {
      type: 'AGENDA_ITEM_REVISION';
      meetingId: string;
      occurrenceId: string | null;
      itemId: string;
      revision: number;
    }
  | {
      type: 'TASK_REVISION';
      meetingId: string;
      occurrenceId: string | null;
      taskId: string;
      revision: number;
    }
  | { type: 'DOCUMENT_VERSION'; documentId: string; citation: CitationReference }
  | {
      type: 'KNOWLEDGE_CHUNK';
      documentId: string;
      versionId: string;
      runId: string;
      chunkIndex: number;
    }
  | {
      type: 'NOTE_REVISION';
      meetingId: string;
      occurrenceId: string | null;
      versionId: string;
      start: number;
      end: number;
    }
  | {
      type: 'DECISION_REVISION';
      meetingId: string;
      occurrenceId: string | null;
      decisionId: string;
      revision: number;
    };
export type EvidenceResolution =
  | { available: false }
  | {
      available: true;
      reference: EvidenceReference;
      title: string;
      text: string;
      page: number | null;
      section: string | null;
      coordinateSystem: 'unicode-code-points';
      navigation: string;
    };

export interface MeetingKnowledgeResult {
  id: string;
  resourceType:
    | 'TRANSCRIPT'
    | 'DOCUMENT'
    | 'MEETING'
    | 'AGENDA'
    | 'DECISION'
    | 'TASK'
    | 'NOTE_REVISION';
  title: string;
  snippet: string;
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  occurrenceId: string | null;
  evidence: EvidenceReference | null;
  navigation: string;
}
export interface MeetingKnowledgeResponse {
  results: MeetingKnowledgeResult[];
  nextOffset: number | null;
  semantic: { available: boolean; degradedReason: string | null };
  pagination: 'BOUNDED_LIVE_RANKING';
}

export interface AgentMemoryView {
  id: string;
  scopeId: string;
  category: 'PREFERENCE' | 'APPROVED_CONTEXT';
  purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
  content: string;
  origin: 'USER_SUPPLIED' | 'SOURCE_APPROVED';
  policyVersion: string;
  revision: number;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  sources: { documentId: string; citation: CitationReference }[];
  canManage: boolean;
}
export interface AgentMemoryPolicyView {
  policy: {
    version: string;
    notice: string;
    personalAllowed: boolean;
    organizationAllowed: boolean;
    maxAgeSeconds: number | null;
  } | null;
  preference: { enabled: boolean; policyVersion: string; revision: number } | null;
  externalProcessingAllowed: false;
}
/** Constructed by authenticated server orchestration. Never accepted from model output or public request bodies. */
export interface AgentMemoryExecutionContext {
  agentId: string;
  effectiveUserId: string;
  workspaceId: string;
  purpose: 'PERSONAL_ASSISTANCE' | 'ORGANIZATION_ASSISTANCE';
  permittedScopeIds: string[];
}

export interface KnowledgeDeletionStatus {
  id: string;
  resourceType: 'DOCUMENT' | 'MEMORY';
  status: 'PENDING' | 'PROCESSING' | 'FAILED' | 'RETENTION_RESTRICTED' | 'COMPLETED';
  accessRemoved: true;
  remainingItems?: number;
  cleanupVerified?: boolean;
  requestedAt?: string;
  effectiveAt?: string;
  completedAt?: string;
}

export interface TranscriptSegmentView {
  segmentId: string;
  documentId: string;
  versionId: string;
  runId: string;
  revision: number;
  sessionId: string;
  meetingId: string;
  occurrenceId: string | null;
  startedAt: string;
  endedAt: string;
  retainUntil: string;
  revisions: { revision: number; versionId: string; runId: string | null }[];
}
