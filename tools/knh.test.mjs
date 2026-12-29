import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIDDEN_DRIVER, readKnh, writeKnh } from './knh.mjs';

test('the pose file reads back as written, byte for byte', () => {
  const data = writeKnh(HIDDEN_DRIVER);
  assert.ok(writeKnh(readKnh(data)).equals(data));
  assert.equal(data.length, (4 + 10 + 64 + 4) + (4 + 13 + 64 + 4));
  assert.equal(readKnh(data).children[0].matrix[13], -50);
});

test('a broken pose file is refused', () => {
  const data = writeKnh(HIDDEN_DRIVER);
  assert.throws(() => readKnh(data.subarray(0, data.length - 3)), /truncated/);
  assert.throws(() => readKnh(Buffer.concat([data, Buffer.alloc(2)])), /bytes after/);
  assert.throws(() => writeKnh({ name: 'x', matrix: Array(16).fill(NaN) }), /bad pose/);
  const nan = Buffer.from(data);
  nan.writeFloatLE(NaN, 4 + 10);
  assert.throws(() => readKnh(nan), /broken number/);
  assert.throws(() => readKnh(Buffer.alloc(72)), /without a name/);
});
