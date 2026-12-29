// node tools/tyre.mjs   Makes the tyre mesh, the tyre pictures and the brake disc pictures. Everything is computed here, no photo pixels.
//   mesh/tyre.glb                   one tyre, centred on the origin, axle along X, outside face toward +X, metres
//   textures/tyre*.dds              tread, outer side wall in four rows, inner side wall
//   textures/disc_*.dds             swept faces of the front and rear discs, and the heat ring
//   textures/tyre_place.json        how the car builder puts the tyre on each corner
//   textures/disc_uv.json           how the car builder maps the disc pictures
// A builder can also import placeTyre and discUv from this file: importing it writes nothing.
// Needs ImageMagick 7 for the DDS files and the fonts that come with macOS for the small print.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), MESH = path.join(HERE, '../mesh'), TEX = path.join(HERE, '../textures');
const RAD = Math.PI / 180, TAU = 2 * Math.PI, SIZE = 1024;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, f) => a + (b - a) * f, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, wrap = (a, n) => ((a % n) + n) % n;

// ---------- placing, for the car builder
/** Degrees the lettering is rolled on each corner, so the four wheels do not look copied. */
export const TYRE_ROLL = { fl: 0, fr: -64, rl: 14, rr: 95 };
/**
 * Moves a list of points or directions of mesh/tyre.glb to a corner, still centred on the hub. Two plain rotations, never a
 * mirror: first about the axle, then on the right side of the car half a turn about the vertical. So the side with
 * OUTSIDE on it faces out on both sides, the words stay readable, and the triangle order and the UVs stay as they are.
 */
export function placeTyre(xyz, corner) {
  const c = Math.cos(TYRE_ROLL[corner] * RAD), s = Math.sin(TYRE_ROLL[corner] * RAD), half = corner[1] === 'r' ? -1 : 1, out = new Float32Array(xyz.length);
  for (let i = 0; i < xyz.length; i += 3) { const [x, y, z] = [xyz[i], xyz[i + 1], xyz[i + 2]]; out[i] = half * x; out[i + 1] = y * c + z * s; out[i + 2] = half * (z * c - y * s); }
  return out;
}
export const DISC = {
  sheet: 0.34, // metres across the picture
  roll: { fl: 79.8 + 10.6, fr: 180 - 165 - 38 + 10.6, rl: -15, rr: 180 - 137 - 38 }, // degrees each disc is rolled in the source parts, so painted grooves lie on the modelled ones
  swatch: { rust: [0.06, 0.06], hat: [0.94, 0.06], groove: [0.06, 0.94], steel: [0.94, 0.94] }, swatchScale: 0.08,
};
/** UVs for disc points. xyz: metres from the hub centre, camber already removed. swatch: null for the swept faces, or a name from DISC.swatch. */
export function discUv(xyz, corner, swatch = null) {
  const c = Math.cos(DISC.roll[corner] * RAD), s = Math.sin(DISC.roll[corner] * RAD), out = new Float32Array((xyz.length / 3) * 2);
  for (let i = 0; i < xyz.length / 3; i++) {
    const y = xyz[3 * i + 1], z = xyz[3 * i + 2], a = (z * c + y * s) / DISC.sheet, b = (y * c - z * s) / DISC.sheet;
    if (swatch) { const [u, v] = DISC.swatch[swatch]; out[2 * i] = u + a * DISC.swatchScale; out[2 * i + 1] = v + b * DISC.swatchScale; } else { out[2 * i] = 0.5 + a; out[2 * i + 1] = 0.5 + b; }
  }
  return out;
}

// ---------- lettering: NANKANG and the badge are drawn by hand, the small print uses fonts installed with macOS
const DIR = '/System/Library/Fonts/Supplemental/';
const FILES = { bold: 'Arial Bold.ttf', italic: 'Verdana Bold Italic.ttf', script: 'Brush Script.ttf' };
const fonts = new Map();

/** Minimal TrueType reader: simple glyph outlines through a format 4 cmap. Returns glyph(char) => contours of [x, y, onCurve]. */
function load(name) {
  if (fonts.has(name)) return fonts.get(name);
  const b = fs.readFileSync(DIR + FILES[name]), u = (o) => b.readUInt16BE(o), s = (o) => b.readInt16BE(o), table = {};
  for (let i = 0; i < u(4); i++) { const o = 12 + 16 * i; table[b.toString('latin1', o, o + 4)] = b.readUInt32BE(o + 8); }
  let map = 0;
  for (let i = 0; i < u(table.cmap + 2); i++) { const o = table.cmap + b.readUInt32BE(table.cmap + 8 + 8 * i); if (u(o) === 4) map = o; }
  const segs = u(map + 6) / 2, long = u(table.head + 50);
  const id = (c) => {
    for (let i = 0; i < segs; i++) {
      const end = u(map + 14 + 2 * i), startAt = map + 16 + 2 * segs + 2 * i, start = u(startAt); if (c > end || c < start) continue;
      const delta = u(startAt + 2 * segs), rangeAt = startAt + 4 * segs, range = u(rangeAt);
      return range ? (u(rangeAt + range + 2 * (c - start)) + delta) & 65535 : (c + delta) & 65535;
    }
    return 0;
  };
  const glyph = (ch) => {
    const g = id(ch.codePointAt(0)), at = (i) => (long ? b.readUInt32BE(table.loca + 4 * i) : 2 * u(table.loca + 2 * i));
    let o = table.glyf + at(g); const n = s(o); if (at(g) === at(g + 1) || n < 0) throw new Error('No simple outline for ' + ch);
    o += 10; const ends = []; for (let i = 0; i < n; i++, o += 2) ends.push(u(o));
    o += 2 + u(o); const count = ends[n - 1] + 1, flags = [];
    while (flags.length < count) { const f = b[o++]; flags.push(f); if (f & 8) for (let k = b[o++]; k > 0; k--) flags.push(f); }
    const axis = (short, same) => { let v = 0; return flags.map((f) => { if (f & short) v += f & same ? b[o++] : -b[o++]; else if (!(f & same)) { v += s(o); o += 2; } return v; }); };
    const x = axis(2, 16), y = axis(4, 32);
    return ends.map((e, i) => { const r = []; for (let k = i ? ends[i - 1] + 1 : 0; k <= e; k++) r.push([x[k], y[k], flags[k] & 1]); return r; });
  };
  fonts.set(name, glyph); return glyph;
}
/** Quadratic outline to points. */
function flatten(ring, detail) {
  const full = []; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; full.push(p); if (!p[2] && !q[2]) full.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 1]); });
  while (!full[0][2]) full.push(full.shift());
  const out = [];
  for (let i = 0; i < full.length; i++) {
    const p = full[i]; if (!p[2]) continue; const c = full[(i + 1) % full.length]; out.push([p[0], p[1]]);
    if (!c[2]) { const q = full[(i + 2) % full.length]; for (let k = 1; k < detail; k++) { const f = k / detail, g = 1 - f; out.push([g * g * p[0] + 2 * f * g * c[0] + f * f * q[0], g * g * p[1] + 2 * f * g * c[1] + f * f * q[1]]); } }
  }
  return out;
}
const area = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
const within = (r, [x, y]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

/** Shapes for a word, cap height in mm, baseline at y = 0, starting at x = 0. stretch widens the letters. */
function text(word, name, cap, { spacing = 0, detail = 4, stretch = 1 } = {}) {
  const glyph = load(name), scale = cap / Math.max(...glyph('H').flat().map((p) => p[1])), out = []; let x = 0;
  for (const ch of word) {
    if (ch === ' ') { x += cap * 0.55; continue; }
    const rings = glyph(ch).map((r) => flatten(r, detail)), xs = rings.flat().map((p) => p[0]), lo = Math.min(...xs), hi = Math.max(...xs);
    const m = (p) => [x + (p[0] - lo) * scale * stretch, p[1] * scale];
    const outer = rings.filter((r) => area(r) < 0), holes = rings.filter((r) => area(r) >= 0);
    for (const o of outer) out.push({ outer: o.map(m), holes: holes.filter((h) => within(o, h[0])).map((h) => h.map(m)) });
    x += (hi - lo) * scale * stretch + cap * 0.14 + spacing;
  }
  return { shapes: out, width: x - cap * 0.14 - spacing };
}


// Wide italic capitals, unit height, before the slant.
const GLYPH = {
  N: { w: 1.02, outer: [[0, 0], [0, 1], [0.3, 1], [0.74, 0.42], [0.74, 1], [1.02, 1], [1.02, 0], [0.72, 0], [0.28, 0.58], [0.28, 0]], holes: [] },
  A: { w: 1.06, outer: [[0, 0], [0, 0.72], [0.09, 0.9], [0.28, 1], [0.84, 1], [0.98, 0.94], [1.06, 0.8], [1.06, 0], [0.78, 0], [0.78, 0.2], [0.28, 0.2], [0.28, 0]], holes: [[[0.28, 0.42], [0.28, 0.68], [0.36, 0.78], [0.78, 0.78], [0.78, 0.42]]] },
  K: { w: 1.08, outer: [[0, 0], [0, 1], [0.28, 1], [0.28, 0.64], [0.68, 1], [1.06, 1], [0.56, 0.56], [1.08, 0], [0.72, 0], [0.36, 0.4], [0.28, 0.33], [0.28, 0]], holes: [] },
  G: { w: 1.08, outer: [[0, 0.18], [0, 0.72], [0.09, 0.9], [0.28, 1], [1.08, 1], [1.08, 0.76], [0.38, 0.76], [0.28, 0.68], [0.28, 0.3], [0.34, 0.24], [0.8, 0.24], [0.8, 0.38], [0.5, 0.38], [0.5, 0.58], [1.08, 0.58], [1.08, 0.12], [0.96, 0], [0.16, 0]], holes: [] },
};
function nankang(cap, { stretch = 1, slant = 0.3, gap = 0.17 } = {}) {
  const shapes = []; let x = 0;
  for (const ch of 'NANKANG') { const g = GLYPH[ch], m = ([a, b]) => [(x + a * stretch + b * slant) * cap, b * cap]; shapes.push({ outer: g.outer.map(m), holes: g.holes.map((h) => h.map(m)) }); x += g.w * stretch + gap; }
  return { shapes, width: (x - gap + slant) * cap };
}
/** The striped N badge: five parallel ribs per stroke. */
function badge(cap) {
  const shapes = [], n = 5, rib = 0.052, pitch = 0.085;
  for (let i = 0; i < n; i++) {
    const o = i * pitch, bar = (a, b) => shapes.push({ outer: [[a[0], a[1]], [a[0] + rib, a[1]], [b[0] + rib, b[1]], [b[0], b[1]]].map(([x, y]) => [(x + 0.25 * y) * cap, y * cap]), holes: [] });
    bar([o, 0], [o, 0.98 - 0.05 * i]);
    bar([0.66 + o, 0.05 * (n - 1 - i)], [0.66 + o, 1]);
    const y = 0.99 - 0.115 * i, slope = [[0.415, y], [0.415, y - 0.075], [0.64, y - 0.5], [0.64, y - 0.425]]; // diagonal
    shapes.push({ outer: slope.map(([a, b]) => [(a + 0.25 * b) * cap, b * cap]), holes: [] });
  }
  return { shapes, width: 1.3 * cap };
}

// ---------- noise
const hash = (x, y, s) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 974634773); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise = (x, y, nx, ny, s) => { const i = Math.floor(x), j = Math.floor(y), f = smooth(0, 1, x - i), g = smooth(0, 1, y - j), v = (a, b) => hash(wrap(a, nx), wrap(b, ny), s); return mix(mix(v(i, j), v(i + 1, j), f), mix(v(i, j + 1), v(i + 1, j + 1), f), g); };

// ---------- profile: [radius, across] in mm from the bead to the crown. Medians of our own scans of the car's tyres.
const HALF = [
  [231.5, 89.5], [235.6, 90.6], [237, 93.6], [237.4, 97.4], [238.8, 100], [243, 101.4], [246, 102.3], [249, 103.1], [252, 103.9], [255, 104.5], [258, 104.9], [261, 105.15], [264, 105.3], [268, 105.3], [272, 105.05], [276, 104.4],
  [280, 103.6], [284, 102.45], [288, 100.8], [291, 99.1], [294, 97.1], [297, 94.7], [300, 91.9], [303, 88.4], [306, 84.2], [308.6, 79.4], [310.6, 73.6], [311.9, 67], [312.8, 58], [313.2, 48], [313.6, 34], [313.9, 18], [314, 0],
];
const INNER = [
  [231.5, -98], [235.8, -99], [237, -102], [237.6, -106], [239.5, -108], [244, -109.7], [248, -111.1], [252, -112.2], [256, -112.9], [260, -113.4], [264, -113.5], [268, -113.4], [272, -113.1], [276, -112.6],
  [280, -111.9], [284, -111], [288, -109.7], [292, -108.1], [296, -106.3], [299.5, -104.1], [302, -102.2], [304.4, -100.2], [306, -98.2], [307.2, -96], [308.3, -93], [309.2, -89.5], [310, -85], [310.8, -80], [311.7, -72], [312.5, -62], [313.1, -48], [313.6, -30], [313.9, -14],
];
// The source profile is 628 mm across. The game uses 620 mm (the scanned tyre), so the rubber above the rim edge is taken in to that.
// The inner bulge is taken in by about 1 mm to stay inside 215 +-3 mm.
const TOP = 310, FOOT = 240, toRadius = (r) => (r <= FOOT ? r : FOOT + ((r - FOOT) * (TOP - FOOT)) / (314 - FOOT)), toAcross = (t) => (t < -100 ? -100 + (t + 100) * 0.9 : t);
/** Dense smooth profile, outside bead to inside bead. r, t: final mm. src: radius in the source drawing. s: length along the surface. */
const PROFILE = (() => {
  const pts = [...HALF, ...INNER.slice().reverse()], raw = [];
  for (let i = 0; i < pts.length - 1; i++) { const p = [pts[Math.max(i - 1, 0)], pts[i], pts[i + 1], pts[Math.min(i + 2, pts.length - 1)]]; for (let k = 0; k < 40; k++) { const f = k / 40; raw.push([0, 1].map((q) => 0.5 * (2 * p[1][q] + (p[2][q] - p[0][q]) * f + (2 * p[0][q] - 5 * p[1][q] + 4 * p[2][q] - p[3][q]) * f * f + (3 * p[1][q] - p[0][q] - 3 * p[2][q] + p[3][q]) * f ** 3))); } }
  const even = [raw[0]]; let need = 0.5;
  for (let i = 1; i < raw.length; i++) { let a = raw[i - 1]; const b = raw[i]; let l = Math.hypot(b[0] - a[0], b[1] - a[1]); while (l >= need) { a = [a[0] + ((b[0] - a[0]) * need) / l, a[1] + ((b[1] - a[1]) * need) / l]; even.push(a); l -= need; need = 0.5; } need -= l; }
  let q = even; for (let pass = 0; pass < 3; pass++) q = q.map((p, i) => { const k = Math.min(7, i, q.length - 1 - i); let r = 0, t = 0; for (let j = i - k; j <= i + k; j++) { r += q[j][0]; t += q[j][1]; } return [r / (2 * k + 1), t / (2 * k + 1)]; });
  const out = q.map(([r, t]) => ({ src: r, r: toRadius(r), t: toAcross(t) })); let s = 0;
  out.forEach((p, i) => { if (i) s += Math.hypot(p.r - out[i - 1].r, p.t - out[i - 1].t); p.s = s; const a = out[Math.max(i - 1, 0)], b = out[Math.min(i + 1, out.length - 1)], l = Math.hypot(b.r - a.r, b.t - a.t); p.nr = -(b.t - a.t) / l; p.nt = (b.r - a.r) / l; });
  return out;
})();
const EDGE = 298.2, crown = PROFILE.reduce((b, p, i) => (p.src > PROFILE[b].src ? i : b), 0);
const OUT_END = PROFILE.findIndex((p) => p.src >= EDGE), IN_END = PROFILE.findIndex((p, i) => i > crown && p.src <= EDGE), LAST = PROFILE.length - 1;
const between = (key, x, i0, i1, up) => { for (let i = i0; i < i1; i++) { const a = PROFILE[i], b = PROFILE[i + 1]; if (up ? b[key] >= x : b[key] <= x) return a.s + (b.s - a.s) * clamp((x - a[key]) / (b[key] - a[key] || 1)); } return PROFILE[i1].s; };
const outerS = (src) => between('src', src, 0, crown, true), innerS = (src) => between('src', src, crown, LAST, false), treadS = (t) => between('t', t, OUT_END, IN_END, false);
const at = (s) => { let lo = 0, hi = LAST; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (PROFILE[m].s <= s) lo = m; else hi = m; } const a = PROFILE[lo], b = PROFILE[hi], f = clamp((s - a.s) / (b.s - a.s)), o = {}; for (const k of ['src', 'r', 't', 'nr', 'nt', 's']) o[k] = mix(a[k], b[k], f); return o; };

// ---------- picture layout, pixels from the top. u grows clockwise seen from outside, up in the picture = on from the outside bead over the tread to the inside bead.
const PAD = 4, SIDE = 8; // spare rows and columns that repeat the neighbour, so nothing bleeds in at a distance
const SHEET = {
  outer: { y: 0, h: 140, rows: 4, s0: PROFILE[0].s, s1: PROFILE[OUT_END].s }, // a quarter of a turn per row
  inner: { y: 560, h: 80, rows: 1, s0: PROFILE[IN_END].s, s1: PROFILE[LAST].s }, // a whole turn
  tread: { y: 640, h: 384, rows: 1, s0: PROFILE[OUT_END].s, s1: PROFILE[IN_END].s }, // a quarter of a turn, repeated four times
};
const vOf = (part, row, s) => { const q = SHEET[part], y = q.y + row * q.h + q.h - PAD - ((s - q.s0) / (q.s1 - q.s0)) * (q.h - 2 * PAD); return y / SIZE; };

// ---------- tread: Nankang Sportnex CR-S, asymmetric. t: mm across, + outside. d: mm round the tyre at 314 mm radius.
const WEAR = 1.2, GROOVES = [[-61.5, -51.7, 1.0, 2.3], [-22.6, -13.5, 2.6, 2.2]], FINE = [30.8, 34.4], DEEP = 5.6 - WEAR;
const SLOTS = [
  { t0: -112, t1: -71.5, mid: -88, rise: 0.06, w: 4.8, at: [-0.01, 0.46] }, { t0: -54.3, t1: -43.2, mid: -47.8, rise: 0.3, w: 4.6, at: [-0.085, 0.41] },
  { t0: -27, t1: -4.4, mid: -14.9, rise: -0.76, w: 4.4, at: [0.315] }, { t0: 16.8, t1: 37.2, mid: 28.05, rise: 0.68, w: 4.7, at: [0.005] },
  { t0: 48.5, t1: 78.4, mid: 63.9, rise: -0.1, w: 4.8, at: [0.445] }, { t0: 62.8, t1: 90, mid: 77.15, rise: 0.04, w: 4.8, at: [-0.018] },
];
const PITCHES = [204, 180, 246, 204, 180], TILE = (TAU * 314) / 4; // five repeats of three lengths in a quarter turn, twenty round the tyre as on the real one

// ---------- mesh
const SEGMENTS = 64, ROWS = { outer: 7, tread: 12, inner: 5 };
/** Picks the profile points that keep the outline closest. */
function thin(i0, i1, count) {
  const pick = [i0, i1]; while (pick.length < count + 1) { let best = [0, 0]; for (let k = 0; k < pick.length - 1; k++) { const a = PROFILE[pick[k]], b = PROFILE[pick[k + 1]], l = Math.hypot(b.r - a.r, b.t - a.t); for (let i = pick[k] + 1; i < pick[k + 1]; i++) { const p = PROFILE[i], e = Math.abs((p.r - a.r) * (b.t - a.t) - (p.t - a.t) * (b.r - a.r)) / l + l * 0.002; if (e > best[0]) best = [e, i]; } } pick.push(best[1]); pick.sort((a, b) => a - b); }
  return pick.map((i) => PROFILE[i]);
}
export function buildTyre() {
  const pos = [], nor = [], uv = [], index = [];
  /** Skin between two rings of points. */
  const skin = (part, row, line, from, to, uAt) => {
    const base = pos.length / 3, n = line.length;
    for (let j = from; j <= to; j++) { const a = (j / SEGMENTS) * TAU, c = Math.cos(a), s = Math.sin(a); for (const p of line) { pos.push(p.t / 1000, (p.r * s) / 1000, (p.r * c) / 1000); nor.push(p.nt, p.nr * s, p.nr * c); uv.push(uAt(j), vOf(part, row, p.s)); } }
    for (let j = 0; j < to - from; j++) for (let i = 0; i < n - 1; i++) { const a = base + j * n + i, b = a + n; index.push(a, b, a + 1, a + 1, b, b + 1); }
  };
  const quarter = SEGMENTS / 4, outer = thin(0, OUT_END, ROWS.outer), inner = thin(IN_END, LAST, ROWS.inner);
  for (let k = 0; k < 4; k++) skin('outer', k, outer, k * quarter, (k + 1) * quarter, (j) => (SIDE + ((j - k * quarter) / quarter) * (SIZE - 2 * SIDE)) / SIZE);
  skin('inner', 0, inner, 0, SEGMENTS, (j) => j / SEGMENTS);
  // tread: the smooth outline, cut open at the two wide grooves
  const cuts = GROOVES.map(([a, b, ca, cb]) => ({ hi: b + cb / 2, lo: a - ca / 2 })).reverse(), smoothLine = thin(OUT_END, IN_END, ROWS.tread), lines = [[]];
  let list = smoothLine.filter((p) => !cuts.some((c) => p.t < c.hi + 1.5 && p.t > c.lo - 1.5));
  for (const c of cuts) {
    const a = at(treadS(c.hi)), b = at(treadS(c.lo)), fa = at(treadS(c.hi - 2)), fb = at(treadS(c.lo + 1.4)), low = (p) => ({ ...p, r: p.r - DEEP }), lean = 0.35, q = Math.sqrt(1 - lean * lean);
    lines.at(-1).push(...list.filter((p) => p.t > c.hi), a); list = list.filter((p) => p.t < c.lo);
    lines.push([{ ...a, nr: lean, nt: -q }, { ...low(fa), nr: lean, nt: -q }], [low(fa), low(fb)], [{ ...low(fb), nr: lean, nt: q }, { ...b, nr: lean, nt: q }], [b]);
  }
  lines.at(-1).push(...list); for (const l of lines) skin('tread', 0, l, 0, SEGMENTS, (j) => (4 * j) / SEGMENTS);
  return { pos: Float32Array.from(pos), nor: Float32Array.from(nor), uv: Float32Array.from(uv), ao: new Float32Array(pos.length / 3).fill(1), index: Uint16Array.from(index) };
}
function writeGlb(file, m) {
  const views = [], parts = []; let at = 0; const add = (a, type, comp, target, range) => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength), pad = Buffer.alloc((4 - (b.length % 4)) % 4); views.push({ view: { buffer: 0, byteOffset: at, byteLength: b.length, target }, acc: { bufferView: views.length, componentType: comp, count: a.length / { SCALAR: 1, VEC2: 2, VEC3: 3 }[type], type, ...(range ? { min: [0, 1, 2].map((k) => a.reduce((s, x, i) => (i % 3 === k ? Math.min(s, x) : s), 9)), max: [0, 1, 2].map((k) => a.reduce((s, x, i) => (i % 3 === k ? Math.max(s, x) : s), -9)) } : {}) } }); parts.push(b, pad); at += b.length + pad.length; return views.length - 1; };
  const attributes = { POSITION: add(m.pos, 'VEC3', 5126, 34962, true), NORMAL: add(m.nor, 'VEC3', 5126, 34962), TEXCOORD_0: add(m.uv, 'VEC2', 5126, 34962), _AO: add(m.ao, 'SCALAR', 5126, 34962) }, indices = add(m.index, 'SCALAR', 5123, 34963);
  const doc = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'tyre', mesh: 0 }], meshes: [{ name: 'tyre', primitives: [{ attributes, indices, material: 0 }] }], materials: [{ name: 'tyre', pbrMetallicRoughness: { baseColorFactor: [0.02, 0.02, 0.02, 1], metallicFactor: 0, roughnessFactor: 0.7 } }], accessors: views.map((v) => v.acc), bufferViews: views.map((v) => v.view), buffers: [{ byteLength: at }] };
  let json = JSON.stringify(doc); while (json.length % 4) json += ' '; const bin = Buffer.concat(parts), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16); mid.writeUInt32LE(bin.length); mid.write('BIN\0', 4);
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(json), mid, bin]));
}

// ---------- pictures
// The game's shader (as rebuilt in Custom Shaders Patch) makes the normal from red x T + green x cross(T, N) + blue x N, and the model has T = -dP/du.
// So red leans toward -u and green leans up in the picture. If relief looks pressed in on the first game test, turn these.
const RED = -1, GREEN = 1, SS = 4; // SS: height is drawn four times finer
/** Height field of one strip: w x h final pixels, mm per final pixel across and up. y runs up. */
function strip(w, h, mmX, mmY) {
  const W = w * SS, H = h * SS, z = new Float32Array(W * H);
  return {
    w, h, W, H, z,
    /** Fills shapes given in fine pixels (even odd), keeping the highest. */
    fill(rings, height) {
      let lo = 1e9, hi = -1e9; for (const r of rings) for (const p of r) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
      for (let y = Math.max(0, Math.floor(lo)); y <= Math.min(H - 1, Math.ceil(hi)); y++) {
        const cut = []; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[j], b = r[i], c = y + 0.5; if (a[1] > c !== b[1] > c) cut.push(a[0] + ((b[0] - a[0]) * (c - a[1])) / (b[1] - a[1])); }
        cut.sort((a, b) => a - b); for (let k = 0; k + 1 < cut.length; k += 2) for (let x = Math.ceil(cut[k] - 0.5); x + 0.5 < cut[k + 1]; x++) { const i = y * W + wrap(x, W); z[i] = Math.max(z[i], height); }
      }
    },
    soften(n) { const t = new Float32Array(z.length); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -n; k <= n; k++) s += z[y * W + wrap(x + k, W)]; t[y * W + x] = s / (2 * n + 1); } for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let s = 0; for (let k = -n; k <= n; k++) s += t[clamp(y + k, 0, H - 1) * W + x]; z[y * W + x] = s / (2 * n + 1); } },
    /** Mean height and mean normal of a final pixel. */
    pixel(x, y) {
      let sum = 0, a = 0, b = 0, c = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
        const X = x * SS + i, Y = y * SS + j, f = (p, q) => z[clamp(q, 0, H - 1) * W + wrap(p, W)], dx = ((f(X + 1, Y) - f(X - 1, Y)) * SS) / (2 * mmX), dy = ((f(X, Y + 1) - f(X, Y - 1)) * SS) / (2 * mmY), l = Math.hypot(dx, dy, 1); sum += f(X, Y); a -= dx / l; b -= dy / l; c += 1 / l;
      }
      const l = Math.hypot(a, b, c); return { z: sum / SS / SS, n: [a / l, b / l, c / l] };
    },
  };
}
const picture = () => ({ color: new Float32Array(SIZE * SIZE * 4), normal: new Float32Array(SIZE * SIZE * 3), dirty: new Float32Array(SIZE * SIZE * 4) });
const circle = (r, n = 28) => Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * TAU), r * Math.sin((i / n) * TAU)]), ringShape = (r, w) => ({ outer: circle(r), holes: [circle(r - w)] });

/** Everything on the outer side wall, read off our own photo of the front left tyre. from, to: clock degrees seen from outside. foot: radius of the baseline. */
function outerLetters(put) {
  const line = (word, from, to, foot, cap, h = 0.45, font = 'bold') => put(text(word, font, cap, { spacing: cap * 0.06, detail: 3 }), from, to, foot, h), spot = (shapes, middle, r, h = 0.45) => put({ shapes, width: 0.5 * RAD * r }, middle, middle + 0.5, r, h);
  put(nankang(27), 29, 79.2, 250, 0.9); put(badge(29.5), 14, 24.8, 247.3, 0.6); put(text('CR-S', 'italic', 16, { detail: 4 }), -129.8, -110.6, 255, 0.9); put(text('Sportnex', 'script', 12.5, { spacing: -1.4, detail: 5 }), -155.7, -133.9, 258.6, 0.7);
  line('OUTSIDE', -48.5, -36.8, 241.8, 7, 0.6); line('215/45ZR17', -34.5, -13.3, 241.5, 9.4, 0.7); line('(91Y)', -10.2, -2.1, 241.8, 9.2, 0.7); line('XL', -0.7, 1.7, 249.5, 3.6); line('REINFORCED', -0.7, 10.5, 241.6, 4.6);
  line('DOT 1U80K', -85.3, -69.2, 242.9, 7.6, 0.6); line('9484', -67, -61.2, 243.4, 6.6); line('0926', -58.8, -52.8, 243.4, 6.6); line('RADIAL', -85.3, -79.6, 257.7, 4.6); line('TUBELESS', -77.5, -68.7, 257.7, 4.6); line('R41084', -43.5, -37.7, 258, 4.5);
  line('0211443 S2WR2', -61.7, -49.8, 266, 3.2); line('02139795', -61.7, -54.2, 258, 4.4); line('TREADWEAR 200', -43.1, -30.1, 275.2, 4.2); line('TRACTION AA', -27.8, -18, 275.2, 4.2); line('TEMPERATURE A', -16.1, -3.5, 275.2, 4.2);
  line('S-3889-H  CR-S', -101.3, -90, 259.2, 2.7); line('MADE IN TAIWAN', -101.3, -91.2, 249.6, 3.3); line('STANDARD RIM 7J', -101.3, -89, 241, 3.4);
  line('SIDEWALL 1 POLYESTER', 82.8, 94.6, 258.6, 2.2); line('TREAD 2 STEEL 1 POLYESTER 1 NYLON', 82.8, 97, 255, 2.2); line('PLIES SIDEWALL 1 POLYESTER', 82.8, 98, 243.6, 2.2); line('SAFETY WARNING', 171.6, 184, 270.4, 3); line('SERIOUS INJURY MAY RESULT FROM', 174, 197, 266, 2); line('TIRE FAILURE DUE TO UNDERINFLATION OR OVERLOADING', 174, 197, 262.7, 2); line('ONLY SPECIALLY TRAINED PERSONS SHOULD MOUNT TIRES', 174, 197, 256.1, 2);
  spot([ringShape(6.3, 0.7)], -64, 264.4); line('E4', -65.1, -62.9, 262, 4.6); spot([ringShape(6.3, 0.7), { outer: [[-5, -0.4], [5, -0.4], [5, 0.4], [-5, 0.4]], holes: [] }], -46, 264.4); spot([ringShape(6, 0.7), ringShape(3.9, 0.7), ringShape(1.9, 0.7)], -105.3, 252);
  for (const [a, b] of [[-67.7, -60.5], [-59.5, -52.1]]) { const w = (b - a) * RAD * 247, box = (g) => [[g, g], [w - g, g], [w - g, 9.6 - g], [g, 9.6 - g]]; put({ shapes: [{ outer: box(0), holes: [box(0.5)] }], width: w }, a, b, 241.9, 0.3); }
}
/** The big words on the side that faces the car. Clock degrees seen from the inside. */
function innerLetters(put) {
  put(nankang(25), 24, 74, 252, 0.7); put(badge(28), 10, 20.5, 250, 0.5); put(text('CR-S', 'italic', 15), -115, -97, 255, 0.7); put(text('Sportnex', 'script', 12, { spacing: -1.4 }), -148, -127, 258, 0.6);
  put(text('INSIDE', 'bold', 6.6), -36, -26, 245, 0.5); put(text('215/45ZR17', 'bold', 8.6), -23, -4, 245, 0.6); put(text('(91Y)', 'bold', 8.4), -1, 6.5, 245, 0.6); put(text('DOT 1U80K', 'bold', 7), -70, -54, 245, 0.5);
}
const DUST = [104, 92, 76];
/** Paints one side wall strip. turn: pixels of one full turn. angle in turns from the +Z direction, clockwise seen from outside. */
function paintSide(out, part) {
  const q = SHEET[part], outside = part === 'outer', h = q.h - 2 * PAD, turn = outside ? 4 * (SIZE - 2 * SIDE) : SIZE, mid = 252, map = strip(turn, h, (TAU * mid) / turn, (q.s1 - q.s0) / h), S = outside ? outerS : innerS;
  const put = ({ shapes, width }, from, to, foot, height) => { for (const { outer, holes } of shapes) map.fill([outer, ...holes].map((r) => r.map(([x, y]) => { const clock = from + (x * (to - from)) / width, a = (outside ? 90 + clock : 90 - clock) / 360; return [a * map.W, ((S(foot + y) - q.s0) / (q.s1 - q.s0)) * map.H]; })), height); };
  (outside ? outerLetters : innerLetters)(put);
  const letters = Float32Array.from(map.z), rib = S(290.5);
  if (outside) for (const a of [-178, -133.4, -88.9, -44.4, 1.1, 47, 92.7, 137.7]) put({ shapes: [{ outer: [[0, 0], [0.45, 0], [0.45, 47], [0, 47]], holes: [] }], width: 0.45 }, a, a + 0.1, 239.8, 0.3);
  for (let y = 0; y < map.H; y++) { const s = q.s0 + ((y + 0.5) / map.H) * (q.s1 - q.s0), up = 0.55 * smooth(1.5, 0.7, Math.abs(s - rib)); if (up > 0) for (let x = 0; x < map.W; x++) map.z[y * map.W + x] = Math.max(map.z[y * map.W + x], up); }
  map.soften(outside ? 1 : 0);
  // scratches from kerbs and hands: most lie along the tyre near the shoulder
  const light = new Float32Array(turn * h), mmX = (TAU * mid) / turn, mmY = (q.s1 - q.s0) / h;
  if (outside) for (let i = 0; i < 700; i++) {
    const R = (k) => hash(i, 7, k), high = Math.sqrt(R(200)), across = R(201) < 0.2, long = across ? 4 + 12 * R(202) : 5 + 26 * R(202) ** 2, a = across ? Math.PI / 2 + (R(203) - 0.5) * 0.7 : (R(203) - 0.5) * 0.7, x0 = R(207) * turn * mmX, y0 = 10 + 62 * high, amount = 0.2 + 0.5 * R(206) ** 2;
    for (let s = 0; s < long; s += 0.25) { const x = Math.round((x0 + s * Math.cos(a)) / mmX), y = Math.round((y0 + s * Math.sin(a)) / mmY); if (y < 0 || y >= h) continue; const k = y * turn + wrap(x, turn); light[k] = Math.max(light[k], amount * Math.min(1, s / 2, (long - s) / 2)); }
  }
  const dots = outside ? [[-60.6, 4.6, 3.5, [168, 150, 82]], [-41, 3.6, 0, [140, 78, 70]]] : []; // paint dots from the tyre maker, still on the car
  for (let row = 0; row < q.rows; row++) for (let py = 0; py < q.h; py++) for (let px = 0; px < SIZE; px++) {
    const x = wrap(outside ? row * (SIZE - 2 * SIDE) + px - SIDE : px, turn), y = clamp(q.h - PAD - 1 - py, 0, h - 1), { z, n } = map.pixel(x, y), s = q.s0 + ((y + 0.5) / h) * (q.s1 - q.s0), src = at(s).src, u = x / turn;
    let word = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) word += letters[(y * SS + j) * map.W + x * SS + i] > 0 ? 1 / SS / SS : 0;
    const f = (a, b, k) => noise(u * a, y * mmY * b, a, 1e6, k), cloud = 0.6 * f(26, 0.03, 300) + 0.4 * f(70, 0.05, 301), wipe = smooth(0.46, 0.8, 0.45 * f(48, 0.06, 302) + 0.35 * f(140, 0.14, 303) + 0.2 * f(340, 0.23, 304)) * smooth(250, 285, src), shade = mix(0.55, 1, smooth(234, 243, src));
    let c = [33, 33.5, 35].map((v) => v * (0.88 + 0.24 * cloud)); c = c.map((v, k) => mix(v, [84, 85, 88][k], 0.2 * wipe + 0.4 * light[y * turn + x])); c = c.map((v, k) => mix(v, [66, 67, 71][k], 0.85 * word)); c = c.map((v, k) => mix(v, [70, 66, 60][k], 0.22 * smooth(291, 298, src)));
    for (const [clock, R0, R1, paint] of dots) { const d = Math.hypot(wrap(u * 360 - 90 - clock + 180, 360) * RAD * mid - 180 * RAD * mid, s - outerS(271.6)), on = smooth(R0 + 0.3, R0 - 0.3, d) * (R1 ? smooth(R1 - 0.3, R1 + 0.3, d) : 1); c = c.map((v, k) => mix(v, paint[k], 0.75 * on)); }
    put4(out, px, q.y + row * q.h + py, c.map((v) => v * shade), clamp(0.55 + 0.35 * word - 0.3 * wipe) * shade, n);
    const dirt = clamp(0.25 + 0.75 * noise(u * 40, y * mmY * 0.06, 40, 1e6, 320)) * mix(0.45, 0.95, smooth(262, 296, src)) * (1 - 0.35 * word) + 0.25 * smooth(246, 238, src); putDirt(out, px, q.y + row * q.h + py, dirt, noise(u * 600, y * 0.6, 600, 1e6, 321));
  }
}
const put4 = (out, x, y, c, a, n) => { const k = y * SIZE + x; out.color.set([...c, 255 * a], 4 * k); out.normal.set(n, 3 * k); };
const putDirt = (out, x, y, a, grain) => out.dirty.set([...DUST.map((v) => v * (0.8 + 0.35 * grain)), 255 * clamp(a, 0.04, 0.95)], 4 * (y * SIZE + x));
function paintTread(out) {
  const q = SHEET.tread, h = q.h - 2 * PAD, map = strip(SIZE, h, (TAU * TOP) / 4 / SIZE, (q.s1 - q.s0) / h), W = map.W, H = map.H, cut = new Float32Array(W * H), deepAt = new Float32Array(W * H);
  const sum = PITCHES.reduce((a, b) => a + b, 0), length = PITCHES.map((p) => (p / sum) * TILE), start = []; let low = 0; for (const l of length) { start.push(low); low += l; }
  const slots = []; length.forEach((l, i) => { for (const s of SLOTS) for (const f of s.at) { const d = start[i] + f * (f > 0 ? l : length[(i + 4) % 5]), end = (t) => ({ s: treadS(clamp(t, -104, 93)) + (t < -104 ? -(t + 104) : 0), d: d - (t - s.mid) * s.rise }); const a = end(s.t0), b = end(s.t1), wear = WEAR * (1 + 1.1 * smooth(60, 88, (s.t0 + s.t1) / 2)); slots.push({ a, b, half: s.w / 2, deep: 4 - wear }); } });
  const fine = [treadS(FINE[1]), treadS(FINE[0])], mains = GROOVES.map(([a, b, ca, cb]) => [treadS(b + cb / 2), treadS(a - ca / 2)]), bars = [[0.14, 1], [0.62, 3]].map(([f, i]) => start[i] + f * length[i]);
  for (let y = 0; y < H; y++) {
    const s = q.s0 + ((y + 0.5) / H) * (q.s1 - q.s0), fineDeep = (4.5 - WEAR) * smooth(0.25, -0.35, Math.max(fine[0] - s, s - fine[1])), main = mains.some(([a, b]) => s > a && s < b);
    const near = slots.filter((k) => s > Math.min(k.a.s, k.b.s) - 4 && s < Math.max(k.a.s, k.b.s) + 4);
    for (let x = 0; x < W; x++) {
      const d = TILE - ((x + 0.5) / W) * TILE; let deep = fineDeep; // d runs against u
      for (const k of near) { const ds = k.b.s - k.a.s, dd = k.b.d - k.a.d, off = wrap(d - k.a.d + TILE / 2, TILE) - TILE / 2, f = clamp(((s - k.a.s) * ds + off * dd) / (ds * ds + dd * dd)), g = Math.hypot(s - k.a.s - ds * f, off - dd * f) - k.half; if (g < 0.5) deep = Math.max(deep, k.deep * smooth(0.25, -0.45, g)); }
      if (main) deep = 0; const i = y * W + x; deepAt[i] = deep; cut[i] = main ? 1 : smooth(0.2, 1.6, deep);
      map.z[i] = main ? Math.max(0, ...bars.map((b) => 1.6 * smooth(3.4, 2.4, Math.abs(wrap(d - b + TILE / 2, TILE) - TILE / 2)))) : -deep + 0.1 * noise((x / W) * 300, y * 0.12, 300, 1e6, 60) + 0.08 * noise((x / W) * 800, y * 0.3, 800, 1e6, 61);
    }
  }
  for (let py = 0; py < q.h; py++) for (let px = 0; px < SIZE; px++) {
    const y = clamp(q.h - PAD - 1 - py, 0, h - 1), { n } = map.pixel(px, y), s = q.s0 + ((y + 0.5) / h) * (q.s1 - q.s0), t = at(s).t, u = px / SIZE, f = (a, b, k) => noise(u * a, s * b, a, 1e6, k);
    let hole = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) hole += cut[(y * SS + j) * W + px * SS + i] / SS / SS;
    const main = mains.some(([a, b]) => s > a && s < b), lump = smooth(0.58, 0.78, 0.6 * f(60, 0.12, 80) + 0.4 * f(150, 0.3, 81)) * mix(0.4, 1, smooth(30, 80, Math.abs(t))), streak = f(9, 0.55, 82), grain = f(500, 1.1, 83);
    let c = [43, 42.5, 42].map((v) => v * (0.8 + 0.16 * streak + 0.26 * grain)); c = c.map((v, k) => mix(v, [70, 67, 63][k], 0.4 * lump)); c = c.map((v, k) => mix(v, [16, 16, 16][k], main ? 0.92 : 0.9 * hole));
    put4(out, px, q.y + py, c, clamp((main ? 0.08 : 0.4 * (1 - hole) + 0.05) * (1 - 0.4 * lump), 0.04), n); putDirt(out, px, q.y + py, mix(0.35 + 0.5 * f(24, 0.05, 90), 0.85, main ? 1 : hole), grain);
  }
}
/** What a fast turning wheel shows: every line of the picture averaged round the tyre. */
function spun(out) {
  const b = picture(), mean = (from, step, rows, size) => { for (let y = 0; y < step; y++) { const c = [0, 0, 0, 0], n = [0, 0, 0]; for (let r = 0; r < rows; r++) for (let x = 0; x < SIZE; x++) { const k = (from + r * step + y) * SIZE + x; for (let i = 0; i < 4; i++) c[i] += out.color[4 * k + i]; for (let i = 0; i < 3; i++) n[i] += out.normal[3 * k + i]; } const l = Math.hypot(...n), C = c.map((v) => v / rows / SIZE), N = n.map((v) => v / l); for (let r = 0; r < rows; r++) for (let x = 0; x < SIZE; x++) { const k = (from + r * step + y) * SIZE + x; b.color.set(C, 4 * k); b.normal.set(N, 3 * k); } } void size; };
  for (const q of Object.values(SHEET)) mean(q.y, q.h, q.rows); return b;
}

// ---------- brake discs, seen flat, 340 mm across
const lead = (r) => -31 * RAD * Math.pow(clamp((162 - r) / 54, 0, 1.3), 1.2), ripple = (r) => 0.016 * Math.sin(r * 1.93) + 0.013 * Math.sin(r * 3.37 + 1.1) + 0.004 * Math.sin(r * 0.71 + 2) + 0.012 * Math.sin(r * 4.3);
const SWATCH = { rust: [70, 46, 36], hat: [52, 50, 48], groove: [30, 27, 25], steel: [150, 149, 146] };
function paintDisc({ inner, outer, seed, grooves }) {
  const color = new Float32Array(SIZE * SIZE * 3), normal = new Float32Array(SIZE * SIZE * 3), blur = new Float32Array(SIZE * SIZE * 3), MM = 340 / SIZE, ring = (r, k, s) => noise(r * k, 0, 1e6, 7, s);
  const look = (r, a) => {
    const q = wrap(a / TAU, 1), fine = 0.5 * ring(r, 4.1, seed) + 0.3 * ring(r, 1.7, seed + 1) + 0.2 * noise(q * 26, r * 2.3, 26, 1e6, seed + 9), band = ring(r, 0.32, seed + 2), sweep = noise(q * 7, r * 0.02, 7, 99, seed + 3), heat = smooth(0.45, 0.8, noise(q * 5 + 2, r * 0.05, 5, 99, seed + 4)) * smooth(inner - 5, inner + 20, r), edge = Math.max(smooth(inner + 4, inner - 1, r), smooth(outer - 3, outer + 0.5, r));
    const g = (0.5 + 0.34 * fine) * (0.86 + 0.14 * band) * (0.88 + 0.2 * sweep) + 0.08; let c = [g * mix(1, 0.94, heat), g * mix(0.995, 0.945, heat), g * mix(0.98, 0.965, heat)].map((v, k) => mix(255 * v, [92, 76, 66][k], 0.75 * edge));
    if (grooves) { const near = Math.min(r - 108.5, 161 - r); if (near > -1.5) { const run = ((lead(r + 0.1) - lead(r - 0.1)) / 0.2) * r, off = wrap(a - lead(r) + Math.PI / 8, Math.PI / 4) - Math.PI / 8, d = Math.max(Math.abs(off * r) / Math.sqrt(1 + run * run) - 1.3, -near); c = c.map((v, k) => mix(v, SWATCH.groove[k], 0.9 * smooth(0.35, -0.25, d))); } }
    return c;
  };
  const mean = Array.from({ length: 400 }, (_, i) => { const s = [0, 0, 0]; for (let k = 0; k < 720; k++) look(i * 0.5, (k / 720) * TAU).forEach((v, j) => { s[j] += v / 720; }); return s; });
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const k = 3 * (y * SIZE + x), X = (x + 0.5 - SIZE / 2) * MM, Y = (y + 0.5 - SIZE / 2) * MM, r = Math.hypot(X, Y), a = Math.atan2(Y, X), s = r > inner && r < outer - 1 ? 3 * ripple(r) : 0, i = clamp(r * 2, 0, 398), f = i - Math.floor(i);
    let c = look(r, a), b = mean[Math.floor(i)].map((v, j) => mix(v, mean[Math.floor(i) + 1][j], f));
    for (const [name, [u, v]] of Object.entries(DISC.swatch)) if (Math.abs((x + 0.5) / SIZE - u) < 0.06 && Math.abs((y + 0.5) / SIZE - v) < 0.06) { const g = 0.85 + 0.3 * noise(x * 0.35, y * 0.35, 1e6, 1e6, 77); c = SWATCH[name].map((q) => q * g); b = SWATCH[name]; }
    color.set(c, k); blur.set(b, k); normal.set([(s * X) / r, (-s * Y) / r, Math.sqrt(1 - s * s)], k); // Y runs down in the picture
  }
  return { color, blur, normal };
}
function paintGlow() { // one soft ring for both discs, brightest where the pads run
  const n = 256, o = new Float32Array(n * n * 3); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) * (340 / n), g = smooth(103, 122, r) * smooth(170, 150, r); o.set([255 * g, 118 * g ** 1.6, 34 * g ** 3], 3 * (y * n + x)); } return o;
}

// ---------- files
const packNormal = (n) => { const o = new Float32Array(n.length); for (let i = 0; i < n.length; i += 3) { o[i] = 127.5 + 127.5 * RED * n[i]; o[i + 1] = 127.5 + 127.5 * GREEN * n[i + 1]; o[i + 2] = 127.5 + 127.5 * n[i + 2]; } return o; };
/** Adds a full alpha channel: uncompressed pictures are written with 32 bits. */
const opaque = (n) => { const o = new Float32Array((n.length / 3) * 4).fill(255); for (let i = 0; i < n.length / 3; i++) o.set(n.subarray(3 * i, 3 * i + 3), 4 * i); return o; };
/** Writes a DDS with all smaller copies, reads it back and compares. */
function save(name, data, kind, size = SIZE) {
  const channels = data.length / size / size, raw = Buffer.from(Uint8ClampedArray.from(data).buffer), tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tyre-')), 'x.' + (channels === 4 ? 'rgba' : 'rgb')), out = path.join(TEX, name + '.dds'), levels = Math.log2(size);
  fs.writeFileSync(tmp, raw); execFileSync('magick', ['-size', size + 'x' + size, '-depth', '8', tmp, '-define', 'dds:compression=' + kind, '-define', 'dds:mipmaps=' + levels, out]);
  const b = fs.readFileSync(out), back = execFileSync('magick', [out + '[0]', '-depth', '8', (channels === 4 ? 'rgba' : 'rgb') + ':-'], { maxBuffer: 1e9 }); fs.rmSync(path.dirname(tmp), { recursive: true });
  let expect = 128; for (let s = size; s >= 1; s >>= 1) expect += kind === 'none' ? s * s * 4 : Math.ceil(s / 4) ** 2 * (kind === 'dxt5' ? 16 : 8);
  let e = 0; for (let i = 0; i < raw.length; i++) e += (raw[i] - back[i]) ** 2; e = Math.sqrt(e / raw.length);
  const ok = b.toString('latin1', 84, 88) === (kind === 'none' ? '\0\0\0\0' : kind.toUpperCase()) && b.readUInt32LE(28) === levels + 1 && b.length === expect && back.length === raw.length && e < 6;
  console.log((ok ? 'ok   ' : 'WRONG ') + name.padEnd(16), size + ' x ' + size, kind, 'mips', b.readUInt32LE(28), (b.length / 1e6).toFixed(2) + ' MB', 'mean error', e.toFixed(2)); if (!ok) process.exitCode = 1;
}
function check(m) {
  let bad = 0, flip = 0, mirrored = 0; const P = (i) => [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]], sub = (a, b) => a.map((v, k) => v - b[k]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let i = 0; i < m.index.length; i += 3) { const [a, b, c] = m.index.slice(i, i + 3), x = cross(sub(P(b), P(a)), sub(P(c), P(a))), n = [0, 1, 2].map((k) => m.nor[3 * a + k] + m.nor[3 * b + k] + m.nor[3 * c + k]); if (Math.hypot(...x) < 1e-10) bad++; if (x[0] * n[0] + x[1] * n[1] + x[2] * n[2] <= 0) flip++; const U = (k) => [m.uv[2 * k], m.uv[2 * k + 1]], [p, q, r] = [U(a), U(b), U(c)]; if ((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]) >= 0) mirrored++; } // v runs down, so an unmirrored triangle turns the other way in UV
  let R = 0, lo = 9, hi = -9, length = 0; for (let i = 0; i < m.pos.length; i += 3) { R = Math.max(R, Math.hypot(m.pos[i + 1], m.pos[i + 2])); lo = Math.min(lo, m.pos[i]); hi = Math.max(hi, m.pos[i]); length = Math.max(length, Math.abs(Math.hypot(m.nor[i], m.nor[i + 1], m.nor[i + 2]) - 1)); }
  const T = m.index.length / 3, list = [['triangles, at most 4000', T, T <= 4000], ['diameter mm, 620 +-1', (2000 * R).toFixed(2), Math.abs(2000 * R - 620) <= 1], ['width mm, 215 +-3', (1000 * (hi - lo)).toFixed(2), Math.abs(1000 * (hi - lo) - 215) <= 3], ['empty triangles', bad, !bad], ['turned faces', flip, !flip], ['mirrored UV', mirrored, !mirrored], ['normal length error', length.toExponential(1), length < 1e-3], ['points', m.pos.length / 3, m.pos.length / 3 < 65535]];
  for (const [n, v, ok] of list) { console.log((ok ? 'ok   ' : 'WRONG ') + n.padEnd(26), v); if (!ok) process.exitCode = 1; }
}
function main() {
  for (const f of Object.values(FILES)) if (!fs.existsSync(DIR + f)) throw new Error('Font missing: ' + f + '. The pictures in textures/ are already made, run this only on a Mac.');
  fs.mkdirSync(MESH, { recursive: true }); fs.mkdirSync(TEX, { recursive: true });
  const m = buildTyre(); check(m); writeGlb(path.join(MESH, 'tyre.glb'), m);
  const p = picture(); paintSide(p, 'outer'); paintSide(p, 'inner'); paintTread(p); const b = spun(p);
  save('tyre', p.color, 'dxt5'); save('tyre_nm', opaque(packNormal(p.normal)), 'none'); save('tyre_blur', b.color, 'dxt5'); save('tyre_nm_blur', packNormal(b.normal), 'dxt1'); save('tyre_dirty', p.dirty, 'dxt5');
  for (const [name, o] of [['front', { inner: 101.5, outer: 166, seed: 1, grooves: true }], ['rear', { inner: 106, outer: 140, seed: 40, grooves: false }]]) { const d = paintDisc(o); save('disc_' + name, d.color, 'dxt1'); save('disc_' + name + '_nm', packNormal(d.normal), 'dxt1'); save('disc_' + name + '_blur', d.blur, 'dxt1'); }
  save('disc_glow', paintGlow(), 'dxt1', 256); places();
}
function places() {
  const json = (name, o) => fs.writeFileSync(path.join(TEX, name), JSON.stringify(o, null, 2) + '\n');
  const normal = 'red leans toward -u, green leans up in the picture. Made for tangent = -dP/du (the project rule) and the shader rule normal = red x T + green x cross(T, N) + blue x N. Not seen in the game yet. If raised letters look pressed in, turn RED or GREEN in tools/tyre.mjs.';
  json('tyre_place.json', {
    about: 'How the car builder places mesh/tyre.glb. Made by tools/tyre.mjs, which exports placeTyre(points, corner) with exactly this rule.',
    mesh: 'One node, tyre. Metres, centred on the origin, axle along X, outside face toward +X. Camber free.', material: 'EXT_Tyre', shader: 'ksTyres',
    textures: { txDiffuse: ['tyre.dds', 0], txNormal: ['tyre_nm.dds', 1], txDirty: ['tyre_dirty.dds', 2], txBlur: ['tyre_blur.dds', 3], txNormalBlur: ['tyre_nm_blur.dds', 4] },
    alpha: { 'tyre, tyre_blur': 'strength of highlights', tyre_dirty: 'how much dirt covers the rubber' }, normalMap: normal, wrap: 'u runs to 4 on the tread, so the pictures must repeat in u.',
    rule: ['Turn about X by roll degrees: y2 = y cos + z sin, z2 = z cos - y sin.', 'Right side only (fr, rr): half a turn about the vertical, x = -x and z = -z together. Never negate x alone: that mirrors the words.', 'Do the same to the normals. Work out tangents afterwards from the turned points.', 'Triangle order and UVs stay as they are on all four corners.', 'The result is centred on the wheel node, which itself keeps identity rotation.'],
    roll: TYRE_ROLL,
    check: 'Seen from outside on both sides of the car, NANKANG and OUTSIDE read normally. The narrow groove is on the outer half of the tread, the two wide grooves on the inner half.',
  });
  json('disc_uv.json', {
    about: 'How the car builder maps the disc pictures. Made by tools/tyre.mjs, which exports discUv(points, corner, swatch) with exactly this rule.',
    warning: 'Replace the UVs that come with the brake files: those do not follow the roll of the disc, so the painted grooves would not lie on the modelled ones.',
    points: 'x, y, z in metres from the hub centre in car directions, camber already removed.',
    rule: ['a = (z cos(roll) + y sin(roll)) / sheet', 'b = (y cos(roll) - z sin(roll)) / sheet', 'swept: u = 0.5 + a, v = 0.5 + b', 'swatch: u = swatch u + a x swatchScale, v = swatch v + b x swatchScale', 'v runs down the picture. The same rule on the left and right side: the grooves are handed on the car too.'],
    sheet: DISC.sheet, roll: Object.fromEntries(Object.entries(DISC.roll).map(([k, v]) => [k, +v.toFixed(1)])), swatch: DISC.swatch, swatchScale: DISC.swatchScale,
    pieces: {
      front: { disc: 'swept', grooves: 'swatch groove', disc_ring: 'swept, or keep it on EXT_Metal' },
      rear: { disc: 'swept', rust: 'swatch rust', hat: 'swatch hat', face: 'swatch hat' },
    },
    shader: 'ksBrakeDisc',
    materials: { EXT_Disc_F: { txDiffuse: ['disc_front.dds', 0], txNormal: ['disc_front_nm.dds', 1], txGlow: ['disc_glow.dds', 2], txBlur: ['disc_front_blur.dds', 3], txNormalBlur: ['disc_front_nm.dds', 4] }, EXT_Disc_R: { txDiffuse: ['disc_rear.dds', 0], txNormal: ['disc_rear_nm.dds', 1], txGlow: ['disc_glow.dds', 2], txBlur: ['disc_rear_blur.dds', 3], txNormalBlur: ['disc_rear_nm.dds', 4] } },
    normalMap: normal + ' The disc normal picture has rings only, so it is also its own blur picture and works on both sides.',
  });
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
