import {
  CANVAS_GRADIENT_METHODS,
  CANVAS_METHODS,
  CANVAS_PROPERTIES,
  CANVAS_SIZE_MEMBERS,
  WIDGET_AUTHORING_GUIDE,
  WIDGET_GUIDE_CHAIN_EXAMPLE,
  WIDGET_GUIDE_EXAMPLES,
} from '../prompt';
import {
  WIDGET_COLOR_TOKENS,
  WIDGET_ICON_NAMES,
  WIDGET_LIMITS,
  WIDGET_NODE_TYPES,
  WIDGET_SIZE_DP,
  type WidgetSize,
} from '../types';

const L = WIDGET_LIMITS;
const METHODS = new Set<string>(CANVAS_METHODS);
const PROPERTIES = new Set<string>(CANVAS_PROPERTIES);
const SIZE_MEMBERS = new Set<string>(CANVAS_SIZE_MEMBERS);
const GRADIENT_METHODS = new Set<string>(CANVAS_GRADIENT_METHODS);
const NODE_TYPES = new Set<string>(WIDGET_NODE_TYPES);
const ICONS = new Set<string>(WIDGET_ICON_NAMES);
const TOKENS = new Set<string>(WIDGET_COLOR_TOKENS);
const NODE_COLOR_PROPS = ['bg', 'color', 'trackColor'];
const SIZES = Object.keys(WIDGET_SIZE_DP) as WidgetSize[];

type Script = {
  render: (ctx: unknown) => any;
  load: ((ctx: unknown) => any) | null;
  onAction: ((ctx: unknown, action: unknown) => any) | null;
};

/** Evaluates an example the way the sandbox does: plain script, top-level functions. */
function compile(code: string): Script {
  // eslint-disable-next-line no-new-func
  return new Function(
    `"use strict";\n${code}\n;return { render: render, load: typeof load === 'function' ? load : null, onAction: typeof onAction === 'function' ? onAction : null };`,
  )();
}

function ctxFor(size: WidgetSize, extra: { state?: Record<string, unknown>; data?: Record<string, unknown> } = {}) {
  const { widthDp, heightDp } = WIDGET_SIZE_DP[size];
  return { size: { widthDp, heightDp, bucket: size }, now: 1_700_000_000_000, locale: 'en-US', timezone: 'UTC', state: extra.state ?? {}, data: extra.data ?? {} };
}

function isDrawingColor(value: unknown): boolean {
  if (typeof value !== 'string') return typeof value === 'object' && value !== null; // a gradient
  return TOKENS.has(value) || /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^(rgba?|hsla?)\(/.test(value);
}

/**
 * A stand-in for the sandbox's recording context that only knows the supported members, so any
 * other access in an example fails the test the same way it would fail on a device.
 */
function recordingContext(width: number, height: number) {
  const counter = { ops: 0 };
  const values: Record<string, unknown> = {};
  const gradient = () => new Proxy({}, {
    get(_target, key) {
      if (typeof key === 'string' && GRADIENT_METHODS.has(key)) return (_offset: number, color: unknown) => {
        if (!isDrawingColor(color)) throw new Error(`bad colour stop: ${String(color)}`);
      };
      throw new Error(`gradient.${String(key)} is not supported`);
    },
  });
  const g = new Proxy({}, {
    get(_target, key) {
      if (typeof key !== 'string') return undefined;
      if (SIZE_MEMBERS.has(key)) return key === 'width' ? width : height;
      if (METHODS.has(key)) return () => {
        counter.ops += 1;
        if (key.startsWith('create')) return gradient();
        if (key === 'measureText') return { width: 10 };
        return undefined;
      };
      if (PROPERTIES.has(key)) return values[key];
      throw new Error(`g.${key} is not supported`);
    },
    set(_target, key, value) {
      if (typeof key !== 'string' || !PROPERTIES.has(key)) throw new Error(`g.${String(key)} is not supported`);
      if ((key === 'fillStyle' || key === 'strokeStyle' || key === 'shadowColor') && !isDrawingColor(value)) throw new Error(`bad colour: ${String(value)}`);
      values[key] = value;
      counter.ops += 1;
      return true;
    },
  });
  return { g, counter };
}

/** Walks a rendered tree the way validation does, running every canvas `draw` for each frame. */
function checkTree(root: any) {
  let nodes = 0;
  let canvases = 0;
  let animated = 0;
  const visit = (node: any, depth: number, path: string) => {
    nodes += 1;
    expect(depth).toBeLessThanOrEqual(L.treeDepth);
    if (!NODE_TYPES.has(node?.type)) throw new Error(`${path}: unknown node type ${node?.type}`);
    for (const prop of NODE_COLOR_PROPS) {
      if (node[prop] !== undefined && !(TOKENS.has(node[prop]) || /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(node[prop]))) throw new Error(`${path}.${prop}: bad colour ${node[prop]}`);
    }
    if (node.type === 'icon' && !ICONS.has(node.name)) throw new Error(`${path}: unknown icon ${node.name}`);
    if (node.type === 'button' && node.icon !== undefined && !ICONS.has(node.icon)) throw new Error(`${path}: unknown icon ${node.icon}`);
    if (node.type === 'canvas') {
      canvases += 1;
      expect(typeof node.draw).toBe('function');
      expect(node.width).toBeGreaterThanOrEqual(1);
      expect(node.width).toBeLessThanOrEqual(L.canvasMaxDp);
      expect(node.height).toBeGreaterThanOrEqual(1);
      expect(node.height).toBeLessThanOrEqual(L.canvasMaxDp);
      let frames = 1;
      if (node.animate) {
        animated += 1;
        const { durationMs, fps } = node.animate;
        expect(fps).toBeGreaterThanOrEqual(1);
        expect(fps).toBeLessThanOrEqual(L.canvasMaxFps);
        expect(durationMs).toBeGreaterThanOrEqual(100);
        expect(durationMs).toBeLessThanOrEqual(L.canvasMaxDurationMs);
        frames = Math.round((durationMs / 1000) * fps);
        expect(frames).toBeLessThanOrEqual(L.canvasFrames);
        frames = Math.max(2, frames);
      }
      for (let i = 0; i < frames; i++) {
        const { g, counter } = recordingContext(node.width, node.height);
        node.draw(g, frames === 1 ? 1 : i / (frames - 1));
        expect(counter.ops).toBeLessThanOrEqual(L.canvasOpsPerFrame);
      }
    }
    if (node.backdrop) {
      expect(path).toBe('root');
      expect(node.backdrop.animate).toBeUndefined();
      visit(node.backdrop, depth + 1, `${path}.backdrop`);
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type !== 'list') expect(kids.length).toBeLessThanOrEqual(L.childrenPerStack);
    kids.forEach((child: any, index: number) => visit(child, depth + 1, `${path}.children[${index}]`));
  };
  visit(root, 1, 'root');
  expect(nodes).toBeLessThanOrEqual(L.treeNodes);
  expect(canvases).toBeLessThanOrEqual(L.canvasPerTree);
  expect(animated).toBeLessThanOrEqual(1);
  return { canvases, animated };
}

describe('WIDGET_AUTHORING_GUIDE', () => {
  it('lists every node type, icon and supported canvas member', () => {
    for (const type of WIDGET_NODE_TYPES) expect(WIDGET_AUTHORING_GUIDE).toContain(`${type}`);
    for (const icon of WIDGET_ICON_NAMES) expect(WIDGET_AUTHORING_GUIDE).toContain(icon);
    for (const member of [...CANVAS_METHODS, ...CANVAS_PROPERTIES, ...CANVAS_GRADIENT_METHODS]) expect(WIDGET_AUTHORING_GUIDE).toContain(member);
  });

  it('states the canvas limits from the shared constants', () => {
    expect(WIDGET_AUTHORING_GUIDE).toContain(`${L.canvasPerTree} canvases, one animated`);
    expect(WIDGET_AUTHORING_GUIDE).toContain(`${L.canvasFrames} frames`);
    expect(WIDGET_AUTHORING_GUIDE).toContain(`${L.canvasOpsPerFrame} drawing calls per frame`);
    expect(WIDGET_AUTHORING_GUIDE).toContain(`max ${L.canvasMaxDp}`);
    expect(WIDGET_AUTHORING_GUIDE).toContain(`100-${L.canvasMaxDurationMs}`);
    expect(WIDGET_AUTHORING_GUIDE).toContain(`max ${L.canvasMaxFps}`);
  });

  it('explains when an animation plays and that motion comes only from t', () => {
    expect(WIDGET_AUTHORING_GUIDE).toContain('plays once after any tap');
    expect(WIDGET_AUTHORING_GUIDE).toContain('rests on the last frame (t = 1)');
    expect(WIDGET_AUTHORING_GUIDE).toContain('Motion comes only from t');
    expect(WIDGET_AUTHORING_GUIDE).toContain('measureText is an estimate');
  });

  it('includes both examples verbatim', () => {
    expect(WIDGET_AUTHORING_GUIDE).toContain(WIDGET_GUIDE_EXAMPLES.coin);
    expect(WIDGET_AUTHORING_GUIDE).toContain(WIDGET_GUIDE_EXAMPLES.data);
  });
});

describe('guide examples', () => {
  it.each(Object.entries(WIDGET_GUIDE_EXAMPLES))('%s uses only supported canvas members in its source', (_name, code) => {
    const used = Array.from(code.matchAll(/\bg\.([A-Za-z]+)/g), (match) => match[1]);
    expect(used.length).toBeGreaterThan(0);
    const unsupported = used.filter((member) => !METHODS.has(member) && !PROPERTIES.has(member) && !SIZE_MEMBERS.has(member));
    expect(unsupported).toEqual([]);
    expect(code).not.toMatch(/drawImage|getImageData|createPattern|Path2D|requestAnimationFrame|setTimeout|setInterval|Date\.now|new Date|fetch\(/);
  });

  it('coin flip renders at every size and animates only after a flip', () => {
    const script = compile(WIDGET_GUIDE_EXAMPLES.coin);
    for (const size of SIZES) {
      expect(checkTree(script.render(ctxFor(size))).animated).toBe(0);
      const flipped = script.onAction!(ctxFor(size), { id: 'flip' });
      expect(['H', 'T']).toContain(flipped.state.side);
      expect(flipped.state.flips).toBe(1);
      const afterFlip = checkTree(script.render(ctxFor(size, { state: flipped.state })));
      expect(afterFlip).toEqual({ canvases: 1, animated: 1 });
      const reset = script.onAction!(ctxFor(size, { state: flipped.state }), { id: 'reset' });
      expect(checkTree(script.render(ctxFor(size, { state: reset.state }))).animated).toBe(0);
    }
  });

  it('data example draws the ring from live data and falls back when the request fails', () => {
    const script = compile(WIDGET_GUIDE_EXAMPLES.data);
    const requests = script.load!(ctxFor('small'));
    expect(requests).toHaveLength(1);
    expect(requests[0].url.startsWith('https://')).toBe(true);
    expect(requests[0].headers.Authorization).toContain('{{secret:EXAMPLE_KEY}}');
    const ok = { usage: { ok: true, status: 200, text: '', json: { used: 412, limit: 1000 } } };
    const failed = { usage: { ok: false, status: 0, text: '', json: null, error: 'secret_missing' } };
    for (const size of SIZES) {
      expect(checkTree(script.render(ctxFor(size, { data: ok })))).toEqual({ canvases: 2, animated: 1 });
      const fallback = script.render(ctxFor(size, { data: failed }));
      expect(checkTree(fallback).canvases).toBe(0);
      expect(JSON.stringify(fallback)).toContain('Add your API key in the app');
      expect(() => checkTree(script.render(ctxFor(size)))).not.toThrow();
    }
    expect(script.onAction!(ctxFor('medium'), { id: 'refresh' })).toEqual({ reload: true });
  });

  it('chain example asks for the list, then its items, and stops when the list fails', () => {
    const { load } = compile(`${WIDGET_GUIDE_CHAIN_EXAMPLE}\nfunction render() {}`);
    const next = (data: Record<string, unknown>) => load!(ctxFor('small', { data })).map((request: any) => request.id);
    expect(WIDGET_AUTHORING_GUIDE).toContain(WIDGET_GUIDE_CHAIN_EXAMPLE);
    expect(next({})).toEqual(['top']);
    expect(next({ top: { ok: true, json: [7, 8] } })).toEqual(['story7', 'story8']);
    expect(next({ top: { ok: true, json: Array.from({ length: 500 }, (_, i) => i) } }).length).toBeLessThan(L.requestsPerRefresh);
    expect(next({ top: { ok: false, json: null } })).toEqual([]);
  });
});
