#!/usr/bin/env node
// Colours, livery sheets and stickers of the car, all as DDS, and the rule that lays them on the mesh.
//
//   node tools/textures.mjs          Anyone can run this. Writes the palettes and constants, then checks every finished picture.
//   node tools/textures.mjs --bake   NEEDS PRIVATE FILES. Draws the livery, stickers, plate and carbon again from the artwork
//                                    of the private project (folder asus-3d beside this one, or the ASUS_3D variable).
//                                    The results are kept in textures/, so nobody else has to run it.
//                                    Run it again when mesh/ changes: the shade of the body panels is painted into the sheets.
//
// tools/build-car.mjs imports dress(), stickers() and TEXTURES. See tools/README-textures.md.
//
// The shade trick: a KN5 has no colours per point, but every point of ours knows how much open sky it sees (_AO, 0 to 1).
// A palette has one row per material that runs from the shaded colour (left) to the full colour (right). A point gets
// u = its shade, v = its row, so shade shows without unwrapping anything.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), TEX = path.join(ROOT, 'textures'), MESH = path.join(ROOT, 'mesh');
export const SKIN = '00_asus_livery';

// ---------------------------------------------------------------- colours
// sRGB, from the material table of asus-3d. Metals are already darker here: the game has no metal, it adds the mirror image on top.
const COLOURS = {
  paint: 'e4e1d5', paint_black: '08090a', gloss_black: '08090a', carbon: '161617', rim: '494847', rim_inner: '2a2521',
  black_plastic: '1e1e21', interior: '161617', rubber: '161617', liner_felt: '161618', gap_shade: '26221d', grille_flank: '2a2b2c', grille_edge: '464749', cooler_dark: '262524', tank_cast: 'd2d2d0',
  webbing_worn: 'dc4d5e', grime: '120e0b', exhaust_soot: '36302b', boot_lining: '454545', hose_black: '201f1f',
  steel: '818386', alloy: '797771', zinc: '6f7276', chrome: 'adafaf', cast: '4d4945', stud: '5d5853', exhaust_tip: '5f5b57', brass: '987537', bobbin: 'a19a8d', copper: '875035', hat: '2e2c2a', rust: '32211a', disc: 'a8a9a9',
  satin: '3b3d40', satin_silver: '8b8d90', satin_grey: '646568', decal_silver: 'b3afa8', collar_purple: '502465', anodised_red: '730818',
  caliper: 'b5101a', spring_yellow: 'd6a912', pad_blue: '1f52a8', plate_black: '101113', plate_white: 'eceded', plate_blue: '164f9e', plate_yellow: 'e6c51c', triangle_red: '8e1d2f', cap_beige: 'a89374',
  lamp_amber: 'c4650f', lamp_head_disc: '030304', lamp_head_flute: '3c3f42', lamp_head_black: '040405', lamp_head_inner: '585e66', lamp_head_barrel: 'aaabac', lamp_head_chrome: 'b3b4b5', lamp_head_stud: '3e444b',
  lamp_head_line: 'a5a8a9', lamp_head_bowl: '666d75', lamp_head_plate: '9c9fa0', lamp_head_satin: '464a4e', lamp_head_rim: '3d4043', lamp_head_cup: 'b1b2b4', lamp_head_amber_pale: 'b49b7d', lamp_head_amber: 'bc723b', lamp_head_amber_deep: 'b9571b',
  lamp_tail_black: '040405', lamp_tail_edge: '383b3e', lamp_tail_red: '540917', lamp_tail_spark: '5d0713', lamp_tail_block: '780c16', lamp_tail_mirror: 'a51621', lamp_tail_dark: '28060b', lamp_tail_wine: '3d0814', lamp_tail_bar: 'a01424',
  lamp_tail_deep: '420509', lamp_tail_smoke: '2c2f34', lamp_tail_ring: '33363a', lamp_tail_halo: '464749', lamp_tail_rings_c: '515254', lamp_tail_rings_b: '6a6b6c', lamp_tail_rings: '7e8083',
  lamp_fog_frame: '2b2b2f', lamp_fog_red: '7f0918', lamp_fog_cup_red: '850916', lamp_fog_cup_clear: 'a3a4a5',
  inner_paint: 'bdbcb6', inner_paint_sealer: 'c2c0b6', recess_black: '121214', dash_grain: '222324', smooth_black: '1e1f21', soft_grain: '232426', stipple: '272729', leather: '1e1d1e', shell: '121214', bracket: '121212', powder_black: '19191b',
  headliner: '4d4d4e', pillar_cloth: '4d4d4e', carpet: '373636', felt_grey: '8b8880', leatherette: '151516', suede: '1d1d1e', suede_yellow: 'bc9b38', webbing: 'a50d1e', webbing_red: 'aa1929', webbing_thread: '8f0a16', stitch: '6f3530', floor_mat: '292828', floor_mat_edge: '262628',
  dial_face: '1d1e1f', dial_grey: '7c7d7e', dial_white: 'dddfe1', dial_dim: '3c3d40', dial_red: 'bc1d1d', dial_orange: 'ed6f19', dial_teal: '619599', dial_teal_dim: '305257', gauge_face: '0d181b', rev_face: '303133', lcd: '7c8981', display_red: '450710', lens_red: '5a060c',
  decal_white: 'e1e2e3', decal_yellow: 'e5bc27', decal_red: 'c41d27', decal_black: '191919', label_yellow: 'f2dd10', label_black: '0a0a0a', label_white: 'e9e9e6', seat_logo: 'c9ccd0', lamp: 'd8d9d6', plug_amber: 'b5631c', plug_red: '6a1420', pump_green: '3d7440',
};
/** part:material where one part has its own colour. */
const OWN = {
  'windscreen:black_plastic': '050506', 'windscreen:interior': '242321', 'scoop:interior': '060606', 'cowl:interior': '060606', 'vent_l:interior': '020202', 'vent_r:interior': '020202', 'cowl:black_plastic': '1d1d20', 'wipers:black_plastic': '17171a',
  'washer_jet_l:black_plastic': '111113', 'washer_jet_r:black_plastic': '111113', 'tow_strap:webbing': 'c62f36', 'seat_l:suede': '3b3a39', 'seat_r:suede': '3b3a39',
};
for (const p of ['lip_front', 'bumper_trim', 'sill_foot_l', 'sill_foot_r', 'arch_front_l', 'arch_front_r', 'arch_rear_l', 'arch_rear_r']) OWN[p + ':black_plastic'] = '2f3032';
/** Panes: colour and how much of the light behind they hold back. The inner face is what the driver looks through. */
const PANES = {
  glass: ['000000', 0.3], glass_tint: ['000000', 0.8], glass_tint_quarter: ['000000', 0.7], lamp_clear: ['000000', 0.05], lens_head: ['000000', 0.04], lens_tail: ['000000', 0.04], lens_fog: ['000000', 0.04], lens_eye: ['1a1c1e', 0.2],
  glass_inside: ['000000', 0.05], glass_door_inside: ['000000', 0.1], glass_tint_inside: ['000000', 0.3], glass_dial: ['000000', 0.03],
};
const CABIN = /^(seat|harness|dash|door_cards|console|shifter|pedals|steering_wheel|rear_floor|interior_trim|roof_console|cage|mirror_inside)/;
/** KN5 material and palette of a source material. First match wins. */
const CLASSES = [
  ['EXT_Paint', 'paint_palette', /^paint$/], ['EXT_Black', 'black_palette', /^(paint_black|gloss_black|carbon)$/], ['EXT_Rim', 'rim_palette', /^rim(_inner)?$/],
  ['EXT_Metal', 'ext_palette', /^(steel|alloy|zinc|chrome|cast|stud|exhaust_tip|brass|bobbin|copper|hat|rust|disc|satin|satin_silver|satin_grey|decal_silver|collar_purple|anodised_red)$/],
  ['EXT_Enamel', 'ext_palette', /^(caliper|spring_yellow|pad_blue|plate_.*|triangle_red|cap_beige)$/], ['EXT_Lamp', 'ext_palette', /^lamp_/],
  ['INT_Paint', 'int_palette', /^inner_paint/], ['INT_Cloth', 'int_palette', /^(headliner|pillar_cloth|carpet|felt_grey|leatherette|suede.*|webbing(_red|_thread)?|stitch|floor_mat.*)$/],
  ['INT_Dial', 'int_palette', /^(dial_.*|gauge_face|rev_face|lcd|display_red|lens_red|decal_.*|label_.*|seat_logo|lamp|plug_.*|pump_green)$/], ['INT_Plastic', 'int_palette', /^(recess_black|dash_grain|smooth_black|soft_grain|stipple|leather|shell|bracket|powder_black)$/],
];
/** Near black cabin materials get up to this much more light (1 is twice as bright): the 3D viewer opens its lens inside the car, the game does not. */
const CABIN_LIFT = 1;
const PALETTES = { paint_palette: 64, black_palette: 64, rim_palette: 64, ext_palette: 2048, int_palette: 1024, glass_palette: 256 };
const ROW = 16, WIDE = 64; // narrow on purpose: a jump in shade then crosses few pixels, and the picture card stays on the sharp level

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const hex = (s) => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
/** One channel (0 to 255) under this much open sky. Light that bounces between bright walls fills a corner more than a dark one: the published GTAO fit. */
function shaded(value, sky) {
  const c = linear(value / 255), a = 2.0404 * c - 0.3324, b = -4.7951 * c + 0.6417, d = 2.7552 * c + 0.6903;
  return 255 * srgb(Math.min(1, c * Math.max(sky, ((sky * a + b) * sky + d) * sky)));
}

/** palette -> [{ key, hex, alpha }]. Neighbours are alike in brightness, so if the game ever mixes rows far away it hardly shows. */
const ROWS = (() => {
  const rows = Object.fromEntries(Object.keys(PALETTES).map((p) => [p, []]));
  const classOf = (m) => CLASSES.find(([, , on]) => on.test(m)), light = (h) => { const [r, g, b] = hex(h); return 0.3 * r + 0.59 * g + 0.11 * b; };
  for (const [m, h] of Object.entries(COLOURS)) {
    const c = classOf(m);
    rows[c ? c[1] : 'ext_palette'].push({ key: m, hex: h });
    if (/^(black_plastic|interior|rubber|hose_black)$/.test(m)) rows.int_palette.push({ key: m, hex: h }); // used in the cabin too
    if (m === 'decal_red') rows.ext_palette.push({ key: m, hex: h }); // the badge on the boot
  }
  for (const [k, h] of Object.entries(OWN)) { const c = classOf(k.split(':')[1]); rows[c ? c[1] : 'ext_palette'].push({ key: k, hex: h }); }
  for (const [k, [h, alpha]] of Object.entries(PANES)) rows.glass_palette.push({ key: k, hex: h, alpha });
  for (const [p, list] of Object.entries(rows)) {
    if (p !== 'glass_palette') list.sort((a, b) => light(a.hex) - light(b.hex) || (a.key < b.key ? -1 : 1));
    if (list.length * ROW > PALETTES[p]) throw new Error(p + ' is full: ' + list.length + ' rows');
  }
  return rows;
})();
const rowOf = new Map(Object.entries(ROWS).flatMap(([p, list]) => list.map(({ key }, i) => [p + '/' + key, ((i + 0.5) * ROW) / PALETTES[p]])));

/** Textures of every KN5 material this file hands out, with their slots. Shader values are in tools/materials.mjs. */
const multi = (map, maps) => ({ txDiffuse: [map, 0], txNormal: ['flat_nm.dds', 1], txMaps: [maps, 2] }), one = (map) => ({ txDiffuse: [map, 0] });
export const TEXTURES = {
  EXT_Paint_L: multi('livery_left.dds', 'maps_gloss.dds'), EXT_Paint_R: multi('livery_right.dds', 'maps_gloss.dds'), EXT_Paint_Bonnet: multi('livery_bonnet.dds', 'maps_gloss.dds'), EXT_Paint_Rear: multi('livery_rear.dds', 'maps_gloss.dds'), EXT_Paint_Nose: multi('livery_nose.dds', 'maps_gloss.dds'),
  EXT_Paint: multi('paint_palette.dds', 'maps_gloss.dds'), EXT_Black: multi('black_palette.dds', 'maps_gloss.dds'), EXT_Rim: multi('rim_palette.dds', 'maps_gloss.dds'),
  EXT_Carbon: multi('carbon.dds', 'maps_gloss.dds'), EXT_Carbon_Satin: multi('carbon_satin.dds', 'maps_satin.dds'), EXT_Carbon_Dark: multi('carbon_dark.dds', 'maps_matte.dds'),
  EXT_Lamp_Prism: one('lens_prism.dds'),
  EXT_Plastic: multi('ext_palette.dds', 'maps_matte.dds'), EXT_Metal: multi('ext_palette.dds', 'maps_gloss.dds'), EXT_Enamel: multi('ext_palette.dds', 'maps_satin.dds'), EXT_Lamp: one('ext_palette.dds'),
  EXT_Glass: one('glass_palette.dds'), EXT_Glass_Tint: one('glass_palette.dds'), EXT_Glass_Lamps: one('glass_palette.dds'), EXT_Plate: one('plate.dds'), EXT_Sticker: one('stickers.dds'), EXT_Sticker_Back: one('stickers_back.dds'),
  INT_Paint: multi('int_palette.dds', 'maps_satin.dds'), INT_Plastic: multi('int_palette.dds', 'maps_matte.dds'), INT_Cloth: multi('int_palette.dds', 'maps_matte.dds'), INT_Dial: one('int_palette.dds'), INT_Glass: one('glass_palette.dds'), Mirror: one('mirror.dds'),
};
/** Files a skin may replace. The KN5 carries the plain ones from textures/. */
export const SKIN_FILES = ['livery_left.dds', 'livery_right.dds', 'livery_bonnet.dds', 'livery_rear.dds', 'livery_nose.dds', 'stickers.dds', 'stickers_back.dds'];

// ---------------------------------------------------------------- laying it on
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const FACING = 0.15;
/** Where the artwork lies on the car: metres, u to the right and v down the sheet, seen along -n. art is the size of the drawing. */
const SHEETS = {
  left: { material: 'EXT_Paint_L', parts: /^(wing|door|quarter|sill)_l$/, origin: [0, 0.99, 1.03], u: [0, 0, -1], v: [0, -1, 0], n: [1, 0, 0], art: [2.52, 0.9], px: [4096, 2048] },
  right: { material: 'EXT_Paint_R', parts: /^(wing|door|quarter|sill)_r$/, origin: [0, 0.99, -1.48], u: [0, 0, 1], v: [0, -1, 0], n: [-1, 0, 0], art: [2.52, 0.9], px: [4096, 2048] },
  bonnet: { material: 'EXT_Paint_Bonnet', parts: /^bonnet$/, origin: [-0.8, 0, 0.8], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], art: [1.6, 1.04], px: [2048, 2048] },
  rear: { material: 'EXT_Paint_Rear', parts: /^bumper_rear$/, origin: [0.85, 0.63, 0], u: [-1, 0, 0], v: [0, -1, 0], n: [0, 0, -1], art: [1.7, 0.29], px: [2048, 1024] },
  nose: { material: 'EXT_Paint_Nose', parts: /^bumper_front$/, origin: [-0.4576, 0.4772, 1.8661], u: [0.969, 0.0402, 0.2439], v: [0, -0.9867, 0.1628], n: [-0.2472, 0.1577, 0.956], art: [0.1015, 0.1062], px: [1024, 1024] },
};
/** Stickers on glass share one picture. at: x, y, width, height in pixels of 1024. turned: the drawing lies on its side. */
const STICKERS = {
  window_left: { part: 'quarter_glass_l', origin: [0.644942, 1.098895, -0.839164], u: [-0.0587, -0.021, -0.9981], v: [0.337, -0.9415, 0], n: [0.9397, 0.3364, -0.0623], art: [0.44, 0.15], at: [0, 0, 1024, 340] },
  window_right: { part: 'quarter_glass_r', origin: [-0.6112683, 1.0948363, -1.3031645], u: [-0.0789, 0.0279, 0.9965], v: [-0.3328, -0.943, 0], n: [-0.9397, 0.3316, -0.0837], art: [0.44, 0.15], at: [0, 344, 1024, 340] },
  track_day: { part: 'windscreen', origin: [0.4443, 1.2754, 0.4097], u: [0.8313, -0.0413, -0.5542], v: [0.3821, -0.6817, 0.624], n: [0.4036, 0.7305, 0.5509], art: [0.105, 0.148], at: [8, 692, 460, 326], turned: true },
};
const PANE = 0.0012, LIFT = 0.0006;

let saved;
/** Written by --bake: the part of the car each sheet covers. */
const regions = () => (saved ??= JSON.parse(fs.readFileSync(path.join(TEX, 'uv.json'), 'utf8')).sheets);
const planar = (P, i, o) => { const p = [P[i * 3] - o.origin[0], P[i * 3 + 1] - o.origin[1], P[i * 3 + 2] - o.origin[2]]; return [dot(p, o.u), dot(p, o.v)]; };

/** Triangles (as offsets into I) that lie under a sheet: they look at it and touch the drawing. */
function under(sheet, { P, N, I }) {
  const hit = [];
  for (let t = 0; t < I.length; t += 3) {
    const c = [I[t], I[t + 1], I[t + 2]], q = c.map((i) => planar(P, i, sheet));
    const facing = c.reduce((s, i) => s + dot([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], sheet.n), 0) / 3;
    if (facing > FACING && [0, 1].every((k) => Math.max(q[0][k], q[1][k], q[2][k]) > 0 && Math.min(q[0][k], q[1][k], q[2][k]) < sheet.art[k])) hit.push(t);
  }
  return hit;
}
/** Lens relief as a picture: our own pattern of small prisms, laid straight on along the way the lamp looks. TILE: metres that one picture covers. */
const RELIEF = { lamp_tail_red: 'EXT_Lamp_Prism', lamp_fog_red: 'EXT_Lamp_Prism' }, TILE = 0.02;
const LOOK = { lamp_rear: [0.487, 0, -0.873], fog_rear: [0.19, 0, -0.982] };
function relief(part) {
  const [x, , z] = LOOK[part.replace(/_[lr]$/, '')], s = part.endsWith('_l') ? 1 : -1;
  return (P, i) => [(P[i * 3] * z - P[i * 3 + 2] * s * x) / TILE, -P[i * 3 + 1] / TILE];
}
/** Only the points that these indices use. uv(i) gives the texture place of source point i. */
function take({ P, N }, index, material, uv) {
  const to = new Map(), rows = [], indices = Uint32Array.from(index, (i) => { let k = to.get(i); if (k === undefined) { to.set(i, (k = rows.length)); rows.push(i); } return k; });
  const positions = new Float32Array(rows.length * 3), normals = new Float32Array(rows.length * 3), uvs = new Float32Array(rows.length * 2);
  rows.forEach((i, k) => { for (let a = 0; a < 3; a++) { positions[k * 3 + a] = P[i * 3 + a]; normals[k * 3 + a] = N[i * 3 + a]; } uvs.set(uv(i), k * 2); });
  return { material, positions, normals, uvs, indices };
}
/** Shade to use. The sky is hidden from a closed cabin, so there it only tells corners from open places. Print on dials stays readable. */
function sky(part, material, kn5, a) {
  if (kn5 === 'INT_Dial') a = 0.8 + 0.2 * Math.min(1, Math.sqrt(a * 4));
  else if (CABIN.test(part)) a = 0.5 + 0.5 * Math.min(1, Math.sqrt(a * 4)); // never below half: the game adds its own dark
  else if (kn5 === 'EXT_Lamp') a = 0.5 + 0.5 * a;
  else if (part === 'scoop' && material === 'paint') a = 0.38 + 0.62 * a; // the pale sheet in its mouth: light in the photos
  return Math.min(0.98, Math.max(0.02, a));
}
function pane(part, node, material) {
  if (/^dash/.test(part)) return ['INT_Glass', 'glass_dial'];
  if (/_inner$/.test(node)) return ['INT_Glass', material === 'glass_tint' ? 'glass_tint_inside' : /^door/.test(part) ? 'glass_door_inside' : 'glass_inside'];
  if (material === 'glass') return ['EXT_Glass', 'glass'];
  if (material === 'glass_tint') return ['EXT_Glass_Tint', /^quarter/.test(part) ? 'glass_tint_quarter' : 'glass_tint'];
  return ['EXT_Glass_Lamps', material];
}

/**
 * Turns one source piece into pieces that are ready for the KN5: material name of TEXTURES, points, normals, uvs, indices.
 *   part, node, material: names in mesh/<part>.glb
 *   P, N: Float32Array in car coordinates. A: _AO, one per point. T: TEXCOORD_0 or null. I: indices
 * Swept brake discs are not done here: textures/disc_uv.json has their rule. Without it they come out as plain metal.
 */
export function dress(part, node, material, { P, N, A, T = null, I }) {
  const piece = { P, N, I }, whole = (name, uv) => [take(piece, I, name, uv)];
  if (material === 'chrome' && /^mirror_(l|r|inside)$/.test(part) && /_glass$/.test(node)) { // the picture of the road behind, turned left to right like any mirror
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const i of I) for (const k of [0, 1]) { lo[k] = Math.min(lo[k], P[i * 3 + k]); hi[k] = Math.max(hi[k], P[i * 3 + k]); }
    return whole('Mirror', (i) => [(P[i * 3] - lo[0]) / (hi[0] - lo[0]), (hi[1] - P[i * 3 + 1]) / (hi[1] - lo[1])]);
  }
  if (material === 'decal' && T) return whole('EXT_Plate', (i) => [T[i * 2], T[i * 2 + 1]]);
  if (/^(glass|glass_tint|lens_(?!red).*|lamp_clear)$/.test(material)) { const [name, row] = pane(part, node, material), v = rowOf.get('glass_palette/' + row); return whole(name, () => [0.5, v]); }
  if (RELIEF[material] && LOOK[part.replace(/_[lr]$/, '')]) { const uv = relief(part); return whole(RELIEF[material], (i) => uv(P, i)); }
  if (/^carbon/.test(material) && T) {
    const open = [], deep = [], uv = (i) => [T[i * 2], T[i * 2 + 1]];
    for (let t = 0; t < I.length; t += 3) (A[I[t]] + A[I[t + 1]] + A[I[t + 2]] > 0.75 ? open : deep).push(I[t], I[t + 1], I[t + 2]);
    return [take(piece, open, part === 'scoop' ? 'EXT_Carbon' : 'EXT_Carbon_Satin', uv), take(piece, deep, 'EXT_Carbon_Dark', uv)].filter((p) => p.indices.length);
  }
  let [name, palette] = CLASSES.find(([, , on]) => on.test(material)) ?? (COLOURS[material] ? (CABIN.test(part) ? ['INT_Plastic', 'int_palette'] : ['EXT_Plastic', 'ext_palette']) : []);
  if (!name) throw new Error('no colour for ' + part + '/' + node + '/' + material);
  if (material === 'decal_red' && !CABIN.test(part)) [name, palette] = ['EXT_Enamel', 'ext_palette'];
  const v = rowOf.get(palette + '/' + part + ':' + material) ?? rowOf.get(palette + '/' + material), flat = (i) => [sky(part, material, name, A[i]), v];
  const at = material === 'paint' && Object.entries(SHEETS).find(([, s]) => s.parts.test(part));
  if (!at) return whole(name, flat);
  const [key, sheet] = at, region = regions()[key], hit = new Set(under(sheet, piece)), covered = [], rest = [];
  for (let t = 0; t < I.length; t += 3) (hit.has(t) ? covered : rest).push(I[t], I[t + 1], I[t + 2]);
  // Coarser models have larger triangles than the ones the sheet was measured on: they stop at its edge, or the picture would repeat.
  const lay = (i) => planar(P, i, sheet).map((q, k) => Math.min(1, Math.max(0, (q - region.from[k]) / region.size[k])));
  return [take(piece, covered, sheet.material, lay), take(piece, rest, name, flat)].filter((p) => p.indices.length);
}

/** Cuts a polygon of points [x, y, ...] to 0..w, 0..h. */
function cut(poly, w, h) {
  for (const [k, edge, sign] of [[0, 0, 1], [0, w, -1], [1, 0, 1], [1, h, -1]]) {
    const out = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length], da = (a[k] - edge) * sign, db = (b[k] - edge) * sign;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) out.push(a.map((x, j) => x + ((b[j] - x) * da) / (da - db)));
    });
    if (out.length < 3) return [];
    poly = out;
  }
  return poly;
}
/**
 * The stickers on one pane, as thin pieces cut to size: EXT_Sticker just outside it and EXT_Sticker_Back just inside,
 * which is the plain grey back the driver sees through the glass (not through the black band). Call it for each piece of a part, it returns [] where nothing sticks.
 */
export function stickers(part, node, material, { P, N, I }) {
  const found = Object.values(STICKERS).find((s) => s.part === part);
  if (!found || /_inner$/.test(node) || !(/^glass/.test(material) || (part === 'windscreen' && material === 'black_plastic'))) return [];
  const { art: [w, h], at, n, turned } = found, p = [], q = [], uv = [], index = [];
  for (let t = 0; t < I.length; t += 3) {
    const corners = [I[t], I[t + 1], I[t + 2]];
    if (corners.some((i) => dot([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], n) < 0.5)) continue;
    const poly = cut(corners.map((i) => [...planar(P, i, found), ...P.subarray(i * 3, i * 3 + 3), ...N.subarray(i * 3, i * 3 + 3)]), w, h), first = p.length / 3;
    for (const [x, y, px, py, pz, ...m] of poly) {
      const l = Math.hypot(...m), s = x / w, d = y / h, [a, b] = turned ? [d, 1 - s] : [s, d];
      p.push(px, py, pz); q.push(...m.map((c) => c / l)); uv.push((at[0] + a * at[2]) / 1024, (at[1] + b * at[3]) / 1024);
    }
    for (let k = 2; k < poly.length; k++) { // slivers under a tenth of a square millimetre are dropped: they round to nothing or turn over
      const [a, b, c] = [first, first + k - 1, first + k].map((i) => p.slice(i * 3, i * 3 + 3)), e = b.map((x, i) => x - a[i]), f = c.map((x, i) => x - a[i]);
      if (Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) > 1e-7) index.push(first, first + k - 1, first + k);
    }
  }
  if (!index.length) return [];
  // All moved the same way. Moved along their own normals, thin triangles at the rounded rim would turn over.
  const front = { P: Float32Array.from(p, (x, i) => x + n[i % 3] * LIFT), N: Float32Array.from(q) }, back = { P: Float32Array.from(p, (x, i) => x - n[i % 3] * (PANE + LIFT)), N: Float32Array.from(q, (x) => -x) }, place = (i) => [uv[i * 2], uv[i * 2 + 1]];
  const out = [take(front, index, 'EXT_Sticker', place)];
  if (/^glass/.test(material)) out.push(take(back, index.map((_, i) => index[i - (i % 3) + [0, 2, 1][i % 3]]), 'EXT_Sticker_Back', place));
  return out;
}

// ---------------------------------------------------------------- DDS
const levels = (w, h) => Math.log2(Math.max(w, h)) + 1;
/** Next smaller picture. Colours are weighted by their cover, so nothing bleeds in from clear places. */
function half({ w, h, data }) {
  const W2 = Math.max(1, w >> 1), H2 = Math.max(1, h >> 1), out = new Uint8Array(W2 * H2 * 4), sx = w > 1 ? 1 : 0, sy = h > 1 ? 1 : 0;
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const at = [0, sx, sy * w, sy * w + sx].map((o) => (y * (1 + sy) * w + x * (1 + sx) + o) * 4), sum = at.reduce((s, i) => s + data[i + 3], 0), o = (y * W2 + x) * 4;
    for (let k = 0; k < 3; k++) out[o + k] = sum ? at.reduce((s, i) => s + data[i + k] * data[i + 3], 0) / sum + 0.5 : at.reduce((s, i) => s + data[i + k], 0) / 4 + 0.5;
    out[o + 3] = sum / 4 + 0.5;
  }
  return { w: W2, h: H2, data: out };
}
/** Small copies of a cut out picture lose thin letters. This lifts the cover until as much stays above the cut (one half) as in the full picture. */
function keepCover(picture, share) {
  const a = []; for (let i = 3; i < picture.data.length; i += 4) a.push(picture.data[i]);
  const at = [...a].sort((x, y) => y - x)[Math.min(a.length - 1, Math.round(share * a.length))];
  if (at > 4 && at < 128) for (let i = 3; i < picture.data.length; i += 4) picture.data[i] = Math.min(255, (picture.data[i] * 128) / at);
  return picture;
}
function magick(args, input) { return execFileSync('magick', args, { input, maxBuffer: 1 << 29 }); }
/** kind: none (32 bit), dxt1 or dxt5. count: number of sizes in the file. */
function writeDds(file, picture, kind, { count = levels(picture.w, picture.h), cover = false } = {}) {
  const { w, h } = picture, chain = [picture];
  const share = cover ? picture.data.reduce((s, v, i) => s + (i % 4 === 3 && v >= 128 ? 1 : 0), 0) / (w * h) : 0;
  while (chain.length < count) chain.push(half(chain.at(-1)));
  const blocks = chain.map((level, i) => {
    if (cover && i && share) level = keepCover({ ...level, data: level.data.slice() }, share);
    if (kind === 'none') { const b = Buffer.from(level.data); for (let k = 0; k < b.length; k += 4) [b[k], b[k + 2]] = [b[k + 2], b[k]]; return b; }
    return magick(['-size', level.w + 'x' + level.h, '-depth', '8', 'rgba:-', '-define', 'dds:compression=' + kind, '-define', 'dds:mipmaps=0', '-define', 'dds:cluster-fit=true', 'dds:-'], Buffer.from(level.data)).subarray(128);
  });
  const head = Buffer.alloc(128), u = (at, v) => head.writeUInt32LE(v, at);
  head.write('DDS ', 0, 'latin1'); u(4, 124); u(8, 0x1007 | (count > 1 ? 0x20000 : 0) | (kind === 'none' ? 0x8 : 0x80000)); u(12, h); u(16, w); u(20, kind === 'none' ? w * 4 : blocks[0].length); u(28, count); u(76, 32);
  if (kind === 'none') { u(80, 0x41); u(88, 32); u(92, 0xff0000); u(96, 0xff00); u(100, 0xff); u(104, 0xff000000); } else { u(80, 4); head.write(kind.toUpperCase(), 84, 'latin1'); }
  u(108, 0x1000 | (count > 1 ? 0x400008 : 0));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, ...blocks]));
  // Read back with ImageMagick and compare.
  const back = magick(['dds:-[0]', '-depth', '8', 'rgba:-'], fs.readFileSync(file));
  let sum = 0, seen = 0, worst = 0;
  for (let i = 0; i < back.length; i += 4) { if (picture.data[i + 3] < 128) continue; for (let k = 0; k < 3; k++) { const d = Math.abs(back[i + k] - picture.data[i + k]); sum += d * d; worst = Math.max(worst, d); } seen += 3; }
  const error = Math.sqrt(sum / Math.max(1, seen));
  if (back.length !== w * h * 4 || error > 4) throw new Error(path.basename(file) + ' does not read back as drawn, error ' + error.toFixed(2));
  console.log(path.relative(ROOT, file).padEnd(46), (w + ' x ' + h).padEnd(12), kind.padEnd(5), String(count).padStart(2), 'sizes', (fs.statSync(file).size / 1024).toFixed(0).padStart(6), 'KB   error (rms)', error.toFixed(2), 'worst', worst);
}

// ---------------------------------------------------------------- pictures anyone can make
const filled = (w, h, colour) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < data.length; i++) data[i] = colour[i % 4]; return { w, h, data }; };
function palette(name) {
  const h = PALETTES[name], out = filled(WIDE, h, [0, 0, 0, 255]), rows = ROWS[name];
  for (let y = 0; y < h; y++) { // spare rows repeat the last one
    const { hex: colour, alpha = 1 } = rows[Math.min(rows.length - 1, Math.floor(y / ROW))], c = hex(colour);
    if (name === 'int_palette') { const l = linear(Math.max(...c) / 255), lift = 1 + CABIN_LIFT * Math.max(0, 1 - l / 0.12); for (let k = 0; k < 3; k++) c[k] = 255 * srgb(linear(c[k] / 255) * lift); }
    for (let x = 0; x < WIDE; x++) for (let k = 0; k < 4; k++) out.data[(y * WIDE + x) * 4 + k] = k === 3 ? alpha * 255 : name === 'glass_palette' ? c[k] : shaded(c[k], (x + 0.5) / WIDE);
  }
  return out;
}
/** Eight by eight little prisms, each cut in two along a diagonal. Shades come from a fixed row of numbers, so every run draws the same. */
function lens(dark, light) {
  const S = 128, C = S / 8, out = filled(S, S, [0, 0, 0, 255]), a = hex(dark), b = hex(light), chance = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = Math.floor(x / C), j = Math.floor(y / C), u = (x % C) / C, v = (y % C) / C, half = ((i + j) % 2 ? u + v > 1 : u > v) ? 1 : 0;
    const t = 0.15 + 0.55 * chance((j * 8 + i) * 2 + half) + (half ? 0.3 : 0);
    for (let k = 0; k < 3; k++) out.data[(y * S + x) * 4 + k] = Math.round(a[k] + (b[k] - a[k]) * t);
  }
  return out;
}
function plainOnes() {
  writeDds(path.join(TEX, 'lens_prism.dds'), lens('3c0610', 'a8263a'), 'none');
  for (const name of Object.keys(PALETTES)) writeDds(path.join(TEX, name + '.dds'), palette(name), 'none', { count: 3 });
  // maps: red is highlight strength, green its sharpness, blue the mirror image
  for (const [name, c] of Object.entries({ flat_nm: [128, 128, 255], maps_gloss: [255, 255, 255], maps_satin: [170, 150, 90], maps_matte: [110, 90, 30], mirror: [70, 72, 75] })) writeDds(path.join(TEX, name + '.dds'), filled(4, 4, [...c, 255]), 'none');
}

// ---------------------------------------------------------------- the bake: needs the private artwork
async function parts() {
  const { NodeIO } = await import('@gltf-transform/core'), io = new NodeIO(), out = [];
  for (const file of fs.readdirSync(MESH).filter((f) => f.endsWith('.glb')).sort()) {
    const doc = await io.read(path.join(MESH, file));
    for (const node of doc.getRoot().listNodes()) for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const get = (s) => prim.getAttribute(s)?.getArray() ?? null;
      out.push({ part: file.slice(0, -4), node: node.getName(), material: prim.getMaterial().getName(), P: get('POSITION'), N: get('NORMAL'), A: get('_AO'), T: get('TEXCOORD_0'), I: prim.getIndices().getArray() });
    }
  }
  return out;
}
export { parts as readMeshes };
/** Changes when a painted panel changes: then the shade in the sheets is out of date. */
function fingerprint(list) {
  const sum = createHash('sha256');
  for (const p of list) if (p.material === 'paint' && Object.values(SHEETS).some((s) => s.parts.test(p.part))) for (const a of [p.P, p.A, p.I]) sum.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  return sum.digest('hex').slice(0, 16);
}

/** The shade of the panels as the sheet sees them: the nearest face wins, then its edges are spread outwards. */
function shadeSheet(pieces, sheet, region, w, h) {
  const sky = new Float32Array(w * h).fill(-1), near = new Float32Array(w * h).fill(-Infinity);
  for (const g of pieces) for (const t of under(sheet, g)) {
    const c = [g.I[t], g.I[t + 1], g.I[t + 2]], q = c.map((i) => planar(g.P, i, sheet).map((v, k) => ((v - region.from[k]) / region.size[k]) * [w, h][k])), z = c.map((i) => dot([g.P[i * 3], g.P[i * 3 + 1], g.P[i * 3 + 2]], sheet.n)), a = c.map((i) => g.A[i]);
    const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const span = (k, top) => [Math.max(0, Math.ceil(Math.min(q[0][k], q[1][k], q[2][k]) - 0.5)), Math.min(top - 1, Math.floor(Math.max(q[0][k], q[1][k], q[2][k]) - 0.5))], [x0, x1] = span(0, w), [y0, y1] = span(1, h);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const X = x + 0.5, Y = y + 0.5, u = ((q[1][0] - X) * (q[2][1] - Y) - (q[2][0] - X) * (q[1][1] - Y)) / area, v = ((q[2][0] - X) * (q[0][1] - Y) - (q[0][0] - X) * (q[2][1] - Y)) / area, r = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || r < -1e-6) continue;
      const d = u * z[0] + v * z[1] + r * z[2], o = y * w + x;
      if (d > near[o]) { near[o] = d; sky[o] = u * a[0] + v * a[1] + r * a[2]; }
    }
  }
  // Where an outer face ends, dark faces far behind it come into the picture. A triangle takes its colours up to its very edge and a little
  // beyond, so without this step they show as thin dark lines in white paint. The nearer face reaches 3 pixels over the farther one: more would take the dark out of the gaps between panels.
  for (let step = 0; step < 3; step++) {
    const from = sky.slice(), deep = near.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = y * w + x; if (from[o] < 0) continue;
      let sum = 0, n = 0, top = -Infinity;
      for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const p = Y * w + X; if (from[p] >= 0 && deep[p] > deep[o] + 0.004) { sum += from[p]; n++; top = Math.max(top, deep[p]); } }
      if (n) { sky[o] = sum / n; near[o] = top; }
    }
  }
  for (let step = 0; step < 16; step++) {
    const from = sky.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (from[y * w + x] >= 0) continue;
      let sum = 0, n = 0;
      for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const s = from[Y * w + X]; if (s >= 0) { sum += s; n++; } }
      if (n) sky[y * w + x] = sum / n;
    }
  }
  return sky.map((v) => (v < 0 ? 1 : v));
}

async function bake() {
  const home = process.env.ASUS_3D ?? path.join(ROOT, '..', 'asus-3d'), art = path.join(home, 'parts', 'livery'), packed = path.join(home, 'public', 'packed', 'tex');
  if (!fs.existsSync(path.join(art, 'left.svg'))) throw new Error('--bake needs the private artwork (parts/livery of the asus-3d project), which is not published.\nYou do not need this step: the finished pictures are already in textures/. Leave --bake out.\nIf you do have it, set ASUS_3D to that folder.');
  const { default: sharp } = await import('sharp'), list = await parts();
  /** A drawing on a canvas of w x h pixels. box: place and size of the canvas on the drawing, in its own millimetres. */
  const draw = async (file, box, w, h) => {
    const text = fs.readFileSync(path.join(art, file), 'utf8'), changed = text.replace(/width="[^"]*mm" height="[^"]*mm" viewBox="([-\d.]+) ([-\d.]+) [^"]*"/, (_, x, y) => 'width="' + w + '" height="' + h + '" preserveAspectRatio="none" viewBox="' + [+x + box[0], +y + box[1], box[2], box[3]].join(' ') + '"');
    if (changed === text) throw new Error('unexpected header in ' + file);
    const { data, info } = await sharp(Buffer.from(changed), { limitInputPixels: false, unlimited: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== w || info.height !== h) throw new Error(file + ' came out as ' + info.width + ' x ' + info.height);
    return { w, h, data: new Uint8Array(data) };
  };
  // Where the drawing named in SHEETS starts on the file it is cut from, in millimetres.
  const SOURCE = { left: ['left.svg', 920, 110], right: ['right.svg', 470, 110], bonnet: ['bonnet.svg', 0, 0], rear: ['rear.svg', 0, 370], nose: ['logos/n-patch.svg', 0, 0] };
  const RED = hex('c8101e'), BLACK = hex('0d0e10'), paint = hex(COLOURS.paint), sheets = {};
  const table = new Uint8Array(65536); for (let c = 0; c < 256; c++) for (let s = 0; s < 256; s++) table[c * 256 + s] = Math.round(shaded(c, s / 255));
  for (const [key, sheet] of Object.entries(SHEETS)) {
    const pieces = list.filter((p) => p.material === 'paint' && sheet.parts.test(p.part)), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    let count = 0;
    for (const g of pieces) for (const t of under(sheet, g)) { count++; for (let k = 0; k < 3; k++) planar(g.P, g.I[t + k], sheet).forEach((v, a) => { lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); }); }
    // As large as the triangles that need it, plus a margin, or the picture would repeat at its edge.
    const pad = 0.006, region = { from: lo.map((v) => +(v - pad).toFixed(5)), size: hi.map((v, a) => +(v - lo[a] + 2 * pad).toFixed(5)) }, [w, h] = sheet.px;
    sheets[key] = { material: sheet.material, origin: sheet.origin, u: sheet.u, v: sheet.v, n: sheet.n, ...region, triangles: count };
    console.log(key + ':', count, 'triangles,', region.size.map((v) => (v * 1000).toFixed(0)).join(' x '), 'mm,', region.size.map((v, a) => (sheet.px[a] / v / 1000).toFixed(2)).join(' and '), 'pixels per mm');
    const sky = shadeSheet(pieces, sheet, region, w, h), [file, x, y] = SOURCE[key], ink = await draw(file, [x + region.from[0] * 1000, y + region.from[1] * 1000, region.size[0] * 1000, region.size[1] * 1000], w, h);
    const plain = filled(w, h, [0, 0, 0, 255]), dressed = filled(w, h, [0, 0, 0, 255]);
    for (let i = 0; i < w * h; i++) {
      const s = Math.round(255 * Math.min(1, Math.max(0, sky[i]))), a = ink.data[i * 4 + 3] / 255, r = ink.data[i * 4] / 255, g = ink.data[i * 4 + 1] / 255;
      const red = Math.max(0, Math.min(1, (r - g) / 0.72)) * a, black = Math.max(0, a * (1 - Math.max(0, Math.min(1, (g - 0.055) / 0.9))) - red); // white in the drawing means bare paint
      for (let k = 0; k < 3; k++) {
        const c = key === 'nose' ? ink.data[i * 4 + k] * a + paint[k] * (1 - a) : (paint[k] * (1 - red) + RED[k] * red) * (1 - black) + BLACK[k] * black;
        plain.data[i * 4 + k] = table[paint[k] * 256 + s]; dressed.data[i * 4 + k] = table[Math.round(c) * 256 + s];
      }
    }
    let small = plain; for (let n = key === 'nose' ? 2 : 1; n; n--) small = half(small); // nothing but soft shade: half the size does
    writeDds(path.join(TEX, 'livery_' + key + '.dds'), small, 'dxt1');
    writeDds(path.join(TEX, 'skins', SKIN, 'livery_' + key + '.dds'), dressed, 'dxt1');
  }
  // Stickers on glass
  const DRAWN = { window_left: ['rear-side-window-left.svg', 440, 310, 440, 150], window_right: ['rear-side-window-right.svg', 35, 325, 440, 150], track_day: ['logos/track-day-sticker.svg', 0, 0, 105, 148] };
  const all = filled(1024, 1024, [255, 255, 255, 0]);
  for (const [key, { at: [x, y, w, h], turned }] of Object.entries(STICKERS)) {
    const [file, ...box] = DRAWN[key], pic = await draw(file, box, turned ? h : w, turned ? w : h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const from = turned ? (i * h + (h - 1 - j)) * 4 : (j * w + i) * 4; all.data.set(pic.data.subarray(from, from + 4), ((y + j) * 1024 + x + i) * 4); }
  }
  // Clear places take the colour beside them, or edges get a pale or dark rim.
  for (let step = 0; step < 12; step++) { const from = all.data.slice(), known = (i) => from[i + 3] > 0 || from[i] + from[i + 1] + from[i + 2] < 765; for (let y = 1; y < 1023; y++) for (let x = 1; x < 1023; x++) { const o = (y * 1024 + x) * 4; if (known(o)) continue; const near = [-4, 4, -4096, 4096].map((d) => o + d).find(known); if (near !== undefined) for (let k = 0; k < 3; k++) all.data[o + k] = from[near + k]; } }
  const back = filled(1024, 1024, [86, 87, 88, 0]); for (let i = 3; i < all.data.length; i += 4) back.data[i] = all.data[i];
  writeDds(path.join(TEX, 'skins', SKIN, 'stickers.dds'), all, 'dxt5', { cover: true });
  writeDds(path.join(TEX, 'skins', SKIN, 'stickers_back.dds'), half(back), 'dxt5', { cover: true });
  for (const name of ['stickers', 'stickers_back']) writeDds(path.join(TEX, name + '.dds'), filled(4, 4, [255, 255, 255, 0]), 'dxt5');
  // Plate and carbon: pictures the source parts already have places for
  const read = async (file, w, h) => { const { data } = await sharp(fs.readFileSync(path.join(packed, file))).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { w, h, data: new Uint8Array(data) }; };
  const plate = await read('plate_front_decal_map.webp', 1024, 256); for (let i = 0; i < plate.data.length; i += 4) { if (plate.data[i + 3] < 128) plate.data.set(hex(COLOURS.plate_black), i); plate.data[i + 3] = 255; }
  writeDds(path.join(TEX, 'plate.dds'), plate, 'dxt1');
  const weave = async (name, file, tone) => { const p = await read(file, 512, 512); for (let i = 0; i < p.data.length; i++) if (i % 4 < 3) p.data[i] = Math.round(255 * srgb(linear(p.data[i] / 255) * tone)); else p.data[i] = 255; writeDds(path.join(TEX, name + '.dds'), p, 'dxt1'); };
  await weave('carbon', 'scoop_carbon_map.webp', 0.25); await weave('carbon_satin', 'vent_l_carbon_satin_map.webp', 0.4); await weave('carbon_dark', 'vent_l_carbon_satin_map.webp', 0.1);
  return { mesh: fingerprint(list), sheets };
}

// ---------------------------------------------------------------- what the car builder reads, and the check
function writeUv({ mesh, sheets }) {
  const rows = Object.fromEntries(Object.entries(ROWS).map(([p, list]) => [p, Object.fromEntries(list.map(({ key, hex: h, alpha }) => [key, { v: +rowOf.get(p + '/' + key).toFixed(6), colour: '#' + h, ...(alpha !== undefined && { alpha }) }]))]));
  fs.writeFileSync(path.join(TEX, 'uv.json'), JSON.stringify({ about: 'Written by tools/textures.mjs, which exports dress() and stickers() with exactly these rules. See tools/README-textures.md.', mesh, sheets, stickers: STICKERS, materials: TEXTURES, skin: { name: SKIN, files: SKIN_FILES }, palettes: rows }, null, 1) + '\n');
}
export function readHead(b) {
  const four = b.toString('latin1', 84, 88), kind = four === 'DXT1' ? 'dxt1' : four === 'DXT5' ? 'dxt5' : b.readUInt32LE(88) === 32 ? 'none' : '?', h = b.readUInt32LE(12), w = b.readUInt32LE(16), count = b.readUInt32LE(28);
  let bytes = 128; for (let i = 0; i < count; i++) { const x = Math.max(1, w >> i), y = Math.max(1, h >> i); bytes += kind === 'none' ? x * y * 4 : Math.ceil(x / 4) * Math.ceil(y / 4) * (kind === 'dxt1' ? 8 : 16); }
  return { magic: b.toString('latin1', 0, 4), kind, w, h, count, bytes };
}
export function check() {
  const faults = [], names = new Set(Object.values(TEXTURES).flatMap((t) => Object.values(t).map(([f]) => f)));
  let main = 0, skin = 0;
  const see = (file) => {
    const full = path.join(TEX, file);
    if (!fs.existsSync(full)) { faults.push(file + ' is missing'); return 0; }
    const b = fs.readFileSync(full), d = readHead(b), two = (v) => v >= 4 && v <= 4096 && !(v & (v - 1)), want = /_palette/.test(file) ? 3 : levels(d.w, d.h);
    if (d.magic !== 'DDS ' || d.kind === '?') faults.push(file + ' is not a DDS this project uses');
    else if (!two(d.w) || !two(d.h)) faults.push(file + ' is ' + d.w + ' x ' + d.h);
    else if (d.count !== want) faults.push(file + ' has ' + d.count + ' sizes, not ' + want);
    else if (d.bytes !== b.length) faults.push(file + ' is ' + b.length + ' bytes, its head says ' + d.bytes);
    return b.length;
  };
  for (const f of [...names].sort()) main += see(f);
  for (const f of SKIN_FILES) { skin += see(path.join('skins', SKIN, f)); if (!names.has(f)) faults.push('skin file ' + f + ' has no texture of that name'); }
  if (main > 30 * 1048576) faults.push('the main textures take ' + (main / 1048576).toFixed(1) + ' MB');
  return { faults, main, skin, count: names.size };
}

async function main(argv) {
  if (argv.some((a) => a !== '--bake')) { console.log('usage: node tools/textures.mjs [--bake]'); return 1; }
  const file = path.join(TEX, 'uv.json');
  fs.mkdirSync(TEX, { recursive: true });
  let info;
  if (argv.includes('--bake')) { console.log('Drawing the livery. This step reads private artwork.'); info = await bake(); }
  else {
    if (!fs.existsSync(file)) throw new Error('textures/uv.json is missing. It belongs to the project, like the finished sheets. Only --bake makes it, and that needs private files.');
    info = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log('Palettes and constants. The livery is not drawn again: that needs private artwork (--bake), the finished sheets are used.');
    const now = fingerprint(await parts());
    if (now !== info.mesh) throw new Error('the body panels in mesh/ changed after the sheets were drawn. Run node tools/textures.mjs --bake (needs the private artwork), or go back to the published mesh/.');
  }
  plainOnes(); writeUv(info); saved = undefined;
  const { faults, main: bytes, skin, count } = check();
  console.log(count, 'textures for the car,', (bytes / 1048576).toFixed(1), 'MB, and', SKIN_FILES.length, 'for the livery skin,', (skin / 1048576).toFixed(1), 'MB');
  for (const f of faults) console.error('FAULT: ' + f);
  return faults.length ? 1 : 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error('error: ' + error.message); process.exitCode = 1; });
