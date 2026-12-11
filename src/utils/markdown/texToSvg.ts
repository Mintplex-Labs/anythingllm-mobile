/**
 * TeX -> SVG with MathJax, which runs in plain JS (no WebView or DOM) and draws every glyph as a
 * path, so the result renders with react-native-svg and needs no math font.
 *
 * MathJax is a large module, so it is required on the first formula rather than at startup.
 */
export type TexSvg = {
  /** SVG markup; glyphs are filled with `currentColor` */
  xml: string;
  /** Size in ems of the surrounding text */
  width: number;
  height: number;
  /** How far the formula drops below the text baseline, in ems */
  depth: number;
};

type Converter = (tex: string, display: boolean) => string;

let converter: Converter | null = null;

function getConverter(): Converter {
  if (converter) return converter;
  const { mathjax } = require('mathjax-full/js/mathjax.js');
  const { TeX } = require('mathjax-full/js/input/tex.js');
  const { SVG } = require('mathjax-full/js/output/svg.js');
  const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
  const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
  // Each configuration registers its package on import. Listed by hand instead of AllPackages,
  // which also pulls in `require` / `autoload` and their dynamic loader.
  require('mathjax-full/js/input/tex/base/BaseConfiguration.js');
  require('mathjax-full/js/input/tex/ams/AmsConfiguration.js');
  require('mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js');
  require('mathjax-full/js/input/tex/braket/BraketConfiguration.js');
  require('mathjax-full/js/input/tex/cancel/CancelConfiguration.js');
  require('mathjax-full/js/input/tex/cases/CasesConfiguration.js');
  require('mathjax-full/js/input/tex/color/ColorConfiguration.js');
  require('mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js');
  require('mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js');
  require('mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js');
  require('mathjax-full/js/input/tex/physics/PhysicsConfiguration.js');
  require('mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js');

  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const document = mathjax.document('', {
    InputJax: new TeX({
      packages: ['base', 'ams', 'boldsymbol', 'braket', 'cancel', 'cases', 'color', 'mathtools', 'mhchem', 'newcommand', 'physics', 'textmacros'],
    }),
    // 'none' writes each glyph's path in place instead of <use> references to shared <defs>.
    OutputJax: new SVG({ fontCache: 'none' }),
  });
  converter = (tex, display) => adaptor.innerHTML(document.convert(tex, { display }));
  return converter;
}

const VIEWBOX = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/;
const CACHE_LIMIT = 300;
const cache = new Map<string, TexSvg | null>();

/** Renders `tex`, or null when it is not valid TeX (unknown command, unbalanced braces, ...). */
export function texToSvg(tex: string, display: boolean): TexSvg | null {
  const key = `${display ? 'D' : 'I'}${tex}`;
  if (cache.has(key)) return cache.get(key)!;

  let result: TexSvg | null = null;
  try {
    const xml = getConverter()(tex, display);
    const viewBox = xml.match(VIEWBOX);
    // MathJax draws errors as red source text in an <merror>; showing the plain source reads better.
    if (viewBox && !xml.includes('data-mml-node="merror"')) {
      // viewBox units are 1/1000 em, with the baseline at y = 0.
      const minY = Number(viewBox[2]);
      const width = Number(viewBox[3]) / 1000;
      const height = Number(viewBox[4]) / 1000;
      result = { xml, width, height, depth: Math.max(0, height + minY / 1000) };
    }
  } catch {
    result = null;
  }

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
