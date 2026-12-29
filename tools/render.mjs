#!/usr/bin/env node
// Pictures from a finished KN5, drawn by a small software renderer. Needs Node and ImageMagick 7.
// It is a checker, not the game: simple light, no shadows, no normal maps, no mipmaps.
// Coordinates: metres, Y up, +X car left, +Z forward. A face is seen when cross(b-a, c-a) points at the camera.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const VIEWS = ['front', 'left', 'right', 'rear', 'front34', 'rear34', 'top', 'under', 'eye', 'wheel', 'lamp'];
export const MAGENTA = [255, 0, 255];
export const PAPER = [112, 118, 126];
const ALIASES = { side_left: 'left', side_right: 'right', driver: 'eye' };

// ---------------------------------------------------------------- vectors and matrices
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// 16 floats with the translation in 12..14, the layout of both KN5 and glTF. multiply(child, parent) applies child first.
function multiply(a, b) {
  const out = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
  return out;
}
function toWorld(m, positions, normals) {
  const p = new Float32Array(positions.length), n = new Float32Array(positions.length);
  const x = [m[0], m[1], m[2]], y = [m[4], m[5], m[6]], z = [m[8], m[9], m[10]];
  const cof = [cross(y, z), cross(z, x), cross(x, y)], sign = dot(x, cof[0]) < 0 ? -1 : 1;
  for (let i = 0; i < positions.length; i += 3) {
    const a = positions[i], b = positions[i + 1], c = positions[i + 2];
    for (let k = 0; k < 3; k++) p[i + k] = a * m[k] + b * m[4 + k] + c * m[8 + k] + m[12 + k];
    if (!normals) continue;
    const u = normals[i], v = normals[i + 1], w = normals[i + 2];
    const q = unit([0, 1, 2].map((k) => sign * (u * cof[0][k] + v * cof[1][k] + w * cof[2][k])));
    n[i] = q[0]; n[i + 1] = q[1]; n[i + 2] = q[2];
  }
  return { p, n: normals ? n : null };
}

// ---------------------------------------------------------------- pictures in and out
/** Any picture file (DDS, PNG, JPEG) to { w, h, data: RGBA }. */
export function decodeImage(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const format = b.toString('latin1', 0, 4) === 'DDS ' ? 'dds' : b[0] === 0x89 ? 'png' : b[0] === 0xff ? 'jpg' : null;
  if (!format) throw new Error('unknown picture format');
  const pam = execFileSync('magick', [format + ':-[0]', '-colorspace', 'sRGB', '-type', 'TrueColorAlpha', '-depth', '8', 'pam:-'], { input: b, maxBuffer: 1 << 29 });
  const end = pam.indexOf('ENDHDR\n') + 7, head = pam.toString('latin1', 0, end);
  const value = (key) => Number(new RegExp(key + ' (\\d+)').exec(head)[1]);
  const w = value('WIDTH'), h = value('HEIGHT'), depth = value('DEPTH'), raw = pam.subarray(end);
  if (depth === 4) return { w, h, data: raw };
  const data = Buffer.alloc(w * h * 4, 255);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = raw[i * depth + (depth >= 3 ? k : 0)];
  return { w, h, data };
}
export function savePicture(file, { w, h, rgb }) {
  execFileSync('magick', ['-size', w + 'x' + h, '-depth', '8', 'rgb:-', file], { input: rgb, maxBuffer: 1 << 29 });
}
/** Two pictures of the same height, left and right of a dark bar. */
export function beside(a, b, gap = 8) {
  const w = a.w + gap + b.w, rgb = Buffer.alloc(w * a.h * 3, 20);
  for (let y = 0; y < a.h; y++) { a.rgb.copy(rgb, y * w * 3, y * a.w * 3, (y + 1) * a.w * 3); b.rgb.copy(rgb, (y * w + a.w + gap) * 3, y * b.w * 3, (y + 1) * b.w * 3); }
  return { w, h: a.h, rgb };
}
// Bilinear, repeating. Row 0 is the top of the picture and v grows downward, as in KN5 and glTF.
function sample(t, u, v, out) {
  const x = (u - Math.floor(u)) * t.w - 0.5, y = (v - Math.floor(v)) * t.h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const xa = (x0 + t.w) % t.w, xb = (x0 + 1) % t.w, ya = ((y0 + t.h) % t.h) * t.w, yb = ((y0 + 1) % t.h) * t.w, d = t.data;
  for (let k = 0; k < 4; k++) out[k] = ((d[(ya + xa) * 4 + k] * (1 - fx) + d[(ya + xb) * 4 + k] * fx) * (1 - fy) + (d[(yb + xa) * 4 + k] * (1 - fx) + d[(yb + xb) * 4 + k] * fx) * fy) / 255;
  return out;
}

// ---------------------------------------------------------------- model from a KN5 scene
const CHECKER = { w: 2, h: 2, data: Buffer.from([255, 220, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 220, 0, 255]) };

function textureSet(list, skin, warnings) {
  const files = new Map();
  if (skin) for (const f of fs.readdirSync(skin)) files.set(f.toLowerCase(), path.join(skin, f));
  const bytes = new Map((list ?? []).map((t) => [t.name.toLowerCase(), t.data]));
  const done = new Map(), replaced = new Set();
  const get = (name) => {
    const key = name.toLowerCase();
    if (done.has(key)) return done.get(key);
    let image = null;
    try {
      if (files.has(key)) { image = decodeImage(fs.readFileSync(files.get(key))); replaced.add(name); }
      else if (bytes.has(key)) image = decodeImage(bytes.get(key));
      else warnings.add('missing texture ' + name);
    } catch (error) { warnings.add('cannot read texture ' + name + ': ' + error.message.split('\n')[0]); }
    done.set(key, image ?? CHECKER);
    return done.get(key);
  };
  return { get, replaced };
}

/** Material of a KN5 as the renderer sees it. */
function kn5Material(source, textures) {
  const prop = (name, other) => source.props?.find((p) => p.name === name)?.a ?? other;
  const map = (name) => { const m = source.maps?.find((x) => x.name === name); return m ? textures.get(m.texture) : null; };
  const shader = source.shader ?? '', tested = !!source.alphaTest || /AT(_|$)/.test(shader);
  const mirrorish = /Reflection|MultiMap|Tyres|BrakeDisc|Windscreen/.test(shader), multi = /MultiMap/.test(shader);
  return {
    name: source.name, shader, colour: [1, 1, 1], diffuse: map('txDiffuse'),
    ambient: prop('ksAmbient', 0.4), sun: prop('ksDiffuse', 0.4), specular: prop('ksSpecular', 0), exponent: Math.max(1, prop('ksSpecularEXP', 20)), emissive: prop('ksEmissive', 0),
    fresnelC: mirrorish ? prop('fresnelC', 0) : 0, fresnelEXP: prop('fresnelEXP', 5), fresnelMax: mirrorish ? prop('fresnelMaxLevel', 0) : 0,
    maps: multi ? map('txMaps') : null,
    detail: multi && prop('useDetail', 0) >= 0.5 ? map('txDetail') : null, detailScale: prop('detailUVMultiplier', 1),
    blend: source.blend === 1 || shader === 'ksWindscreen', cut: tested || source.blend === 2 ? prop('ksAlphaRef', 0) || 0.5 : 0,
    // The _NM and MultiMap alpha test shaders read their cut out from the normal map.
    cutFrom: tested && /AT_NM|MultiMap_AT/.test(shader) ? map('txNormal') : null,
    doubleSided: false,
  };
}

/** Flattens a scene to meshes in car coordinates. Inactive nodes and hidden meshes are left out, as in the game. */
export function modelFromScene(scene, { skin, textures: extra, show = [], hide = [] } = {}) {
  const warnings = new Set(), textures = textureSet([...(scene.textures ?? []), ...(extra ?? [])], skin, warnings);
  const materials = scene.materials.map((m) => kn5Material(m, textures));
  const meshes = [], dummies = new Map();
  const visit = (node, parent, under, root) => {
    if (hide.includes(node.name) || ((node.active === false || node.active === 0) && !show.includes(node.name))) return;
    const world = node.type === 1 && node.matrix ? multiply(Array.from(node.matrix), parent) : parent;
    const chain = [...under, node.name];
    if (node.type === 1 && !root) dummies.set(node.name, [world[12], world[13], world[14]]);
    if (node.type !== 1 && node.visible !== false && node.visible !== 0 && node.renderable !== false && node.renderable !== 0) {
      const material = materials[node.material];
      if (!material) warnings.add('mesh ' + node.name + ' has no material ' + node.material);
      else {
        const { p, n } = toWorld(world, node.positions, node.normals);
        if (material.blend && !node.transparent) warnings.add('mesh ' + node.name + ': material blends but the mesh is not marked transparent');
        if (!material.blend && node.transparent) warnings.add('mesh ' + node.name + ': marked transparent but the material does not blend');
        if (material.diffuse && !node.uvs) warnings.add('mesh ' + node.name + ' has no UVs');
        meshes.push({ name: node.name, path: chain, p, n, uv: node.uvs ?? null, index: node.indices, material, transparent: material.blend });
      }
    }
    for (const child of node.children ?? []) visit(child, world, chain, false);
  };
  visit(scene.root, IDENTITY, [], true);
  return { meshes, dummies, warnings, textures };
}

// ---------------------------------------------------------------- model from a GLB (the source car)
const COMPONENTS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export function modelFromGlb(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
  const jsonLength = buffer.readUInt32LE(12), json = JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength));
  const packed = (json.extensionsRequired ?? []).filter((e) => /draco|meshopt/i.test(e));
  if (packed.length) throw new Error('compressed GLB is not supported: ' + packed.join(', '));
  const bin = buffer.subarray(28 + jsonLength);
  const read = (i) => {
    const a = json.accessors[i], view = json.bufferViews[a.bufferView], Type = COMPONENTS[a.componentType], width = WIDTH[a.type];
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), tight = width * Type.BYTES_PER_ELEMENT, stride = view.byteStride ?? tight;
    const out = new (a.normalized ? Float32Array : Type)(a.count * width);
    const raw = new Uint8Array(tight), values = new Type(raw.buffer), scale = a.normalized ? 1 / (2 ** (Type.BYTES_PER_ELEMENT * 8 - (/^Int/.test(Type.name) ? 1 : 0)) - 1) : 1;
    for (let j = 0; j < a.count; j++) {
      bin.copy(raw, 0, start + j * stride, start + j * stride + tight);
      for (let k = 0; k < width; k++) out[j * width + k] = a.normalized ? Math.max(-1, values[k] * scale) : values[k];
    }
    return out;
  };
  const warnings = new Set(), images = new Map();
  const image = (i) => {
    if (!images.has(i)) {
      const view = json.bufferViews[json.images[i].bufferView];
      images.set(i, view ? decodeImage(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)) : CHECKER);
    }
    return images.get(i);
  };
  const materials = (json.materials ?? [{}]).map((m) => {
    const pbr = m.pbrMetallicRoughness ?? {}, base = pbr.baseColorFactor ?? [1, 1, 1, 1], metal = pbr.metallicFactor ?? 1, rough = pbr.roughnessFactor ?? 1;
    const blend = m.alphaMode === 'BLEND';
    return {
      name: m.name ?? '', shader: 'glTF', colour: base.slice(0, 3).map(toSrgb), alpha: base[3],
      diffuse: pbr.baseColorTexture ? image(json.textures[pbr.baseColorTexture.index].source) : null,
      ambient: 0.4, sun: 0.4, specular: (1 - rough) * 0.8, exponent: 10 + (1 - rough) ** 2 * 200, emissive: 0,
      fresnelC: 0.04 + metal * 0.2, fresnelEXP: 4, fresnelMax: (1 - rough) * 0.6, maps: null, detail: null,
      blend, cut: m.alphaMode === 'MASK' ? m.alphaCutoff ?? 0.5 : 0, cutFrom: null, doubleSided: !!m.doubleSided,
    };
  });
  const plain = materials.length;
  materials.push({ ...materials[0], name: 'default', colour: [0.8, 0.8, 0.8], diffuse: null, alpha: 1, blend: false, cut: 0 });
  const meshes = [], dummies = new Map();
  const local = (n) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], s = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0];
    return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1];
  };
  const visit = (i, parent, under) => {
    const node = json.nodes[i], world = multiply(local(node), parent), chain = [...under, node.name ?? '#' + i];
    dummies.set(chain.at(-1), [world[12], world[13], world[14]]);
    for (const prim of json.meshes?.[node.mesh]?.primitives ?? []) {
      if ((prim.mode ?? 4) !== 4) { warnings.add('skipped a primitive that is not a triangle list in ' + chain.at(-1)); continue; }
      const positions = read(prim.attributes.POSITION), count = positions.length / 3;
      const index = prim.indices === undefined ? Uint32Array.from({ length: count }, (_, k) => k) : read(prim.indices);
      const { p, n } = toWorld(world, positions, prim.attributes.NORMAL === undefined ? null : read(prim.attributes.NORMAL));
      const material = materials[prim.material ?? plain];
      meshes.push({ name: chain.at(-1), path: chain, p, n, uv: prim.attributes.TEXCOORD_0 === undefined ? null : read(prim.attributes.TEXCOORD_0), index, material, transparent: material.blend });
    }
    for (const child of node.children ?? []) visit(child, world, chain);
  };
  for (const i of json.scenes[json.scene ?? 0].nodes) visit(i, IDENTITY, []);
  return { meshes, dummies, warnings };
}

// ---------------------------------------------------------------- cameras
function boundsOf(meshes) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (let i = 0; i < m.p.length; i++) { const k = i % 3; if (m.p[i] < lo[k]) lo[k] = m.p[i]; if (m.p[i] > hi[k]) hi[k] = m.p[i]; }
  return lo[0] > hi[0] ? null : { lo, hi, centre: lo.map((v, k) => (v + hi[k]) / 2), size: hi.map((v, k) => v - lo[k]) };
}
const corners = ({ lo, hi }) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);

function lookAt(eye, target, fov, up = [0, 1, 0]) {
  const back = unit(sub(eye, target)), right = unit(cross(up, back)), top = cross(back, right);
  return { eye, right, top, back, fov };
}
/** A camera that looks from a direction and fills the picture with the box. */
function frame(box, from, aspect, { fov = 14, margin = 1.08, up } = {}) {
  const probe = lookAt(add(box.centre, unit(from)), box.centre, fov, up), t = Math.tan((fov * Math.PI) / 360);
  let distance = 0;
  for (const c of corners(box)) {
    const d = sub(c, box.centre), z = dot(d, probe.back);
    distance = Math.max(distance, z + (Math.abs(dot(d, probe.right)) * margin) / (t * aspect), z + (Math.abs(dot(d, probe.top)) * margin) / t);
  }
  return lookAt(add(box.centre, unit(from).map((v) => v * distance)), box.centre, fov, up);
}

/** All named cameras, worked out from the meshes and nodes of the model. aspect = width / height. */
export function cameras(model, { aspect = 1.6, eye } = {}) {
  const all = boundsOf(model.meshes);
  if (!all) throw new Error('nothing to draw');
  const at = (x, y, z) => [all.centre[0] + x * all.size[0], all.lo[1] + y * all.size[1], all.centre[2] + z * all.size[2]];
  const region = (centre, half) => ({ lo: sub(centre, half), hi: add(centre, half), centre });

  const steer = model.dummies.get('STEER_HR');
  const seat = eye ?? (steer ? add(steer, [0, 0.265, -0.435]) : at(0.2, 0.8, -0.03));

  const inWheel = model.meshes.filter((m) => m.path.includes('WHEEL_LF'));
  const tyres = inWheel.length ? inWheel : model.meshes.filter((m) => /(tyre|wheel)[^,]*(_fl|_lf)|(_fl|_lf)[^,]*(tyre|wheel)/i.test(m.name) && !/steer/i.test(m.name));
  const wheel = boundsOf(tyres) ?? region(at(0.42, 0.22, 0.32), [0.33, 0.33, 0.33]);

  // The head lamp on the car's left: the low beam by name, else lamp glass within the front eighth of the car.
  const front = (m) => { const b = boundsOf([m]); return b && b.centre[2] > all.hi[2] - 0.13 * all.size[2] && b.centre[0] > all.centre[0] + 0.15 * all.size[0] && b.centre[1] > all.lo[1] + 0.35 * all.size[1]; };
  const beam = model.meshes.filter((m) => /LOW_BEAM_L(?![A-Z])/.test(m.name));
  const lit = beam.length ? beam : model.meshes.filter((m) => (/lamp_head/i.test(m.name) || /^EXT_(Lamp|Glass_Lamps)|^lens|^lamp/i.test(m.material.name)) && front(m));
  const found = boundsOf(lit);
  // A single small lens is too close a picture: show at least 36 x 26 x 30 cm around it.
  const lamp = found ? region(found.centre, found.size.map((v, k) => Math.max(v / 2, [0.18, 0.13, 0.15][k]))) : region(at(0.34, 0.48, 0.43), [0.2, 0.15, 0.2]);

  return {
    front: frame(all, [0, 0, 1], aspect),
    left: frame(all, [1, 0, 0], aspect),
    right: frame(all, [-1, 0, 0], aspect),
    rear: frame(all, [0, 0, -1], aspect),
    front34: frame(all, [0.75, 0.28, 0.85], aspect, { fov: 24 }),
    rear34: frame(all, [-0.75, 0.32, -0.85], aspect, { fov: 24 }),
    top: frame(all, [0, 1, 0], aspect, { up: [1, 0, 0] }),
    // Under the car is dark: brighten that picture.
    under: { ...frame(all, [0, -1, 0], aspect, { up: [-1, 0, 0] }), exposure: 3 },
    eye: lookAt(seat, add(seat, [0, -0.14, 1]), 62),
    wheel: frame(wheel, [1, 0.08, 0.35], aspect, { fov: 22, margin: 1.15 }),
    lamp: frame(lamp, [0.5, 0.15, 1], aspect, { fov: 20, margin: 1.35 }),
  };
}

// ---------------------------------------------------------------- drawing
const NEAR = 0.03;

/**
 * One picture. Returns { w, h, rgb, turned } where turned counts, per mesh, the pixels painted magenta.
 * turned: true paints magenta every back face that shows (a hole in the game) and every face whose winding
 * disagrees with its normals (lit wrongly in the game).
 */
export function render(model, camera, { width = 1600, height = 1000, scale = 2, turned = false, paper = PAPER } = {}) {
  const W = width * scale, H = height * scale, size = W * H;
  // depth holds 1 / distance, so 0 is the far background and larger is nearer.
  const depth = new Float32Array(size), owner = new Int32Array(size).fill(-1), corner = new Float32Array(size * 2), flags = new Uint8Array(size);
  const colour = new Uint8Array(size * 3);
  for (let i = 0; i < size; i++) colour.set(paper, i * 3);
  const f = H / 2 / Math.tan((camera.fov * Math.PI) / 360), { eye, right, top, back } = camera;
  const light = unit([0, 1, 2].map((k) => back[k] * 0.55 - right[k] * 0.35 + (k === 1 ? 0.8 : 0)));

  const view = model.meshes.map((m) => {
    const v = new Float64Array(m.p.length);
    for (let i = 0; i < m.p.length; i += 3) {
      const x = m.p[i] - eye[0], y = m.p[i + 1] - eye[1], z = m.p[i + 2] - eye[2];
      v[i] = x * right[0] + y * right[1] + z * right[2];
      v[i + 1] = x * top[0] + y * top[1] + z * top[2];
      v[i + 2] = -(x * back[0] + y * back[1] + z * back[2]);
    }
    return v;
  });

  // Screen triangles of one mesh triangle, cut at the near plane. A vertex is [sx, sy, 1/z, b1, b2].
  const clip = (mesh, t) => {
    const v = view[mesh], m = model.meshes[mesh];
    let poly = [0, 1, 2].map((k) => { const i = m.index[t * 3 + k] * 3; return [v[i], v[i + 1], v[i + 2], k === 1 ? 1 : 0, k === 2 ? 1 : 0]; });
    if (poly[0][2] < NEAR || poly[1][2] < NEAR || poly[2][2] < NEAR) {
      const out = [];
      for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length];
        if (a[2] >= NEAR) out.push(a);
        if ((a[2] >= NEAR) !== (b[2] >= NEAR)) { const s = (NEAR - a[2]) / (b[2] - a[2]); out.push(a.map((x, j) => x + (b[j] - x) * s)); }
      }
      poly = out;
    }
    return poly.map((p) => [W / 2 + (f * p[0]) / p[2], H / 2 - (f * p[1]) / p[2], 1 / p[2], p[3], p[4]]);
  };

  // Calls visit(pixel, inverse depth, b1, b2) for every covered pixel nearer than what is there.
  const fill = (a, b, c, area, visit) => {
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), x1 = Math.min(W - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), y1 = Math.min(H - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const u = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, v = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w = 1 - u - v;
      if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue;
      const q = u * a[2] + v * b[2] + w * c[2], k = y * W + x;
      if (q <= depth[k]) continue;
      visit(k, q, (u * a[2] * a[3] + v * b[2] * b[3] + w * c[2] * c[3]) / q, (u * a[2] * a[4] + v * b[2] * b[4] + w * c[2] * c[4]) / q);
    }
  };

  // 1 is a back face, 2 winding against the normals.
  const facing = (m, t, area) => {
    let bits = area > 0 ? 1 : 0;
    if (m.n) {
      const i = m.index[t * 3] * 3, j = m.index[t * 3 + 1] * 3, k = m.index[t * 3 + 2] * 3, p = m.p, n = m.n;
      const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2], vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
      if ((uy * vz - uz * vy) * (n[i] + n[j] + n[k]) + (uz * vx - ux * vz) * (n[i + 1] + n[j + 1] + n[k + 1]) + (ux * vy - uy * vx) * (n[i + 2] + n[j + 2] + n[k + 2]) < 0) bits |= 2;
    }
    return bits;
  };

  const texel = new Float64Array(4), extra = new Float64Array(4);
  const sky = (y) => (y > 0 ? [0.62 + 0.3 * (1 - y), 0.68 + 0.26 * (1 - y), 0.8 + 0.16 * (1 - y)] : [0.22 + 0.1 * (1 + y), 0.21 + 0.1 * (1 + y), 0.2 + 0.1 * (1 + y)]);
  const uvAt = (m, t, b1, b2) => {
    if (!m.uv) return [0, 0];
    const i = m.index[t * 3] * 2, j = m.index[t * 3 + 1] * 2, k = m.index[t * 3 + 2] * 2, b0 = 1 - b1 - b2;
    return [m.uv[i] * b0 + m.uv[j] * b1 + m.uv[k] * b2, m.uv[i + 1] * b0 + m.uv[j + 1] * b1 + m.uv[k + 1] * b2];
  };
  const alphaOf = (m, t, b1, b2) => {
    const mat = m.material, map = mat.cutFrom ?? mat.diffuse;
    if (!map) return mat.alpha ?? 1;
    const [u, v] = uvAt(m, t, b1, b2);
    return sample(map, u, v, extra)[3] * (mat.alpha ?? 1);
  };
  // Colour 0..1 and opacity of one point of a triangle.
  const shade = (m, t, b1, b2, backFace) => {
    const mat = m.material, b0 = 1 - b1 - b2;
    const i = m.index[t * 3] * 3, j = m.index[t * 3 + 1] * 3, k = m.index[t * 3 + 2] * 3;
    const point = [0, 1, 2].map((a) => m.p[i + a] * b0 + m.p[j + a] * b1 + m.p[k + a] * b2);
    let normal = m.n ? unit([0, 1, 2].map((a) => m.n[i + a] * b0 + m.n[j + a] * b1 + m.n[k + a] * b2)) : unit(cross([0, 1, 2].map((a) => m.p[j + a] - m.p[i + a]), [0, 1, 2].map((a) => m.p[k + a] - m.p[i + a])));
    if (backFace) normal = normal.map((x) => -x);
    const toEye = unit(sub(eye, point)), nv = dot(normal, toEye);
    const [u, v] = uvAt(m, t, b1, b2);
    let base = mat.colour, alpha = mat.alpha ?? 1;
    if (mat.diffuse) {
      sample(mat.diffuse, u, v, texel);
      base = [texel[0] * mat.colour[0], texel[1] * mat.colour[1], texel[2] * mat.colour[2]];
      if (mat.detail) {
        const mask = texel[3];
        sample(mat.detail, u * mat.detailScale, v * mat.detailScale, extra);
        base = base.map((x, a) => x * (mask + extra[a] * (1 - mask)));
      } else alpha *= texel[3];
    }
    let spec = 1, gloss = 1, mirror = 1;
    if (mat.maps) { sample(mat.maps, u, v, extra); spec = extra[0]; gloss = extra[1]; mirror = extra[2]; }
    const lambert = Math.max(0, dot(normal, light)), hemi = 0.8 + 0.3 * normal[1];
    const lit = mat.ambient * hemi * 1.45 + mat.sun * (lambert * 1.15 + Math.max(0, nv) * 0.3) + mat.emissive;
    const half = unit(add(light, toEye)), shine = mat.specular * spec * 0.35 * Math.max(0, dot(normal, half)) ** Math.max(1, mat.exponent * gloss);
    const amount = Math.max(0, Math.min(mat.fresnelMax, mat.fresnelC + (1 - Math.max(0, nv)) ** Math.max(0.1, mat.fresnelEXP))) * mirror;
    const env = amount > 0 ? sky(2 * nv * normal[1] - toEye[1]) : [0, 0, 0];
    const rgb = [0, 1, 2].map((a) => Math.max(0, Math.min(1, base[a] * lit * (1 - amount * 0.6) + env[a] * amount + shine)));
    return { rgb, alpha: mat.blend ? Math.min(1, alpha + amount * 0.5 + shine) : 1 };
  };

  // Pass 1: which opaque triangle is seen at each pixel.
  const first = []; let total = 0;
  for (const m of model.meshes) { first.push(total); total += m.index.length / 3; }
  model.meshes.forEach((m, mi) => {
    if (m.transparent) return;
    const count = m.index.length / 3, cut = m.material.cut;
    for (let t = 0; t < count; t++) {
      const poly = clip(mi, t);
      for (let s = 2; s < poly.length; s++) {
        const a = poly[0], b = poly[s - 1], c = poly[s];
        const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        if (!(Math.abs(area) > 1e-9)) continue;
        // Screen y points down, so a face turned to the camera has a negative area.
        if (area > 0 && !m.material.doubleSided && !turned) continue;
        const bits = facing(m, t, area);
        fill(a, b, c, area, (k, q, b1, b2) => {
          if (cut && alphaOf(m, t, b1, b2) < cut) return;
          depth[k] = q; owner[k] = first[mi] + t; corner[k * 2] = b1; corner[k * 2 + 1] = b2; flags[k] = bits;
        });
      }
    }
  });

  // Pass 2: shade.
  const counts = new Map();
  let mesh = 0;
  for (let k = 0; k < size; k++) {
    const id = owner[k];
    if (id < 0) continue;
    while (id < first[mesh]) mesh--;
    while (mesh + 1 < first.length && id >= first[mesh + 1]) mesh++;
    const m = model.meshes[mesh], bits = flags[k], backFace = !!(bits & 1);
    if (turned && ((backFace && !m.material.doubleSided) || bits & 2)) {
      colour.set(MAGENTA, k * 3);
      counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
      continue;
    }
    const { rgb } = shade(m, id - first[mesh], corner[k * 2], corner[k * 2 + 1], backFace && m.material.doubleSided);
    for (let a = 0; a < 3; a++) colour[k * 3 + a] = (camera.exposure ? 1 - (1 - rgb[a]) ** camera.exposure : rgb[a]) * 255 + 0.5;
  }

  // Pass 3: glass, far to near, tested against the opaque depth but not written into it.
  const glass = [];
  model.meshes.forEach((m, mi) => {
    if (!m.transparent) return;
    for (let t = 0; t < m.index.length / 3; t++) {
      let z = 0;
      for (let c = 0; c < 3; c++) z += view[mi][m.index[t * 3 + c] * 3 + 2];
      glass.push({ mi, t, z });
    }
  });
  glass.sort((a, b) => b.z - a.z);
  for (const { mi, t } of glass) {
    const m = model.meshes[mi], poly = clip(mi, t);
    for (let s = 2; s < poly.length; s++) {
      const a = poly[0], b = poly[s - 1], c = poly[s];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (!(Math.abs(area) > 1e-9) || (area > 0 && !m.material.doubleSided)) continue;
      fill(a, b, c, area, (k, q, b1, b2) => {
        const { rgb, alpha } = shade(m, t, b1, b2, area > 0);
        for (let x = 0; x < 3; x++) colour[k * 3 + x] = colour[k * 3 + x] * (1 - alpha) + rgb[x] * 255 * alpha + 0.5;
      });
    }
  }

  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let a = 0; a < 3; a++) {
    let sum = 0;
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) sum += colour[((y * scale + j) * W + x * scale + i) * 3 + a];
    rgb[(y * width + x) * 3 + a] = Math.round(sum / (scale * scale));
  }
  return { w: width, h: height, rgb, turned: counts };
}

// ---------------------------------------------------------------- command line
const USAGE = `usage:
  node tools/render.mjs                                   the built car, into build/pictures
  node tools/render.mjs <car.kn5 | model.glb> --out <folder> [options]
    --views <list>      comma list of ${VIEWS.join(', ')} (default: all)
    --size <WxH>        picture size, default 1600x1000
    --turned            paint turned faces magenta and list the meshes
    --skin <folder>     files with the name of a texture replace it
    --textures <kn5>    take missing textures from this file (LOD files have none; found by name if left out)
    --compare <glb>     the same camera on a second model, on the right of each picture
    --show <names>      comma list of inactive nodes to draw, for example COCKPIT_LR
    --hide <names>      comma list of nodes to leave out
    --eye <x,y,z>       driver eye position in metres`;

export async function main(argv) {
  const { values: o, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    out: { type: 'string' }, views: { type: 'string' }, size: { type: 'string', default: '1600x1000' }, turned: { type: 'boolean', default: false },
    skin: { type: 'string' }, textures: { type: 'string' }, compare: { type: 'string' }, show: { type: 'string' }, hide: { type: 'string' }, eye: { type: 'string' }, help: { type: 'boolean' },
  } });
  // With no file (npm run build): every view of the built car, plain and with turned faces, plus each skin found.
  if (!o.help && !positionals.length) {
    const root = fileURLToPath(new URL('..', import.meta.url)), id = 'asus_mini_jcw_r56';
    const folder = path.join(root, 'build', 'content', 'cars', id), car = path.join(folder, id + '.kn5'), out = o.out ?? path.join(root, 'build', 'pictures');
    if (!fs.existsSync(car)) throw new Error('no built car at ' + path.relative(process.cwd(), car));
    const pass = ['--size', o.size];
    await main([car, '--out', out, ...pass]);
    await main([car, '--out', out, ...pass, '--turned']);
    const skins = path.join(folder, 'skins');
    for (const skin of fs.existsSync(skins) ? fs.readdirSync(skins, { withFileTypes: true }).filter((d) => d.isDirectory()) : []) {
      await main([car, '--out', path.join(out, 'skin_' + skin.name), ...pass, '--skin', path.join(skins, skin.name), '--views', 'front34,rear34,left,right']);
    }
    return 0;
  }
  if (o.help || positionals.length !== 1 || !o.out) { console.log(USAGE); return o.help ? 0 : 1; }
  const [input] = positionals, list = (s) => (s ? s.split(',').filter(Boolean) : []);
  const [width, height] = o.size.split('x').map(Number);
  if (!(width > 0 && height > 0)) throw new Error('bad --size ' + o.size);
  const views = o.views ? list(o.views).map((v) => ALIASES[v] ?? v) : VIEWS;
  for (const v of views) if (!VIEWS.includes(v)) throw new Error('unknown view ' + v);
  const eye = o.eye ? o.eye.split(',').map(Number) : undefined;
  if (eye && !(eye.length === 3 && eye.every(Number.isFinite))) throw new Error('bad --eye ' + o.eye);
  if (o.skin && !fs.statSync(o.skin).isDirectory()) throw new Error('--skin is not a folder');

  let model;
  if (/\.glb$/i.test(input)) model = modelFromGlb(fs.readFileSync(input));
  else {
    const { readKn5 } = await import('./kn5.mjs');
    const scene = readKn5(fs.readFileSync(input));
    let from = o.textures;
    const sibling = input.replace(/_lod_[a-z]\.kn5$/i, '.kn5');
    if (!from && !scene.textures?.length && sibling !== input && fs.existsSync(sibling)) from = sibling;
    model = modelFromScene(scene, { skin: o.skin, textures: from ? readKn5(fs.readFileSync(from)).textures : undefined, show: list(o.show), hide: list(o.hide) });
  }
  const other = o.compare ? modelFromGlb(fs.readFileSync(o.compare)) : null;

  const all = cameras(model, { aspect: width / height, eye });
  fs.mkdirSync(o.out, { recursive: true });
  const triangles = (m) => m.meshes.reduce((n, x) => n + x.index.length / 3, 0);
  console.log(`${path.basename(input)}: ${model.meshes.length} meshes, ${triangles(model)} triangles drawn`);
  if (other) console.log(`${path.basename(o.compare)} (right side): ${other.meshes.length} meshes, ${triangles(other)} triangles`);
  for (const view of views) {
    let picture = render(model, all[view], { width, height, turned: o.turned });
    const bad = [...picture.turned].sort((a, b) => b[1] - a[1]);
    if (other) picture = beside(picture, render(other, all[view], { width, height }));
    const file = path.join(o.out, view + (o.turned ? '_turned' : '') + '.png');
    savePicture(file, picture);
    console.log(file + (o.turned ? `: ${bad.reduce((n, x) => n + x[1], 0)} magenta samples` + (bad.length ? ' (' + bad.slice(0, 8).map(([n, c]) => n + ' ' + c).join(', ') + ')' : '') : ''));
  }
  if (model.textures && o.skin) console.log('textures replaced by the skin: ' + ([...model.textures.replaced].join(', ') || 'none'));
  for (const w of [...model.warnings, ...(other?.warnings ?? [])]) console.log('WARNING: ' + w);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error('error: ' + error.message); process.exitCode = 1; });
}
