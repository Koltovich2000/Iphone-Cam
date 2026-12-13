import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFaceEffects, faceGuideBounds } from '../src/warp.js';

function face(centerX, scale = 1) {
  const marks = Array.from({ length: 478 }, () => ({ x: centerX, y: .5, z: 0 }));
  Object.assign(marks, {
    10: { x: centerX, y: .5 - .27 * scale },
    152: { x: centerX, y: .5 + .27 * scale },
    205: { x: centerX - .11 * scale, y: .5 + .07 * scale, z: -.025 },
    234: { x: centerX - .2 * scale, y: .5 },
    425: { x: centerX + .11 * scale, y: .5 + .07 * scale, z: .025 },
    454: { x: centerX + .2 * scale, y: .5 }
  });
  return marks;
}

test('creates two cheek zones per face and a single blemish on the largest face', () => {
  const small = face(.2, .4);
  const large = face(.7);
  const { zones, blemish } = buildFaceEffects([small, large], .7, false);
  assert.equal(zones.length, 4);
  assert.ok(zones.every(({ x, y, rx, ry, power }) => [x, y, rx, ry, power].every(Number.isFinite) && rx > 0 && ry > 0));
  assert.ok(blemish.x > large[234].x && blemish.x < large[205].x);
  assert.ok(blemish.radius > 0);
});

test('one-face mode limits both changes to the largest face and zero intensity skips processing', () => {
  const large = face(.7);
  const effects = buildFaceEffects([face(.2, .4), large], .7, true);
  assert.deepEqual(effects, buildFaceEffects([large], .7, false));
  assert.deepEqual(buildFaceEffects([large], 0, true), { zones: [], blemish: null });
  assert.deepEqual(buildFaceEffects([], .7, false), { zones: [], blemish: null });
});

test('face guide follows the mirrored, cropped viewfinder', () => {
  const landmarks = [[{ x: .29, y: .25 }, { x: .63, y: .7 }]];
  const frame = { width: 300, height: 400 };
  const source = { width: 600, height: 400 };
  const rear = faceGuideBounds(landmarks, frame, source, { mirror: false, contain: false, zoom: 1 });
  const front = faceGuideBounds(landmarks, frame, source, { mirror: true, contain: false, zoom: 1 });
  assert.ok(Math.abs(frame.width - rear.left - rear.width - front.left) < .001);
  assert.equal(front.height, rear.height);
  const full = faceGuideBounds(landmarks, frame, source, { mirror: true, contain: true, zoom: 1 });
  assert.ok(full.width < front.width && full.top > front.top);
  assert.equal(faceGuideBounds([], frame, source, { mirror: true, contain: true, zoom: 1 }), null);
});
