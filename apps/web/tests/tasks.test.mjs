import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskCard, TaskBoard } from '../src/components/task-board.tsx';
const task = {
  id: 'task',
  title: '<script>unsafe</script>',
  description: 'Details',
  priority: 'HIGH',
  status: 'TODO',
  assignee: null,
  dueAt: '2026-01-01T00:00:00Z',
  meetingId: 'meeting',
  capabilities: { manage: true, update: true, transition: true },
  archivedAt: null,
};
test('task cards escape content and provide keyboard movement, assignment and overdue state', () => {
  const html = renderToStaticMarkup(
    createElement(TaskCard, { task, now: Date.now(), busy: false, onUp: () => {} }),
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('Overdue');
  expect(html).toContain('Unassigned');
  expect(html).toContain('Move up');
  expect(html).toContain('<select');
});
test('read-only task card omits mutation controls', () => {
  const html = renderToStaticMarkup(
    createElement(TaskCard, {
      task: {
        ...task,
        status: 'DONE',
        capabilities: { manage: false, update: false, transition: false },
      },
      busy: false,
    }),
  );
  expect(html).not.toContain('Overdue');
  expect(html).not.toContain('<select');
  expect(html).not.toContain('<button');
});
test('board exposes scoped loading and filters without claiming a successful empty result', () => {
  const html = renderToStaticMarkup(
    createElement(TaskBoard, { workspaceId: 'workspace', meetingId: 'meeting' }),
  );
  expect(html).toContain('Meeting task board');
  expect(html).toContain('Search tasks');
  expect(html).toContain('Refreshing tasks');
  expect(html).not.toContain('No tasks.');
  expect(html).not.toContain('To do (0)');
});
