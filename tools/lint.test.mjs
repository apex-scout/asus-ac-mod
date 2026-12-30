import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { generate, loadConfig } from './data.mjs';
import { writeKn5 } from './kn5.mjs';
import { lintCar } from './lint.mjs';

const config = loadConfig();
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function car(options) {
  const dir = mkdtempSync(join(tmpdir(), 'asus-lint-'));
  made.push(dir);
  const { data, ext, pose } = generate(config, options);
  mkdirSync(join(dir, 'data'));
  mkdirSync(join(dir, 'extension'));
  for (const [name, text] of data) writeFileSync(join(dir, 'data', name), text);
  writeFileSync(join(dir, 'extension', 'ext_config.ini'), ext);
  writeFileSync(join(dir, 'driver_base_pos.knh'), pose);
  return dir;
}
const lint = (dir) => lintCar(dir, { config, parts: null }).errors;
const change = (dir, name, from, to) => {
  const path = join(dir, 'data', name);
  const text = readFileSync(path, 'utf8');
  assert.ok(text.includes(from), `${name} has no ${from}`);
  writeFileSync(path, text.replace(from, () => to));
};
const broken = (name, from, to, expected) => {
  const dir = car();
  change(dir, name, from, to);
  assert.match(lint(dir).join('\n'), expected);
};

test('the generated folder is clean', () => assert.deepEqual(lint(car()), []));
test('a missing key is an error', () => broken('aero.ini', 'CL_GAIN=1\r\n', '', /CL_GAIN is missing/));
test('a key twice is an error', () => broken('brakes.ini', 'MAX_TORQUE=2600', 'MAX_TORQUE=2600\r\nMAX_TORQUE=2600', /twice/));
test('an unknown key is an error', () => broken('car.ini', 'FFMULT=2', 'FFMULT=2\r\nFFMULTI=2', /not a known key/));
test('a value that is not a number is an error', () => broken('engine.ini', 'LIMITER=7000', 'LIMITER=7k', /not a number/));
test('a table that goes backwards is an error', () => broken('power.lut', '2000|', '500|', /not ascending/));
test('a named table must exist', () => broken('tyres.ini', 'WEAR_CURVE=crs_wear.lut', 'WEAR_CURVE=no.lut', /does not exist/));
test('a gap in the wing numbers is an error', () => broken('aero.ini', '[WING_1]', '[WING_5]', /WING_1\] is missing/));
test('the wheelbase must match the model', () => broken('suspensions.ini', 'WHEELBASE=2.492', 'WHEELBASE=2.467', /WHEELBASE is/));
test('steering the wrong way is an error', () => broken('car.ini', 'STEER_RATIO=-14.1', 'STEER_RATIO=14.1', /wrong sign/));
test('an automatic gearbox that hops between two gears is an error', () => {
  broken('drivetrain.ini', 'DOWN=3500', 'DOWN=4500', /from 2 lands at 4526 rpm/);
  broken('ai.ini', 'DOWN=3500', 'DOWN=4500', /from 2 lands at 4526 rpm/);
});
test('driver3d.ini without a pose is an error', () => {
  const dir = car();
  rmSync(join(dir, 'driver_base_pos.knh'));
  assert.match(lint(dir).join('\n'), /driver_base_pos/);
});
test('data.acd next to data/ is an error', () => {
  const dir = car();
  writeFileSync(join(dir, 'data.acd'), '');
  assert.match(lint(dir).join('\n'), /data\.acd/);
});

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const dummy = (name, children = []) => ({ type: 1, name, active: true, matrix: identity, children });
const mesh = (name, material) => ({
  type: 2, name, active: true, castShadows: true, visible: true, transparent: false,
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  uvs: new Float32Array(6), tangents: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]), indices: new Uint16Array([0, 1, 2]),
  material, layer: 0, lodIn: 0, lodOut: 0, sphere: [0, 0, 0, 2], renderable: true, children: [],
});

test('names are checked against the KN5, and disc names are taken from it', () => {
  const material = (name, shader) => ({ name, shader, blend: 0, alphaTest: false, depthMode: 0, props: [], maps: [] });
  const lamps = ['BRAKE_L', 'BRAKE_R', 'LOW_BEAM_L', 'LOW_BEAM_R', 'TAIL_L', 'TAIL_R', 'HIGH_BEAM_L', 'HIGH_BEAM_R', 'REVERSE_R',
    'INDICATOR_LF', 'INDICATOR_RF', 'INDICATOR_LS', 'INDICATOR_RS', 'MIRROR_L', 'MIRROR_C', 'MIRROR_R'];
  const scene = {
    version: 5, textures: [], materials: [material('lamp', 'ksPerPixel'), material('disc', 'ksBrakeDisc')],
    root: dummy('root', [
      ...lamps.map((n) => mesh(n, 0)), dummy('ARROW_RPM'), dummy('ARROW_SPEED'),
      ...['LF', 'RF', 'LR', 'RR'].map((w) => dummy(`DISC_${w}`, [mesh(`DISC_${w}_face`, 1)])),
    ]),
  };
  const dir = car({ scene });
  writeFileSync(join(dir, `${config.car.id[0]}.kn5`), writeKn5(scene));
  assert.match(readFileSync(join(dir, 'data', 'brakes.ini'), 'utf8'), /DISC_LF=DISC_LF_face/);
  assert.deepEqual(lint(dir), []);
  change(dir, 'lights.ini', 'NAME=TAIL_L', 'NAME=TAIL_X');
  assert.match(lint(dir).join('\n'), /"TAIL_X" is not a mesh/);
});
