package com.anythingllm.widgets.canvas

import com.anythingllm.widgets.WidgetLimits

/**
 * JavaScript evaluated before every widget script. It defines `__wcCanvas.finish(tree)`, which the
 * wrapper calls on render()'s result: every `canvas` node's `draw(g, t)` runs against a recording
 * HTML Canvas 2D context once per frame, the commands land in `frames` (format in CanvasCommands)
 * and `draw` is deleted so no function reaches JSON.
 *
 * It sits at global scope ahead of the wrapper function, so a widget's own declarations (even a
 * `var Math`) cannot reach into it, and its stack frames fall before the widget code's first line,
 * so an error thrown here is reported at the draw() line that called it.
 *
 * `g` is a Proxy: anything outside the supported subset throws an error naming the member and what
 * to use instead, so the model can fix its code. Every number is checked (NaN and Infinity are the
 * usual bugs) and rounded: 2 decimals for coordinates, 3 for angles and scale factors.
 */
internal object CanvasRecorder {
    private val LIMITS = "{ops:${WidgetLimits.CANVAS_OPS_PER_FRAME},frames:${WidgetLimits.CANVAS_FRAMES}," +
        "perTree:${WidgetLimits.CANVAS_PER_TREE},maxDp:${WidgetLimits.CANVAS_MAX_DP},text:${CanvasCommands.MAX_TEXT}}"

    /** The prelude, ending with a newline. */
    val PRELUDE: String = SOURCE + "})($LIMITS);\n"

    val LINE_COUNT: Int = PRELUDE.count { it == '\n' }
}

// A raw string: never put a dollar sign followed by a letter or brace in it.
// CANVAS-PRELUDE-BEGIN
private const val SOURCE = """var Path2D = function () { throw new Error("Path2D is not available in widget drawings; build the path on g with beginPath(), moveTo(), lineTo(), arc() and then fill() or stroke()"); };
var requestAnimationFrame = function () { throw new Error("requestAnimationFrame is not available; animate a canvas with animate: { durationMs, fps } on the node, and draw(g, t) is called once per frame with t from 0 to 1"); };
var Image = function () { throw new Error("images are not available in widget drawings; draw with paths, arc, rect and fillText"); };
var __wcCanvas = (function (L) {
"use strict";
var METHODS = "save, restore, translate, rotate, scale, transform, setTransform, resetTransform, beginPath, closePath, moveTo, lineTo, quadraticCurveTo, bezierCurveTo, arc, arcTo, ellipse, rect, roundRect, fill, stroke, clip, fillRect, strokeRect, clearRect, fillText, strokeText, measureText, createLinearGradient, createRadialGradient, createConicGradient, setLineDash, getLineDash";
var PROPS = "fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, miterLimit, lineDashOffset, globalAlpha, font, textAlign, textBaseline, shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY, width, height";
var HINTS = {
  drawImage: "images are not available in widget drawings; draw shapes with paths, arc, rect and fillText instead",
  createImageData: "pixel access is not available; draw with paths and fills instead",
  getImageData: "pixel access is not available; draw with paths and fills instead",
  putImageData: "pixel access is not available; draw with paths and fills instead",
  createPattern: "patterns are not available; use a gradient (createLinearGradient) or a solid colour",
  globalCompositeOperation: "compositing modes are not available (only 'source-over'); draw shapes back to front, and use clip() or clearRect() to cut shapes out",
  filter: "filters are not available (only 'none'); use shadowColor and shadowBlur for a glow or a soft shadow",
  isPointInPath: "hit testing is not available; set actionId on the canvas node to make it tappable",
  isPointInStroke: "hit testing is not available; set actionId on the canvas node to make it tappable",
  getTransform: "getTransform() is not available; keep track of your own translate/rotate values, or use save() and restore()",
  reset: "reset() is not available; use resetTransform() and clearRect(0, 0, g.width, g.height)",
  letterSpacing: "letterSpacing is not available; draw characters one by one with fillText if you need spacing",
  wordSpacing: "wordSpacing is not available",
  drawFocusIfNeeded: "focus rings are not available",
  scrollPathIntoView: "scrollPathIntoView() is not available",
  getContext: "g already is the 2D context; call drawing methods on g directly",
  getContextAttributes: "getContextAttributes() is not available"
};
var QUIET = { imageSmoothingEnabled: true, imageSmoothingQuality: "low", direction: "ltr", fontKerning: "auto", textRendering: "auto", fontStretch: "normal", fontVariantCaps: "normal" };
var CAPS = { butt: 1, round: 1, square: 1 };
var JOINS = { miter: 1, round: 1, bevel: 1 };
var ALIGNS = { start: 1, end: 1, left: 1, right: 1, center: 1 };
var BASELINES = { top: 1, hanging: 1, middle: 1, alphabetic: 1, ideographic: 1, bottom: 1 };
var FILL_KEYS = ["fs", "ga", "sc", "sb", "sx", "sy"];
var STROKE_KEYS = ["ss", "lw", "lc", "lj", "ml", "ld", "lo", "ga", "sc", "sb", "sx", "sy"];
var TEXT_KEYS = ["f", "ta", "tb"];
var PROP_KEYS = { fillStyle: "fs", strokeStyle: "ss", lineWidth: "lw", lineCap: "lc", lineJoin: "lj", miterLimit: "ml", lineDashOffset: "lo", globalAlpha: "ga", font: "f", textAlign: "ta", textBaseline: "tb", shadowColor: "sc", shadowBlur: "sb", shadowOffsetX: "sx", shadowOffsetY: "sy" };
var WIDTHS = { " ": 0.25, "!": 0.26, "\"": 0.32, "#": 0.62, "%": 0.73, "&": 0.62, "'": 0.17, "(": 0.34, ")": 0.34, "*": 0.43, "+": 0.57, ",": 0.2, "-": 0.28, ".": 0.26, "/": 0.41, ":": 0.24, ";": 0.21, "<": 0.51, "=": 0.55, ">": 0.51, "?": 0.47, "@": 0.9, "[": 0.27, "]": 0.27, "_": 0.45, "|": 0.24,
  A: 0.65, B: 0.62, C: 0.65, D: 0.66, E: 0.57, F: 0.56, G: 0.68, H: 0.71, I: 0.27, J: 0.55, K: 0.63, L: 0.54, M: 0.87, N: 0.71, O: 0.69, P: 0.63, Q: 0.69, R: 0.62, S: 0.59, T: 0.6, U: 0.65, V: 0.64, W: 0.89, X: 0.63, Y: 0.6, Z: 0.6,
  a: 0.54, b: 0.56, c: 0.52, d: 0.56, e: 0.53, f: 0.35, g: 0.56, h: 0.55, i: 0.24, j: 0.24, k: 0.51, l: 0.24, m: 0.88, n: 0.55, o: 0.57, p: 0.56, q: 0.57, r: 0.34, s: 0.52, t: 0.33, u: 0.55, v: 0.48, w: 0.75, x: 0.5, y: 0.47, z: 0.5 };

function show(v) {
  if (typeof v === "string") return "'" + v.slice(0, 40) + "'";
  if (typeof v === "function") return "a function";
  if (v === null) return "null";
  if (typeof v === "object") return Array.isArray(v) ? "an array" : "an object";
  return String(v);
}
function fail(where, msg) { throw new Error(where + ": " + msg); }
function rd(x) { return Math.round(x * 100) / 100; }
function ra(x) { return Math.round(x * 1000) / 1000; }
function copy(o) { var r = {}; for (var k in o) r[k] = o[k]; return r; }

function parseFont(s) {
  if (typeof s !== "string" || s.length > 100) return null;
  var parts = s.trim().split(/\s+/);
  var bold = false;
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].toLowerCase();
    var m = /^(\d*\.?\d+)(px|pt|em|rem)(\/.*)?$/.exec(p);
    if (m) {
      var n = parseFloat(m[1]);
      var px = m[2] === "pt" ? n * 4 / 3 : (m[2] === "px" ? n : n * 16);
      var fam = parts.slice(i + 1).join(" ").toLowerCase();
      if (!(px > 0) || !fam) return null;
      var mono = /mono|courier|consolas|menlo|monaco|code/.test(fam) && fam.indexOf("sans-serif") !== 0;
      return { px: Math.min(px, 400), bold: bold, mono: mono };
    }
    if (p === "bold" || p === "bolder") bold = true;
    else if (/^\d+$/.test(p)) { if (+p >= 600) bold = true; else if (+p < 1 || +p > 1000) return null; }
    else if (!/^(normal|italic|oblique|lighter|small-caps|condensed|expanded|semi-condensed|semi-expanded)$/.test(p)) return null;
  }
  return null;
}

function textWidth(text, font) {
  var w = 0;
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) { w += 1.2; i++; continue; }
    if (font.mono) { w += code >= 0x2E80 ? 1 : 0.6; continue; }
    var cw = WIDTHS[text.charAt(i)];
    if (cw === undefined) cw = code >= 0x2E80 ? 1 : (code >= 48 && code <= 57 ? 0.56 : 0.56);
    w += cw;
  }
  if (font.bold && !font.mono) w *= 1.06;
  return w * font.px;
}

function Recorder(where, w, h) {
  this.where = where;
  this.w = w;
  this.h = h;
  this.out = [];
  this.stack = [];
  this.cur = { fs: "#000000", ss: "#000000", lw: 1, lc: "butt", lj: "miter", ml: 10, ld: [], lo: 0, ga: 1, f: "10px sans-serif", ta: "start", tb: "alphabetic", sc: "rgba(0, 0, 0, 0)", sb: 0, sx: 0, sy: 0 };
  this.sent = {};
  for (var k in this.cur) this.sent[k] = JSON.stringify(this.encode(this.cur[k]));
  this.quiet = copy(QUIET);
  this.g = context(this);
}
Recorder.prototype.push = function (cmd) {
  if (this.out.length >= L.ops) {
    fail(this.where, "one frame recorded more than " + L.ops + " drawing commands; draw fewer shapes, e.g. add many rect() or arc() calls to one path and fill() it once instead of filling each shape");
  }
  this.out.push(cmd);
};
Recorder.prototype.encode = function (v) {
  if (v && typeof v === "object" && v.__wcGradient) {
    var gr = v.__wcGradient;
    return gr.head.concat([gr.stops.slice()]);
  }
  return v;
};
Recorder.prototype.sync = function (keys) {
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    var e = this.encode(this.cur[k]);
    var s = JSON.stringify(e);
    if (s !== this.sent[k]) { this.push([k, e]); this.sent[k] = s; }
  }
};
Recorder.prototype.num = function (v, call, arg) {
  var x = +v;
  if (typeof v === "object" && v !== null) x = NaN;
  if (!isFinite(x)) {
    var what = call.slice(-1) === "=" ? "g." + call.slice(0, -2) + " was set to " + show(v) : "g." + call + " got " + show(v) + " for " + arg;
    fail(this.where, what + "; every number passed to a drawing call must be finite (look for a division by zero, an undefined value or a missing argument)");
  }
  return x;
};
Recorder.prototype.nums = function (args, names, call) {
  var out = [];
  for (var i = 0; i < names.length; i++) out.push(this.num(args[i], call, names[i]));
  return out;
};
Recorder.prototype.radius = function (v, call, arg) {
  var r = this.num(v, call, arg);
  if (r < 0) fail(this.where, "g." + call + " got a negative " + arg + " (" + r + "); radii must be 0 or more");
  return r;
};
Recorder.prototype.style = function (v, prop) {
  if (typeof v === "string") {
    if (v.length > 64) fail(this.where, "g." + prop + " is too long to be a colour: " + show(v));
    return v.trim();
  }
  if (v && typeof v === "object" && v.__wcGradient) return v;
  fail(this.where, "g." + prop + " must be a CSS colour string such as '#FF8800', 'rgba(0, 0, 0, 0.5)' or a widget colour token like 'accent', or a gradient from g.createLinearGradient(), got " + show(v));
};
Recorder.prototype.font = function () {
  return parseFont(this.cur.f) || { px: 10, bold: false, mono: false };
};
Recorder.prototype.set = function (prop, v) {
  var where = this.where;
  switch (prop) {
    case "fillStyle": this.cur.fs = this.style(v, prop); return;
    case "strokeStyle": this.cur.ss = this.style(v, prop); return;
    case "shadowColor":
      if (typeof v !== "string" || v.length > 64) fail(where, "g.shadowColor must be a CSS colour string, got " + show(v));
      this.cur.sc = v.trim(); return;
    case "lineWidth": { var lw = this.num(v, "lineWidth =", "the value"); if (lw > 0) this.cur.lw = rd(lw); return; }
    case "miterLimit": { var ml = this.num(v, "miterLimit =", "the value"); if (ml > 0) this.cur.ml = rd(ml); return; }
    case "lineDashOffset": this.cur.lo = rd(this.num(v, "lineDashOffset =", "the value")); return;
    case "globalAlpha": { var a = this.num(v, "globalAlpha =", "the value"); if (a >= 0 && a <= 1) this.cur.ga = ra(a); return; }
    case "shadowBlur": { var b = this.num(v, "shadowBlur =", "the value"); if (b >= 0) this.cur.sb = rd(b); return; }
    case "shadowOffsetX": this.cur.sx = rd(this.num(v, "shadowOffsetX =", "the value")); return;
    case "shadowOffsetY": this.cur.sy = rd(this.num(v, "shadowOffsetY =", "the value")); return;
    case "lineCap":
      if (!CAPS[v]) fail(where, "g.lineCap must be 'butt', 'round' or 'square', got " + show(v));
      this.cur.lc = v; return;
    case "lineJoin":
      if (!JOINS[v]) fail(where, "g.lineJoin must be 'miter', 'round' or 'bevel', got " + show(v));
      this.cur.lj = v; return;
    case "textAlign":
      if (!ALIGNS[v]) fail(where, "g.textAlign must be 'start', 'end', 'left', 'right' or 'center', got " + show(v));
      this.cur.ta = v; return;
    case "textBaseline":
      if (!BASELINES[v]) fail(where, "g.textBaseline must be 'top', 'hanging', 'middle', 'alphabetic', 'ideographic' or 'bottom', got " + show(v));
      this.cur.tb = v; return;
    case "font":
      if (!parseFont(v)) fail(where, "g.font must be a CSS font with a size in px and a family, like 'bold 16px sans-serif', got " + show(v));
      this.cur.f = v.trim(); return;
  }
};
Recorder.prototype.get = function (prop) {
  if (prop === "width") return this.w;
  if (prop === "height") return this.h;
  if (prop === "canvas") return { width: this.w, height: this.h };
  var key = PROP_KEYS[prop];
  var v = this.cur[key];
  return key === "ld" ? v.slice() : v;
};

function gradient(r, head) {
  var data = { head: head, stops: [] };
  return {
    __wcGradient: data,
    addColorStop: function (offset, color) {
      var o = r.num(offset, "addColorStop()", "offset");
      if (o < 0 || o > 1) fail(r.where, "addColorStop() offset must be between 0 and 1, got " + o);
      if (typeof color !== "string" || color.length > 64) fail(r.where, "addColorStop() colour must be a CSS colour string, got " + show(color));
      if (data.stops.length >= 32) fail(r.where, "a gradient may have at most 16 colour stops");
      data.stops.push(ra(o), color.trim());
    }
  };
}

function unsupported(r, prop) {
  var hint = HINTS[prop];
  if (!hint) {
    var lower = String(prop).toLowerCase();
    var all = (METHODS + ", " + PROPS).split(", ");
    for (var i = 0; i < all.length; i++) {
      if (all[i].toLowerCase() === lower) { hint = "did you mean g." + all[i] + "?"; break; }
    }
  }
  if (!hint) hint = "supported methods: " + METHODS + "; properties: " + PROPS;
  fail(r.where, "g." + String(prop) + " is not supported in widget drawings; " + hint);
}

function noPath2D(r) {
  fail(r.where, "Path2D objects are not available; build the path on g with beginPath(), moveTo(), lineTo(), arc(), then call fill() or stroke() with no arguments");
}

function context(r) {
  var path = function (cmd) { r.push(cmd); };
  var m = {
    save: function () {
      if (r.stack.length >= 64) fail(r.where, "save() nested more than 64 deep; call restore() after each save()");
      r.stack.push({ cur: copy(r.cur), sent: copy(r.sent) });
      r.push(["sv"]);
    },
    restore: function () {
      if (!r.stack.length) return;
      var s = r.stack.pop();
      r.cur = s.cur;
      r.sent = s.sent;
      r.push(["rs"]);
    },
    translate: function (x, y) { var n = r.nums(arguments, ["x", "y"], "translate()"); path(["t", rd(n[0]), rd(n[1])]); },
    rotate: function (a) { path(["r", ra(r.num(a, "rotate()", "angle"))]); },
    scale: function (x, y) { var n = r.nums(arguments, ["x", "y"], "scale()"); path(["s", ra(n[0]), ra(n[1])]); },
    transform: function () {
      var n = r.nums(arguments, ["a", "b", "c", "d", "e", "f"], "transform()");
      path(["tf", ra(n[0]), ra(n[1]), ra(n[2]), ra(n[3]), rd(n[4]), rd(n[5])]);
    },
    setTransform: function (a) {
      var args = arguments;
      if (args.length === 0) args = [1, 0, 0, 1, 0, 0];
      else if (args.length === 1 && a && typeof a === "object") args = [a.a, a.b, a.c, a.d, a.e, a.f];
      var n = r.nums(args, ["a", "b", "c", "d", "e", "f"], "setTransform()");
      path(["st", ra(n[0]), ra(n[1]), ra(n[2]), ra(n[3]), rd(n[4]), rd(n[5])]);
    },
    resetTransform: function () { path(["st", 1, 0, 0, 1, 0, 0]); },
    beginPath: function () { path(["bp"]); },
    closePath: function () { path(["cp"]); },
    moveTo: function (x, y) { var n = r.nums(arguments, ["x", "y"], "moveTo()"); path(["m", rd(n[0]), rd(n[1])]); },
    lineTo: function (x, y) { var n = r.nums(arguments, ["x", "y"], "lineTo()"); path(["l", rd(n[0]), rd(n[1])]); },
    quadraticCurveTo: function () {
      var n = r.nums(arguments, ["cpx", "cpy", "x", "y"], "quadraticCurveTo()");
      path(["q", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]);
    },
    bezierCurveTo: function () {
      var n = r.nums(arguments, ["cp1x", "cp1y", "cp2x", "cp2y", "x", "y"], "bezierCurveTo()");
      path(["c", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3]), rd(n[4]), rd(n[5])]);
    },
    arc: function (x, y, radius, start, end, ccw) {
      var n = r.nums([x, y, start, end], ["x", "y", "startAngle", "endAngle"], "arc()");
      var rad = r.radius(radius, "arc()", "radius");
      path(["a", rd(n[0]), rd(n[1]), rd(rad), ra(n[2]), ra(n[3]), ccw ? 1 : 0]);
    },
    arcTo: function (x1, y1, x2, y2, radius) {
      var n = r.nums(arguments, ["x1", "y1", "x2", "y2"], "arcTo()");
      var rad = r.radius(radius, "arcTo()", "radius");
      path(["at", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3]), rd(rad)]);
    },
    ellipse: function (x, y, rx, ry, rot, start, end, ccw) {
      var n = r.nums([x, y, rot, start, end], ["x", "y", "rotation", "startAngle", "endAngle"], "ellipse()");
      var a = r.radius(rx, "ellipse()", "radiusX");
      var b = r.radius(ry, "ellipse()", "radiusY");
      path(["e", rd(n[0]), rd(n[1]), rd(a), rd(b), ra(n[2]), ra(n[3]), ra(n[4]), ccw ? 1 : 0]);
    },
    rect: function () { var n = r.nums(arguments, ["x", "y", "width", "height"], "rect()"); path(["re", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]); },
    roundRect: function (x, y, w, h, radii) {
      var n = r.nums([x, y, w, h], ["x", "y", "width", "height"], "roundRect()");
      var list = radii === undefined ? [0] : (Array.isArray(radii) ? radii : [radii]);
      if (list.length < 1 || list.length > 4) fail(r.where, "roundRect() radii must be a number or an array of 1 to 4 radii");
      var c = [];
      for (var i = 0; i < list.length; i++) {
        var v = list[i];
        if (v && typeof v === "object") c.push([r.radius(v.x, "roundRect()", "radius x"), r.radius(v.y, "roundRect()", "radius y")]);
        else { var k = r.radius(v, "roundRect()", "radius"); c.push([k, k]); }
      }
      var tl, tr, br, bl;
      if (c.length === 1) { tl = tr = br = bl = c[0]; }
      else if (c.length === 2) { tl = br = c[0]; tr = bl = c[1]; }
      else if (c.length === 3) { tl = c[0]; tr = bl = c[1]; br = c[2]; }
      else { tl = c[0]; tr = c[1]; br = c[2]; bl = c[3]; }
      var all = [tl[0], tl[1], tr[0], tr[1], br[0], br[1], bl[0], bl[1]];
      var same = true;
      for (var j = 1; j < 8; j++) if (all[j] !== all[0]) same = false;
      var cmd = ["rr", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])];
      if (same) cmd.push(rd(all[0])); else for (var q = 0; q < 8; q++) cmd.push(rd(all[q]));
      path(cmd);
    },
    fill: function (a) {
      if (a && typeof a === "object") noPath2D(r);
      if (a !== undefined && a !== "nonzero" && a !== "evenodd") fail(r.where, "fill() takes nothing, 'nonzero' or 'evenodd', got " + show(a));
      r.sync(FILL_KEYS);
      r.push(a === "evenodd" ? ["fi", 1] : ["fi"]);
    },
    stroke: function (a) {
      if (a !== undefined) noPath2D(r);
      r.sync(STROKE_KEYS);
      r.push(["sk"]);
    },
    clip: function (a) {
      if (a && typeof a === "object") noPath2D(r);
      if (a !== undefined && a !== "nonzero" && a !== "evenodd") fail(r.where, "clip() takes nothing, 'nonzero' or 'evenodd', got " + show(a));
      r.push(a === "evenodd" ? ["cl", 1] : ["cl"]);
    },
    fillRect: function () { var n = r.nums(arguments, ["x", "y", "width", "height"], "fillRect()"); r.sync(FILL_KEYS); r.push(["fr", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]); },
    strokeRect: function () { var n = r.nums(arguments, ["x", "y", "width", "height"], "strokeRect()"); r.sync(STROKE_KEYS); r.push(["sr", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]); },
    clearRect: function () { var n = r.nums(arguments, ["x", "y", "width", "height"], "clearRect()"); r.push(["cr", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]); },
    fillText: function (text, x, y, maxWidth) { drawText(r, "ft", "fillText()", text, x, y, maxWidth, arguments.length); },
    strokeText: function (text, x, y, maxWidth) { drawText(r, "stx", "strokeText()", text, x, y, maxWidth, arguments.length); },
    measureText: function (text) {
      var s = String(text);
      var f = r.font();
      var w = textWidth(s, f);
      var left = r.cur.ta === "center" ? w / 2 : ((r.cur.ta === "right" || r.cur.ta === "end") ? w : 0);
      return {
        width: w,
        actualBoundingBoxLeft: left,
        actualBoundingBoxRight: w - left,
        actualBoundingBoxAscent: f.px * 0.72,
        actualBoundingBoxDescent: /[gjpqy,]/.test(s) ? f.px * 0.21 : 0,
        fontBoundingBoxAscent: f.px * 0.93,
        fontBoundingBoxDescent: f.px * 0.24,
        emHeightAscent: f.px * 0.8,
        emHeightDescent: f.px * 0.2,
        alphabeticBaseline: 0,
        hangingBaseline: f.px * 0.75,
        ideographicBaseline: -f.px * 0.24
      };
    },
    createLinearGradient: function () {
      var n = r.nums(arguments, ["x0", "y0", "x1", "y1"], "createLinearGradient()");
      return gradient(r, ["lg", rd(n[0]), rd(n[1]), rd(n[2]), rd(n[3])]);
    },
    createRadialGradient: function (x0, y0, r0, x1, y1, r1) {
      var n = r.nums([x0, y0, x1, y1], ["x0", "y0", "x1", "y1"], "createRadialGradient()");
      var a = r.radius(r0, "createRadialGradient()", "r0");
      var b = r.radius(r1, "createRadialGradient()", "r1");
      return gradient(r, ["rg", rd(n[0]), rd(n[1]), rd(a), rd(n[2]), rd(n[3]), rd(b)]);
    },
    createConicGradient: function () {
      var n = r.nums(arguments, ["startAngle", "x", "y"], "createConicGradient()");
      return gradient(r, ["cg", ra(n[0]), rd(n[1]), rd(n[2])]);
    },
    setLineDash: function (list) {
      if (!Array.isArray(list)) fail(r.where, "setLineDash() takes an array of lengths, e.g. [4, 2], got " + show(list));
      if (list.length > 16) fail(r.where, "setLineDash() takes at most 16 lengths");
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var v = r.num(list[i], "setLineDash()", "a length");
        if (v < 0) fail(r.where, "setLineDash() lengths must not be negative");
        out.push(rd(v));
      }
      if (out.length % 2 === 1) out = out.concat(out);
      r.cur.ld = out;
    },
    getLineDash: function () { return r.cur.ld.slice(); }
  };
  var target = {};
  for (var name in m) target[name] = m[name];
  return new Proxy(target, {
    get: function (t, p) {
      if (typeof p !== "string") return t[p];
      if (PROP_KEYS.hasOwnProperty(p) || p === "width" || p === "height" || p === "canvas") return r.get(p);
      if (p in t) return t[p];
      if (QUIET.hasOwnProperty(p)) return r.quiet[p];
      if (p === "globalCompositeOperation") return "source-over";
      if (p === "filter") return "none";
      if (p === "then" || p === "toJSON") return undefined;
      unsupported(r, p);
    },
    set: function (t, p, v) {
      if (typeof p !== "string") return true;
      if (PROP_KEYS.hasOwnProperty(p)) { r.set(p, v); return true; }
      if (p === "width" || p === "height" || p === "canvas") fail(r.where, "g." + p + " is read-only; set width and height on the canvas node instead");
      if (QUIET.hasOwnProperty(p)) { r.quiet[p] = v; return true; }
      if (p === "globalCompositeOperation" && v === "source-over") return true;
      if (p === "filter" && v === "none") return true;
      unsupported(r, p);
      return true;
    },
    has: function (t, p) { return PROP_KEYS.hasOwnProperty(p) || p in t || p === "width" || p === "height" || p === "canvas"; }
  });
}

function drawText(r, op, call, text, x, y, maxWidth, argc) {
  if (text === undefined || text === null) fail(r.where, "g." + call + " needs the text as its first argument, got " + show(text));
  var s = String(text);
  if (s.length > L.text) fail(r.where, "g." + call + " text is " + s.length + " characters, the limit is " + L.text);
  var n = r.nums([x, y], ["x", "y"], call);
  var cmd = [op, s, rd(n[0]), rd(n[1])];
  if (argc > 3 && maxWidth !== undefined) {
    var mw = r.num(maxWidth, call, "maxWidth");
    if (mw <= 0) return;
    cmd.push(rd(mw));
  }
  r.sync(op === "ft" ? FILL_KEYS.concat(TEXT_KEYS) : STROKE_KEYS.concat(TEXT_KEYS));
  r.push(cmd);
}

function record(node, path, c) {
  var where = "canvas at " + path;
  var draw = node.draw;
  if (typeof draw !== "function") {
    if (draw !== undefined && draw !== null) fail(where, "draw must be a function, draw(g, t) { ... }, got " + show(draw));
    if (Array.isArray(node.frames)) return;
    fail(where, "needs a draw(g, t) function, e.g. { type: 'canvas', width: 100, height: 100, draw(g, t) { g.fillStyle = 'accent'; g.fillRect(0, 0, g.width, g.height); } }");
  }
  c.canvases++;
  if (c.canvases > L.perTree) fail(where, "a tree may have at most " + L.perTree + " canvas nodes; draw several things in one canvas");
  var w = +node.width, h = +node.height;
  if (!(w >= 1 && w <= L.maxDp && h >= 1 && h <= L.maxDp)) {
    fail(where, "width and height must be numbers from 1 to " + L.maxDp + " (dp), got width " + show(node.width) + " and height " + show(node.height));
  }
  var count = 1;
  var anim = node.animate;
  if (anim !== undefined && anim !== null) {
    if (typeof anim !== "object") fail(where, "animate must be an object like { durationMs: 900, fps: 12 }, got " + show(anim));
    var d = +anim.durationMs, fps = +anim.fps;
    if (!isFinite(d) || !isFinite(fps) || d <= 0 || fps <= 0) {
      fail(where, "animate needs durationMs (100 to 2000) and fps (1 to 15) as numbers, e.g. animate: { durationMs: 900, fps: 12 }");
    }
    c.animated++;
    if (c.animated > 1) fail(where, "only one canvas per tree may be animated; remove animate from the others");
    count = Math.min(L.frames, Math.max(2, Math.round(d / 1000 * fps)));
  }
  var frames = [];
  for (var i = 0; i < count; i++) {
    var rec = new Recorder(where, w, h);
    draw.call(node, rec.g, count === 1 ? 1 : i / (count - 1));
    frames.push(rec.out);
  }
  node.frames = frames;
  delete node.draw;
}

function walk(node, path, depth, c) {
  if (!node || typeof node !== "object" || Array.isArray(node) || depth > 40) return;
  if (++c.nodes > 2000) return;
  if (node.type === "canvas") { record(node, path, c); return; }
  if (node.backdrop && node.backdrop.type === "canvas") record(node.backdrop, path + ".backdrop", c);
  var kids = node.children;
  if (Array.isArray(kids)) {
    for (var i = 0; i < kids.length; i++) walk(kids[i], path + ".children[" + i + "]", depth + 1, c);
  }
}

return {
  finish: function (tree) {
    walk(tree, "root", 0, { canvases: 0, animated: 0, nodes: 0 });
    return tree;
  }
};
"""
// CANVAS-PRELUDE-END
