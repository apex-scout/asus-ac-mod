import assert from 'node:assert/strict';
import test from 'node:test';
import { carFiles, faults, findVin, soundNames, unzip, zip } from './pack.mjs';

test('a ZIP reads back as it was written', () => {
  const files = [['a.txt', Buffer.from('hello')], ['content/cars/x/b.bin', Buffer.alloc(5000, 7)]];
  assert.deepEqual([...unzip(zip(files))], files);
  assert.ok(zip(files).equals(zip(files)));
});

test('forbidden files and contents are found', () => {
  const clean = Buffer.from('nothing to see');
  for (const name of ['data.acd', 'sfx/x.bank', 'sfx/GUIDs.txt', 'dossier.html']) assert.equal(faults(name, clean).length, 1, name);
  const vin = 'WMW' + 'ZZ12345' + 'T000000'.slice(0, 7); // made up
  assert.equal(findVin('vin ' + vin), vin);
  assert.equal(findVin('ksPerPixelMultiMap INDICATOR_LF 0123456789abcdef'), null);
  assert.equal(faults('a.txt', Buffer.from('/' + 'Users/someone/x')).length, 1);
  assert.equal(faults('a.txt', Buffer.from('write to someone' + '@' + 'example.com')).length, 1);
  assert.deepEqual(faults('a.txt', clean), []);
});

test('the file list has no doubles and no sound bank without the sound step', () => {
  const list = carFiles('car');
  assert.equal(new Set(list).size, list.length);
  assert.ok(list.includes('collider.kn5') && !list.some((f) => f.startsWith('sfx/')));
});
test('with the sound step exactly two sound files are allowed, in sfx/ only', () => {
  const list = carFiles('car', undefined, { sound: true });
  assert.deepEqual(list.filter((f) => f.startsWith('sfx/')), ['sfx/car.bank', 'sfx/GUIDs.txt']);
  const allowed = new Set(soundNames('car')), clean = Buffer.from('x');
  for (const name of allowed) assert.deepEqual(faults(name, clean, new Set(), allowed), []);
  for (const name of ['sfx/other.bank', 'car.bank', 'data/GUIDs.txt']) assert.equal(faults(name, clean, new Set(), allowed).length, 1, name);
});
