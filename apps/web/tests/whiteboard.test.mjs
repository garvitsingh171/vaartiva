import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShapeDrawing } from '../src/components/whiteboard-editor.tsx';
test('canvas text is escaped and shapes use bounded primitive SVG rendering', () => {
  const html = renderToStaticMarkup(
    createElement(ShapeDrawing, {
      shape: {
        kind: 'text',
        x: 1,
        y: 2,
        width: 0,
        height: 0,
        color: '#805ad5',
        stroke: 3,
        text: '<script>unsafe</script>',
      },
    }),
  );
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  const rect = renderToStaticMarkup(
    createElement(ShapeDrawing, {
      shape: {
        kind: 'rectangle',
        x: 50,
        y: 40,
        width: -20,
        height: -30,
        color: '#805ad5',
        stroke: 3,
      },
    }),
  );
  expect(rect).toContain('width="20"');
  expect(rect).toContain('x="30"');
});
