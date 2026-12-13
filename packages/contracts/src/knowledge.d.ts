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
