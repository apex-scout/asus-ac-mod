import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { soundFiles } from './sound.mjs';

test('the bank keeps its bytes, the event names take the name of our car, the line ends stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'asus-sound-'));
  try {
    writeFileSync(join(dir, 'nohesi_mini_cooper_s_jcw_gp.bank'), Buffer.from([0, 255, 13, 10, 128]));
    writeFileSync(join(dir, 'GUIDs.txt'), '{a} event:/cars/nohesi_mini_cooper_s_jcw_gp/horn\r\n{b} bank:/nohesi_mini_cooper_s_jcw_gp\r\n');
    const files = soundFiles(dir, 'our_car');
    assert.deepEqual([...files.get('our_car.bank')], [0, 255, 13, 10, 128]);
    assert.equal(String(files.get('GUIDs.txt')), '{a} event:/cars/our_car/horn\r\n{b} bank:/our_car\r\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
