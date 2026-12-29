#!/usr/bin/env node
// Builds the game model from mesh/, textures/ and geometry.json:
//   asus_mini_jcw_r56.kn5         the car, with the simple cabin COCKPIT_LR switched off
//   asus_mini_jcw_r56_lod_b.kn5   the car from far away. It has no pictures: the game takes them from the first file by name
//   collider.kn5                  a closed convex hull
//   body_shadow.png, tyre_0..3_shadow.png
// Usage: node tools/build-car.mjs [--out=<car folder>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { MeshoptSimplifier } from 'meshoptimizer';
import { computeSphere, computeTangents, writeKn5, MAX_VERTICES } from './kn5.mjs';
import { isGlass, kn5Name, lampMaterial, material, pictures } from './materials.mjs';
import { dress, readMeshes, stickers } from './textures.mjs';
import { discUv, placeTyre } from './tyre.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), ID = 'asus_mini_jcw_r56';
const json = (name) => JSON.parse(readFileSync(join(ROOT, name), 'utf8'));
const geo = json('geometry.json'), map = json('parts-map.json');
const WHEELS = ['LF', 'RF', 'LR', 'RR'], CORNER = Object.fromEntries(WHEELS.map((w) => [w, geo.wheels[w].file]));

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
const at = (P, i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];

// ---------------------------------------------------------------- nodes
/** Rows are the local axes, then the place. With an axis, local Z runs along it and X stays level. */
function frame(origin, axis = null) {
  const z = axis ? unit(axis) : [0, 0, 1], x = axis ? unit(cross([0, 1, 0], z)) : [1, 0, 0], y = cross(z, x);
  return { origin, x, y, z };
}
const ZERO = frame([0, 0, 0]);
/** The game turns wheel and needles about local Z, clockwise for the driver when Z points forward, into the column or the dial.
 *  The axes in geometry.json point the other way, at the driver. */
const turning = ({ origin, axis }) => frame(origin, axis.map((v) => -v));
const FRAMES = {
  STEER_HR: turning(geo.steeringWheel), STEER_LR: turning(geo.steeringWheel), ARROW_RPM: turning(geo.dials.rpm), ARROW_SPEED: turning(geo.dials.speed),
  SHIFT_HR: frame(geo.shifter.foot), WIPER_1: frame(geo.wipers.WIPER_1.pivot), WIPER_2: frame(geo.wipers.WIPER_2.pivot),
};
for (const w of WHEELS) FRAMES['WHEEL_' + w] = FRAMES['SUSP_' + w] = frame(geo.wheels[w].hub);
/** Where the points of a node are measured from. RIM, TYRE and DISC sit in the middle of their wheel. */
const frameOf = (node) => FRAMES[node] ?? FRAMES[node.replace(/^(RIM|TYRE|DISC)_/, 'WHEEL_')] ?? ZERO;
const matrix = ({ origin, x, y, z }) => Float32Array.of(...x, 0, ...y, 0, ...z, 0, ...origin, 1);
const dummy = (name, children = [], active = true) => ({ type: 1, name, active, matrix: matrix(FRAMES[name] ?? ZERO), children });

// ---------------------------------------------------------------- pieces
// Which lamp a source material belongs to. Our own lamp meshes.
// One projector does both beams: the bowl behind the lens glows for low beam, the lens itself for high beam.
// Which part of the tail lamp brakes is a guess until the owner films it.
const LAMPS = [
  [/^lamp_front_(.)$/, /^lamp_head_bowl$/, 'LOW_BEAM_'], [/^lamp_front_(.)$/, /^lens_eye$/, 'HIGH_BEAM_'], [/^lamp_front_(.)$/, /^lamp_head_amber/, 'INDICATOR_F'],
  [/^scuttle_(.)$/, /^lamp_amber$/, 'INDICATOR_S'], [/^lamp_rear_(.)$/, /^lamp_tail_red$/, 'BRAKE_'], [/^lamp_rear_(.)$/, /^lamp_tail_(bar|wine|block|mirror|spark)$/, 'TAIL_'],
  [/^fog_rear_(l)$/, /^lamp_fog_cup_red$/, 'FOG_REAR_'], [/^fog_rear_(r)$/, /^lamp_fog_cup_clear$/, 'REVERSE_'],
];
function lampOf(part, source) {
  for (const [p, m, name] of LAMPS) {
    const side = p.exec(part)?.[1].toUpperCase();
    if (side && m.test(source)) return name.startsWith('INDICATOR') ? 'INDICATOR_' + side + name.at(-1) : name + side;
  }
  return null;
}
const DISCS = { disc: null, grooves: 'groove', rust: 'rust', hat: 'hat', face: 'hat' };

const corner = (parent) => CORNER[parent.slice(-2)];
/** One source piece as finished pieces: { parent, group, piece, material, lamp, positions (car), normals, uvs, indices }. */
function finish(g, info) {
  const { part, node, material: source } = g, { group, parent } = info, base = { parent, group, piece: node };
  const disc = /^brake_(..)_(\w+)$/.exec(node);
  if (parent.startsWith('DISC_') && disc && disc[2] in DISCS) {
    const hub = geo.wheels[parent.slice(-2)].hub, local = g.P.map((v, i) => v - hub[i % 3]);
    return [{ ...base, material: parent.endsWith('F') ? 'EXT_Disc_F' : 'EXT_Disc_R', positions: g.P, normals: g.N, uvs: discUv(local, corner(parent), DISCS[disc[2]]), indices: g.I }];
  }
  const lamp = lampOf(part, source);
  const out = dress(part, node, source, g).map((p) => ({ ...base, ...p, parent: p.material === 'Mirror' ? 'ROOT' : isGlass(p.material) ? glassParent(parent, part) : parent, lamp: lamp ?? (p.material === 'Mirror' ? parent : null) }));
  for (const p of out) if (lamp) { p.parent = 'LAMPS'; p.material = lampMaterial(p.material, lamp); }
  return [...out, ...stickers(part, node, source, g).map((p) => ({ ...base, ...p, parent: 'SHELL' }))];
}
const glassParent = (parent, part) => (parent === 'CABIN' || parent === 'GLASS_IN' ? 'GLASS_IN' : parent === 'GLASS_OUT' ? 'GLASS_OUT' : 'LAMPS');

/** The front hubs steer, the arms, the drive shaft and the cooling ducts beside them do not. In the source they are one part.
 *  A loose piece that reaches further in than this distance from the middle of the car hangs on the body. */
const BODY_SIDE = 0.525;
export function steering(g) {
  const n = g.P.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), first = new Map(), inner = new Map();
  const find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < n; i++) { const k = at(g.P, i).map((v) => Math.round(v * 1e5)).join(); if (first.has(k)) up[find(i)] = find(first.get(k)); else first.set(k, i); }
  for (let t = 0; t < g.I.length; t += 3) { up[find(g.I[t + 1])] = find(g.I[t]); up[find(g.I[t + 2])] = find(g.I[t]); }
  for (const i of g.I) { const r = find(i); inner.set(r, Math.min(inner.get(r) ?? Infinity, Math.abs(g.P[i * 3]))); }
  const turns = [], stays = [];
  for (let t = 0; t < g.I.length; t += 3) (inner.get(find(g.I[t])) < BODY_SIDE ? stays : turns).push(g.I[t], g.I[t + 1], g.I[t + 2]);
  return { turns: { ...g, I: Uint32Array.from(turns) }, stays: { ...g, I: Uint32Array.from(stays) } };
}
async function sources() {
  const all = { ...map.parts, ...map.added }, seen = new Set(), list = [];
  let tyre = null;
  for (const g of await readMeshes()) {
    if (g.part === 'tyre') { tyre = g; continue; }
    const info = all[g.part]?.nodes[g.node];
    if (!info) throw new Error('parts-map.json does not know ' + g.part + ' / ' + g.node);
    seen.add(g.part + '/' + g.node);
    const group = all[g.part].group;
    if (/^strut_f/.test(g.part)) {
      const { turns, stays } = steering(g);
      if (turns.I.length) list.push([turns, { group, parent: info.parent }]);
      if (stays.I.length) list.push([stays, { group, parent: 'TRIM' }]);
    } else list.push([g, { group, parent: info.parent }]);
  }
  const lost = Object.entries(all).flatMap(([p, v]) => Object.keys(v.nodes).map((n) => p + '/' + n)).filter((k) => !seen.has(k));
  if (lost.length || !tyre) throw new Error('in parts-map.json but not in mesh/: ' + (lost.join(', ') || 'tyre'));
  return { list, tyre };
}
const tyres = (g) => WHEELS.map((w) => {
  const hub = geo.wheels[w].hub;
  return { parent: 'TYRE_' + w, group: 'tyres', piece: 'tyre', material: 'EXT_Tyre', positions: placeTyre(g.P, CORNER[w]).map((v, i) => v + hub[i % 3]), normals: placeTyre(g.N, CORNER[w]), uvs: g.T, indices: g.I };
});

// ---------------------------------------------------------------- meshes
/** Turns points into the space of a node, drops triangles without area and turns the few that disagree with their normals. */
function local(p, node) {
  const f = frameOf(node), n = p.positions.length / 3, positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), indices = [], extra = [], normal = [];
  for (let i = 0; i < n; i++) {
    const q = sub(at(p.positions, i), f.origin), m = unit(at(p.normals, i));
    positions.set([dot(q, f.x), dot(q, f.y), dot(q, f.z)], i * 3); normals.set([dot(m, f.x), dot(m, f.y), dot(m, f.z)], i * 3);
  }
  for (let t = 0; t < p.indices.length; t += 3) {
    const [a, b, c] = p.indices.subarray(t, t + 3), A = at(positions, a), face = cross(sub(at(positions, b), A), sub(at(positions, c), A));
    if (Math.hypot(...face) <= 2e-12) continue;
    const lean = [a, b, c].reduce((s, i) => s + dot(face, at(normals, i)), 0) / Math.hypot(...face);
    if (Math.abs(lean) > 0.01) indices.push(...(lean > 0 ? [a, b, c] : [a, c, b]));
    else for (const i of [a, b, c]) { extra.push(i); normal.push(...unit(face)); indices.push(n + extra.length - 1); } // its normals cancel out: it gets its own
  }
  const more = (list, size) => Float32Array.from([...list, ...extra.flatMap((i) => [...list.subarray(i * size, i * size + size)])]);
  return extra.length ? { positions: more(positions, 3), normals: Float32Array.from([...normals, ...normal]), uvs: more(p.uvs, 2), indices } : { positions, normals, uvs: p.uvs, indices };
}
/** Cuts a list of pieces into meshes the 16 bit index can hold. */
function pack(pieces, node) {
  const out = []; let now = null;
  for (const piece of pieces) {
    const p = local(piece, node), to = new Map(); let start = 0;
    const open = () => { now = { P: [], N: [], U: [], I: [] }; out.push(now); to.clear(); };
    if (!now) open();
    for (; start < p.indices.length; start += 3) {
      if (now.P.length / 3 + 3 > MAX_VERTICES) open();
      for (let k = 0; k < 3; k++) {
        const i = p.indices[start + k]; let j = to.get(i);
        if (j === undefined) {
          to.set(i, (j = now.P.length / 3));
          now.P.push(...at(p.positions, i)); now.N.push(...at(p.normals, i)); now.U.push(p.uvs[i * 2], p.uvs[i * 2 + 1]);
        }
        now.I.push(j);
      }
    }
  }
  return out.filter((m) => m.I.length);
}
/** Meshes for all pieces, by parent node. Same node, group and material become one mesh. Lamps, needles and mirrors keep their own. */
function meshes(pieces) {
  const buckets = new Map();
  for (const p of pieces) {
    const key = [p.parent, p.lamp ?? p.group, p.material].join('|');
    buckets.set(key, [...(buckets.get(key) ?? []), p]);
  }
  const byNode = new Map(), names = new Set();
  for (const list of buckets.values()) {
    const { parent, lamp, material: mat } = list[0], main = list.reduce((a, b) => (b.indices.length > a.indices.length ? b : a));
    const packed = pack(list, parent), glass = isGlass(mat);
    packed.forEach((m, i) => {
      const name = (lamp ?? [parent, main.piece, kn5Name(mat)].join('_')) + (i ? '_' + (i + 1) : '');
      if (names.has(name)) throw new Error('two meshes called ' + name);
      names.add(name);
      const positions = Float32Array.from(m.P), normals = Float32Array.from(m.N), uvs = Float32Array.from(m.U), indices = Uint16Array.from(m.I);
      const mesh = {
        type: 2, name, active: true, castShadows: !glass, visible: true, transparent: glass, renderable: true, layer: 0, lodIn: 0, lodOut: 0,
        positions, normals, uvs, tangents: computeTangents(positions, normals, uvs, indices), indices, sphere: computeSphere(positions), material: mat, children: [],
      };
      byNode.set(parent, [...(byNode.get(parent) ?? []), mesh]);
    });
  }
  // Glass after everything else of its node. Of the lamp glass, the lens in the middle comes before the cover in front of it.
  const rank = (m) => (m.transparent ? (/^EXT_Glass_Lamps$/.test(m.material) ? 2 : 1) : 0);
  for (const list of byNode.values()) list.sort((a, b) => rank(a) - rank(b));
  return byNode;
}
function scene(root, withPictures) {
  const used = [];
  const walk = (n) => { if (n.type === 2 && !used.includes(n.material)) used.push(n.material); n.children.forEach(walk); };
  walk(root);
  const materials = used.sort().map(material), index = new Map(used.map((name, i) => [name, i]));
  const number = (n) => { if (n.type === 2) n.material = index.get(n.material); n.children.forEach(number); };
  number(root);
  return { version: 5, textures: withPictures ? pictures(materials) : [], materials, root };
}
/** The order counts: what lies behind glass comes first, the outer panes last. */
function tree(m, { full }) {
  const get = (name) => m.get(name) ?? [], node = (name, ...children) => dummy(name, [...get(name), ...children]);
  const wheels = WHEELS.flatMap((w) => [node('WHEEL_' + w, node('RIM_' + w), node('TYRE_' + w), node('DISC_' + w)), node('SUSP_' + w)]);
  const inside = full
    ? [node('COCKPIT_HR', node('CABIN'), node('STEER_HR'), node('SHIFT_HR'), node('CINTURE_ON'), node('ARROW_RPM'), node('ARROW_SPEED'), node('GLASS_IN'))]
    : [];
  const simple = node('COCKPIT_LR', node('STEER_LR'));
  simple.active = !full;
  const body = node('BODY', node('SHELL'), node('MOTORHOOD'), node('TRIM'), node('REAR_WING'), node('WIPER_1'), node('WIPER_2'), node('LAMPS'), node('GLASS_OUT'));
  const root = dummy(ID, [...wheels, ...inside, simple, ...get('ROOT'), body]);
  const placed = new Set(); (function walk(n) { placed.add(n.name); n.children.forEach(walk); })(root);
  for (const list of m.values()) for (const x of list) if (!placed.has(x.name)) throw new Error('mesh without a place in the tree: ' + x.name);
  return root;
}

// ---------------------------------------------------------------- coarser copies
/** Simplifies raw pieces together until they have about `target` triangles: one error limit for all, so big shapes keep more. */
function coarse(list, target, { most = 0.06, careful = false } = {}) {
  const ready = list.map((g) => {
    const n = g.P.length / 3, X = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { X.set(at(g.N, i), i * 4); X[i * 4 + 3] = g.A[i]; }
    return { g, X, I: Uint32Array.from(g.I) };
  });
  // Open seams and crossing sheets stop the careful simplifier. There the rough one takes over, with three times the error.
  const run = (error) => ready.map(({ g, X, I }) => {
    const [fine] = MeshoptSimplifier.simplifyWithAttributes(I, g.P, 3, X, 4, [0.01, 0.01, 0.01, 0.01], null, 0, error, ['ErrorAbsolute', 'Prune', 'Permissive']);
    if (careful || fine.length < 90) return fine;
    let rough = [];
    for (let e = Math.min(0.9, (error * 3) / MeshoptSimplifier.getScale(g.P, 3)); !rough.length && e > 0.001; e /= 2) [rough] = MeshoptSimplifier.simplifySloppy(I, g.P, 3, null, 0, e);
    return rough.length && rough.length < fine.length * 0.6 ? rough : fine;
  });
  const count = (r) => r.reduce((s, I) => s + I.length / 3, 0);
  let low = 0.0005, high = most, best = run(high);
  for (let k = 0; k < 14; k++) { const mid = Math.sqrt(low * high), r = run(mid); if (count(r) > target) low = mid; else { high = mid; best = r; } }
  return { error: high, triangles: count(best), list: ready.map(({ g }, i) => ({ ...g, I: best[i] })).filter((g) => g.I.length) };
}

/** Cabin pieces come with a turned copy of every face. Together with it a sheet would be simplified away, so only the first side is kept. */
function oneSide(g) {
  const seen = new Set(), I = [];
  for (let t = 0; t < g.I.length; t += 3) {
    const c = [g.I[t], g.I[t + 1], g.I[t + 2]], key = c.map((i) => at(g.P, i).map((v) => Math.round(v * 1e5)).join()).sort().join('|');
    if (!seen.has(key)) { seen.add(key); I.push(...c); }
  }
  return { ...g, I };
}
/** The simple cabin, seen from more than 6 m through the glass. Budgets add up to about 4,000 triangles. */
const SIMPLE = [
  [/^dash$/, 900], [/^steering_wheel$/, 350], [/^seat_/, 850, /^seat_(cover|shell|pads)$/], [/^harness_/, 300, /_straps$/], [/^cage$/, 500], [/^door_cards$/, 400], [/^(interior_trim|roof_console)$/, 250, /^(interior_trim|roof_front)$/], [/^(rear_floor|console|mirror_inside)$/, 450, /^(rear_floor|console|mirror_inside)$/],
];
function simpleCabin(list) {
  const out = [];
  for (const [parts, target, only] of SIMPLE) {
    const some = list.filter(([g, i]) => parts.test(g.part) && (!only || only.test(g.node)) && !/^(glass|lamp_clear)/.test(g.material) && !/^MIRROR|^ARROW/.test(i.parent));
    const r = coarse(some.map(([g]) => oneSide(g)), target);
    console.log('  simple cabin: ' + r.triangles + ' of ' + target + ' triangles at ' + (r.error * 1000).toFixed(1) + ' mm, ' + some[0][0].part);
    for (const g of r.list) for (const p of dress(g.part, g.node, g.material, g)) out.push({ ...p, parent: g.part === 'steering_wheel' ? 'STEER_LR' : 'COCKPIT_LR', group: 'simple', piece: 'simple' });
  }
  return out;
}

/** What nobody sees from 70 m: backs of panels, and small things behind others. */
const NEAR_ONLY = /^(strut_|hub_|nuts_|washer_jet|park_sensor|gap_liner|floor$|belt_seal|badge_)/;
const SMALL = /_(letter_dirt|valve|valve_tip|logo|bolts|washers|line|caps|linings|pistons|grooves|bell_marks|bobbins|bobbin_screws|pins|boots|lever|pad_text|pads)$/;
const HIDDEN = /^(interior|boot_lining|inner_paint|gap_shade|cap_beige|grille_flank|grille_edge|triangle_red|grime|exhaust_soot)$/;
function farPieces(list, tyre) {
  const wheel = (i) => /^(RIM|DISC|SUSP)_/.test(i.parent);
  const outside = list.filter(([g, i]) => !/^(CABIN|CINTURE_ON|GLASS_IN|STEER_HR|SHIFT_HR|ARROW_.*|MIRROR_C)$/.test(i.parent) && !NEAR_ONLY.test(g.part) && (!HIDDEN.test(g.material) || /^(grille|intake)_/.test(g.part)) && !SMALL.test(g.node));
  const lamps = outside.filter(([g]) => /^(lamp_|fog_)|_amber$|_cover$/.test(g.part + g.node)), wheels = outside.filter(([, i]) => wheel(i)), rest = outside.filter((x) => !lamps.includes(x) && !wheels.includes(x));
  const plate = rest.filter(([g]) => /^plate_/.test(g.part)), trim = rest.filter(([, i]) => i.parent === 'TRIM'), panels = rest.filter((x) => !plate.includes(x) && !trim.includes(x));
  const rims = wheels.filter(([g]) => g.material === 'rim'), hubs = wheels.filter((x) => !rims.includes(x));
  // A small lamp that lights up is kept whole: simplified, it can vanish, and lights.ini or ext_config.ini would then name nothing.
  const whole = lamps.filter(([g]) => lampOf(g.part, g.material) && g.I.length / 3 <= 100);
  const out = whole.flatMap(([g, i]) => finish(g, i)), infoOf = new Map(outside.map(([g, i]) => [g.part + '/' + g.node, i]));
  for (const [some, target, careful] of [[panels, 30000, true], [plate, 2000, true], [trim, 20000, true], [rims, 7000, true], [hubs, 1500], [lamps.filter((x) => !whole.includes(x)), 5000]]) {
    const r = coarse(some.map(([g]) => g), target, { careful, most: 0.005 });
    console.log('  LOD B: ' + r.triangles + ' triangles at ' + (r.error * 1000).toFixed(1) + ' mm');
    for (const g of r.list) out.push(...finish(g, infoOf.get(g.part + '/' + g.node)));
  }
  // The tyre keeps its picture, so its picture places count when it is simplified.
  const n = tyre.P.length / 3, X = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) X.set([...at(tyre.N, i), tyre.T[i * 2], tyre.T[i * 2 + 1]], i * 5);
  const [I] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(tyre.I), tyre.P, 3, X, 5, [0.01, 0.01, 0.01, 0.02, 0.02], null, 700 * 3, 0.02, ['ErrorAbsolute']);
  return [...out, ...tyres({ ...tyre, I })];
}

// ---------------------------------------------------------------- collider
/** Closed convex hull. Brute force over all planes: fine for a few dozen points. */
export function hull(points) {
  const middle = points.reduce((s, p) => s.map((v, k) => v + p[k] / points.length), [0, 0, 0]), done = new Set(), indices = [];
  for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) for (let c = b + 1; c < points.length; c++) {
    let n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
    if (Math.hypot(...n) < 1e-9) continue;
    n = unit(n);
    if (dot(n, sub(points[a], middle)) < 0) n = n.map((v) => -v);
    const far = points.map((p) => dot(n, sub(p, points[a])));
    if (far.some((d) => d > 1e-7)) continue;
    const flat = far.flatMap((d, i) => (d > -1e-7 ? [i] : [])), key = flat.join();
    if (done.has(key)) continue;
    done.add(key);
    const centre = flat.reduce((s, i) => s.map((v, k) => v + points[i][k] / flat.length), [0, 0, 0]), x = unit(sub(points[flat[0]], centre)), y = cross(n, x);
    const ring = flat.map((i) => [i, Math.atan2(dot(sub(points[i], centre), y), dot(sub(points[i], centre), x))]).sort((p, q) => p[1] - q[1]).map(([i]) => i);
    for (let k = 2; k < ring.length; k++) indices.push(ring[0], ring[k - 1], ring[k]);
  }
  return indices;
}
const CLEAR = 0.14; // metres between collider and ground
function collider(list) {
  const skip = /^(mirror_|antenna|tow_strap|liner_|floor|exhaust)/, points = [];
  for (const [g, i] of list) if (/^(SHELL|MOTORHOOD|TRIM|REAR_WING)$/.test(i.parent) && !skip.test(g.part)) for (let k = 0; k < g.P.length; k += 3) points.push([Math.abs(g.P[k]), Math.max(CLEAR, g.P[k + 1]), g.P[k + 2]]);
  // The farthest points in a few directions, the same on both sides.
  const picked = new Map();
  const directions = [[1, 0, 0], [1, 0, 0.7], [1, 0, -0.7], [0.6, 0, 1], [0.6, 0, -1], [0.5, 1, 0.3], [0.5, 1, -0.6], [0.6, 0.5, 1], [0.6, 0.5, -1], [0.3, 1, 1], [1, -1, 0.8], [1, -1, -0.8], [0.4, -1, 1], [0.4, -1, -1]];
  for (const d of directions) {
    const best = points.reduce((a, p) => (dot(p, d) > dot(a, d) ? p : a), points[0]).map((v) => Math.round(v * 1000) / 1000);
    for (const s of [1, -1]) { const p = [s * best[0], best[1], best[2]]; picked.set(p.join(), p); }
  }
  const P = [...picked.values()], I = hull(P), used = [...new Set(I)], positions = Float32Array.from(used.flatMap((i) => P[i])), indices = Uint16Array.from(I, (i) => used.indexOf(i));
  const sum = used.map(() => [0, 0, 0]);
  for (let t = 0; t < I.length; t += 3) { const n = unit(cross(sub(P[I[t + 1]], P[I[t]]), sub(P[I[t + 2]], P[I[t]]))); for (let k = 0; k < 3; k++) sum[indices[t + k]] = sum[indices[t + k]].map((v, j) => v + n[j]); }
  // Closed means: every edge is walked once in each direction.
  const edges = new Set(); for (let t = 0; t < I.length; t++) edges.add(I[t] + '>' + I[t % 3 === 2 ? t - 2 : t + 1]);
  if (edges.size !== I.length || [...edges].some((e) => !edges.has(e.split('>').reverse().join('>')))) throw new Error('the collider is not closed');
  const mesh = { type: 2, name: 'COLLIDER_MESH', active: true, castShadows: true, visible: true, transparent: false, renderable: true, positions, normals: Float32Array.from(sum.flatMap(unit)), uvs: new Float32Array(used.length * 2), indices, material: 'mat', children: [] };
  return { version: 5, textures: [], materials: [{ name: 'mat', shader: 'GL', blend: 0, alphaTest: false, depthMode: 0, props: [], maps: [] }], root: dummy('COLLIDER_ROOT', [dummy('COLLIDER', [mesh])]) };
}

// ---------------------------------------------------------------- shadows
/** Grey picture as opaque RGBA PNG. Bright means dark ground, black corners mean no shadow. */
export function greyPng(w, h, grey) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 4 + 1) + 1 + x * 4, v = Math.round(Math.min(1, Math.max(0, grey[y * w + x])) * 255); raw[o] = raw[o + 1] = raw[o + 2] = v; raw[o + 3] = 255; }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function blur(grey, w, h, rx, ry) {
  for (let pass = 0; pass < 3; pass++) for (const [r, step, line, count] of [[rx, 1, w, h], [ry, w, h, w]]) {
    const out = new Float32Array(w * h);
    for (let l = 0; l < count; l++) {
      const o = l * (step === 1 ? w : 1); let sum = 0;
      for (let i = -r; i < line; i++) { if (i + r < line) sum += grey[o + (i + r) * step]; if (i - r - 1 >= 0) sum -= grey[o + (i - r - 1) * step]; if (i >= 0) out[o + i * step] = sum / (2 * r + 1); }
    }
    grey = out;
  }
  return grey;
}
const DARKEST = 0.62; // [E]
/** The car seen from above, blurred. The picture covers the area of data/ambient_shadows.ini, front at the top. */
function bodyShadow(list, halfWidth, halfLength) {
  const S = 512, grey = new Float32Array(S * S);
  const place = (P, i) => [(0.5 - P[i * 3] / halfWidth / 2) * S, (0.5 - P[i * 3 + 2] / halfLength / 2) * S];
  for (const [g, info] of list) if (/^(SHELL|MOTORHOOD|TRIM|REAR_WING)$/.test(info.parent) && !/^(mirror_|antenna|rear_wing)/.test(g.part)) for (let t = 0; t < g.I.length; t += 3) {
    const [a, b, c] = [place(g.P, g.I[t]), place(g.P, g.I[t + 1]), place(g.P, g.I[t + 2])], area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-6) continue;
    const span = (k) => [Math.max(0, Math.floor(Math.min(a[k], b[k], c[k]))), Math.min(S - 1, Math.ceil(Math.max(a[k], b[k], c[k])))], [x0, x1] = span(0), [y0, y1] = span(1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const u = ((b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y)) / area, v = ((c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y)) / area;
      if (u >= -0.02 && v >= -0.02 && u + v <= 1.02) grey[y * S + x] = 1;
    }
  }
  const soft = blur(grey, S, S, Math.round((0.07 / halfWidth / 2) * S), Math.round((0.07 / halfLength / 2) * S));
  // Whatever is left at the rim fades to nothing, or the edge of the picture would show on the ground.
  const fade = (i) => Math.min(1, Math.min(i, S - 1 - i) / 14);
  return greyPng(S, S, soft.map((v, i) => v * DARKEST * fade(i % S) * fade(Math.floor(i / S))));
}
/** A soft block, darkest where the tyre stands. */
function tyreShadow() {
  const S = 64, grey = new Float32Array(S * S);
  for (let y = 14; y < S - 14; y++) for (let x = 16; x < S - 16; x++) grey[y * S + x] = 1;
  const soft = blur(grey, S, S, 4, 4), edge = (i) => Math.min(1, Math.min(i, S - 1 - i) / 4);
  return greyPng(S, S, soft.map((v, i) => v * 0.8 * edge(i % S) * edge(Math.floor(i / S))));
}

// ---------------------------------------------------------------- all together
const totals = (root) => { let meshes = 0, triangles = 0; (function walk(n) { if (n.type === 2) { meshes++; triangles += n.indices.length / 3; } n.children.forEach(walk); })(root); return meshes + ' meshes, ' + triangles + ' triangles'; };
export async function build() {
  await MeshoptSimplifier.ready;
  const { list, tyre } = await sources(), cabin = simpleCabin(list), config = json('car.config.json');
  const near = [...list.flatMap(([g, i]) => finish(g, i)), ...tyres(tyre)];
  // The inside mirror comes with a back. The game wants one flat mirror, so only the side that looks at the driver stays.
  for (const p of near) if (p.lamp === 'MIRROR_C') p.indices = p.indices.filter((_, k) => { const t = k - (k % 3); return [0, 1, 2].reduce((s, j) => s + p.normals[p.indices[t + j] * 3 + 2], 0) < 0; });
  const car = scene(tree(meshes([...near, ...cabin]), { full: true }), true);
  const far = scene(tree(meshes([...farPieces(list, tyre), ...cabin]), { full: false }), false);
  const known = new Set(car.materials.map((m) => m.name)), odd = far.materials.filter((m) => !known.has(m.name));
  if (odd.length) throw new Error('LOD B uses materials the car does not have: ' + odd.map((m) => m.name).join(', '));
  const g = config.geometry;
  return { car, far, collider: collider(list), shadow: bodyShadow(list, g.shadow_half_width[0], g.shadow_half_length[0]), tyreShadow: tyreShadow() };
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const out = resolve(process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? join(ROOT, 'build/content/cars', ID)), b = await build();
  mkdirSync(out, { recursive: true });
  for (const [name, s] of [[ID, b.car], [ID + '_lod_b', b.far], ['collider', b.collider]]) {
    const data = writeKn5(s);
    writeFileSync(join(out, name + '.kn5'), data);
    console.log(name + '.kn5: ' + totals(s.root) + ', ' + s.materials.length + ' materials, ' + s.textures.length + ' pictures, ' + (data.length / 1048576).toFixed(1) + ' MB');
  }
  writeFileSync(join(out, 'body_shadow.png'), b.shadow);
  for (const i of [0, 1, 2, 3]) writeFileSync(join(out, 'tyre_' + i + '_shadow.png'), b.tyreShadow);
}
