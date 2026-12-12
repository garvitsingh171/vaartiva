export const workspaceFileTypes: readonly string[];
export interface WorkspaceFile {
  id: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
  status: 'PENDING' | 'UPLOADING' | 'READY' | 'DELETING' | 'DELETED';
  revision: number;
  meetingId: string | null;
  occurrenceId: string | null;
  createdAt: string;
  finalizedAt: string | null;
  expiresAt: string;
  uploader: { id: string; name: string; active: boolean };
  commentCount: number;
  capabilities: { manage: boolean; comment: boolean };
}
export interface FilePage {
  files: WorkspaceFile[];
  nextOffset: number | null;
  capabilities: { create: boolean };
  maxFileBytes: number;
}
export interface FileComment {
  id: string;
  body: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  author: { id: string; name: string; active: boolean };
  mentions: { membershipId: string; name: string | null }[];
  capabilities: { update: boolean };
}
export interface CommentPage {
  comments: FileComment[];
  nextOffset: number | null;
}
export interface MentionPage {
  mentions: {
    commentId: string;
    fileId: string;
    fileName: string;
    seenAt: string | null;
    createdAt: string;
  }[];
  nextOffset: number | null;
}
