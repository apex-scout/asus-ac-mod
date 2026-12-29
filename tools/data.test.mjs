import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, checkOut, generate, geometry, graphicsOffset, loadConfig, readParts } from './data.mjs';
import { readKnh } from './knh.mjs';
import { parseIni } from './lint.mjs';

const config = loadConfig();
const get = (text, section, key) => parseIni(text).sections.get(section)?.get(key);

test('the model origin is placed from the hubs and the weight split, never typed', () => {
  const g = geometry(config);
  assert.deepEqual(graphicsOffset(g, -0.195, 0.635), [0, -0.4955, -0.3364]);
});

test('geometry.json hubs win over car.config.json', () => {
  const g = geometry(config, { hubs: { fl: [0.75, 0.3, 1.25], fr: [-0.75, 0.3, 1.25], rl: [0.74, 0.3, -1.25], rr: [-0.74, 0.3, -1.25] } });
  assert.equal(g.wheelbase, 2.5);
  assert.equal(g.track_front, 1.5);
});

test('power defaults to the owner figures and one setting switches to the log', () => {
  assert.match(generate(config).data.get('power.lut'), /^4000\|163\.8\r?$/m);
  assert.match(generate(config, { power: 'log' }).data.get('power.lut'), /^4000\|118\r?$/m);
  assert.throws(() => generate(config, { power: 'dyno' }), /unknown power/);
});

test('the driver file comes with a pose', () => {
  const { data, pose } = generate(config);
  assert.equal(get(data.get('driver3d.ini'), 'MODEL', 'NAME'), 'driver');
  assert.equal(readKnh(pose).children[0].name, 'DRIVER:DRIVER');
});

test('the steering ratio has the sign that the place of the steering rods asks for', () => {
  const { data } = generate(config), rod = Number(get(data.get('suspensions.ini'), 'FRONT', 'WBTYRE_STEER').split(',')[2]);
  assert.equal(Math.sign(Number(get(data.get('car.ini'), 'CONTROLS', 'STEER_RATIO'))), Math.sign(rod));
  assert.ok(Number(get(data.get('car.ini'), 'CONTROLS', 'LINEAR_STEER_ROD_RATIO')) > 0);
});

test('without a bank the sound comes from the player own game through CSP, with one it does not', () => {
  assert.equal(get(generate(config).ext, 'AUDIO_REDIRECT', 'CARS'), 'abarth500, alfa_romeo_giulietta_qv');
  assert.equal(get(generate(config, { sound: true }).ext, 'AUDIO_REDIRECT', 'CARS'), undefined);
});

test('the headlight pair is centred, MIRROR keeps the distance of each lamp', () => {
  for (const parts of [null, readParts()]) {
    const { ext } = generate(config, { parts });
    assert.equal(Number(get(ext, 'LIGHT_HEADLIGHT_0', 'POSITION').split(',')[0]), 0);
    assert.ok(Number(get(ext, 'LIGHT_HEADLIGHT_0', 'MIRROR')) > 0.5);
  }
});

test('the ride height pick-up is the underside of the car, not the ground', () => {
  const car = generate(config, { parts: readParts() }).data.get('car.ini');
  assert.equal(get(car, 'RIDE', 'PICKUP_FRONT_HEIGHT'), '-0.3955');
});

test('a folder with files outside build/ is never cleaned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'asus-out-'));
  try {
    checkOut(dir);
    checkOut(join(dir, 'new'));
    checkOut(join(ROOT, 'build', 'content'));
    writeFileSync(join(dir, 'keep.txt'), 'x');
    assert.throws(() => checkOut(dir), /nothing was changed/);
    assert.throws(() => checkOut(ROOT), /nothing was changed/);
    assert.throws(() => checkOut(join(ROOT, 'build', '..')), /nothing was changed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a LOD that was not built is not listed', () => {
  const lods = generate(config, { lodFiles: [] }).data.get('lods.ini');
  assert.equal(get(lods, 'LOD_1', 'FILE'), undefined);
  assert.equal(get(lods, 'LOD_0', 'OUT'), '2000');
});

test('the same input gives the same bytes', () => {
  assert.deepEqual([...generate(config).data], [...generate(config).data]);
});
