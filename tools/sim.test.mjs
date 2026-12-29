import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { generate, loadConfig } from './data.mjs';
import { readCar, simulate } from './sim.mjs';
import { figures } from './skins.mjs';

const config = loadConfig();
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function run(power, edit = (name, text) => text) {
  const dir = mkdtempSync(join(tmpdir(), 'asus-sim-'));
  made.push(dir);
  mkdirSync(join(dir, 'data'));
  for (const [name, text] of generate(config, { power }).data) writeFileSync(join(dir, 'data', name), edit(name, text));
  return simulate(readCar(dir, config), power);
}
const failed = (rows) => rows.filter((r) => r.result === 'FAIL').map((r) => r.check);

test('the log curve passes every target', () => assert.deepEqual(failed(run('log')), []));

test('the owner curve only reports the acceleration rows', () => {
  const rows = run('wmi');
  assert.deepEqual(failed(rows), []);
  assert.equal(rows.filter((r) => r.result === 'reported').length, 6);
});

test('a car that rests under the minimum height is caught', () => {
  const rows = run('wmi', (n, t) => (n === 'car.ini' ? t.replace(/(PICKUP_\w+_HEIGHT)=-0\.\d+/g, '$1=-0.4955') : t));
  assert.equal(failed(rows).filter((c) => c.startsWith('ride height')).length, 4);
});

test('the owner curve gives 300 hp and 450 Nm', () => {
  const dir = mkdtempSync(join(tmpdir(), 'asus-sim-'));
  made.push(dir);
  mkdirSync(join(dir, 'data'));
  for (const [name, text] of generate(config, { power: 'wmi' }).data) writeFileSync(join(dir, 'data', name), text);
  const { specs, torqueCurve, powerCurve } = figures(readCar(dir, config), { owner: true });
  assert.equal(specs.bhp, '300hp');
  assert.equal(specs.torque, '450Nm');
  assert.equal(Math.max(...torqueCurve.map(([, v]) => Number(v))), 450);
  assert.equal(Math.max(...powerCurve.map(([, v]) => Number(v))), 300);
});

test('a wrong final drive is caught', () => {
  assert.ok(failed(run('log', (n, t) => t.replace('FINAL=3.706', 'FINAL=3.2'))).includes('km/h per 1000 rpm, gear 5'));
});

test('a rear that lets go first is caught', () => {
  const rows = run('log', (n, t) => (n === 'tyres.ini' ? t.replace(/(\[REAR\][\s\S]*?)DY_REF=1\.34/, '$1DY_REF=1.15') : t));
  assert.ok(failed(rows).includes('front gives up first'));
});
