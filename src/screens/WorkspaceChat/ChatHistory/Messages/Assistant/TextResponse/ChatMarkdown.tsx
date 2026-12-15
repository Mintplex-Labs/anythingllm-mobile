import { memo, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
// @ts-ignore - `removeTextStyleProps` and `styles` are exported but missing from the library's types
import { AstRenderer, MarkdownIt, parser, removeTextStyleProps, renderRules, styles as defaultStyles } from 'react-native-markdown-display';
import mathPlugin from '@/utils/markdown/mathPlugin';

/** One parser for every message */
const markdownIt = MarkdownIt({ typographer: true, linkify: true }).use(mathPlugin);

const ALLOWED_IMAGE_HANDLERS = ['data:image/png;base64', 'data:image/gif;base64', 'data:image/jpeg;base64', 'https://', 'http://'];
const DEFAULT_IMAGE_HANDLER = 'https://';

/** The library's node, as far as we touch it */
type Node = {
  type: string;
  key: string;
  content: string;
  markup: string;
  sourceInfo: string;
  sourceMeta: unknown;
  attributes: Record<string, unknown>;
  children: Node[];
};

/**
 * The library keys every node with a fresh id on each parse, so React would unmount and rebuild the whole
 * reply on every stream flush. Key nodes by their position instead.
 */
function assignStableKeys(nodes: Node[], prefix = '') {
  nodes.forEach((node, index) => {
    node.key = `${prefix}${index}_${node.type}`;
    assignStableKeys(node.children, `${node.key}.`);
  });
}

function isSameNode(a: Node, b: Node): boolean {
  return a.key === b.key
    && a.content === b.content
    && a.markup === b.markup
    && a.sourceInfo === b.sourceInfo
    && JSON.stringify(a.sourceMeta) === JSON.stringify(b.sourceMeta)
    && JSON.stringify(a.attributes) === JSON.stringify(b.attributes)
    && a.children.length === b.children.length
    && a.children.every((child, index) => isSameNode(child, b.children[index]));
}

/** Parses `source` into its top-level blocks, handing back the block from `previous` wherever nothing changed. */
export function parseBlocks(source: string, previous: Node[] = []): Node[] {
  const blocks = parser(source, (nodes: unknown) => nodes as any, markdownIt) as unknown as Node[];
  assignStableKeys(blocks);
  return blocks.map((block, index) => (previous[index] && isSameNode(previous[index], block) ? previous[index] : block));
}

/** Same result as the library's own `rules` / `style` props with `mergeStyle` off. */
function createRenderer(rules: Record<string, unknown>, style: Record<string, any>) {
  const merged: Record<string, any> = { ...defaultStyles };
  Object.keys(style).forEach((name) => { merged[name] = { ...StyleSheet.flatten(style[name]) }; });
  Object.keys(merged).forEach((name) => { merged[`_VIEW_SAFE_${name}`] = removeTextStyleProps(merged[name]); });
  // The library gives this root view a fresh key per render too, which would remount the block inside it.
  const body = (_node: Node, content: unknown, _parents: Node[], styles: any) => <View key="body" style={styles._VIEW_SAFE_body}>{content as any}</View>;
  // @ts-ignore - the library's types miss the constructor's later arguments
  return new AstRenderer({ ...renderRules, ...rules, body }, StyleSheet.create(merged), undefined, null, null, ALLOWED_IMAGE_HANDLERS, DEFAULT_IMAGE_HANDLER, false);
}

const Block = memo(function Block({ node, renderer }: { node: Node; renderer: AstRenderer }) {
  return renderer.render([node as any]) as any;
});

/**
 * Markdown for a reply that may still be streaming. Each top-level block (paragraph, list, table...) renders
 * on its own and only when its content changed, so an update costs about as much at the end of a long reply
 * as at the start.
 */
export default memo(function ChatMarkdown({ children, rules, style }: { children: string; rules: Record<string, unknown>; style: Record<string, any> }) {
  const renderer = useMemo(() => createRenderer(rules, style), [rules, style]);
  const previous = useRef<Node[]>([]);
  const blocks = useMemo(() => (previous.current = parseBlocks(children, previous.current)), [children]);
  return (
    <View>
      {blocks.map((node) => <Block key={node.key} node={node} renderer={renderer} />)}
    </View>
  );
});
