import { applyCodeEdits } from '../applyEdits';

const CODE = [
  'function render(ctx) {',
  '  var count = ctx.state.count || 0;',
  '  return { type: "text", value: String(count) };',
  '}',
  'function onAction(ctx, action) {',
  '  var count = ctx.state.count || 0;',
  '  return { state: { count: count + 1 } };',
  '}',
].join('\n');

describe('applyCodeEdits', () => {
  test('applies a single exact-once edit', () => {
    const result = applyCodeEdits(CODE, [{ old_string: 'String(count)', new_string: '"Count: " + count' }]);
    expect(result).toEqual({ ok: true, code: CODE.replace('String(count)', '"Count: " + count'), replacements: 1 });
  });

  test('applies edits in order, each on the result of the previous one', () => {
    const result = applyCodeEdits(CODE, [
      { old_string: 'count + 1', new_string: 'count + step' },
      { old_string: 'count + step', new_string: 'count + step * 2' },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.code).toContain('count + step * 2');
  });

  test('a later edit can target text an earlier edit created, and fails if it targets text an earlier edit removed', () => {
    const result = applyCodeEdits(CODE, [
      { old_string: 'count + 1', new_string: 'count + 2' },
      { old_string: 'count + 1', new_string: 'count + 3' },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.editIndex).toBe(1);
      expect(result.error).toContain('edits[1].old_string was not found');
      expect(result.error).toContain('after edits[0] was applied');
    }
  });

  test('is all or nothing: a failing edit leaves no partial changes behind', () => {
    const result = applyCodeEdits(CODE, [
      { old_string: 'String(count)', new_string: 'X' },
      { old_string: 'does not exist', new_string: 'Y' },
    ]);
    expect(result).toMatchObject({ ok: false, editIndex: 1 });
  });

  test('rejects an ambiguous match unless replace_all is set', () => {
    const old = 'var count = ctx.state.count || 0;';
    const ambiguous = applyCodeEdits(CODE, [{ old_string: old, new_string: 'var count = ctx.state.count ?? 0;' }]);
    expect(ambiguous.ok).toBe(false);
    if (!ambiguous.ok) {
      expect(ambiguous.editIndex).toBe(0);
      expect(ambiguous.error).toContain('matches 2 places');
      expect(ambiguous.error).toContain('replace_all');
    }

    const all = applyCodeEdits(CODE, [{ old_string: old, new_string: 'var count = ctx.state.count ?? 0;', replace_all: true }]);
    expect(all.ok).toBe(true);
    if (all.ok) {
      expect(all.replacements).toBe(2);
      expect(all.code).not.toContain('|| 0');
    }
  });

  test('not found gives a whitespace hint when a normalised match exists', () => {
    const result = applyCodeEdits(CODE, [{ old_string: 'var count =   ctx.state.count || 0;\n  return { type: "text"', new_string: 'x' }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('whitespace is ignored');
  });

  test('not found without a normalised match has no whitespace hint', () => {
    const result = applyCodeEdits(CODE, [{ old_string: 'function load(ctx)', new_string: 'x' }]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('was not found');
      expect(result.error).not.toContain('whitespace');
    }
  });

  test('rejects an empty old_string', () => {
    expect(applyCodeEdits(CODE, [{ old_string: '', new_string: 'x' }])).toMatchObject({ ok: false, editIndex: 0 });
  });

  test('rejects old_string equal to new_string', () => {
    const result = applyCodeEdits(CODE, [{ old_string: 'count + 1', new_string: 'count + 1' }]);
    expect(result).toMatchObject({ ok: false, editIndex: 0 });
    if (!result.ok) expect(result.error).toContain('identical');
  });

  test('rejects a missing or non-array edits list and malformed edits', () => {
    expect(applyCodeEdits(CODE, [])).toMatchObject({ ok: false, editIndex: -1 });
    expect(applyCodeEdits(CODE, undefined)).toMatchObject({ ok: false, editIndex: -1 });
    expect(applyCodeEdits(CODE, [{ old_string: 'count' }])).toMatchObject({ ok: false, editIndex: 0 });
  });

  test('treats $ patterns in new_string literally', () => {
    const result = applyCodeEdits(CODE, [{ old_string: 'String(count)', new_string: '"$&" + "$1"' }]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.code).toContain('"$&" + "$1"');
  });
});
