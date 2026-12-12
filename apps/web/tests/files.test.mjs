import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FileCard, WorkspaceFiles } from '../src/components/workspace-files.tsx';
import { CommentCard } from '../src/components/file-discussion.tsx';
const file = {
  id: 'file',
  displayName: '<script>file</script>.txt',
  contentType: 'text/plain',
  sizeBytes: 100,
  status: 'READY',
  revision: 1,
  meetingId: 'meeting',
  createdAt: '2026-12-12T00:00:00Z',
  uploader: { id: 'owner', name: 'Owner', active: true },
  commentCount: 2,
  capabilities: { manage: true, comment: true },
};
test('file cards expose authorized actions, status and escaped metadata', () => {
  const html = renderToStaticMarkup(createElement(FileCard, { file, busy: false }));
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('Download file');
  expect(html).toContain('Restricted meeting resource');
  const pending = renderToStaticMarkup(
    createElement(FileCard, { file: { ...file, status: 'DELETING' }, busy: false }),
  );
  expect(pending).not.toContain('Download file');
  expect(pending).toContain('Retry file deletion');
});
test('comments escape text and render stable mention references without exposing removed names', () => {
  const comment = {
    id: 'comment',
    body: '<script>unsafe</script>',
    createdAt: file.createdAt,
    deletedAt: null,
    author: file.uploader,
    mentions: [{ membershipId: 'member', name: null }],
    capabilities: { update: false },
  };
  const html = renderToStaticMarkup(createElement(CommentCard, { comment, busy: false }));
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('@Unavailable member');
  expect(html).not.toContain('Edit comment');
});
test('workspace file browser describes scope and verification limits during loading', () => {
  const html = renderToStaticMarkup(createElement(WorkspaceFiles, { workspaceId: 'workspace' }));
  expect(html).toContain('Workspace files');
  expect(html).toContain('not malware-scanned');
  expect(html).toContain('Refreshing files');
});
