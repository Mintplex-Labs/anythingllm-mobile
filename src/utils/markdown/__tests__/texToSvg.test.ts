import { texToSvg } from '../texToSvg';

describe('texToSvg', () => {
  it('draws a formula as currentColor paths, sized in ems', () => {
    const svg = texToSvg('\\frac{1}{2}', false)!;
    expect(svg.xml.startsWith('<svg')).toBe(true);
    expect(svg.xml).toContain('fill="currentColor"');
    // Glyph paths are inlined, not <use> references to <defs>.
    expect(svg.xml).not.toContain('<use');
    expect(svg.width).toBeGreaterThan(0);
    expect(svg.height).toBeGreaterThan(svg.depth);
    expect(svg.depth).toBeGreaterThan(0);
  });

  it('handles the environments models use', () => {
    for (const tex of [
      '\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}',
      '\\begin{aligned} f(x) &= (x+1)^2 \\\\ &= x^2 + 2x + 1 \\end{aligned}',
      '\\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}',
      '\\ce{H2O}',
      '\\boldsymbol{\\nabla} \\cdot \\vec{F} = \\rho / \\varepsilon_0',
    ]) {
      expect(texToSvg(tex, true)).not.toBeNull();
    }
  });

  it('returns null for invalid TeX', () => {
    expect(texToSvg('\\notacommand{x}', false)).toBeNull();
    expect(texToSvg('\\frac{1}{', false)).toBeNull();
  });
});
