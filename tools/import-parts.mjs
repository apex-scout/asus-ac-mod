// Turns the full 3D parts of the car into light meshes for the game.
//
//   node tools/import-parts.mjs            writes mesh/*.glb, geometry.json and parts-map.json
//
// This step needs the private viewer project next to this one (or its folder in ASUS_3D_DIR). Everybody else
// builds from the files in mesh/, which are kept in git.
//
// 1 Reads every full part, applies the small placement moves and cuts of the finished car.
// 2 Carries the baked shade (_AO) of the packed viewer copies onto the points.
// 3 Splits what the game has to move or light on its own, takes the wheel camber out about each hub, turns the needles straight up.
// 4 Simplifies group by group to the triangle caps.
// 5 Writes double sided material twice, gives the panes an inner face, adds a floor, checks and writes.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.resolve(process.env.ASUS_3D_DIR ?? path.join(ROOT, '../asus-3d'));
const CACHE = process.env.IMPORT_CACHE; // optional: a folder that keeps the parts as read, for quick second runs
const RAD = Math.PI / 180;
await MeshoptSimplifier.ready; await MeshoptDecoder.ready; await MeshoptEncoder.ready;

// ---------------------------------------------------------------- the car
/** Wheel centres in metres (x left, y up, z forward), camber in degrees. Solved from scans and tape. */
export const HUBS = { fl: [0.748, 0.3005, 1.246], fr: [-0.748, 0.3005, 1.246], rl: [0.742, 0.303, -1.246], rr: [-0.742, 0.303, -1.246] };
const CAMBER = { f: 3.1, r: 2.2 };
const DIALS = {
  rpm: { origin: [0.3376, 0.9046, 0.4011], axis: [0.01, 0.36, -0.933] },
  speed: { origin: [0, 0.8499, 0.4007], axis: [0, 0.277, -0.961] },
};
const CORNER = { fl: 'LF', fr: 'RF', rl: 'LR', rr: 'RR' };

/** Triangle caps, both faces counted. With 16,000 for the tyres of tools/tyre.mjs the car stays under 700,000. */
export const GROUPS = {
  bonnet: { cap: 27000, parts: ['bonnet', 'scoop', 'vent_l', 'vent_r', 'washer_jet_l', 'washer_jet_r', 'badge_front'] },
  nose: { cap: 40000, parts: ['bumper_front', 'lip_front', 'grille_lower', 'grille_upper', 'intake_l', 'intake_r', 'tow_strap', 'plate_front'] },
  tail: { cap: 22000, parts: ['bumper_rear', 'bumper_trim', 'diffuser', 'exhaust', 'slot_rear', 'plate_rear', 'park_sensor_l', 'park_sensor_r'] },
  doors: { cap: 30000, parts: ['wing_l', 'wing_r', 'scuttle_l', 'scuttle_r', 'door_l', 'door_r', 'handle_l', 'handle_r', 'fuel_cap'] },
  sides: { cap: 48500, parts: ['quarter_l', 'quarter_r', 'sill_l', 'sill_r', 'sill_foot_l', 'sill_foot_r', 'arch_front_l', 'arch_front_r', 'arch_rear_l', 'arch_rear_r'] },
  glass: { cap: 38000, parts: ['windscreen', 'door_glass_l', 'door_glass_r', 'quarter_glass_l', 'quarter_glass_r', 'rear_window', 'sunroof_front', 'sunroof_rear', 'pillar_a_l', 'pillar_a_r', 'pillar_c_l', 'pillar_c_r'] },
  mirrors: { cap: 5000, parts: ['mirror_l', 'mirror_r'] },
  roof: { cap: 38000, parts: ['roof', 'roof_rail', 'antenna', 'rear_wing', 'boot_lid', 'badge_rear', 'badge_jcw'] },
  lamps: { cap: 86000, parts: ['lamp_front_l', 'lamp_front_r', 'lamp_rear_l', 'lamp_rear_r', 'fog_rear_l', 'fog_rear_r'] },
  liners: { cap: 15000, parts: ['liner_front_l', 'liner_front_r', 'liner_rear_l', 'liner_rear_r', 'gap_liner', 'belt_seal', 'cowl', 'wipers'] },
  rims: { cap: 54000, parts: ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] },
  brakes: { cap: 29500, parts: ['brake_fl', 'brake_fr', 'brake_rl', 'brake_rr'] },
  hubs: { cap: 30000, parts: ['nuts_fl', 'nuts_fr', 'nuts_rl', 'nuts_rr', 'cap_fl', 'cap_fr', 'cap_rl', 'cap_rr', 'hub_fl', 'hub_fr', 'hub_rl', 'hub_rr', 'strut_fl', 'strut_fr', 'strut_rl', 'strut_rr'] },
  dash: { cap: 62500, parts: ['dash', 'steering_wheel'] },
  cabin: { cap: 51000, parts: ['door_cards', 'console', 'shifter', 'pedals', 'mirror_inside', 'roof_console'] },
  seats: { cap: 77000, parts: ['seat_l', 'seat_r', 'harness_l', 'harness_r', 'cage'] },
  lining: { cap: 28000, parts: ['interior_trim', 'rear_floor'] },
};
const LIMIT = 0.003, FINE_LIMIT = 0.001;
/** Parts where a 3 mm limit tore holes: the sills, the side panes and what stands next to them. */
const FINE = /^(sill_[lr]|sill_foot_[lr]|quarter_glass_[lr]|door_glass_[lr]|windscreen|pillar_[ac]_[lr]|door_[lr]|door_cards|quarter_[lr]|wing_[lr]|bumper_(front|rear))$/;
export const SKIP = Object.fromEntries(['fl', 'fr', 'rl', 'rr'].map((c) => ['tyre_' + c, 'The raised letters and the pressed contact patch do not suit the game. tools/tyre.mjs builds a round tyre from the same profile.']));

/** Only these carry a colour picture in the source. Other texture coordinates there only place a grain that the first version does not use. */
const PICTURED = /^(scoop:carbon|vent_[lr]:carbon(_satin)?|harness_[lr]:webbing|tow_strap:webbing|seat_[lr]:suede|steering_wheel:suede|pedals:floor_mat|plate_front:decal|brake_[fr][lr]:disc)$/;
/** Matt backs, liners and deep places. Their shape has to stay, not the last degree of their shading. */
const DULL = /^(interior|gap_shade|liner_felt|cooler_dark|tank_cast|boot_lining|hose_black)$/;
/** Pieces that get their own, tighter limit in metres: lettering and thread, which lie a hair above what carries them, the outer lamp glass and its
 *  black frame, which mirror, and the brake disc, whose faces must stay flat. */
const TIGHT = [[/^harness_.:label_/, 0.0006], [/^dash:(dial_face|rev_face)$/, 0.00006], [/:(seat_logo|decal_|plug_)|^dash:dial_/, 0.0003], [/^harness_.:webbing_thread$/, 0.001], [/^harness_.:(webbing|chrome)$/, 0.001], [/^lamp_.*:paint_black$/, 0.00025], [/^lamp_.*:lens_/, 0.0004], [/^fog_.*:(lens_|lamp_fog_(frame|red)$)/, 0.0007], [/^intake_.:(paint_black|black_plastic|interior)$/, 0.0005], [/^lamp_.*:rubber$/, 0.0005], [/:lamp_tail_(rings|halo|ring|smoke|edge)|:lamp_head_(rim|barrel|bowl|line)/, 0.0003], [/:lamp_(head_(chrome|stud|plate)|tail_bar)/, 0.0005], [/:lamp_(tail_red|fog_red|fog_cup_.*)$/, 0.0008], [/^brake_..:disc$/, 0.0009], [/^boot_lid:paint$/, 0.0004]];
/** What nobody sees up close: the backs of outer panels, inside the body. A fixed coarse limit, so that they do not eat the triangles of the paint. */
const LOOSE = /^((wing|door|quarter|sill|scuttle)_[lr]|boot_lid|bumper_(front|rear)):(interior|boot_lining|gap_shade|inner_paint)$/, LOOSE_LIMIT = 0.0015;
/** Lens relief that is finer than a game model can hold: simplified as it is, it crumples like foil. It is ironed flat first, and a picture brings the pattern back. */
const RELIEF = /^lamp_(tail_(red|wine|bar)|fog_(red|cup_red|cup_clear)|head_inner)$/;
/** Loose little reflector tiles of four triangles each. The simplifier would take them away. */
const TILES = /^lamp_tail_(block|mirror|spark)$/;
/** Print on the two big dials lies 0.05 to 0.2 mm above its ground: too little for the depth picture of a game. Metres along its own normal. */
const RAISE = [[/^dash_speedo:dial_(white|grey|dim)$/, 0.0005], [/^dash_rev:dial_(white|red)$/, 0.0005], [/^dash_rev:(dial_dim|recess_black)$/, 0.0003], [/^dash_rev:dial_face$/, 0.0006]];
/** A lift where the source leaves too little room between print and ground. */
const LIFT = { 'harness:label_black': 0.0011, 'harness:label_yellow': 0.0007, 'harness:webbing_thread': 0.0006, 'seat:seat_logo': 0.0003 };
const tightLimit = (part, material) => TIGHT.find(([re]) => re.test(part + ':' + material))?.[1];
const raise = (piece) => RAISE.find(([re]) => re.test(piece.node + ':' + piece.material))?.[1];
/** Pieces of the lettering that nobody can read or see, by the size of the touching body in metres. */
const DROP = { 'harness:label_white': (s) => s < 0.004 || s > 0.15, 'harness:label_black': (s) => s < 0.0095 };
export const DROPPED = { harness_l: 'Small print under 10 mm on the belt labels, and the white ground hidden under the yellow Sabelt patches.', harness_r: 'As harness_l.' };
/** Cabin lining that has only an inner face. From outside, through the windows, one would look through it. It gets a coarse dark back. */
const BACKED = { interior_trim: { pieces: /^(headliner|smooth_black)$/ }, roof_console: { pieces: /^headliner$/ }, rear_floor: { pieces: /^(inner_paint|headliner)$/, above: 0.85 } }, BACK_LIMIT = 0.005;
const PANE = /^(windscreen|door_glass_[lr]|quarter_glass_[lr]|rear_window|sunroof_(front|rear))$/;

// ---------------------------------------------------------------- small tools
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
/** Turns a point about an axis through an origin, right handed, angle in radians. */
function turner(origin, axis, angle) {
  const k = unit(axis), c = Math.cos(angle), s = Math.sin(angle);
  const dir = (v) => { const x = cross(k, v), d = dot(k, v) * (1 - c); return [0, 1, 2].map((i) => v[i] * c + x[i] * s + k[i] * d); };
  return { dir, point: (p) => dir(p.map((v, i) => v - origin[i])).map((v, i) => v + origin[i]) };
}
/** Numbers equal rows of whole numbers. rows: how many, width: numbers per row, get(i, out) fills one row. */
function numbered(rows, width, get) {
  const size = 1 << Math.ceil(Math.log2(rows * 2 + 16)), table = new Int32Array(size).fill(-1), keys = new Int32Array(rows * width), id = new Uint32Array(rows), first = [], e = new Int32Array(width);
  for (let i = 0; i < rows; i++) {
    get(i, e); let h = 2166136261; for (let k = 0; k < width; k++) { h = Math.imul(h ^ e[k], 16777619); h ^= h >>> 13; } h = Math.imul(h ^ (h >>> 15), 2246822507);
    let at = (h ^ (h >>> 13)) & (size - 1);
    for (;;) {
      const t = table[at]; if (t < 0) { table[at] = first.length; keys.set(e, first.length * width); id[i] = first.length; first.push(i); break; }
      let same = true; for (let k = 0; k < width; k++) if (keys[t * width + k] !== e[k]) { same = false; break; }
      if (same) { id[i] = t; break; } at = (at + 1) & (size - 1);
    }
  }
  return { id, first };
}
const PLACE = 2e4, TURN = 200; // points closer than a 20th of a millimetre are one place. TURN: steps of a normal
const places = (P) => numbered(P.length / 3, 3, (i, e) => { for (let k = 0; k < 3; k++) e[k] = Math.round(P[i * 3 + k] * PLACE); });

// ---------------------------------------------------------------- 1 and 2. read, place, shade
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const listOf = (dir) => fs.readdirSync(path.join(SOURCE, dir)).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
/** All full parts of the finished car: name to file. */
export const sources = () => Object.fromEntries(['public/parts/body', 'public/parts/car'].flatMap((dir) => listOf(dir).map((name) => [name, path.join(SOURCE, dir, name + '.glb')])));

let config;
const settings = () => (config ??= JSON.parse(fs.readFileSync(path.join(SOURCE, 'parts/config/asus.json'), 'utf8')));
/** The placement moves of the finished car, by "part" or "part:material", in millimetres. They can fade in along the car or with height. */
function placed(part, material) {
  const p = settings().placement_mm?.[part + ':' + material] ?? settings().placement_mm?.[part]; if (!p) return null;
  const move = Array.isArray(p) ? p : p.move ?? [0, 0, 0], inward = p.inward ?? 0;
  const fade = (v, from, to) => { if (from === undefined) return 1; const t = Math.max(0, Math.min(1, (v * 1000 - from) / (to - from))); return t * t * (3 - 2 * t); };
  return (q) => { const s = (fade(q[2], p.still_z, p.full_z) * fade(q[1], p.still_y, p.full_y)) / 1000; return [q[0] + (move[0] - Math.sign(q[0]) * inward) * s, q[1] + move[1] * s, q[2] + move[2] * s]; };
}
/** Triangles that lie completely in one of the cut boxes of the finished car, on either side. */
function cutter(part) {
  const boxes = settings().cut_mm?.[part]; if (!boxes) return null;
  const within = (P, i, [lo, hi]) => { const v = [Math.abs(P[i * 3]), P[i * 3 + 1], P[i * 3 + 2]]; return v.every((x, k) => x * 1000 >= lo[k] && x * 1000 <= hi[k]); };
  return (P, a, b, c) => boxes.some((box) => within(P, a, box) && within(P, b, box) && within(P, c, box));
}
async function readGlb(file, move) {
  const doc = await io.read(file), out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const m = node.getWorldMatrix(), det = dot([m[0], m[1], m[2]], cross([m[4], m[5], m[6]], [m[8], m[9], m[10]]));
    for (const prim of mesh.listPrimitives()) {
      const p = prim.getAttribute('POSITION'), n = prim.getAttribute('NORMAL'), t = prim.getAttribute('TEXCOORD_0'), a = prim.getAttribute('_AO'), count = p.getCount(), material = prim.getMaterial().getName(), shift = move?.(material), e = [];
      const P = new Float32Array(count * 3), N = new Float32Array(count * 3), T = t && new Float32Array(count * 2), A = a && new Float32Array(count);
      for (let i = 0; i < count; i++) {
        p.getElement(i, e); let q = [0, 1, 2].map((r) => m[r] * e[0] + m[4 + r] * e[1] + m[8 + r] * e[2] + m[12 + r]); if (shift) q = shift(q); P.set(q, i * 3);
        n.getElement(i, e); N.set(unit([0, 1, 2].map((r) => m[r] * e[0] + m[4 + r] * e[1] + m[8 + r] * e[2])), i * 3);
        if (T) { t.getElement(i, e); T[i * 2] = e[0]; T[i * 2 + 1] = e[1]; }
        if (A) A[i] = a.getScalar(i);
      }
      const I = prim.getIndices() ? Uint32Array.from(prim.getIndices().getArray()) : Uint32Array.from({ length: count }, (_, i) => i);
      if (det < 0) for (let i = 0; i < I.length; i += 3) [I[i], I[i + 1]] = [I[i + 1], I[i]];
      // A few points in the source have no direction. They take that of their triangle.
      for (let t = 0; t < I.length; t += 3) for (const i of [I[t], I[t + 1], I[t + 2]]) if (Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) < 0.5) { const q = [0, 1, 2].map((k) => [...P.subarray(I[t + k] * 3, I[t + k] * 3 + 3)]), f = cross(q[1].map((v, k) => v - q[0][k]), q[2].map((v, k) => v - q[0][k])); if (Math.hypot(...f) > 0) N.set(unit(f), i * 3); }
      out.push({ node: node.getName(), material, double: prim.getMaterial().getDoubleSided(), P, N, T, A, I });
    }
  }
  return out;
}
/** Finds the shade on the packed copy at a place that also faces the same way. */
function shadeFinder(list) {
  const CELL = 0.01, cells = new Map(), key = (x, y, z) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512), tris = [];
  for (const { P, N, A, I } of list) for (let t = 0; t < I.length; t += 3) {
    const v = [I[t], I[t + 1], I[t + 2]], id = tris.length; tris.push({ P, N, A, v });
    const lo = [0, 1, 2].map((k) => Math.floor(Math.min(...v.map((i) => P[i * 3 + k])) / CELL)), hi = [0, 1, 2].map((k) => Math.floor(Math.max(...v.map((i) => P[i * 3 + k])) / CELL));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = key(x, y, z), c = cells.get(k); if (c) c.push(id); else cells.set(k, [id]); }
  }
  const w = [0, 0, 0];
  /** Weights of the nearest point of a triangle. Returns the squared distance. */
  const nearest = ({ P, v }, x, y, z) => {
    const a = v[0] * 3, b = v[1] * 3, c = v[2] * 3, ax = P[a], ay = P[a + 1], az = P[a + 2], ux = P[b] - ax, uy = P[b + 1] - ay, uz = P[b + 2] - az, wx = P[c] - ax, wy = P[c + 1] - ay, wz = P[c + 2] - az, px = x - ax, py = y - ay, pz = z - az;
    const d1 = ux * px + uy * py + uz * pz, d2 = wx * px + wy * py + wz * pz, uu = ux * ux + uy * uy + uz * uz, uw = ux * wx + uy * wy + uz * wz, ww = wx * wx + wy * wy + wz * wz, den = uu * ww - uw * uw;
    let s = den > 1e-20 ? (ww * d1 - uw * d2) / den : -1, t = den > 1e-20 ? (uu * d2 - uw * d1) / den : -1;
    if (s < 0 || t < 0 || s + t > 1) {
      let best = 1e9; const clamp = (v) => Math.max(0, Math.min(1, v)), tryIt = (s1, t1) => { const dx = px - ux * s1 - wx * t1, dy = py - uy * s1 - wy * t1, dz = pz - uz * s1 - wz * t1, d = dx * dx + dy * dy + dz * dz; if (d < best) { best = d; s = s1; t = t1; } };
      tryIt(clamp(d1 / (uu || 1)), 0); tryIt(0, clamp(d2 / (ww || 1))); const l = uu - 2 * uw + ww, k = clamp((d2 - d1 + uu - uw) / (l || 1)); tryIt(1 - k, k);
    }
    w[0] = 1 - s - t; w[1] = s; w[2] = t; const dx = px - ux * s - wx * t, dy = py - uy * s - wy * t, dz = pz - uz * s - wz * t; return dx * dx + dy * dy + dz * dz;
  };
  return (x, y, z, nx, ny, nz) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL); let best = 1e9, shade = 1, far = 1e9;
    for (let r = 0; r < 6; r++) {
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const id of cells.get(key(cx + i, cy + j, cz + k)) ?? []) {
          const T = tris[id], d = Math.sqrt(nearest(T, x, y, z)); if (d > best) continue;
          const [a, b, c] = T.v, N = T.N, f = nx * (N[a * 3] * w[0] + N[b * 3] * w[1] + N[c * 3] * w[2]) + ny * (N[a * 3 + 1] * w[0] + N[b * 3 + 1] * w[1] + N[c * 3 + 1] * w[2]) + nz * (N[a * 3 + 2] * w[0] + N[b * 3 + 2] * w[1] + N[c * 3 + 2] * w[2]);
          const score = d + 0.004 * (1 - f); if (score < best) { best = score; far = d; shade = T.A[a] * w[0] + T.A[b] * w[1] + T.A[c] * w[2]; }
        }
      }
      if (best < r * CELL) break;
    }
    return { shade: Math.max(0, Math.min(1, shade)), far };
  };
}

// ---------------------------------------------------------------- 3. split and turn
/** Triangles of a piece, sorted by touching body. */
function bodies({ P, I }) {
  const { id, first } = places(P), up = Int32Array.from(first, (_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let t = 0; t < I.length; t += 3) { const a = root(id[I[t]]); up[root(id[I[t + 1]])] = a; up[root(id[I[t + 2]])] = a; }
  const out = new Map(); for (let t = 0; t < I.length; t += 3) { const k = root(id[I[t]]); if (!out.has(k)) out.set(k, []); out.get(k).push(I[t], I[t + 1], I[t + 2]); }
  return [...out.values()];
}
/** A piece with only its own points. */
function own(g) {
  const to = new Int32Array(g.P.length / 3).fill(-1), rows = [], I = g.I.map((i) => (to[i] < 0 ? (to[i] = rows.push(i) - 1) : to[i])), take = (S, w) => { const o = new Float32Array(rows.length * w); rows.forEach((r, i) => { for (let k = 0; k < w; k++) o[i * w + k] = S[r * w + k]; }); return o; };
  return { ...g, P: take(g.P, 3), N: take(g.N, 3), A: take(g.A, 1), T: g.T && take(g.T, 2), I };
}
const LAMP_NODES = { 'scuttle:lamp_amber': 'amber', 'scuttle:lamp_clear': 'cover', 'boot_lid:lamp_clear': 'lamp_clear', 'roof_console:lamp_clear': 'roof_lamps_clear', 'interior_trim:lamp': 'lamp', 'dash_rev:lens_red': 'shift_light', 'dash_gauge_oil:glass': 'glass' };
/** The node a piece belongs to. Pieces that move, light up or can be seen through get their own. */
function split(part, g) {
  const own = (node, I = g.I) => ({ ...g, node, I: Uint32Array.from(I) }), base = part.replace(/_[lr]$/, '');
  if (/^(lamp_front|lamp_rear|fog_rear)$/.test(base)) return [own(part + '_' + g.material)];
  if (PANE.test(part) && /^glass/.test(g.material)) return [own(part + '_outer')];
  if (/^mirror_[lr]$/.test(part) && g.material === 'chrome') return [own(part + '_glass')];
  if (part === 'roof_console' && g.material === 'lamp_clear') return [own('roof_lamps_clear')];
  const lamp = LAMP_NODES[base + ':' + g.material] ?? LAMP_NODES[g.node + ':' + g.material]; if (lamp) return [own(g.node + '_' + lamp)];
  if (part === 'wipers') { // the driver's blade ends 20 mm right of the middle, the other wiper stays beyond 56 mm
    const side = { wiper_1: [], wiper_2: [] }; for (const b of bodies(g)) { let sum = 0; for (const i of b) sum += g.P[i * 3]; (sum / b.length > -0.04 ? side.wiper_1 : side.wiper_2).push(...b); }
    return Object.entries(side).filter(([, I]) => I.length).map(([node, I]) => own(node, I));
  }
  if (g.node === 'dash_speedo' && g.material === 'dial_red') return [own('needle_speed')];
  if (g.node === 'dash_gauge_oil' && g.material === 'dial_red') return [own('needle_oil')];
  if (g.node === 'dash_rev' && g.material === 'dial_orange') return [own('needle_rpm')];
  if (g.node === 'dash_rev' && g.material === 'smooth_black') { // hub and tail of the needle: the bodies round the middle of the dial
    const { origin, axis } = DIALS.rpm, k = unit(axis), near = [], rest = [];
    for (const b of bodies(g)) { const far = Math.max(...b.map((i) => { const d = [0, 1, 2].map((c) => g.P[i * 3 + c] - origin[c]); const h = dot(d, k); return Math.hypot(...d.map((v, c) => v - k[c] * h)); })); (far < 0.016 ? near : rest).push(...b); }
    return [own('dash_rev', rest), ...(near.length ? [own('needle_rpm', near)] : [])];
  }
  return [own(g.node)];
}
/** Wheel, brake and strut stand upright here. The game leans them again by its own camber. */
function upright(part) {
  const c = part.match(/_([fr][lr])$/)?.[1]; if (!c || !/^(wheel|tyre|brake|cap|nuts|hub|strut)_/.test(part)) return null;
  return turner(HUBS[c], [0, 0, 1], (c[1] === 'l' ? -1 : 1) * CAMBER[c[0]] * RAD);
}
const PARKED = {};
/** Turns a needle so that it points straight up on its dial. */
function needleUp(name, pieces) {
  const { origin, axis } = DIALS[name === 'needle_rpm' ? 'rpm' : 'speed'], k = unit(axis), g = pieces.find((p) => p.node === name && /^dial/.test(p.material)), up = unit([0, 1, 0].map((v, i) => v - k[i] * k[1])), right = cross(up, k);
  const flat = [...new Set(g.I)].map((i) => { const d = [0, 1, 2].map((c) => g.P[i * 3 + c] - origin[c]); return [dot(d, right), dot(d, up)]; });
  // The rev needle points away from the middle, the speed pointer points inwards from outside: its tip is the point nearest to the middle.
  const use = name === 'needle_rpm' ? flat : [flat.reduce((a, b) => (Math.hypot(...a) < Math.hypot(...b) ? a : b))], mid = use.reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
  const angle = Math.atan2(mid[0], mid[1]); PARKED[name] = +(angle / RAD).toFixed(2);
  const t = turner(origin, k, angle); // seen from the seat the axis points at the driver, so a right handed turn runs against the clock
  for (const p of pieces) if (p.node === name) for (let i = 0; i < p.P.length; i += 3) { p.P.set(t.point([...p.P.subarray(i, i + 3)]), i); p.N.set(t.dir([...p.N.subarray(i, i + 3)]), i); }
}
/** Reads one part, ready to be simplified: one list of points for the whole part, so neighbouring pieces keep their common edges. */
export async function readPart(name, file) {
  const kept = CACHE && path.join(CACHE, name + '.v8'); if (kept && fs.existsSync(kept)) { const g = v8.deserialize(fs.readFileSync(kept)); Object.assign(PARKED, g.parked); return g; }
  const raw = await readGlb(file, (material) => placed(name, material)), packed = await readGlb(path.join(SOURCE, 'public/packed', name + '.glb')), cut = cutter(name), finders = new Map();
  let far = 0; const from = raw.reduce((s, g) => s + g.I.length / 3, 0);
  for (const g of raw) {
    if (cut) { const I = []; for (let t = 0; t < g.I.length; t += 3) if (!cut(g.P, g.I[t], g.I[t + 1], g.I[t + 2])) I.push(g.I[t], g.I[t + 1], g.I[t + 2]); g.I = Uint32Array.from(I); }
    if (!finders.has(g.material)) { const list = packed.filter((p) => p.material === g.material && p.A); if (!list.length) throw new Error(name + ': no packed copy of ' + g.material); finders.set(g.material, shadeFinder(list)); }
    const find = finders.get(g.material), used = new Uint8Array(g.P.length / 3); for (const i of g.I) used[i] = 1;
    g.A = new Float32Array(used.length); for (let i = 0; i < used.length; i++) if (used[i]) { const s = find(g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2], g.N[i * 3], g.N[i * 3 + 1], g.N[i * 3 + 2]); g.A[i] = s.shade; far = Math.max(far, s.far); }
  }
  let list = raw.flatMap((g) => split(name, g)).filter((g) => g.I.length).map(own);
  if (name === 'dash') { needleUp('needle_rpm', list); needleUp('needle_speed', list); }
  const kind = name.replace(/_[lr]$/, '');
  for (const g of list) {
    const drop = DROP[kind + ':' + g.material], lift = LIFT[kind + ':' + g.material];
    if (drop) g.I = Uint32Array.from(bodies(g).filter((b) => { const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const i of b) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.P[i * 3 + k]); hi[k] = Math.max(hi[k], g.P[i * 3 + k]); } return !drop(Math.max(...hi.map((v, k) => v - lo[k]))); }).flat());
    if (lift) g.P = g.P.map((v, i) => v + g.N[i] * lift);
    if (name === 'dash' && raise(g)) g.P = raised(g, raise(g));
    if (RELIEF.test(g.material)) iron(g);
  }
  list = list.filter((g) => g.I.length).map(own);
  const turn = upright(name);
  if (turn) for (const g of list) for (let i = 0; i < g.P.length; i += 3) { g.P.set(turn.point([...g.P.subarray(i, i + 3)]), i); g.N.set(turn.dir([...g.N.subarray(i, i + 3)]), i); }
  // One list of points. Equal ones become one, and every place gets the very same numbers.
  const pieces = [], pieceOf = list.map((g) => { let k = pieces.findIndex((p) => p.node === g.node && p.material === g.material); if (k < 0) k = pieces.push({ node: g.node, material: g.material, double: g.double, uv: !!g.T && PICTURED.test(name + ':' + g.material) }) - 1; return k; });
  const total = list.reduce((s, g) => s + g.P.length / 3, 0), P = new Float32Array(total * 3), N = new Float32Array(total * 3), A = new Float32Array(total), T = new Float32Array(total * 2), W = new Uint16Array(total), I = new Uint32Array(list.reduce((s, g) => s + g.I.length, 0));
  let v = 0, o = 0; list.forEach((g, k) => { P.set(g.P, v * 3); N.set(g.N, v * 3); A.set(g.A, v); if (g.T && pieces[pieceOf[k]].uv) T.set(g.T, v * 2); W.fill(pieceOf[k], v, v + g.P.length / 3); for (const i of g.I) I[o++] = i + v; v += g.P.length / 3; });
  const spot = places(P); for (let i = 0; i < total; i++) { const f = spot.first[spot.id[i]]; if (f !== i) P.copyWithin(i * 3, f * 3, f * 3 + 3); }
  const same = numbered(total, 7, (i, e) => { e[0] = spot.id[i]; e[1] = Math.round(N[i * 3] * TURN); e[2] = Math.round(N[i * 3 + 1] * TURN); e[3] = Math.round(N[i * 3 + 2] * TURN); e[4] = W[i]; e[5] = Math.round(T[i * 2] * 4000); e[6] = Math.round(T[i * 2 + 1] * 4000); });
  const take = (S, w) => { const out = new S.constructor(same.first.length * w); same.first.forEach((r, i) => { for (let k = 0; k < w; k++) out[i * w + k] = S[r * w + k]; }); return out; };
  const mesh = { P: take(P, 3), N: take(N, 3), A: take(A, 1), T: take(T, 2), W: take(W, 1), I: I.map((i) => same.id[i]) }, before = mesh.I.length / 3, open = sew(mesh, SEWN(name, file), WIDE.test(name));
  let turned = 0; for (let t = 0; t < mesh.I.length; t += 3) if (facing(mesh.P, mesh.N, mesh.I[t], mesh.I[t + 1], mesh.I[t + 2]) < 0) turned++;
  const g = { name, pieces, from, turned, sewn: { before, after: mesh.I.length / 3, open }, far, parked: name === 'dash' ? { ...PARKED } : {}, ...mesh };
  if (kept) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(kept, v8.serialize(g)); }
  return g;
}
/** Print moves along the dial axis, towards the driver, whichever way its own normals look. */
function raised(g, by) { const k = unit(DIALS[g.node === 'dash_rev' ? 'rpm' : 'speed'].axis); return g.P.map((v, i) => v + k[i % 3] * by); }
/** Irons fine relief out of a surface: points slide to the middle of their neighbours many times, points of the rim only along the rim. Then the normals are taken anew and softened. */
function iron(g) {
  const { id, first } = places(g.P), n = first.length, near = Array.from({ length: n }, () => new Set()), edge = new Map(), at = first.map((i) => [g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2]]);
  for (let t = 0; t < g.I.length; t += 3) for (let k = 0; k < 3; k++) { const a = id[g.I[t + k]], b = id[g.I[t + ((k + 1) % 3)]]; if (a === b) continue; near[a].add(b); near[b].add(a); const e = Math.min(a, b) * n + Math.max(a, b); edge.set(e, (edge.get(e) ?? 0) + 1); }
  const rim = new Uint8Array(n), along = Array.from({ length: n }, () => []); for (const [e, c] of edge) if (c === 1) { const a = Math.floor(e / n), b = e % n; rim[a] = rim[b] = 1; along[a].push(b); along[b].push(a); }
  const soften = (list, rounds, near) => { for (let r = 0; r < rounds; r++) { const old = list.map((v) => [...v]); for (let i = 0; i < n; i++) { const by = near(i), s = [0, 0, 0]; if (!by.length) continue; for (const j of by) for (let k = 0; k < 3; k++) s[k] += old[j][k] / by.length; for (let k = 0; k < 3; k++) list[i][k] = old[i][k] * 0.4 + s[k] * 0.6; } } };
  const all = near.map((s) => [...s]); soften(at, 30, (i) => (rim[i] ? along[i] : all[i]));
  const turn = at.map(() => [0, 0, 0]); for (let t = 0; t < g.I.length; t += 3) { const v = [0, 1, 2].map((k) => id[g.I[t + k]]), f = cross(at[v[1]].map((x, k) => x - at[v[0]][k]), at[v[2]].map((x, k) => x - at[v[0]][k])); for (const i of v) for (let k = 0; k < 3; k++) turn[i][k] += f[k]; }
  for (const v of turn) { const u = unit(v); v.splice(0, 3, ...u); } soften(turn, 6, (i) => all[i]);
  for (let i = 0; i < id.length; i++) { g.P.set(at[id[i]], i * 3); if (Math.hypot(...turn[id[i]]) > 0.05) g.N.set(unit(turn[id[i]]), i * 3); }
}
/** The panel cutter leaves folded slivers and points that lie on the edge of a neighbour without being one of its corners. Both lock the
 *  simplifier, and the second kind opens into a slit once points move. Folded pairs go, and the neighbour gets the missing corner. */
const SEW = 0.00002, WIDE_SEW = 0.0001, WELD = 0.00008, WIDE = /^(bumper_(front|rear)|(wing|door|quarter|sill|scuttle|handle|pillar_[ac])_[lr]|bonnet|boot_lid|roof|fuel_cap)$/, SEWN = (part, file) => (/[\\/]body[\\/]/.test(file) && part !== 'windscreen') || /^(rear_floor|interior_trim)$/.test(part); // the rest is turned or swept, without such points
function sew(mesh, zip, wide = false) {
  const reach = wide ? WIDE_SEW : SEW; // the outer skin: a slit in white paint is seen from far away
  const spot = places(mesh.P), id = Array.from(spot.id), list = { P: Array.from(mesh.P), N: Array.from(mesh.N), A: Array.from(mesh.A), T: Array.from(mesh.T), W: Array.from(mesh.W) }, at = spot.first.map((i) => [mesh.P[i * 3], mesh.P[i * 3 + 1], mesh.P[i * 3 + 2]]), byPlace = spot.first.map(() => []); id.forEach((s, i) => byPlace[s].push(i));
  const count = at.length, edge = (a, b) => a * count + b; let I = Array.from(mesh.I), result = [];
  const tidy = () => {
    const n = I.length / 3, corners = numbered(n, 3, (t, e) => { const v = [id[I[t * 3]], id[I[t * 3 + 1]], id[I[t * 3 + 2]]].sort((p, q) => p - q); e[0] = v[0]; e[1] = v[1]; e[2] = v[2]; });
    const way = (t) => { const x = id[I[t * 3]], y = id[I[t * 3 + 1]], z = id[I[t * 3 + 2]]; return x === y || y === z || x === z ? 0 : (x < y) + (y < z) + (z < x) === 2 ? 1 : -1; }, net = new Int32Array(corners.first.length), out = [];
    for (let t = 0; t < n; t++) net[corners.id[t]] += way(t);
    for (let t = 0; t < n; t++) { const w = way(t), k = corners.id[t]; if (!w || Math.sign(net[k]) !== w) continue; net[k] = 0; out.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]); }
    I = out;
  };
  const borders = () => { const E = new Map(); for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = id[I[t + k]], b = id[I[t + ((k + 1) % 3)]]; const r = edge(b, a), n = E.get(r); if (n) n === 1 ? E.delete(r) : E.set(r, n - 1); else E.set(edge(a, b), (E.get(edge(a, b)) ?? 0) + 1); } return E; };
  /** Two edges that should be one can lie a few hundredths of a millimetre apart. Their points become one, or the slit opens when the simplifier moves them. */
  const weld = () => {
    const E = borders(), rim = new Set(), CELL = WELD, cells = new Map(), to = new Map(); for (const e of E.keys()) { rim.add(Math.floor(e / count)); rim.add(e % count); }
    for (const s of rim) {
      const c = at[s].map((v) => Math.floor(v / CELL)); let best = -1, close = WELD;
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const m of cells.get((c[0] + x) + ',' + (c[1] + y) + ',' + (c[2] + z)) ?? []) { const d = Math.hypot(...at[m].map((v, k) => v - at[s][k])); if (d < close) { close = d; best = m; } }
      if (best >= 0) to.set(s, best); else { const k = c.join(','); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(s); }
    }
    for (let i = 0; i < id.length; i++) if (to.has(id[i])) { byPlace[to.get(id[i])].push(i); id[i] = to.get(id[i]); }
  };
  tidy();
  if (zip && wide) { weld(); tidy(); }
  for (let round = 0; zip && round < 6; round++) {
    const E = borders(); result.push(E.size); const CELL = 0.002, cells = new Map(), key = (p) => Math.floor(p[0] / CELL) * 73856093 + Math.floor(p[1] / CELL) * 19349663 + Math.floor(p[2] / CELL) * 83492791, on = new Set(); for (const e of E.keys()) { on.add(Math.floor(e / count)); on.add(e % count); }
    for (const s of on) { const k = key(at[s]); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(s); }
    const out = []; let split = 0;
    for (let t = 0; t < I.length; t += 3) {
      let done = false;
      for (let k = 0; k < 3 && !done; k++) {
        const ia = I[t + k], ib = I[t + ((k + 1) % 3)], io = I[t + ((k + 2) % 3)], a = id[ia], b = id[ib]; if (!E.has(edge(a, b))) continue;
        const p = at[a], d = [0, 1, 2].map((c) => at[b][c] - p[c]), L2 = dot(d, d), L = Math.sqrt(L2), found = new Map(), steps = Math.ceil(L / CELL) + 1;
        for (let s = 0; s <= steps; s++) { const q = p.map((v, c) => v + (d[c] * s) / steps); for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const m of cells.get(key([q[0] + x * CELL, q[1] + y * CELL, q[2] + z * CELL])) ?? []) { if (m === a || m === b || found.has(m)) continue; const r = at[m].map((v, c) => v - p[c]), u = dot(r, d) / L2; if (u <= 0 || u >= 1) continue; if (Math.hypot(...r.map((v, c) => v - d[c] * u)) < reach) found.set(m, u); } }
        if (!found.size) continue; done = true; split++;
        const w = list.W[ia], mids = [...found].sort((x, y) => x[1] - y[1]).map(([m, u]) => {
          const n = unit([0, 1, 2].map((c) => list.N[ia * 3 + c] * (1 - u) + list.N[ib * 3 + c] * u)); let best = -1, close = 0.995; for (const i of byPlace[m]) { const f = list.W[i] === w ? list.N[i * 3] * n[0] + list.N[i * 3 + 1] * n[1] + list.N[i * 3 + 2] * n[2] : -1; if (f > close) { close = f; best = i; } }
          if (best < 0) { best = list.W.length; list.P.push(...at[m]); list.N.push(...n); list.A.push(list.A[ia] * (1 - u) + list.A[ib] * u); for (const c of [0, 1]) list.T.push(list.T[ia * 2 + c] * (1 - u) + list.T[ib * 2 + c] * u); list.W.push(w); id.push(m); byPlace[m].push(best); }
          return best;
        });
        const line = [ia, ...mids, ib]; for (let i = 1; i < line.length; i++) out.push(line[i - 1], line[i], io);
      }
      if (!done) out.push(I[t], I[t + 1], I[t + 2]);
    }
    I = out; tidy(); if (!split) break;
  }
  mesh.P = Float32Array.from(list.P); mesh.N = Float32Array.from(list.N); mesh.A = Float32Array.from(list.A); mesh.T = Float32Array.from(list.T); mesh.W = Uint16Array.from(list.W); mesh.I = Uint32Array.from(I);
  // Equal places must carry equal numbers, also where rounding put two close points into one.
  for (let i = 0; i < id.length; i++) mesh.P.set(at[id[i]], i * 3);
  return result;
}
/** Above zero when a triangle runs the way its normals say. */
function facing(P, N, a, b, c) {
  a *= 3; b *= 3; c *= 3; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  return (uy * vz - uz * vy) * (N[a] + N[b] + N[c]) + (uz * vx - ux * vz) * (N[a + 1] + N[b + 1] + N[c + 1]) + (ux * vy - uy * vx) * (N[a + 2] + N[b + 2] + N[c + 2]);
}

// ---------------------------------------------------------------- 4. simplify
/** The figures of the speedometer face the driver for certain and are only seen from there. The same materials elsewhere in the cabin look other ways. */
const twoSided = (piece) => piece.double && !(piece.node === 'dash_speedo' && /^dial_(white|grey|dim)$/.test(piece.material));
/** How often a triangle of this piece is written. */
const faces = (part, piece) => (twoSided(piece) || (PANE.test(part) && /_outer$/.test(piece.node)) ? 2 : 1);
/** On white paint a small error of direction shows as a streak, so there it counts more. */
const PAINT_TURN = 2;
function prepare(g) {
  const n = g.P.length / 3, uv = g.pieces.some((p) => p.uv), stride = uv ? 6 : 4, X = new Float32Array(n * stride), lock = new Uint8Array(n), spot = places(g.P), owner = new Int32Array(spot.first.length).fill(-1), shared = new Uint8Array(owner.length);
  for (let i = 0; i < n; i++) { const s = spot.id[i]; if (owner[s] < 0) owner[s] = g.W[i]; else if (owner[s] !== g.W[i]) shared[s] = 1; }
  for (let i = 0; i < n; i++) {
    const p = g.pieces[g.W[i]], q = DULL.test(p.material) || RELIEF.test(p.material) ? 0.25 : 1, o = i * stride; for (let k = 0; k < 3; k++) X[o + k] = g.N[i * 3 + k] * q * (p.material === 'paint' ? PAINT_TURN : 1); X[o + 3] = g.A[i] * q * (/^paint/.test(p.material) ? 3 : 1); // on bright paint a wrong shade shows as a stain if (uv) { X[o + 4] = g.T[i * 2]; X[o + 5] = g.T[i * 2 + 1]; }
    // Where two materials meet, a point may only slide along the common edge. Else the edge opens.
    if (shared[spot.id[i]]) lock[i] = 2;
  }
  return { ...g, X, stride, lock, weights: [0.2, 0.2, 0.2, 0.02, ...(uv ? [0.02, 0.02] : [])] };
}
function simplify(g, error) {
  const run = (I, limit) => (I.length ? MeshoptSimplifier.simplifyWithAttributes(I, g.P, 3, g.X, g.stride, g.weights, g.lock, 0, limit, ['ErrorAbsolute', 'Prune', 'Permissive'])[0] : I);
  const limits = g.pieces.map((p) => (TILES.test(p.material) ? 0 : LOOSE.test(g.name + ':' + p.material) ? -1 : tightLimit(g.name, p.material) ?? 1)); if (limits.every((v) => v === 1)) return run(g.I, error);
  const out = []; for (const limit of new Set(limits)) { const I = []; for (let t = 0; t < g.I.length; t += 3) if (limits[g.W[g.I[t]]] === limit) I.push(g.I[t], g.I[t + 1], g.I[t + 2]); for (const i of limit === 0 ? I : run(Uint32Array.from(I), limit < 0 ? LOOSE_LIMIT : Math.min(error, limit))) out.push(i); }
  return Uint32Array.from(out);
}
/** The dark back of a lining, or null. */
export function backOf(g) {
  const b = BACKED[g.name]; if (!b) return null; const I = [];
  for (let t = 0; t < g.I.length; t += 3) if (b.pieces.test(g.pieces[g.W[g.I[t]]].material) && [0, 1, 2].some((k) => g.P[g.I[t + k] * 3 + 1] > (b.above ?? 0))) I.push(g.I[t], g.I[t + 1], g.I[t + 2]);
  const [low] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(I), g.P, 3, g.N, 3, [0.004, 0.004, 0.004], null, 0, BACK_LIMIT, ['ErrorAbsolute', 'Prune', 'Permissive']);
  const map = new Map(), index = []; for (let t = 0; t < low.length; t += 3) { let [a, b2, c] = [low[t], low[t + 1], low[t + 2]]; if (facing(g.P, g.N, a, b2, c) < 0) [a, b2] = [b2, a]; for (const i of [a, c, b2]) { if (!map.has(i)) map.set(i, map.size); index.push(map.get(i)); } }
  const rows = [...map.keys()]; return { node: g.name + '_back', material: 'interior', P: Float32Array.from(rows.flatMap((r) => [0, 1, 2].map((k) => g.P[r * 3 + k]))), N: Float32Array.from(rows.flatMap((r) => [0, 1, 2].map((k) => -g.N[r * 3 + k]))), A: new Float32Array(rows.length).fill(0.35), T: null, I: Uint32Array.from(index) };
}
/** What the source does not have. A plain closed dark floor: half widths along the car, in metres. It lies on top of the gap filler and leaves the wheels free. */
export function added() {
  // Behind the rear edge of each door one could look past the door card, through the shut gap, at the road.
  const slip = (s) => { const [z0, z1] = [-0.52, -0.4], a = [s * 0.735, 0.835], b = [s * 0.7, 0.927], t = s * 0.004, ring = [a, b, [b[0] + t, b[1]], [a[0] + t, a[1]]], P = [], N = [], I = [], mid = [(a[0] + b[0] + t) / 2, 0.881, -0.46];
    const quad = (q) => { let n = unit(cross(q[1].map((v, k) => v - q[0][k]), q[2].map((v, k) => v - q[0][k]))); if (dot(n, q[0].map((v, k) => (v + q[2][k]) / 2 - mid[k])) < 0) { q = q.toReversed(); n = n.map((v) => -v); } const o = P.length / 3; for (const p of q) { P.push(...p); N.push(...n); } I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
    for (let i = 0; i < 4; i++) { const p = ring[i], q = ring[(i + 1) % 4]; quad([[...p, z0], [...q, z0], [...q, z1], [...p, z1]]); } quad(ring.map((p) => [...p, z0])); quad(ring.map((p) => [...p, z1]));
    return { node: 'door_gap_' + (s > 0 ? 'l' : 'r'), material: 'interior', P: Float32Array.from(P), N: Float32Array.from(N), A: new Float32Array(P.length / 3).fill(0.35), T: null, I: Uint32Array.from(I) }; };
  return [floor(), slip(1), slip(-1)];
}
function floor() {
  const LOW = 0.15, HIGH = 0.165, half = [[-1.52, 0.5], [-0.9, 0.5], [-0.9, 0.735], [0.86, 0.735], [0.86, 0.46], [1.6, 0.46], [1.6, 0.71], [1.66, 0.7], [1.73, 0.6], [1.79, 0.5], [1.83, 0.4], [1.855, 0.25], [1.87, 0.1]], P = [], N = [], I = [];
  const quad = (a, b, c, d) => { const n = unit(cross(b.map((v, k) => v - a[k]), c.map((v, k) => v - a[k]))), o = P.length / 3; P.push(...a, ...b, ...c, ...d); N.push(...n, ...n, ...n, ...n); I.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  for (let i = 1; i < half.length; i++) {
    const [z0, w0] = half[i - 1], [z1, w1] = half[i];
    if (z1 > z0) { quad([-w0, HIGH, z0], [-w1, HIGH, z1], [w1, HIGH, z1], [w0, HIGH, z0]); quad([w0, LOW, z0], [w1, LOW, z1], [-w1, LOW, z1], [-w0, LOW, z0]); }
    quad([w0, LOW, z0], [w0, HIGH, z0], [w1, HIGH, z1], [w1, LOW, z1]); quad([-w1, LOW, z1], [-w1, HIGH, z1], [-w0, HIGH, z0], [-w0, LOW, z0]);
  }
  const [zb, wb] = half[0], [zf, wf] = half.at(-1); quad([-wb, LOW, zb], [-wb, HIGH, zb], [wb, HIGH, zb], [wb, LOW, zb]); quad([wf, LOW, zf], [wf, HIGH, zf], [-wf, HIGH, zf], [-wf, LOW, zf]);
  return { node: 'floor', material: 'interior', P: Float32Array.from(P), N: Float32Array.from(N), A: new Float32Array(P.length / 3).fill(0.4), T: null, I: Uint32Array.from(I) };
}
const count = (g, I) => { let n = 0; for (let t = 0; t < I.length; t += 3) n += faces(g.name, g.pieces[g.W[I[t]]]); return n; };

/** One error for the whole group: the smallest that fits the cap, but never above the limit of a part. */
function fit(group, cap, spare = 0) {
  const list = group.map(prepare), run = (error) => { const I = list.map((g) => simplify(g, Math.min(error, FINE.test(g.name) ? FINE_LIMIT : LIMIT))); return { error, I, n: I.reduce((s, x, k) => s + count(list[k], x), 0) }; };
  let lo = Math.log(2e-5), hi = Math.log(LIMIT), best = run(LIMIT); const least = best.n; if (best.n > cap - spare) return { ...best, least, over: true };
  for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2, r = run(Math.exp(mid)); if (r.n > cap - spare) lo = mid; else { hi = mid; best = r; } }
  return { ...best, least };
}

// ---------------------------------------------------------------- 5. finish and write
/** The pieces of a part as they are written: turned faces put right, empty triangles gone, double sided material twice, panes with an inner face. */
export function finish(g, I) {
  const out = [], by = g.pieces.map(() => []);
  for (let t = 0; t < I.length; t += 3) {
    let [a, b, c] = [I[t], I[t + 1], I[t + 2]]; const e = [0, 1, 2].map((k) => g.P[b * 3 + k] - g.P[a * 3 + k]), f = [0, 1, 2].map((k) => g.P[c * 3 + k] - g.P[a * 3 + k]); if (Math.hypot(...cross(e, f)) < 2e-11) continue;
    if (g.W[a] !== g.W[b] || g.W[a] !== g.W[c]) throw new Error(g.name + ': a triangle got two materials'); if (facing(g.P, g.N, a, b, c) < 0) [a, b] = [b, a]; by[g.W[a]].push(a, b, c);
  }
  g.pieces.forEach((p, k) => {
    if (!by[k].length) return; const map = new Map(), index = by[k].map((i) => map.get(i) ?? (map.set(i, map.size), map.get(i))), rows = [...map.keys()], n = rows.length, take = (S, w) => { const o = new Float32Array(n * w); rows.forEach((r, i) => { for (let j = 0; j < w; j++) o[i * w + j] = S[r * w + j]; }); return o; };
    const one = { node: p.node, material: p.material, P: take(g.P, 3), N: take(g.N, 3), A: take(g.A, 1), T: p.uv ? take(g.T, 2) : null, I: Uint32Array.from(index) };
    for (let t = 0; t < one.I.length; t += 3) for (const i of [one.I[t], one.I[t + 1], one.I[t + 2]]) { // no direction in the source: take that of the triangle
      if (Math.abs(Math.hypot(one.N[i * 3], one.N[i * 3 + 1], one.N[i * 3 + 2]) - 1) < 1e-3) continue; const q = [0, 1, 2].map((k) => [...one.P.subarray(one.I[t + k] * 3, one.I[t + k] * 3 + 3)]); one.N.set(unit(cross(q[1].map((v, k) => v - q[0][k]), q[2].map((v, k) => v - q[0][k]))), i * 3);
    }
    const back = (inset) => ({ ...one, P: one.P.map((v, i) => v - one.N[i] * inset), N: one.N.map((v) => -v), I: one.I.map((_, i) => one.I[i - (i % 3) + [0, 2, 1][i % 3]]) });
    if (PANE.test(g.name) && /_outer$/.test(p.node)) { // the rolled edge of a pane is tighter than the glass is thick: its folded triangles have no inner side
      const b = back(PANE_THICKNESS), I2 = []; for (let t = 0; t < b.I.length; t += 3) if (facing(b.P, b.N, b.I[t], b.I[t + 1], b.I[t + 2]) > 0) I2.push(b.I[t], b.I[t + 1], b.I[t + 2]); out.push(one, own({ ...b, node: p.node.replace(/_outer$/, '_inner'), I: Uint32Array.from(I2) }));
    }
    else if (twoSided(p)) { const b = back(0), join = (x, y) => { const o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; }; out.push({ ...one, P: join(one.P, b.P), N: join(one.N, b.N), A: join(one.A, b.A), T: one.T && join(one.T, b.T), I: Uint32Array.from([...one.I, ...b.I.map((i) => i + n)]) }); }
    else out.push(one);
  });
  return out;
}
const PANE_THICKNESS = 0.0012;


/** Where a piece goes in the tree of the game model, and what it does there. */
export function target(part, node, material) {
  const c = part.match(/_([fr][lr])$/)?.[1], C = CORNER[c], S = part.endsWith('_l') ? 'L' : 'R', at = (parent, role) => ({ parent, ...(role && { role }) });
  if (/^(wheel|nuts|cap|hub)_/.test(part)) return at('RIM_' + C);
  if (/^brake_/.test(part)) return /_(disc|grooves|disc_ring|bell|bell_marks|bobbins|bobbin_screws|rust|hat|face)$/.test(node) ? at('DISC_' + C) : at('SUSP_' + C);
  if (/^strut_/.test(part)) return at('SUSP_' + C);
  if (/^wiper_/.test(node)) return at(node.toUpperCase());
  if (/^mirror_[lr]_glass$/.test(node)) return at('MIRROR_' + S); if (node === 'mirror_inside_glass') return at('MIRROR_C');
  if (PANE.test(part) && /_outer$/.test(node)) return at('GLASS_OUT'); if (PANE.test(part) && /_inner$/.test(node)) return at('GLASS_IN');
  if (/^lamp_front_/.test(part)) return at('LAMPS', material === 'lens_eye' || material === 'lamp_head_bowl' ? 'LOW_BEAM_' + S : /amber/.test(material) ? 'INDICATOR_' + S + 'F' : /^lens_/.test(material) ? 'cover' : undefined);
  if (/^lamp_rear_/.test(part)) return at('LAMPS', material === 'lamp_tail_red' ? 'BRAKE_' + S + ' (provisional)' : /^lens_/.test(material) ? 'cover' : undefined);
  if (/^fog_rear_/.test(part)) return at('LAMPS', material === 'lamp_fog_cup_clear' ? 'REVERSE_R' : material === 'lamp_fog_cup_red' ? 'FOG_REAR_L' : /^lens_/.test(material) ? 'cover' : undefined);
  if (/^scuttle_._amber$/.test(node)) return at('LAMPS', 'INDICATOR_' + S + 'S'); if (/^scuttle_._cover$/.test(node)) return at('LAMPS', 'cover');
  if (part === 'steering_wheel') return at('STEER_HR'); if (/^shifter_(knob|rod)$/.test(node)) return at('SHIFT_HR');
  if (node === 'needle_rpm') return at('ARROW_RPM'); if (node === 'needle_speed') return at('ARROW_SPEED'); if (node === 'needle_oil') return at('CABIN', 'oil needle, stands still in the first version');
  if (/^harness_/.test(part)) return at('CINTURE_ON');
  if (/^(dash|console|shifter|pedals|door_cards|interior_trim|roof_console|rear_floor|cage|seat_[lr]|mirror_inside)$/.test(part)) return at('CABIN', node === 'dash_rev_shift_light' ? 'shift light' : undefined);
  if (/^(bonnet|scoop|vent_[lr]|washer_jet_[lr]|badge_front)$/.test(part)) return at('MOTORHOOD'); if (part === 'rear_wing') return at('REAR_WING');
  if (/^(wing_[lr]|door_[lr]|quarter_[lr]|sill_[lr]|bumper_front|bumper_rear|boot_lid|roof|fuel_cap|pillar_[ac]_[lr]|scuttle_[lr]|handle_[lr]|mirror_[lr]|badge_.*|plate_.*|park_sensor_[lr]|windscreen|door_glass_[lr]|quarter_glass_[lr]|rear_window)$/.test(part)) return at('SHELL');
  return /^(arch_|sill_foot|lip_front|bumper_trim|grille|intake|tow_strap|slot_rear|roof_rail|antenna|belt_seal|cowl|gap_liner|liner_|diffuser|exhaust|floor)/.test(part) ? at('TRIM') : null;
}
async function writeGlb(name, list) {
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene(name), nodes = new Map(), materials = new Map(), add = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const g of list) {
    if (!nodes.has(g.node)) { const mesh = doc.createMesh(g.node); nodes.set(g.node, mesh); scene.addChild(doc.createNode(g.node).setMesh(mesh)); } if (!materials.has(g.material)) materials.set(g.material, doc.createMaterial(g.material));
    const prim = doc.createPrimitive().setMaterial(materials.get(g.material)).setAttribute('POSITION', add('VEC3', g.P)).setAttribute('NORMAL', add('VEC3', g.N)).setAttribute('_AO', add('SCALAR', g.A)).setIndices(add('SCALAR', g.P.length / 3 < 65535 ? Uint16Array.from(g.I) : g.I)); if (g.T) prim.setAttribute('TEXCOORD_0', add('VEC2', g.T)); nodes.get(g.node).addPrimitive(prim);
  }
  await io.write(path.join(ROOT, 'mesh', name + '.glb'), doc);
}
/** What must hold for every written piece. Returns the numbers for the report and throws on a fault. */
function check(name, list) {
  let wrong = 0, triangles = 0; for (const { node, material, P, N, A, T, I } of list) {
    const what = name + ' ' + node + ' ' + material, n = P.length / 3; if (!/^[\x20-\x7e]+$/.test(what)) throw new Error('name: ' + what); if (n >= 65535) throw new Error(what + ': too many points'); if (!I.length || I.reduce((a, b) => Math.max(a, b), 0) >= n) throw new Error(what + ': index');
    for (const S of [P, N, A, ...(T ? [T] : [])]) if (!S.every(Number.isFinite)) throw new Error(what + ': broken number'); for (let i = 0; i < n; i++) if (Math.abs(Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) - 1) > 1e-3) throw new Error(what + ': normal'); if (!A.every((v) => v >= 0 && v <= 1)) throw new Error(what + ': shade');
    for (let t = 0; t < I.length; t += 3) if (facing(P, N, I[t], I[t + 1], I[t + 2]) <= 0) wrong++; triangles += I.length / 3;
  }
  return { wrong, triangles };
}
/** Distance in mm from points of the source to the light mesh. */
function distance(g, I) {
  const find = shadeFinder([{ P: g.P, N: g.N, A: g.A, I }]), used = [...new Set(g.I)], step = Math.max(1, Math.floor(used.length / 2500)), out = []; for (let k = 0; k < used.length; k += step) { const i = used[k]; out.push(Math.min(99, find(g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2], g.N[i * 3], g.N[i * 3 + 1], g.N[i * 3 + 2]).far * 1000)); }
  out.sort((a, b) => a - b); const at = (q) => +out[Math.floor(q * (out.length - 1))].toFixed(2); return { mm95: at(0.95), mm99: at(0.99) };
}
const round = (v, d = 4) => (Array.isArray(v) ? v.map((x) => round(x, d)) : +v.toFixed(d));
/** Middle, mean direction and size of the pieces that match. */
function measure(list, test) {
  let area = 0; const c = [0, 0, 0], n = [0, 0, 0], lo = [9, 9, 9], hi = [-9, -9, -9];
  for (const g of list.filter(test)) for (let t = 0; t < g.I.length; t += 3) { const p = [0, 1, 2].map((k) => [...g.P.subarray(g.I[t + k] * 3, g.I[t + k] * 3 + 3)]), x = cross(p[1].map((v, k) => v - p[0][k]), p[2].map((v, k) => v - p[0][k])), a = Math.hypot(...x) / 2; area += a; for (let k = 0; k < 3; k++) { c[k] += (a * (p[0][k] + p[1][k] + p[2][k])) / 3; n[k] += x[k] / 2; for (const q of p) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } } }
  return { centre: round(c.map((v) => v / area)), direction: round(unit(n)), low: round(lo), high: round(hi) };
}
async function main() {
  if (!fs.existsSync(path.join(SOURCE, 'public/parts/body'))) throw new Error('The full parts are not here. Set ASUS_3D_DIR to the folder of the viewer project. Without them, build from the files in mesh/.');
  const files = sources(), grouped = Object.values(GROUPS).flatMap((g) => g.parts), all = []; for (const name of Object.keys(files)) if (!grouped.includes(name) && !SKIP[name]) throw new Error('part without a place: ' + name); for (const name of [...grouped, ...Object.keys(SKIP)]) if (!files[name]) throw new Error('part is missing: ' + name);
  const map = { about: 'Written by tools/import-parts.mjs. parent is the node of the game model that carries a piece.', parts: {}, added: {}, skip: SKIP, dropped: DROPPED, pictured: 'Only pieces with uv: true have texture coordinates.' };
  // Only this tool's own files go. Others may keep files in mesh/ too.
  fs.mkdirSync(path.join(ROOT, 'mesh'), { recursive: true }); for (const name of [...grouped, 'floor']) fs.rmSync(path.join(ROOT, 'mesh', name + '.glb'), { force: true });
  const enter = (where, name, list, more) => { const nodes = {}; for (const g of list) { const to = target(name, g.node, g.material); if (!to) throw new Error('piece without a place: ' + name + ' ' + g.node); const n = (nodes[g.node] ??= { ...to, materials: {} }); if (to.role) n.role ??= to.role; n.materials[g.material] = { triangles: g.I.length / 3, ...(g.T && { uv: true }) }; } where[name] = { ...more, nodes }; all.push(...list.map((g) => ({ ...g, part: name }))); };
  let total = 0, wrong = 0; const say = (...a) => console.log(...a);
  for (const [group, { cap, parts }] of Object.entries(GROUPS)) {
    const list = []; for (const name of parts) list.push(await readPart(name, files[name])); const backs = list.map(backOf), extra = group === 'liners' ? added() : [], spare = [...backs, ...extra].reduce((s, b) => s + (b ? b.I.length / 3 : 0), 0), best = fit(list, cap, spare); let sum = 0, worst = ['', 0];
    for (const [k, g] of list.entries()) { const out = finish(g, best.I[k]); if (backs[k]) out.push(backs[k]); const c = check(g.name, out), d = distance(g, best.I[k]); if (d.mm99 > worst[1]) worst = [g.name, d.mm99]; await writeGlb(g.name, out); enter(map.parts, g.name, out, { group, triangles: c.triangles, from: g.from, ...d }); sum += c.triangles; wrong += c.wrong; }
    if (extra.length) { const c = check('floor', extra); await writeGlb('floor', extra); enter(map.added, 'floor', extra, { group, triangles: c.triangles, why: 'The source has no closed floor and an open gap behind each door.' }); sum += c.triangles; wrong += c.wrong; }
    total += sum; say(group.padEnd(8), String(sum).padStart(6), 'of', cap, 'triangles, limit', (best.error * 1000).toFixed(2), 'mm, worst part', ...worst, sum > cap ? 'OVER THE CAP' : ''); if (sum > cap) process.exitCode = 1;
  }
  const piece = (node, material) => (g) => g.node === node && (!material || g.material === material), wheels = Object.fromEntries(Object.entries(HUBS).map(([c, hub]) => {
    // The faces of the disc tell the axle: their outer side must look straight out.
    const s = c[1] === 'l' ? 1 : -1, disc = all.find(piece('brake_' + c + '_disc')), n = [0, 0, 0]; for (let i = 0; i < disc.N.length; i += 3) if (s * disc.N[i] > 0.97) for (let k = 0; k < 3; k++) n[k] += disc.N[i + k]; const axle = unit(n), lean = Math.hypot(axle[1], axle[2]) / RAD; if (lean > 0.05) throw new Error('wheel ' + c + ' still leans ' + lean.toFixed(3) + ' degrees');
    const r = (test) => Math.max(...all.filter(test).map((g) => { let m = 0; for (let i = 0; i < g.P.length; i += 3) m = Math.max(m, Math.hypot(g.P[i + 1] - hub[1], g.P[i + 2] - hub[2])); return m; }));
    return [CORNER[c], { file: c, hub, camberRemoved: -CAMBER[c[0]], axleLeanLeft: round(lean, 4), rimRadius: round(r((g) => g.part === 'wheel_' + c)), discRadius: round(r(piece('brake_' + c + '_disc'))) }];
  }));
  const geometry = {
    about: 'Written by tools/import-parts.mjs. Metres, x to the left of the car, y up, z forward, origin on the ground midway between the axles. Wheels stand upright: the game adds the camber.',
    wheelbase: 2.492, track: { front: 1.496, rear: 1.484 }, wheels, tyre: { radius: 0.31, width: 0.215, note: 'half the scanned diameter of 620 mm' },
    steeringWheel: { origin: [0.346, 0.865, 0.235], axis: [0, 0.45, -0.893], note: 'the axis points at the driver' },
    dials: { rpm: { origin: DIALS.rpm.origin, axis: DIALS.rpm.axis, node: 'needle_rpm', rest: 'points straight up, which reads 4000', degreesPer1000rpm: 26, angleInSource: PARKED.needle_rpm }, speed: { origin: DIALS.speed.origin, axis: DIALS.speed.axis, node: 'needle_speed', rest: 'points straight up, which reads 140 km/h', degreesPerKmh: 0.921, angleInSource: PARKED.needle_speed } },
    shifter: { foot: [0.008, 0.44, 0.25], towards: [0.031, 0.736, 0.203] },
    wipers: { WIPER_1: { node: 'wiper_1', side: 'driver', pivot: [0.598, 0.862, 0.872] }, WIPER_2: { node: 'wiper_2', side: 'passenger', pivot: [-0.072, 0.878, 0.988] } },
    mirrors: { MIRROR_L: measure(all, piece('mirror_l_glass')), MIRROR_R: measure(all, piece('mirror_r_glass')), MIRROR_C: { ...measure(all, piece('mirror_inside_glass')), note: 'written double sided, so the direction is taken from the first half' } },
    lamps: { headlight: measure(all, piece('lamp_front_l_lens_eye')), indicatorFront: measure(all, (g) => g.part === 'lamp_front_l' && /amber/.test(g.material)), tail: measure(all, (g) => g.part === 'lamp_rear_l'), reverse: measure(all, (g) => g.part === 'fog_rear_r' && /cup/.test(g.material)), fogRear: measure(all, (g) => g.part === 'fog_rear_l' && /cup/.test(g.material)), note: 'left side, except reverse, which is on the right' },
    driverEyes: { guess: [0.33, 1.13, -0.2], note: 'estimate, not measured' }, paneThickness: PANE_THICKNESS, floor: { low: 0.15, high: 0.165 }, body: (({ low, high }) => ({ low, high }))(measure(all, () => true)),
  };
  const inside = all.find(piece('mirror_inside_glass')), half = { ...inside, I: inside.I.subarray(0, inside.I.length / 2) }; geometry.mirrors.MIRROR_C.direction = measure([half], () => true).direction;
  fs.writeFileSync(path.join(ROOT, 'geometry.json'), JSON.stringify(geometry, null, 2) + '\n'); fs.writeFileSync(path.join(ROOT, 'parts-map.json'), JSON.stringify(map, null, 1) + '\n');
  const share = 100 * (1 - wrong / total); say('total', total, 'triangles in', Object.keys(map.parts).length, 'parts and the floor,', Object.keys(SKIP).length, 'skipped.', share.toFixed(3) + ' % run the way their normals say'); if (share < 99.9) process.exitCode = 1;
}
export { bodies, readGlb, prepare, simplify, count, fit, facing, places, PANE, FINE, PARKED, ROOT, SOURCE, CORNER, DIALS, CAMBER };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
