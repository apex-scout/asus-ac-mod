// What turns with the front wheels: hub, strut, caliper. What does not: arms, drive shaft, tie rod, cooling ducts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { steering } from './build-car.mjs';
import { readMeshes } from './textures.mjs';

const pieces = (await readMeshes()).filter((g) => /^strut_f[lr]$/.test(g.part));
const used = (g) => [...new Set(g.I)].map((i) => [Math.abs(g.P[i * 3]), g.P[i * 3 + 1], g.P[i * 3 + 2]]);

test('nothing that steers reaches towards the engine or far ahead of the wheel centre', () => {
  assert.ok(pieces.length >= 18);
  for (const g of pieces) for (const [x, , z] of used(steering(g).turns)) assert.ok(x >= 0.525 && z > 1.09 && z < 1.39, g.node + ' at ' + [x, z]);
});

test('ducts, arms and drive shaft stay with the body, springs and struts turn, and no triangle is lost', () => {
  for (const g of pieces) {
    const { turns, stays } = steering(g);
    assert.equal(turns.I.length + stays.I.length, g.I.length);
    if (/cooling_hoses$/.test(g.node)) assert.equal(turns.I.length, 0);
    if (/_(spring|collar|hose|shield)$/.test(g.node) && !/cooling/.test(g.node)) assert.equal(stays.I.length, 0);
    if (/_(strut|knuckle|boots|joints)$/.test(g.node)) assert.ok(turns.I.length && stays.I.length, g.node);
  }
});
