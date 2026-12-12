import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PollCard } from '../src/components/meeting-polls.tsx';
const poll = {
  id: 'poll',
  question: '<script>choose</script>',
  status: 'OPEN',
  anonymous: true,
  selectionMode: 'MULTIPLE',
  minSelections: 1,
  maxSelections: 2,
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  myVote: null,
  results: null,
  closesAt: null,
  resultVisibility: 'AFTER_CLOSE',
  capabilities: { vote: true, manage: false },
};
test('poll cards escape questions, use accessible choices and withhold aggregates', () => {
  const html = renderToStaticMarkup(createElement(PollCard, { poll, busy: false }));
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('checkbox');
  expect(html).toContain('<fieldset');
  expect(html).not.toContain('aria-label="Poll results"');
  expect(html).toContain('Server administrators');
});
test('closed multiple-choice results use ballots as denominator', () => {
  const html = renderToStaticMarkup(
    createElement(PollCard, {
      poll: {
        ...poll,
        status: 'CLOSED',
        capabilities: { vote: false, manage: false },
        results: {
          ballotCount: 1,
          selectionCount: 2,
          options: [
            { optionId: 'a', count: 1 },
            { optionId: 'b', count: 1 },
          ],
        },
      },
      busy: false,
    }),
  );
  expect(html).toContain('100% of voters');
  expect(html).toContain('more than 100%');
  expect(html).not.toContain('Submit final vote');
});
