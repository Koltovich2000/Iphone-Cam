import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECTS, buildZones, selectEffects, wigPlacement } from '../src/warp.js';

const marks = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
Object.assign(marks, {
  1: { x: .5, y: .52 }, 10: { x: .5, y: .2 }, 13: { x: .5, y: .65 }, 14: { x: .5, y: .68 },
  33: { x: .35, y: .42 }, 133: { x: .46, y: .42 }, 152: { x: .5, y: .82 },
  234: { x: .22, y: .5 }, 263: { x: .65, y: .42 }, 362: { x: .54, y: .42 },
  454: { x: .78, y: .5 }
});

test('all geometric effects create finite shader zones', () => {
  for (const [effect] of EFFECTS) {
    if (effect === 'wig') continue;
    const zones = buildZones(marks, [effect], .7);
    assert.ok(zones.length >= 1 && zones.length <= 2, effect);
    for (const zone of zones) {
      assert.ok([zone.x, zone.y, zone.rx, zone.ry, zone.power, zone.kind, zone.dx, zone.dy].every(Number.isFinite), effect);
      assert.ok(zone.rx > 0 && zone.ry > 0, effect);
    }
  }
});

test('random capture uses one to three distinct effects', () => {
  for (let i = 0; i < 100; i++) {
    const selected = selectEffects({ enabled: true, random: true, count: 3, intensity: 70 });
    assert.ok(selected.length >= 1 && selected.length <= 3);
    assert.equal(new Set(selected).size, selected.length);
  }
  assert.deepEqual(selectEffects({ enabled: false, random: true, count: 3, intensity: 70 }), []);
});

test('wig placement spans the face and remains finite', () => {
  const box = wigPlacement(marks, 1000, 1500);
  assert.ok(Object.values(box).every(Number.isFinite));
  assert.ok(box.w > 0 && box.h > 0 && box.y < marks[10].y * 1500);
});
