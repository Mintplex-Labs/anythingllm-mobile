/**
 * markdown-it plugin that lifts LaTeX out of a reply before markdown gets to it. Without it the
 * escape rule eats the backslashes (`\(` -> `(`, `\\` -> `\`, `\,` -> `,`) and the math is lost.
 *
 * Emits two token types, rendered by the `math_inline` / `math_block` rules of the chat markdown:
 *   math_inline  `$...$`, `\(...\)`, plus `$$...$$` / `\[...\]` inside a line of text (meta.display)
 *   math_block   `$$...$$` / `\[...\]` starting a line, on one line or spread over several
 *
 * A single `$` only opens math when the next character is not a space and only closes when the one
 * before it is not a space and the one after is not a digit, so "costs $5 and $10" stays text.
 */
type MarkdownIt = any;
type StateInline = any;
type StateBlock = any;

const DOLLAR = 0x24;
const BACKSLASH = 0x5c;

const isSpace = (code: number) => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
const isDigit = (code: number) => code >= 0x30 && code <= 0x39;

/** Index of `close` at or after `from` in `src`, skipping backslash-escaped characters, or -1. */
function findClose(src: string, from: number, close: string, end = src.length): number {
  for (let i = from; i <= end - close.length; i++) {
    if (src.charCodeAt(i) === BACKSLASH && close.charCodeAt(0) !== BACKSLASH) {
      i++;
      continue;
    }
    if (src.startsWith(close, i)) return i;
  }
  return -1;
}

function pushInline(state: StateInline, content: string, markup: string, display: boolean, silent: boolean, next: number) {
  if (!content.trim()) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = content.trim();
    token.markup = markup;
    token.meta = { display };
  }
  state.pos = next;
  return true;
}

function mathInline(state: StateInline, silent: boolean): boolean {
  const { src, pos, posMax } = state;
  const code = src.charCodeAt(pos);

  if (code === BACKSLASH) {
    const opener = src.charCodeAt(pos + 1);
    if (opener !== 0x28 /* ( */ && opener !== 0x5b /* [ */) return false;
    const close = opener === 0x28 ? '\\)' : '\\]';
    const end = findClose(src, pos + 2, close, posMax);
    if (end < 0) return false;
    return pushInline(state, src.slice(pos + 2, end), opener === 0x28 ? '\\(' : '\\[', opener === 0x5b, silent, end + 2);
  }

  if (code !== DOLLAR) return false;
  if (pos > 0 && src.charCodeAt(pos - 1) === BACKSLASH) return false;

  if (src.charCodeAt(pos + 1) === DOLLAR) {
    const end = findClose(src, pos + 2, '$$', posMax);
    if (end < 0) return false;
    return pushInline(state, src.slice(pos + 2, end), '$$', true, silent, end + 2);
  }

  const first = src.charCodeAt(pos + 1);
  if (pos + 1 >= posMax || isSpace(first)) return false;
  for (let i = pos + 1; i < posMax; i++) {
    const c = src.charCodeAt(i);
    if (c === BACKSLASH) {
      i++;
      continue;
    }
    if (c !== DOLLAR) continue;
    if (isSpace(src.charCodeAt(i - 1))) continue;
    if (i + 1 < posMax && isDigit(src.charCodeAt(i + 1))) continue;
    return pushInline(state, src.slice(pos + 1, i), '$', false, silent, i + 1);
  }
  return false;
}

function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  let start = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  // Four or more spaces is an indented code block.
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;

  const line = state.src.slice(start, max);
  const open = line.startsWith('$$') ? '$$' : line.startsWith('\\[') ? '\\[' : null;
  if (!open) return false;
  const close = open === '$$' ? '$$' : '\\]';

  let content: string;
  let lastLine = startLine;
  const rest = line.slice(2);
  const sameLine = rest.indexOf(close);
  if (sameLine >= 0) {
    // `$$ x $$` on one line; anything after the closer means this was inline math in a paragraph.
    if (rest.slice(sameLine + 2).trim()) return false;
    content = rest.slice(0, sameLine);
  } else {
    const parts = [rest];
    let found = false;
    for (let next = startLine + 1; next < endLine; next++) {
      start = state.bMarks[next] + state.tShift[next];
      max = state.eMarks[next];
      // A line indented less than the block's content ends a list item or quote before the math closes.
      if (start < max && state.sCount[next] < state.blkIndent) break;
      const text = state.src.slice(start, max);
      const at = text.indexOf(close);
      if (at >= 0) {
        if (text.slice(at + 2).trim()) return false;
        parts.push(text.slice(0, at));
        lastLine = next;
        found = true;
        break;
      }
      parts.push(text);
    }
    // Not closed yet (still streaming, or a stray `$$`): leave it to the paragraph as plain text.
    if (!found) return false;
    content = parts.join('\n');
  }
  if (!content.trim()) return false;
  if (silent) return true;

  state.line = lastLine + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = content.trim();
  token.markup = open;
  token.map = [startLine, state.line];
  return true;
}

export default function mathPlugin(md: MarkdownIt) {
  // Before `escape`, or `\(`, `\[` and `\\` lose their backslashes first.
  md.inline.ruler.before('escape', 'math_inline', mathInline);
  md.block.ruler.before('paragraph', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
}
