import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { KnowledgeDiscovery } from '../src/components/knowledge-discovery.tsx';
import {
  ActivityFeed,
  NotificationCenter,
  activityLabel,
  activityHref,
} from '../src/components/notification-center.tsx';
test('knowledge discovery exposes labeled search, privacy choices and default loading states', () => {
  const html = renderToStaticMarkup(createElement(KnowledgeDiscovery, { workspaceId: 'w' }));
  expect(html).toContain('Search your accessible knowledge');
  expect(html).toContain('Knowledge scope');
  expect(html).toContain('Search processing privacy choices');
  expect(html).not.toContain('Approve this preview');
});
test('notification UI uses controlled labels, accessible bell state and scoped navigation', () => {
  const html = renderToStaticMarkup(createElement(NotificationCenter));
  expect(html).toContain('aria-label="Notifications"');
  expect(html).not.toContain('Notifications, 0 unread');
  expect(html).toContain('aria-expanded="false"');
  expect(renderToStaticMarkup(createElement(ActivityFeed, { workspaceId: 'w' }))).toContain(
    'Loading activity',
  );
  expect(activityLabel({ eventType: '<script>unsafe</script>' })).toBe('Collaboration activity');
  expect(activityHref({ workspaceId: 'w', eventType: 'knowledge.published' })).toBe(
    '/workspaces/w?view=knowledge',
  );
  expect(activityHref({ workspaceId: 'w', eventType: 'file.shared' })).toBe(
    '/workspaces/w?view=collaboration#files',
  );
  expect(activityHref({ workspaceId: 'w', meetingId: 'm', eventType: 'task.assigned' })).toBe(
    '/workspaces/w/meetings/m#tasks',
  );
  expect(activityHref({ workspaceId: 'w', meetingId: 'm' })).toBe('/workspaces/w/meetings/m');
});
