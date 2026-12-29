// Print on the two big dials must lie clearly above its ground, or it sinks into it or flickers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readMeshes } from './textures.mjs';

const geo = JSON.parse(readFileSync(new URL('../geometry.json', import.meta.url), 'utf8'));
const pieces = (await readMeshes()).filter((g) => g.part === 'dash');
const LEAST = 0.0003, REACH = 0.004; // metres

for (const [name, node, ground, print] of [['speed', 'dash_speedo', ['dial_face'], /^dial_(white|grey)$/], ['rpm', 'dash_rev', ['rev_face'], /^dial_(white|red|dim|face)$/]]) {
  test('print of the ' + name + ' dial lies above its ground', () => {
    const { origin, axis } = geo.dials[name], l = Math.hypot(...axis), k = axis.map((v) => v / l), x = [k[2], 0, -k[0]].map((v) => v / Math.hypot(k[0], k[2])), y = [k[1] * x[2] - k[2] * x[1], k[2] * x[0] - k[0] * x[2], k[0] * x[1] - k[1] * x[0]];
    // Every point as [across, up, height towards the driver].
    const flat = (g, i) => { const d = [0, 1, 2].map((a) => g.P[i * 3 + a] - origin[a]); return [x, y, k].map((u) => u[0] * d[0] + u[1] * d[1] + u[2] * d[2]); };
    const triangles = (test) => pieces.filter((g) => g.node === node && test(g.material)).flatMap((g) => Array.from({ length: g.I.length / 3 }, (_, t) => [0, 1, 2].map((c) => flat(g, g.I[t * 3 + c]))));
    const below = triangles((m) => ground.includes(m)), marks = triangles((m) => print.test(m));
    assert.ok(below.length > 20 && marks.length > 50);
    let checked = 0;
    for (const m of marks) for (const p of [...m, [0, 1, 2].map((a) => (m[0][a] + m[1][a] + m[2][a]) / 3)]) for (const [a, b, c] of below) {
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(area) < 1e-10) continue;
      const u = ((b[0] - p[0]) * (c[1] - p[1]) - (c[0] - p[0]) * (b[1] - p[1])) / area, v = ((c[0] - p[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (c[1] - p[1])) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const gap = p[2] - (u * a[2] + v * b[2] + (1 - u - v) * c[2]);
      if (Math.abs(gap) > REACH) continue;
      checked++; assert.ok(gap >= LEAST, 'only ' + (gap * 1000).toFixed(2) + ' mm at ' + (Math.hypot(p[0], p[1]) * 1000).toFixed(0) + ' mm from the middle');
    }
    assert.ok(checked > 200, 'only ' + checked + ' places checked');
  });
}
