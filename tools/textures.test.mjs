// node --test tools/textures.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { SKIN_FILES, TEXTURES, check, dress, readMeshes, stickers } from './textures.mjs';

const uv = JSON.parse(fs.readFileSync(new URL('../textures/uv.json', import.meta.url), 'utf8')), at = (f) => new URL('../textures/' + f, import.meta.url);
const pixels = (f) => execFileSync('magick', ['dds:-[0]', '-depth', '8', 'rgba:-'], { input: fs.readFileSync(at(f)), maxBuffer: 1 << 28 });
const meshes = (await readMeshes()).filter((g) => g.part !== 'tyre');

test('every picture is there, with the right sizes', () => assert.deepEqual(check().faults, []));

test('no triangle is lost, every place is on its picture, every material is known', () => {
  for (const g of meshes) {
    const out = dress(g.part, g.node, g.material, g), name = g.part + '/' + g.node + '/' + g.material;
    assert.equal(out.reduce((s, p) => s + p.indices.length, 0), g.I.length, name);
    for (const p of out) {
      assert.ok(TEXTURES[p.material], p.material);
      assert.equal(p.uvs.length / 2, p.positions.length / 3);
      if (!/^EXT_(Carbon|Lamp_Prism)/.test(p.material)) assert.ok(p.uvs.every((v) => v >= -0.001 && v <= 1.001), name + ' leaves its picture');
    }
  }
});

test('a palette row holds the colour it says', () => {
  for (const [name, rows] of Object.entries(uv.palettes)) {
    if (name === 'int_palette') continue; // dark cabin rows are lifted on purpose
    const data = pixels(name + '.dds'), h = data.length / 4 / 64;
    for (const [key, { v, colour }] of Object.entries(rows)) { const o = (Math.floor(v * h) * 64 + 63) * 4; [1, 3, 5].forEach((i, k) => assert.ok(Math.abs(data[o + k] - parseInt(colour.slice(i, i + 2), 16)) <= 2, name + ' ' + key)); }
  }
});

test('writing reads left to right on both sides, and each sheet looks outwards', () => {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // u right, v down: seen from outside, u x v points into the car.
  for (const [name, s] of [...Object.entries(uv.sheets), ...Object.entries(uv.stickers)]) { const c = cross(s.u, s.v); assert.ok(c[0] * s.n[0] + c[1] * s.n[1] + c[2] * s.n[2] < -0.95, name); }
  assert.equal(uv.sheets.left.u[2], -1); assert.equal(uv.sheets.right.u[2], 1);
});

test('stickers: three places, facing out, and the car itself carries clear ones', () => {
  const found = meshes.flatMap((g) => stickers(g.part, g.node, g.material, g).map((s) => ({ ...s, part: g.part })));
  assert.deepEqual([...new Set(found.filter((s) => s.material === 'EXT_Sticker').map((s) => s.part))].sort(), ['quarter_glass_l', 'quarter_glass_r', 'windscreen']);
  for (const s of found) for (let t = 0; t < s.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => s.positions.subarray(s.indices[t + k] * 3, s.indices[t + k] * 3 + 3)), e = b.map((x, i) => x - a[i]), f = c.map((x, i) => x - a[i]), n = s.normals.subarray(s.indices[t] * 3, s.indices[t] * 3 + 3);
    assert.ok((e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2] > 0, s.part + ' is turned');
  }
  for (const f of ['stickers.dds', 'stickers_back.dds']) assert.ok(pixels(f).every((v, i) => i % 4 !== 3 || v === 0), f);
});

test('the car itself carries no livery: its sheets have no red', () => {
  for (const f of SKIN_FILES.filter((n) => n.startsWith('livery_'))) {
    const red = (d) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] - d[i + 1] > 60) n++; return n; };
    assert.equal(red(pixels(f)), 0, f);
    assert.ok(red(pixels('skins/' + uv.skin.name + '/' + f)) > 100, 'skin ' + f);
  }
});
