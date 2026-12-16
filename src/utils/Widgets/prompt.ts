import { WIDGET_COLOR_TOKENS, WIDGET_ICON_NAMES, WIDGET_LIMITS, WIDGET_NODE_TYPES, WIDGET_SIZE_DP } from './types';

const L = WIDGET_LIMITS;
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const dp = (size: keyof typeof WIDGET_SIZE_DP) => `${WIDGET_SIZE_DP[size].widthDp}x${WIDGET_SIZE_DP[size].heightDp}`;

/**
 * The Canvas 2D members a `draw(g, t)` function may use: what the sandbox records and the native
 * rasteriser replays. The guide lists these, and the tests check the examples stay inside them.
 */
export const CANVAS_METHODS = [
    'save', 'restore', 'translate', 'rotate', 'scale', 'transform', 'setTransform', 'resetTransform',
    'beginPath', 'closePath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'arcTo',
    'ellipse', 'rect', 'roundRect', 'fill', 'stroke', 'clip', 'fillRect', 'strokeRect', 'clearRect',
    'fillText', 'strokeText', 'measureText', 'createLinearGradient', 'createRadialGradient', 'setLineDash',
] as const;
export const CANVAS_PROPERTIES = [
    'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset',
    'globalAlpha', 'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
] as const;
/** Read-only size of the drawing in dp. */
export const CANVAS_SIZE_MEMBERS = ['width', 'height'] as const;
/** The only method on what the gradient constructors return. */
export const CANVAS_GRADIENT_METHODS = ['addColorStop'] as const;

const COIN_EXAMPLE = `function coin(g, t, side) {
  var e = 1 - Math.pow(1 - t, 3); // ease-out: quick toss, soft landing
  var r = g.width * 0.36, lift = Math.sin(e * Math.PI) * r * 0.6;
  var turn = Math.cos(e * Math.PI * 5); // 5 half-turns, face-on again at t = 1
  g.fillStyle = 'rgba(0,0,0,0.18)'; // ground shadow shrinks as the coin rises
  g.beginPath(); g.ellipse(g.width / 2, g.height - 8, r - lift * 0.4, 5, 0, 0, Math.PI * 2); g.fill();
  g.translate(g.width / 2, g.height - 14 - r - lift);
  g.scale(1, Math.max(0.06, Math.abs(turn)));
  disc(g, r, 3, '#9A6408'); // rim
  var body = g.createLinearGradient(0, -r, 0, r);
  body.addColorStop(0, '#FFE58A'); body.addColorStop(1, '#C98A12');
  disc(g, r, 0, body);
  g.fillStyle = '#7A4E05'; g.font = 'bold ' + Math.round(r) + 'px sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(turn < 0 ? side : side === 'H' ? 'T' : 'H', 0, 2);
  var shine = g.createRadialGradient(-r / 2, -r / 2, 1, -r / 2, -r / 2, r);
  shine.addColorStop(0, 'rgba(255,255,255,0.5)'); shine.addColorStop(1, 'rgba(255,255,255,0)');
  disc(g, r, 0, shine); // highlight
}
function disc(g, r, y, fill) { g.fillStyle = fill; g.beginPath(); g.arc(0, y, r, 0, Math.PI * 2); g.fill(); }
function render(ctx) {
  var s = ctx.state, b = ctx.size.bucket, side = s.side || 'H', w = b === 'small' ? 64 : 100;
  var art = { type: 'canvas', width: w, height: w + 20,
    animate: s.spin ? { durationMs: 1000, fps: 15 } : undefined, // only right after a flip
    draw(g, t) { coin(g, t, side); } };
  var flip = { type: 'button', icon: 'arrows-clockwise', label: 'Flip', actionId: 'flip' };
  if (b === 'small') return { type: 'vstack', padding: 12, gap: 6, align: 'center', children: [art, flip] };
  return { type: b === 'large' ? 'vstack' : 'hstack', padding: 16, gap: 14, align: 'center', children: [art,
    { type: 'vstack', gap: 6, align: 'center', children: [
      { type: 'text', value: side === 'H' ? 'Heads' : 'Tails', size: 22, weight: 'bold' },
      { type: 'text', value: (s.flips || 0) + ' flips', size: 12, color: 'muted' },
      { type: 'hstack', gap: 8, children: [flip,
        { type: 'button', label: 'Reset', actionId: 'reset', bg: 'transparent', color: 'muted' }] }] }] };
}
function onAction(ctx, action) {
  if (action.id === 'reset') return { state: { side: ctx.state.side, spin: false } };
  return { state: { side: Math.random() < 0.5 ? 'H' : 'T', flips: (ctx.state.flips || 0) + 1, spin: true } };
}`;

const DATA_EXAMPLE = `// allowed_hosts ["api.example.com"], secrets [{ name: "EXAMPLE_KEY", label: "Example API key", host: "api.example.com" }]
function load(ctx) {
  return [{ id: 'usage', url: 'https://api.example.com/v1/usage', headers: { Authorization: 'Bearer {{secret:EXAMPLE_KEY}}' } }];
}
function render(ctx) {
  var r = ctx.data.usage, u = r && r.ok && r.json, b = ctx.size.bucket;
  if (!u || !(u.used >= 0 && u.limit > 0)) return { type: 'vstack', gap: 6, align: 'center', children: [
    { type: 'icon', name: 'warning', color: 'warning' },
    { type: 'text', value: r && r.error === 'secret_missing' ? 'Add your API key in the app' : 'Usage unavailable',
      color: 'muted', align: 'center', maxLines: 2 }] };
  var frac = Math.min(1, u.used / u.limit), d = b === 'large' ? 150 : 110, W = ctx.size.widthDp, H = ctx.size.heightDp;
  var sky = { type: 'canvas', width: W, height: H, draw(g) { // its own colours, so hex text below
    var bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#1B1464'); bg.addColorStop(1, '#6A1B9A');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.06)'; g.beginPath(); g.arc(W, 0, H * 0.8, 0, Math.PI * 2); g.fill(); } };
  var dial = { type: 'zstack', align: 'center', children: [
    { type: 'canvas', width: d, height: d, animate: { durationMs: 800, fps: 15 }, draw(g, t) {
      var c = d / 2, end = -Math.PI / 2 + Math.PI * 2 * frac * (1 - Math.pow(1 - t, 3));
      g.lineWidth = 10; g.lineCap = 'round';
      g.strokeStyle = '#FFFFFF'; g.globalAlpha = 0.15;
      g.beginPath(); g.arc(c, c, c - 7, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1; g.strokeStyle = frac > 0.9 ? '#FF6B6B' : '#5EEAD4';
      g.beginPath(); g.arc(c, c, c - 7, -Math.PI / 2, end); g.stroke(); } },
    { type: 'text', value: Math.round(frac * 100) + '%', size: Math.round(d / 4), weight: 'bold', color: '#FFFFFF' }] };
  if (b === 'small') return { type: 'vstack', align: 'center', backdrop: sky, actionId: 'refresh', children: [dial] };
  return { type: 'hstack', padding: 16, gap: 16, align: 'center', backdrop: sky, actionId: 'refresh', children: [dial, { type: 'vstack', gap: 4, children: [
    { type: 'text', value: 'API usage', size: 12, color: '#C7B8F5' },
    { type: 'text', value: u.used + ' of ' + u.limit, size: 18, weight: 'bold', maxLines: 1, color: '#FFFFFF' },
    { type: 'text', value: 'Open dashboard', size: 12, color: '#5EEAD4', url: 'https://example.com/usage' }] }] };
}
function onAction(ctx, action) {
  if (action.id === 'refresh') return { reload: true };
}`;

const CHAIN_EXAMPLE = `function load(ctx) {
  var top = ctx.data.top;
  if (!top) return [{ id: 'top', url: 'https://hacker-news.firebaseio.com/v0/topstories.json' }];
  if (!top.ok || !Array.isArray(top.json)) return [];
  return top.json.slice(0, 5).map(function (n) { return { id: 'story' + n, url: 'https://hacker-news.firebaseio.com/v0/item/' + n + '.json' }; });
}`;

/** Shows load() building requests from an earlier response; exported for the tests. */
export const WIDGET_GUIDE_CHAIN_EXAMPLE = CHAIN_EXAMPLE;

/** The worked examples, exported so tests can run them against the node and canvas contracts. */
export const WIDGET_GUIDE_EXAMPLES = { coin: COIN_EXAMPLE, data: DATA_EXAMPLE } as const;

/**
 * What a model needs to write a widget script that passes validation and looks designed on a home
 * screen. Built from the shared constants so the guide cannot drift from what native enforces.
 */
export const WIDGET_AUTHORING_GUIDE = `# Writing a home screen widget

A widget is a plain JavaScript script (no import/export) run in a native sandbox; the tree it returns is drawn on the Android home screen. Functions are synchronous and pure: no fetch, timers, async, console or DOM; the host does all I/O. Each call gets ${L.cpuMsPerCall} ms of CPU.

## Functions (top-level declarations)
- render(ctx), required: returns the root node. Runs after load results arrive and after every tap. Same ctx, same tree: put randomness in onAction and save it in state.
- load(ctx), optional: returns requests [{ id, url, method?: "GET"|"POST", headers?, body? }]. Runs on each refresh (every refresh_interval_mins, min ${L.minRefreshMins}) and when an action reloads. To build a request from an earlier response, see Chaining.
- onData(ctx), optional: runs once per refresh after all responses arrive, before render. Return { state } to keep something between refreshes (a previous price, a history array you trim) or nothing. Skip saving when a request failed.
- onAction(ctx, action), optional: runs on a tap with action = { id, payload } from the tapped node. Return { state?, reload? } or nothing. state REPLACES saved state (Object.assign({}, ctx.state, {...}) keeps other keys). reload: true reruns load first; otherwise render reuses the last data.

ctx = { size: { widthDp, heightDp, bucket: "small"|"medium"|"large" }, now (epoch ms), locale, timezone, state (read-only, starts as initial_state), data: { [request id]: { ok, status, text, json, error? } } }

Requests: https only, to allowed_hosts the user approved; ${L.requestTimeoutMs / 1000} s timeout; body cut at ${kb(L.responseBytes)}; json is null if not JSON. When a request fails the host retries, then gives you its last good response with ok: true and stale: true, so don't build caching. With none saved it stays failed (ok: false, error "host_not_approved", "secret_missing", "timeout", "network", "data_too_large", "dry_run"...) or is missing. render must never throw on that; show a short fallback.

Chaining: load is called again with the responses so far in ctx.data, up to ${L.loadRounds} rounds, until it returns no new id; ids already in ctx.data are not sent again. Requests in one round run in parallel. At most ${L.requestsPerRefresh} requests and ${kb(L.dataBytes)} of responses per refresh, so ask for few, small responses. ctx.data is {} in the first round. Parse and reshape responses with plain JavaScript in any function.
${CHAIN_EXAMPLE}

Secrets: never put a key in code or ask for one in chat. Declare { name, label, host } in secrets (name like WEATHER_KEY) and write {{secret:NAME}} in the url, a header value or the body; the host fills it in only for requests to that host. The user enters the value in the app; you never see it.

## Taps
Give url (http/https, opens the browser) or actionId + payload (runs onAction) to any stack, text, icon, button or canvas to make it tappable, so a whole row can be a link: { type: 'hstack', url: story.url, children: [...] }. Nothing else reacts to taps, and the host adds no buttons of its own. When items have web pages, link them.

## Nodes: { type, ...props }, only these ${WIDGET_NODE_TYPES.length} types
- vstack/hstack: children (required), gap, align ("start"|"center"|"end", cross-axis), padding, bg, radius, fill (equal share of leftover space along the parent's axis). On the root stack only: backdrop, a canvas node drawn edge to edge behind everything (width: ctx.size.widthDp, height: ctx.size.heightDp, no animate).
- zstack: children layered, the first sets the size; align, padding, bg, radius, fill. Puts native text over a drawing.
- list: children, gap. Scrolls. Only as the root or a direct child of the root stack.
- spacer: size or fill: true.
- text: value (required string), size (default 14), weight ("normal"|"medium"|"bold"), mono, color, maxLines, align.
- icon: name (required), size (default 20), color.
- progress: value 0..1 (required), color, trackColor. A flat bar.
- button: actionId or url (required), label and/or icon, payload, bg (default accent), color (default onAccent), radius (default 12).
- timer: mode "up"|"down", at (epoch ms), running, pausedMs (shown as m:ss when not running), size, color. Ticks natively every second.
- canvas: width, height (required, dp, max ${L.canvasMaxDp}), draw(g, t) (required), animate, fill (scale to the space given, keeping aspect). See Drawing.

Colours: a token or "#RRGGBB"/"#AARRGGBB". Tokens follow the user's theme and dark mode; hex does not. ${WIDGET_COLOR_TOKENS.join(', ')}. surface = background (default), onSurface = main text (default), muted = secondary text, accent = primary, onAccent = text on accent, good/warning/critical = status.

Icons (only these): ${WIDGET_ICON_NAMES.join(', ')}.

Limits: depth ${L.treeDepth}, ${L.treeNodes} nodes, ${L.childrenPerStack} children per stack, ${L.listItems} list items, code ${kb(L.codeBytes)}, state ${kb(L.stateBytes)}, ${L.hostsPerWidget} hosts, ${L.secretsPerWidget} secrets.

## Drawing
Native nodes stay crisp and follow the system font: use them for anything tappable or textual (buttons, labels, numbers, lists). Use a canvas for the visual centrepiece: an object (coin, die, dial), a chart, a ring, an illustration. A good widget is usually one drawing, a little native text and one or two buttons.

draw(g, t) uses the HTML Canvas 2D API: g is the context in dp, g.width/g.height its size, transparent at start. Supported: ${CANVAS_METHODS.join(', ')}, gradient.addColorStop; properties ${CANVAS_PROPERTIES.join(', ')}. Nothing else: no drawImage or images, getImageData, createPattern, Path2D, filter, globalCompositeOperation. measureText is an estimate; centre text with textAlign/textBaseline. Colours: CSS hex, rgb(a), hsl(a), names, and the tokens ('accent', 'muted'...), which follow the theme here too. Always set fillStyle/strokeStyle: the default is black, invisible in dark mode. 8-digit hex here is CSS order, #RRGGBBAA.

All frames are drawn up front, so draw must be pure and fast: no timers, requestAnimationFrame or clock reads. Motion comes only from t. Without animate, draw runs once with t = 1. With animate: { durationMs (100-${L.canvasMaxDurationMs}), fps (max ${L.canvasMaxFps}) } it runs per frame, t from 0 to 1. The animation plays once after any tap on the widget, then rests on the last frame (t = 1); refresh, resize and first show draw only t = 1, so t = 1 must be a clean final state showing the result. To animate on some taps only, set a flag in onAction's state and pass animate only when it is set.

Per tree: ${L.canvasPerTree} canvases, one animated; ${L.canvasFrames} frames (durationMs / 1000 * fps); ${L.canvasOpsPerFrame} drawing calls per frame.

## Design
Give every widget its own look, taken from its subject. The lazy default is a plain surface card with an icon, a bold title and a Refresh button on top, and rows of grey text under it: do not produce that. Decide these first, differently each time:
- Background: a backdrop scene or gradient (a court with its lines, a sky that follows the hour, paper grain, a departures board), a solid signature colour, or plain surface when the content is the picture.
- Palette: 2-3 colours that belong to the subject.
- Voice: one giant number, a mono ticker, an editorial headline, a dense numbered list, a dial.
- Composition: off-centre, split, edge to edge, or anchored to a corner. Skip the title when the content says what it is.
Words from the user about style win over all of this.

A widget is glanced at from arm's length over a wallpaper, so it must read in a second:
- One focal element: one large thing; supporting details small (11-13) and muted.
- Generous padding (12-16) and few elements; space is what makes it look calm.
- On surface use tokens for text, so it works in light and dark. On your own background use hex for everything on it (tokens flip with dark mode and can vanish) and keep strong contrast.
- Depth, not flat fills: a gradient body, a soft shadow and a highlight.
- The host puts a small AnythingLLM mark in the bottom left corner of every widget; keep important details of a backdrop or edge-to-edge drawing out of there.
- Short eased animations (600-1200 ms), e.g. ease-out e = 1 - Math.pow(1 - t, 3).
- Branch on ctx.size.bucket (~${dp('small')}, ~${dp('medium')}, ~${dp('large')} dp); on small drop secondary content instead of shrinking everything. Content is shrunk to fit only down to 75%; a widget that still overflows is refused, so for 3+ rows on small or medium use maxLines: 1 or a list.
- render runs only on refresh and taps: use a timer node for anything that ticks.

Saving dry-runs every size, again with all requests failed, then each button. On an error, fix that spot and retry. Until the user approves a host its requests fail in the dry run, so chained rounds are untested: handle them carefully.

## Example: coin flip
${COIN_EXAMPLE}

## Example: API data with a key
${DATA_EXAMPLE}
`;
