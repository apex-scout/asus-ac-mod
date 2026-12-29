import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { computeSphere, computeTangents, readKn5, writeKn5 } from './kn5.mjs';

const CHECKER = join(dirname(fileURLToPath(import.meta.url)), 'check_kn5.py');
const work = mkdtempSync(join(tmpdir(), 'kn5-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

const python = (...args) => spawnSync('python3', ['-I', CHECKER, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

// ---------------------------------------------------------------- a small stand in car, made in code

function dds(size = 4) {
  const b = Buffer.alloc(128 + size * size * 4, 200);
  b.fill(0, 0, 128);
  b.write('DDS ', 0, 'latin1');
  [[4, 124], [8, 0x100f], [12, size], [16, size], [20, size * 4], [76, 32], [80, 0x41], [88, 32],
    [92, 0x00ff0000], [96, 0x0000ff00], [100, 0x000000ff], [104, 0xff000000], [108, 0x1000]]
    .forEach(([at, v]) => b.writeUInt32LE(v >>> 0, at));
  return b;
}

const BASE = ['ksAmbient', 'ksDiffuse', 'ksSpecular', 'ksSpecularEXP', 'ksEmissive', 'ksAlphaRef'];
const FRESNEL = ['fresnelC', 'fresnelEXP', 'fresnelMaxLevel', 'isAdditive'];
const MULTI = ['nmObjectSpace', 'useDetail', 'detailUVMultiplier', 'shadowBiasMult', 'damageZones', 'dirt', 'sunSpecular', 'sunSpecularEXP'];

function material(name, shader, props, samplers, blend = 0) {
  return {
    name, shader, blend, alphaTest: false, depthMode: 0,
    props: props.map((p) => ({ name: p, a: 0.5 })),
    maps: samplers.map(([sampler, slot]) => ({ name: sampler, slot, texture: 'flat.dds' })),
  };
}

const materials = () => [
  material('EXT_Paint', 'ksPerPixelMultiMap', [...BASE, ...FRESNEL, ...MULTI], [['txDiffuse', 0], ['txNormal', 1], ['txMaps', 2], ['txDetail', 3]]),
  material('EXT_Glass', 'ksPerPixelReflection', [...BASE, ...FRESNEL], [['txDiffuse', 0]], 1),
  material('EXT_Tyre', 'ksTyres', [...BASE, ...FRESNEL, 'blurLevel', 'dirtyLevel'], [['txDiffuse', 0], ['txNormal', 1], ['txDirty', 2], ['txBlur', 3], ['txNormalBlur', 4]]),
  material('EXT_Disc', 'ksBrakeDisc', [...BASE, ...FRESNEL, 'blurLevel', 'glowLevel'], [['txDiffuse', 0], ['txNormal', 1], ['txGlow', 2], ['txBlur', 3], ['txNormalBlur', 4]]),
  material('INT_Glass', 'ksWindscreen', BASE, [['txDiffuse', 0]], 1),
  material('EXT_Lamp', 'ksPerPixel', BASE, [['txDiffuse', 0]]),
];

/** One square facing +Y, centred on its parent node. */
function square(name, mat = 'EXT_Paint', size = 0.1, extra = {}) {
  const s = size / 2;
  const glass = mat.endsWith('Glass');
  return {
    type: 2, name, active: true, castShadows: !glass, visible: true, transparent: glass,
    positions: Float32Array.of(-s, 0, -s, -s, 0, s, s, 0, s, s, 0, -s),
    normals: Float32Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0),
    uvs: Float32Array.of(0, 0, 0, 1, 1, 1, 1, 0),
    indices: Uint16Array.of(0, 1, 2, 0, 2, 3),
    material: mat, children: [], ...extra,
  };
}

function matrix([x, y, z], axisZ = [0, 0, 1]) {
  const l = Math.hypot(...axisZ);
  const [a, b, c] = axisZ.map((v) => v / l);
  // local X = up x Z, local Y = Z x X
  const n = Math.hypot(c, a);
  const X = [c / n, 0, -a / n];
  const Y = [b * X[2] - c * X[1], c * X[0] - a * X[2], a * X[1] - b * X[0]];
  return Float32Array.of(...X, 0, ...Y, 0, a, b, c, 0, x, y, z, 1);
}

const dummy = (name, children = [], at = [0, 0, 0], extra = {}, axis) =>
  ({ type: 1, name, active: true, matrix: matrix(at, axis), children, ...extra });

function car() {
  const inside = (node, mat, size) => square(`${node}_piece_${mat}`, mat, size);
  const simple = (node, mat = 'EXT_Paint') => dummy(node, [inside(node, mat)]);
  const wheels = [['LF', 0.748, 0.3005, 1.246], ['RF', -0.748, 0.3005, 1.246], ['LR', 0.742, 0.303, -1.246], ['RR', -0.742, 0.303, -1.246]];
  const root = dummy('asus_mini_jcw_r56', [
    dummy('BODY', [
      ...['SHELL', 'MOTORHOOD', 'TRIM', 'REAR_WING', 'LAMPS', 'WIPER_1', 'WIPER_2'].map((n) => simple(n, n === 'LAMPS' ? 'EXT_Lamp' : 'EXT_Paint')),
      simple('GLASS_OUT', 'EXT_Glass'),
    ]),
    ...wheels.flatMap(([w, ...at]) => [
      dummy(`WHEEL_${w}`, [simple(`RIM_${w}`), simple(`TYRE_${w}`, 'EXT_Tyre'), simple(`DISC_${w}`, 'EXT_Disc')], at),
      dummy(`SUSP_${w}`, [], at),
    ]),
    dummy('COCKPIT_HR', [
      dummy('STEER_HR', [inside('STEER_HR', 'EXT_Paint')], [0.346, 0.865, 0.235], {}, [0, -0.45, 0.893]),
      dummy('ARROW_RPM', [], [0.338, 0.905, 0.401], {}, [-0.01, -0.36, 0.933]),
      dummy('ARROW_SPEED', [], [0, 0.85, 0.401], {}, [0, -0.277, 0.961]),
      ...['SHIFT_HR', 'CABIN', 'CINTURE_ON'].map((n) => simple(n)),
      simple('GLASS_IN', 'INT_Glass'),
    ]),
    dummy('COCKPIT_LR', [dummy('STEER_LR', [inside('STEER_LR', 'EXT_Paint')], [0.346, 0.865, 0.235], {}, [0, -0.45, 0.893])], [0, 0, 0], { active: false }),
    ...['MIRROR_L', 'MIRROR_C', 'MIRROR_R'].map((n) => square(n, 'EXT_Lamp')),
  ]);
  return { version: 5, textures: [{ name: 'flat.dds', data: dds(), active: true }], materials: materials(), root };
}

function* nodes(n) {
  yield n;
  for (const c of n.children) yield* nodes(c);
}
const byName = (scene, name) => [...nodes(scene.root)].find((n) => n.name === name);

function save(scene, { dir = 'car', file = 'asus_mini_jcw_r56.kn5', ini = {} } = {}) {
  const folder = join(work, dir);
  mkdirSync(join(folder, 'data'), { recursive: true });
  mkdirSync(join(folder, 'extension'), { recursive: true });
  const files = {
    'data/lights.ini': '[HEADER]\nVERSION=1\n\n[BRAKE_0]\nNAME=LAMPS_piece_EXT_Lamp ; a lamp\nCOLOR=40,0,0\n',
    'data/mirrors.ini': '[MIRROR_0]\nNAME=MIRROR_L\n',
    'data/analog_instruments.ini': '[RPM_INDICATOR]\nOBJECT_NAME=ARROW_RPM\n',
    'extension/ext_config.ini': '[INCLUDE: common/materials_glass.ini]\nExteriorGlassMaterials = EXT_Glass\n[EMISSIVE_BRAKE_0]\nNAME = LAMPS_piece_EXT_Lamp, MIRROR_?\n',
    ...ini,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  const path = join(folder, file);
  writeFileSync(path, writeKn5(scene));
  return path;
}

// Keep the real geometry.json of the project out of the stand in car.
const geometry = join(work, 'geometry.json');
writeFileSync(geometry, '{}');
const check = (path) => python(path, '--geometry', geometry);

// ---------------------------------------------------------------- tests

test('write, read, write gives the same bytes', () => {
  const first = writeKn5(car());
  const scene = readKn5(first);
  assert.ok(writeKn5(scene).equals(first));
  assert.equal(scene.version, 5);
  assert.ok(byName(scene, 'BODY'));
  const mesh = byName(scene, 'MIRROR_L');
  assert.ok(mesh.positions instanceof Float32Array && mesh.indices instanceof Uint16Array);
  assert.equal(mesh.tangents.length, 12);
  assert.equal(typeof mesh.material, 'number');
  assert.equal(byName(scene, 'COCKPIT_LR').active, false);
});

test('tangents are -dP/du, spheres enclose, bad UVs still give unit tangents', () => {
  const m = square('a', 'EXT_Paint', 2);
  // u grows along +X here, so the tangent is -X
  assert.deepEqual([...computeTangents(m.positions, m.normals, m.uvs, m.indices).slice(0, 3)].map((v) => v || 0), [-1, 0, 0]);
  const flat = computeTangents(m.positions, m.normals, Float32Array.of(0.1, 0.5, 0.4, 0.5, 0.9, 0.5, 0.2, 0.5), m.indices);
  for (let v = 0; v < 4; v++) {
    assert.ok(Math.abs(Math.hypot(flat[v * 3], flat[v * 3 + 1], flat[v * 3 + 2]) - 1) < 1e-6);
    assert.ok(Math.abs(flat[v * 3 + 1]) < 1e-6); // at right angles to the normal
  }
  assert.deepEqual([...computeSphere(m.positions)], [0, 0, 0, Math.fround(Math.SQRT2)]);
});

test('the writer refuses what could crash the game', () => {
  const broken = (change, pattern) => {
    const scene = car();
    change(byName(scene, 'MIRROR_L'), scene);
    assert.throws(() => writeKn5(scene), pattern);
  };
  broken((m) => { m.indices = Uint16Array.of(0, 1, 9); }, /out of range/);
  broken((m) => { m.indices = Uint16Array.of(0, 1); }, /multiple of 3/);
  broken((m) => { m.positions[0] = NaN; }, /broken number/);
  broken((m) => { m.material = 'nope'; }, /does not exist/);
  broken((m) => { m.material = 99; }, /does not exist/);
  broken((m) => { m.positions = new Float32Array(65535 * 3); m.normals = m.positions; m.uvs = null; }, /limit/);
  broken((m) => { m.normals = new Float32Array(3); }, /expected/);
  assert.throws(() => readKn5(writeKn5(car()).subarray(0, 100)), /truncated/);
  assert.throws(() => readKn5(Buffer.from('not a model file')), /not a KN5/);
});

test('the Python reader agrees on every name and count', () => {
  const path = save(car());
  const out = python(path, '--json');
  assert.equal(out.status, 0, out.stdout + out.stderr);
  agree(JSON.parse(out.stdout), readKn5(readFileSync(path)));
});

function agree(py, scene) {
  const all = [...nodes(scene.root)];
  const meshes = all.filter((n) => n.type === 2);
  assert.equal(py.version, scene.version);
  assert.deepEqual(py.textures, scene.textures.map((t) => ({ name: t.name, size: t.data.length })));
  assert.deepEqual(py.materials, scene.materials.map((m) => ({
    name: m.name, shader: m.shader, props: m.props.map((p) => p.name), maps: m.maps.map((t) => [t.name, t.slot, t.texture]),
  })));
  assert.deepEqual(py.nodes, all.map((n) => n.name));
  assert.deepEqual(py.meshes, meshes.map((n) => ({
    name: n.name, vertices: n.positions.length / 3, triangles: n.indices.length / 3, material: n.material,
  })));
  assert.equal(py.triangles, meshes.reduce((s, n) => s + n.indices.length / 3, 0));
  assert.equal(py.vertices, meshes.reduce((s, n) => s + n.positions.length / 3, 0));
}

test('the checker passes a good car', () => {
  const out = check(save(car()));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /0 failed/);
  assert.match(out.stdout, /ext_config\.ini: 3 names checked/);
});

test('the checker catches each kind of fault', async (t) => {
  const faults = [
    ['missing node', (s) => { byName(s, 'BODY').children.shift(); }, /required node SHELL is missing/],
    ['wrong parent', (s) => { const b = byName(s, 'BODY'); s.root.children.push(b.children.shift()); }, /SHELL is under/],
    ['wheel off its hub', (s) => { byName(s, 'WHEEL_LF').matrix[12] += 0.0005; }, /WHEEL_LF is at/],
    ['double name', (s) => { byName(s, 'MIRROR_R').name = 'MIRROR_L'; }, /used 2 times/],
    ['long normal', (s) => { byName(s, 'MIRROR_L').normals[1] = 2; }, /normals are not of length 1/],
    ['empty triangle', (s) => { byName(s, 'MIRROR_L').indices = Uint16Array.of(0, 1, 2, 0, 2, 2); }, /empty triangles/],
    ['turned faces', (s) => { byName(s, 'MIRROR_L').indices = Uint16Array.of(0, 2, 1, 0, 3, 2); }, /wound against/],
    ['unknown shader', (s) => { s.materials[5].shader = 'ksNope'; }, /unknown shader/],
    ['missing property', (s) => { s.materials[0].props.pop(); }, /missing properties sunSpecularEXP/],
    ['missing texture', (s) => { s.materials[0].maps[0].texture = 'gone.dds'; }, /gone\.dds does not exist/],
    ['odd texture size', (s) => { s.textures[0].data = dds(6); }, /power of two/],
    ['active low cockpit', (s) => { byName(s, 'COCKPIT_LR').active = true; }, /must be inactive/],
    ['transparent flag', (s) => { byName(s, 'MIRROR_L').transparent = true; }, /transparent flag/],
  ];
  for (const [name, change, pattern] of faults) {
    await t.test(name, () => {
      const scene = car();
      change(scene);
      const out = check(save(scene, { dir: 'fault' }));
      assert.equal(out.status, 1, out.stdout + out.stderr);
      assert.match(out.stdout, pattern);
    });
  }
  await t.test('over budget', () => {
    const scene = car();
    const mesh = byName(scene, 'MIRROR_L');
    mesh.indices = new Uint16Array(6 * 2600).map((_, i) => [0, 1, 2, 0, 2, 3][i % 6]);
    const out = check(save(scene, { dir: 'fault' }));
    assert.match(out.stdout, /budget "door mirrors": \d+ triangles, aim 5100/);
  });
  await t.test('names in the ini files', () => {
    const out = check(save(car(), { dir: 'ini', ini: { 'data/lights.ini': '[BRAKE_0]\nNAME=NOT_THERE\n' } }));
    assert.equal(out.status, 1);
    assert.match(out.stdout, /lights\.ini \[BRAKE_0\] NAME: no node or mesh called NOT_THERE/);
  });
});

test('the checker knows the collider and the distance models', () => {
  const box = square('collider_mesh', 'mat');
  box.positions = box.positions.map((v, i) => (i % 3 === 1 ? 0.3 : v));
  const collider = {
    version: 5, textures: [],
    materials: [{ name: 'mat', shader: 'GL', blend: 0, alphaTest: false, depthMode: 0, props: [], maps: [] }],
    root: dummy('collider', [dummy('collider_box', [box])]),
  };
  const good = check(save(collider, { dir: 'other', file: 'collider.kn5' }));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  save(car(), { dir: 'other' });
  const lod = car();
  lod.textures = [];
  const out = check(save(lod, { dir: 'other', file: 'asus_mini_jcw_r56_lod_b.kn5' }));
  assert.equal(out.status, 0, out.stdout + out.stderr);
});

// Optional: a KN5 made by other tools, given only through the environment. It is read, never copied.
const reference = process.env.ASUS_REF_KN5;
test('reads a KN5 from outside and writes it back byte for byte', { skip: !reference && 'ASUS_REF_KN5 is not set' }, () => {
  const bytes = readFileSync(reference);
  const scene = readKn5(bytes);
  // Other tools may leave broken numbers (tangents of bad UVs), which our own files never get.
  assert.ok(writeKn5(scene, { strict: false }).equals(bytes));
  const out = python(reference, '--json');
  assert.equal(out.status, 0, out.stdout + out.stderr);
  agree(JSON.parse(out.stdout), scene);
});
