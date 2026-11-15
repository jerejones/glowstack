// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Box } from './geometry.ts';
import { center, DEFAULT_DIRECTION, DEFAULT_FOV, FILL, fitDistance, fitPoints, framePose, homeAlong, merge, planView, poseFor, thinning, turned, type Vec } from './camera.ts';

const box: Box = [-10, -2, 0, 10, 2, 6];

/** onScreen projects a point with a pose and says how far across the screen it is (1 is the edge). */
function onScreen(p: Vec, from: Vec, to: Vec, fov: number, aspect: number): [number, number] {
  const f = norm(sub(to, from));
  const r = norm(cross(f, [0, 0, 1]));
  const u = cross(r, f);
  const d = sub(p, from);
  const z = dot(d, f);
  const t = Math.tan((fov * Math.PI) / 360);
  return [dot(d, r) / z / (t * aspect), dot(d, u) / z / t];
}
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec): Vec => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const corners = (b: Box): Vec[] => Array.from({ length: 8 }, (_, i) => [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]);

test('a camera with only a direction is fitted: every corner on screen, and one at the edge of the share it may fill', () => {
  for (const aspect of [390 / 260, 1100 / 440, 0.6]) {
    const p = poseFor({ direction: [-0.3, -0.75, 0.55], fov: 35 }, box, aspect);
    assert.deepEqual(p.to, center(box));
    let most = 0;
    for (const c of corners(box)) {
      const [x, y] = onScreen(c, p.from, p.to, p.fov, aspect);
      assert.ok(Math.abs(x) <= FILL + 1e-6 && Math.abs(y) <= FILL + 1e-6, `aspect ${aspect}: corner ${c} at ${x}, ${y}`);
      most = Math.max(most, Math.abs(x), Math.abs(y));
    }
    assert.ok(most > FILL - 1e-6, `aspect ${aspect}: fitted, not just inside (${most})`);
  }
});

test('from and to are kept as given; no camera looks from the default direction with the default field', () => {
  assert.deepEqual(poseFor({ from: [1, 2, 3], to: [0, 0, 0], fov: 50 }, box, 1), { from: [1, 2, 3], to: [0, 0, 0], fov: 50 });
  const p = poseFor(null, box, 1.5);
  assert.equal(p.fov, DEFAULT_FOV);
  assert.ok(p.from[1] < p.to[1] && p.from[2] > p.to[2], 'in front of the house and above it');
  assert.ok(fitDistance(box, center(box), [0, 0, 1], 35, 1) > 0, 'straight down works');
});

test('the plan view holds the box, y down, in the share it may fill', () => {
  const v = planView([0, 0, 0, 20, 10, 0], 1);
  assert.deepEqual([v.x, v.y], [10, 5]);
  assert.ok(Math.abs(v.height - 20 / FILL) < 1e-9);
  assert.ok(Math.abs(planView([0, 0, 0, 20, 10, 0], 4).height - 10 / FILL) < 1e-9);
});

test('merge', () => {
  assert.deepEqual(merge(null, box), box);
  assert.deepEqual(merge([0, 0, 0, 1, 1, 1], [-1, 0.5, 0, 0.5, 2, 0.5]), [-1, 0, 0, 1, 2, 1]);
});

test('dots are thinned in powers of two until they are far enough apart, and never below one', () => {
  assert.equal(thinning(10, 4), 1);
  assert.equal(thinning(1, 4), 4);
  assert.equal(thinning(0.3, 4), 16);
  assert.equal(thinning(0, 4), 1);
});

test('the other side: the eye turned half round, looking at the middle of the house, standing back far enough to fit it (review 1, S2)', async () => {
  const { behind, fitDistance } = await import('./camera.ts');
  const box = [0, 0, 0, 20, 10, 6] as const;
  // A front eye close in (a site camera with its own from): the back must not keep its distance.
  const p = behind({ from: [10, -3, 4], to: [10, 2, 2], fov: 35 }, [...box] as never, 1.6);
  assert.deepEqual(p.to, [10, 5, 3], 'the middle of the house');
  const dir = [(p.from[0] - 10), (p.from[1] - 5), (p.from[2] - 3)];
  const len = Math.hypot(dir[0]!, dir[1]!, dir[2]!);
  assert.ok(dir[1]! > 0 && dir[2]! > 0, 'from the other side, still above');
  assert.ok(Math.abs(len - fitDistance([...box] as never, [10, 5, 3], dir as never, 35, 1.6)) < 1e-9, 'as far back as fits the whole house');
  assert.equal(p.fov, 35);
});

test('framePose frames a box along the site camera\'s direction, or from its from toward its to, else the default (WP17 review 5, S3)', () => {
  const box: [number, number, number, number, number, number] = [0, 0, 0, 2, 2, 2];
  const along = (p: { from: number[]; to: number[] }) => {
    const d = [p.from[0]! - p.to[0]!, p.from[1]! - p.to[1]!, p.from[2]! - p.to[2]!];
    const l = Math.hypot(...d);
    return d.map((x) => Math.round((x / l) * 1000) / 1000);
  };
  const unit = (v: number[]) => {
    const l = Math.hypot(...v);
    return v.map((x) => Math.round((x / l) * 1000) / 1000);
  };
  // Its direction, as given.
  assert.deepEqual(along(framePose({ direction: [0, -1, 0], fov: 0 }, box, 1.5)), [0, -1, 0]);
  // From its from toward its to: the same line, fitted to the box (not the camera's own place).
  const p = framePose({ from: [10, 0, 1], to: [0, 0, 1], fov: 50 }, box, 1.5);
  assert.deepEqual(along(p), [1, 0, 0]);
  assert.equal(p.fov, 50);
  assert.deepEqual(p.to, [1, 1, 1]);
  // No camera: the default direction.
  assert.deepEqual(along(framePose(null, box, 1.5)), unit(DEFAULT_DIRECTION));
});

test('a home view (HS2) frames its points: every one on screen, fitted to the share it may fill, and their extent centered; from either side', () => {
  // A long low house off to one side of the yard (a home of 'lights', where the site's box would be the yard).
  const pts: Vec[] = [];
  for (let x = 2; x <= 18; x += 0.5) {
    pts.push([x, 4, 3]);
    pts.push([x, 4, 0.5]);
  }
  pts.push([2, 9, 5], [18, 9, 5]);
  for (const aspect of [390 / 260, 513 / 114, 0.8]) {
    for (const along of [homeAlong({ direction: [-0.3, -0.75, 0.55], fov: 35 }), turned(homeAlong(null))]) {
      const p = fitPoints(pts, along, 35, aspect);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of pts) {
        const [x, y] = onScreen(c, p.from, p.to, p.fov, aspect);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const what = `aspect ${aspect.toFixed(2)}, along ${along.map((v) => v.toFixed(2))}`;
      assert.ok(Math.max(-x0, x1, -y0, y1) <= FILL + 0.01, `${what}: every point on screen (${x0.toFixed(3)}..${x1.toFixed(3)}, ${y0.toFixed(3)}..${y1.toFixed(3)})`);
      assert.ok(Math.max(x1 - x0, y1 - y0) / 2 > FILL - 0.03, `${what}: fitted, not just inside`);
      assert.ok(Math.abs(x0 + x1) < 0.02 && Math.abs(y0 + y1) < 0.02, `${what}: centered (${((x0 + x1) / 2).toFixed(3)}, ${((y0 + y1) / 2).toFixed(3)})`);
    }
  }
});

test('a home is seen along the site camera: its direction, or from its from toward its to, else the default; the back turned half round', () => {
  const n = (v: Vec) => v.map((x) => x.toFixed(3));
  assert.deepEqual(n(homeAlong({ direction: [0, -2, 0], fov: 35 })), n([0, -1, 0]));
  assert.deepEqual(n(homeAlong({ from: [0, -10, 10], to: [0, 0, 0], fov: 35 })), n(norm([0, -10, 10])));
  assert.deepEqual(n(homeAlong(null)), n(norm(DEFAULT_DIRECTION)));
  assert.deepEqual(n(turned([0.3, -0.7, 0.5])), n([-0.3, 0.7, 0.5]));
});
