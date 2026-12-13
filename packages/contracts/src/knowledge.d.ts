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
