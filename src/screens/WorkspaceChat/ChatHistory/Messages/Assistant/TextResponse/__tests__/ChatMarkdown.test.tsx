import { useEffect } from 'react';
import { Text } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import Markdown, { MarkdownIt } from 'react-native-markdown-display';
import mathPlugin from '@/utils/markdown/mathPlugin';
import ChatMarkdown, { parseBlocks } from '../ChatMarkdown';

const REPLY = [
  '## Title',
  'A **bold** paragraph with `code` and [a link](https://example.com).',
  '- one\n- two\n  1. nested\n  2. list',
  '```js\nconst a = 1;\n```',
  '> quote',
  '| A | B |\n| --- | --- |\n| 1 | 2 |',
  '---',
  'The end.',
].join('\n\n');

function render(element: React.ReactElement<any>) {
  let renderer!: TestRenderer.ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(element as any); });
  return { toJSON: () => renderer.toJSON(), rerender: (next: React.ReactElement<any>) => act(() => renderer.update(next as any)) };
}

/** Strips the views a block or reply is wrapped in, leaving what the user sees. */
const visible = (node: any): any => {
  if (node === null || typeof node === 'string') return node;
  if (Array.isArray(node)) return node.flatMap(visible);
  const children = (node.children ?? []).flatMap(visible);
  const style = JSON.stringify(node.props.style ?? null);
  if (node.type === 'View' && (style === '{}' || style === 'null')) return children;
  return [{ type: node.type, style, children }];
};

test('renders the same as the library', () => {
  const markdownIt = MarkdownIt({ typographer: true, linkify: true }).use(mathPlugin);
  const style = { body: { color: 'white' }, link: { color: 'blue' } };
  const ours = render(<ChatMarkdown rules={{}} style={style}>{REPLY}</ChatMarkdown>).toJSON();
  const theirs = render(<Markdown markdownit={markdownIt} rules={{}} style={style} mergeStyle={false}>{REPLY}</Markdown>).toJSON();
  expect(visible(ours)).toEqual(visible(theirs));
});

test('a growing reply keeps what is already on screen', () => {
  const mounted = jest.fn();
  const rendered = jest.fn();
  const Probe = ({ content }: { content: string }) => {
    useEffect(() => { mounted(content); }, []);
    rendered(content);
    return <Text>{content}</Text>;
  };
  const rules = { text: (node: any) => <Probe key={node.key} content={node.content} /> };
  const style = {};
  const view = render(<ChatMarkdown rules={rules} style={style}>{'First.\n\nSec'}</ChatMarkdown>);
  view.rerender(<ChatMarkdown rules={rules} style={style}>{'First.\n\nSecond.'}</ChatMarkdown>);
  view.rerender(<ChatMarkdown rules={rules} style={style}>{'First.\n\nSecond.\n\nThird.'}</ChatMarkdown>);

  expect(mounted.mock.calls.flat()).toEqual(['First.', 'Sec', 'Third.']);
  expect(rendered.mock.calls.flat()).toEqual(['First.', 'Sec', 'Second.', 'Third.']);
});

test('a block changed by later text is not reused', () => {
  // The definition at the end turns the earlier `[docs]` into a link.
  const before = parseBlocks('See [docs].\n\nMore.');
  const after = parseBlocks('See [docs].\n\nMore.\n\n[docs]: https://example.com', before);
  expect(after[0]).not.toBe(before[0]);
  expect(after[1]).toBe(before[1]);
});
