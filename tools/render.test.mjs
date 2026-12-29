// Tests of tools/render.mjs on a small scene made here. Run: node --test tools/render.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAGENTA, PAPER, VIEWS, cameras, decodeImage, modelFromGlb, modelFromScene, render } from './render.mjs';

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const small = { width: 120, height: 80, scale: 1 };
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'render-test-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

/** A PNG of w x h pixels, from a list of RGBA values. */
function png(w, h, pixels) {
  return execFileSync('magick', ['-size', w + 'x' + h, '-depth', '8', 'rgba:-', 'png32:-'], { input: Buffer.from(pixels.flat()) });
}
const solid = (rgba) => png(2, 2, [rgba, rgba, rgba, rgba]);
const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], BLUE = [0, 0, 255, 255];

// Flat lighting: only ambient, so colours stay close to the texture.
function material(name, texture, extra = {}) {
  return { name, shader: 'ksPerPixel', blend: 0, alphaTest: 0, depthMode: 0, props: [{ name: 'ksAmbient', a: 0.7 }, { name: 'ksDiffuse', a: 0 }], maps: [{ name: 'txDiffuse', slot: 0, texture }], ...extra };
}
/** A rectangle in the plane z, facing +Z (towards the front camera). u grows to +X, v grows downward. */
function quad(name, mat, { x = [-0.5, 0.5], y = [0, 1], z = 0, turnWinding = false, turnNormals = false, transparent = false } = {}) {
  const positions = Float32Array.from([x[0], y[0], z, x[1], y[0], z, x[1], y[1], z, x[0], y[1], z]);
  const normals = Float32Array.from([0, 1, 2, 3].flatMap(() => [0, 0, turnNormals ? -1 : 1]));
  const uvs = Float32Array.from([0, 1, 1, 1, 1, 0, 0, 0]);
  const indices = Uint16Array.from(turnWinding ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  return { type: 2, name, active: true, visible: true, renderable: true, transparent, positions, normals, uvs, indices, material: mat, children: [] };
}
const dummy = (name, children, extra = {}) => ({ type: 1, name, active: true, matrix: identity, children, ...extra });
const scene = (materials, textures, children) => ({ version: 5, materials, textures: textures.map(([name, data]) => ({ name, data, active: 1 })), root: dummy('root', children) });
const pixel = (picture, x, y) => [...picture.rgb.subarray((y * picture.w + x) * 3, (y * picture.w + x) * 3 + 3)];
const is = (rgb, channel) => rgb[channel] > 80 && rgb.every((v, i) => i === channel || v < 40);

const redScene = (options) => scene([material('red', 'red.png')], [['red.png', solid(RED)]], [quad('q', 0, options)]);
const front = (model) => cameras(model, { aspect: 1.5 }).front;

test('a face turned to the camera is drawn, a back face is not', () => {
  const seen = modelFromScene(redScene());
  assert.ok(is(pixel(render(seen, front(seen), small), 60, 40), 0));
  const away = modelFromScene(redScene({ turnWinding: true, turnNormals: true }));
  assert.deepEqual(pixel(render(away, front(away), small), 60, 40), PAPER);
});

test('turned faces are magenta and counted', () => {
  for (const options of [{ turnWinding: true, turnNormals: true }, { turnNormals: true }, { turnWinding: true }]) {
    const model = modelFromScene(redScene(options));
    const picture = render(model, front(model), { ...small, turned: true });
    assert.deepEqual(pixel(picture, 60, 40), MAGENTA, JSON.stringify(options));
    assert.ok(picture.turned.get('q') > 1000);
  }
  const good = modelFromScene(redScene());
  assert.equal(render(good, front(good), { ...small, turned: true }).turned.size, 0);
});

test('+X is on the right from the front and on the left from the rear, v runs downward', () => {
  // Texture: top left red, top right green, bottom left blue, bottom right white.
  const s = scene([material('m', 't.png')], [['t.png', png(2, 2, [RED, GREEN, BLUE, [255, 255, 255, 255]])]], [quad('q', 0)]);
  const model = modelFromScene(s), camera = cameras(model, { aspect: 1.5 });
  const seen = render(model, camera.front, small);
  assert.ok(is(pixel(seen, 45, 22), 0), 'u 0 v 0 is -X top');
  assert.ok(is(pixel(seen, 75, 22), 1), 'u 1 v 0 is +X top');
  assert.ok(is(pixel(seen, 45, 58), 2), 'u 0 v 1 is -X bottom');
  // From behind the same quad is a back face.
  assert.deepEqual(pixel(render(model, camera.rear, small), 45, 22), PAPER);
});

test('the nearer face wins and glass lets it through', () => {
  const materials = [material('red', 'red.png'), material('green', 'green.png'), material('glass', 'half.png', { blend: 1 })];
  const textures = [['red.png', solid(RED)], ['green.png', solid(GREEN)], ['half.png', solid([0, 0, 255, 128])]];
  const opaque = modelFromScene(scene(materials, textures, [quad('near', 1, { z: 0.2 }), quad('far', 0)]));
  assert.ok(is(pixel(render(opaque, front(opaque), small), 60, 40), 1));
  const glazed = modelFromScene(scene(materials, textures, [quad('far', 0), quad('pane', 2, { z: 0.2, transparent: true })]));
  const [r, g, b] = pixel(render(glazed, front(glazed), small), 60, 40);
  assert.ok(r > 40 && b > 40 && g < 10, 'mix of red and blue: ' + [r, g, b]);
  assert.equal(glazed.warnings.size, 0);
});

test('alpha test leaves holes', () => {
  const cut = material('cut', 'holes.png', { shader: 'ksPerPixelAT', alphaTest: 1 });
  const model = modelFromScene(scene([cut], [['holes.png', png(2, 1, [RED, [0, 0, 0, 0]])]], [quad('q', 0)]));
  const picture = render(model, front(model), small);
  assert.ok(is(pixel(picture, 45, 40), 0));
  assert.deepEqual(pixel(picture, 75, 40), PAPER);
});

test('a skin file replaces the texture of the same name', () => {
  const skin = fs.mkdtempSync(path.join(temp, 'skin-'));
  fs.writeFileSync(path.join(skin, 'red.png'), solid(GREEN));
  const model = modelFromScene(redScene(), { skin });
  assert.ok(is(pixel(render(model, front(model), small), 60, 40), 1));
  assert.deepEqual([...model.textures.replaced], ['red.png']);
});

test('DDS textures are read', () => {
  const file = path.join(temp, 'blue.dds');
  execFileSync('magick', ['-size', '8x8', 'xc:#0000ff', '-define', 'dds:compression=dxt1', file]);
  const image = decodeImage(fs.readFileSync(file));
  assert.deepEqual([image.w, image.h, ...image.data.subarray(0, 4)], [8, 8, 0, 0, 255, 255]);
});

test('missing textures and broken flags are reported', () => {
  const model = modelFromScene(scene([material('m', 'nowhere.dds', { blend: 1 })], [], [quad('q', 0)]));
  assert.deepEqual([...model.warnings].sort(), ['mesh q: material blends but the mesh is not marked transparent', 'missing texture nowhere.dds']);
});

test('inactive nodes are left out unless asked for, and dummy matrices move their meshes', () => {
  const moved = [...identity];
  moved[12] = 2;
  const s = scene([material('red', 'red.png')], [['red.png', solid(RED)]], [dummy('WHEEL_LF', [quad('q', 0)], { matrix: moved }), dummy('COCKPIT_LR', [quad('low', 0)], { active: false })]);
  const model = modelFromScene(s);
  assert.deepEqual(model.meshes.map((m) => m.name), ['q']);
  assert.equal(model.meshes[0].p[0], 1.5);
  assert.deepEqual(modelFromScene(s, { show: ['COCKPIT_LR'] }).meshes.map((m) => m.name), ['q', 'low']);
});

/** A closed box seen from outside, one material. */
function box(name, lo, hi, mat) {
  const corner = (i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  const faces = [[1, 3, 7, 5, [1, 0, 0]], [0, 4, 6, 2, [-1, 0, 0]], [2, 6, 7, 3, [0, 1, 0]], [0, 1, 5, 4, [0, -1, 0]], [4, 5, 7, 6, [0, 0, 1]], [0, 2, 3, 1, [0, 0, -1]]];
  const mesh = quad(name, mat);
  mesh.positions = Float32Array.from(faces.flatMap((f) => f.slice(0, 4).flatMap(corner)));
  mesh.normals = Float32Array.from(faces.flatMap((f) => [f[4], f[4], f[4], f[4]].flat()));
  mesh.uvs = new Float32Array(48);
  mesh.indices = Uint16Array.from(faces.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
  return mesh;
}

test('a closed body has no turned face in any view, and every view draws it', () => {
  const s = scene([material('red', 'red.png')], [['red.png', solid(RED)]], [box('body', [-0.8, 0.2, -1.8], [0.8, 1.4, 1.8], 0)]);
  const model = modelFromScene(s), all = cameras(model, { aspect: 1.5 });
  assert.deepEqual(Object.keys(all), VIEWS);
  for (const view of VIEWS) {
    const picture = render(model, all[view], { ...small, turned: true });
    // The driver sits inside the box, so there every face is a back face.
    if (view === 'eye') { assert.ok(picture.turned.get('body') > 0.99 * 120 * 80, 'near plane cuts, nothing is lost'); continue; }
    assert.equal(picture.turned.size, 0, view);
    let drawn = 0;
    for (let i = 0; i < 120 * 80; i++) if (picture.rgb[i * 3] !== PAPER[0]) drawn++;
    assert.ok(drawn > 500, view + ' drew ' + drawn);
  }
});

test('the driver eye follows the steering wheel and the wheel camera follows WHEEL_LF', () => {
  const at = (x, y, z) => { const m = [...identity]; m[12] = x; m[13] = y; m[14] = z; return m; };
  const s = scene([material('red', 'red.png')], [['red.png', solid(RED)]], [
    box('body', [-0.8, 0.2, -1.8], [0.8, 1.4, 1.8], 0),
    dummy('STEER_HR', [], { matrix: at(0.346, 0.865, 0.235) }),
    dummy('WHEEL_LF', [box('tyre', [-0.1, -0.3, -0.3], [0.1, 0.3, 0.3], 0)], { matrix: at(0.75, 0.3, 1.25) }),
  ]);
  const all = cameras(modelFromScene(s), { aspect: 1.5 });
  all.eye.eye.forEach((v, k) => assert.ok(Math.abs(v - [0.346, 1.13, -0.2][k]) < 1e-9));
  assert.ok(all.wheel.eye[0] > 0.75 && Math.hypot(all.wheel.eye[0] - 0.75, all.wheel.eye[1] - 0.3, all.wheel.eye[2] - 1.25) < 4);
});

/** The smallest GLB with one red triangle facing +Z, moved by its node. */
function triangleGlb() {
  const positions = Buffer.from(Float32Array.from([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]).buffer), indices = Buffer.from(Uint16Array.from([0, 1, 2, 0]).buffer);
  const bin = Buffer.concat([positions, indices]);
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'tri', mesh: 0, translation: [0, 0.5, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }], buffers: [{ byteLength: bin.length }],
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const word = (...values) => Buffer.from(Uint32Array.from(values).buffer);
  return Buffer.concat([Buffer.from('glTF'), word(2, 28 + text.length + bin.length, text.length, 0x4e4f534a), text, word(bin.length, 0x004e4942), bin]);
}

test('a GLB is drawn with the same camera', () => {
  const model = modelFromGlb(triangleGlb());
  assert.equal(model.meshes[0].p[1], 0.5);
  const picture = render(model, front(model), small);
  const [r, g, b] = pixel(picture, 60, 50);
  assert.ok(r > 80 && g < 60 && b < 60, String([r, g, b]));
});

const kn5 = fs.existsSync(new URL('./kn5.mjs', import.meta.url));
test('command line: a KN5 written by tools/kn5.mjs is drawn, with compare, skin and magenta', { skip: !kn5 && 'tools/kn5.mjs is not there yet' }, async () => {
  const { writeKn5 } = await import('./kn5.mjs');
  const mesh = box('body', [-0.8, 0.2, -1.8], [0.8, 1.4, 1.8], 0);
  Object.assign(mesh, { tangents: new Float32Array(mesh.positions.length), castShadows: true, layer: 0, lodIn: 0, lodOut: 0, sphere: [0, 0.8, 0, 2.3] });
  const file = path.join(temp, 'car.kn5'), glb = path.join(temp, 'source.glb'), out = path.join(temp, 'out'), skin = fs.mkdtempSync(path.join(temp, 'skin-'));
  fs.writeFileSync(file, writeKn5(scene([material('red', 'red.png')], [['red.png', solid(RED)]], [mesh])));
  fs.writeFileSync(glb, triangleGlb());
  fs.writeFileSync(path.join(skin, 'red.png'), solid(GREEN));
  const log = execFileSync('node', [fileURLToPath(new URL('./render.mjs', import.meta.url)), file, '--out', out, '--views', 'front,side_left', '--size', '120x80', '--turned', '--skin', skin, '--compare', glb], { encoding: 'utf8' });
  assert.match(log, /textures replaced by the skin: red\.png/);
  assert.match(log, /front_turned\.png: 0 magenta samples/);
  const image = decodeImage(fs.readFileSync(path.join(out, 'front_turned.png')));
  assert.deepEqual([image.w, image.h], [248, 80]);
  assert.ok(fs.existsSync(path.join(out, 'left_turned.png')));
});
