// The same markdown-it (10.x) react-native-markdown-display wraps; that package's ESM source is not transformed by jest.
import MarkdownIt from 'markdown-it';
import mathPlugin from '../mathPlugin';

const md = MarkdownIt({ typographer: true, linkify: true }).use(mathPlugin);

/** Every token, inline children flattened in, as [type, content] pairs worth checking. */
function tokens(src: string) {
  const out: { type: string; content: string; display?: boolean }[] = [];
  for (const token of md.parse(src, {})) {
    for (const t of token.children ?? [token]) {
      if (t.type === 'math_inline' || t.type === 'math_block' || t.type === 'text') {
        out.push({ type: t.type, content: t.content, ...(t.type === 'math_inline' ? { display: t.meta.display } : {}) });
      }
    }
  }
  return out;
}

const math = (src: string) => tokens(src).filter((t) => t.type !== 'text');
const text = (src: string) => tokens(src).filter((t) => t.type === 'text').map((t) => t.content).join('');

describe('mathPlugin', () => {
  it('reads $...$ and \\(...\\) inline, keeping the backslashes', () => {
    expect(math('Energy is $E = mc^2$ and \\(e^{i\\pi} + 1 = 0\\).')).toEqual([
      { type: 'math_inline', content: 'E = mc^2', display: false },
      { type: 'math_inline', content: 'e^{i\\pi} + 1 = 0', display: false },
    ]);
  });

  it('reads $$ and \\[ blocks over several lines, with \\\\ row breaks intact', () => {
    expect(math('Matrix:\n\n$$\nA = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}\n$$\n\nAfter')).toEqual([
      { type: 'math_block', content: 'A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}' },
    ]);
    expect(math('\\[\nx = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n\\]')).toEqual([
      { type: 'math_block', content: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}' },
    ]);
  });

  it('reads a one-line $$ block, and a block right under a paragraph line', () => {
    expect(math('$$ \\int_0^1 x\\,dx $$')).toEqual([{ type: 'math_block', content: '\\int_0^1 x\\,dx' }]);
    expect(math('So:\n$$\nx^2\n$$')).toEqual([{ type: 'math_block', content: 'x^2' }]);
  });

  it('treats $$...$$ and \\[...\\] inside a line of text as display math in the line', () => {
    expect(math('so $$x^2$$ holds and \\[y\\] too')).toEqual([
      { type: 'math_inline', content: 'x^2', display: true },
      { type: 'math_inline', content: 'y', display: true },
    ]);
  });

  it('leaves prices as text', () => {
    for (const src of ['It costs $5 and the other costs $10.', 'Between $5-$10 a day', 'Pay $ 5 now', 'Escaped \\$x\\$ stays']) {
      expect(math(src)).toEqual([]);
    }
    expect(text('It costs $5 and the other costs $10.')).toBe('It costs $5 and the other costs $10.');
  });

  it('leaves math that has not closed yet as text, as it streams in', () => {
    expect(math('The answer is $x^')).toEqual([]);
    expect(math('$$\n\\frac{1}{2}')).toEqual([]);
    expect(text('$$\n\\frac{1}{2}')).toContain('$$');
  });

  it('does not touch math inside code', () => {
    expect(math('Use `$x$` or\n\n```\n$$ y $$\n```')).toEqual([]);
  });

  it('works inside lists and quotes', () => {
    expect(math('- item $a_1$\n- item\n\n  $$\n  b\n  $$\n\n> quote $c$')).toEqual([
      { type: 'math_inline', content: 'a_1', display: false },
      { type: 'math_block', content: 'b' },
      { type: 'math_inline', content: 'c', display: false },
    ]);
  });
});
