// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Box } from './geometry.ts';
import { PerspectiveCamera, Vector3 } from 'three';
import { center, clearWindow, clipFor, corners as boxCorners, coveredKey, DEFAULT_DIRECTION, DEFAULT_FOV, FILL, fitDistance, fitPoints, framePose, homeAlong, keptAlong, merge, planView, POLAR_MAX, POLAR_MIN, poseFor, ringLevel, turned, type Vec } from './camera.ts';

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

test('a chain of rings is thinned with the zoom with no step: none while a ring apart, then one level for each halving, at most 10', () => {
  assert.equal(ringLevel(10, 4), 0);
  assert.equal(ringLevel(4, 4), 0);
  assert.equal(ringLevel(1, 4), 2);
  assert.ok(Math.abs(ringLevel(3, 4) - Math.log2(4 / 3)) < 1e-12, 'between whole levels, a fraction of one');
  // Continuous: a small change of zoom is a small change of level, across a whole number too.
  for (const p of [2, 1, 0.5]) assert.ok(Math.abs(ringLevel(p * 1.001, 4) - ringLevel(p * 0.999, 4)) < 0.01, `about ${p} px`);
  assert.equal(ringLevel(1e-9, 4), 10);
  assert.equal(ringLevel(0, 4), 0);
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

/**
 * asRendered is where points fall under a pose as the renderer draws it: three's own perspective camera, Z up, looking
 * from the pose's eye at its target, with the clipping planes the renderer gives it (clipFor, as house.ts's applyPose),
 * the screen and the depth from -1 to 1 (HS2 review 2, M1: a helper with planes of its own could not see a point the
 * renderer's near plane cut off). And the pose's angle from straight up, and whether every point is inside the planes.
 */
function asRendered(pose: { from: Vec; to: Vec; fov: number; near?: number | undefined; far?: number | undefined }, aspect: number, pts: readonly Vec[]) {
  const clip = clipFor(pose);
  const c = new PerspectiveCamera(pose.fov, aspect, clip.near, clip.far);
  c.up.set(0, 0, 1);
  c.position.set(...pose.from);
  c.lookAt(...pose.to);
  c.updateMatrixWorld();
  const ps = pts.map((p) => new Vector3(...p).project(c));
  const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
  const lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)];
  const back = [pose.from[0] - pose.to[0], pose.from[1] - pose.to[1], pose.from[2] - pose.to[2]];
  const depth = ps.every((p) => p.z >= -1 && p.z <= 1);
  return { depth, lo, hi, mid: [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2], fills: Math.max((hi[0]! - lo[0]!) / 2, (hi[1]! - lo[1]!) / 2), most: Math.max(-lo[0]!, -lo[1]!, hi[0]!, hi[1]!), polar: Math.acos(back[2]! / Math.hypot(...back)) };
}

test('HS2 review, M1: long, deep and lopsided extents are fitted and centered as the renderer draws them, the review\'s counterexample among them', () => {
  const longThin: [number, number, number, number, number, number] = [1000, -500, 0, 1100, -499, 1];
  const cases: { what: string; pts: Vec[]; along: Vec; aspect: number }[] = [
    { what: "the review's long thin box, along [3, -1, 0.2], 800 by 400", pts: boxCorners(longThin), along: [3, -1, 0.2], aspect: 2 },
    { what: 'the same, end on, along [1, 0, 0.3]', pts: boxCorners(longThin), along: [1, 0, 0.3], aspect: 2 },
    { what: 'the same, a tall narrow picture', pts: boxCorners(longThin), along: [3, -1, 0.2], aspect: 180 / 600 },
    { what: 'a deep yard, near and far ends 200 m apart, along the default', pts: boxCorners([-5, -200, 0, 5, 0, 3]), along: DEFAULT_DIRECTION, aspect: 390 / 260 },
    { what: 'lopsided: a cluster and one far light', pts: [...boxCorners([0, 0, 0, 1, 1, 1]), [60, 40, 8]], along: [-0.3, -0.75, 0.55], aspect: 513 / 114 },
  ];
  for (const c of cases) {
    const pose = fitPoints(c.pts, c.along, 35, c.aspect);
    const v = asRendered(pose, c.aspect, c.pts);
    assert.ok(v.depth, `${c.what}: every point inside the clipping planes`);
    assert.ok(v.most <= FILL + 1e-6, `${c.what}: every point inside FILL (${v.most.toFixed(6)})`);
    assert.ok(v.fills >= FILL - 1e-6, `${c.what}: FILL of the screen on one axis (${v.fills.toFixed(6)})`);
    assert.ok(Math.abs(v.mid[0]!) < 1e-6 && Math.abs(v.mid[1]!) < 1e-6, `${c.what}: centered (${v.mid.map((x) => x.toFixed(9))})`);
  }
});

test('HS2 review, M1: a direction outside the controls\' polar range is fitted for the direction they keep, so nothing is clipped once applied', () => {
  for (const along of [[3, -1, 0.01], [0, 0, 1], [0.2, 0.1, -0.5]] as Vec[]) {
    const kept = keptAlong(along);
    const polar = Math.acos(kept[2]);
    assert.ok(polar >= POLAR_MIN - 1e-9 && polar <= POLAR_MAX + 1e-9, `${along}: kept within the controls' limits (${polar.toFixed(4)})`);
    const pts = boxCorners([1000, -500, 0, 1100, -499, 1]);
    const pose = fitPoints(pts, along, 35, 2);
    const v = asRendered(pose, 2, pts);
    assert.ok(Math.abs(v.polar - polar) < 1e-9, `${along}: the pose looks along the kept direction (${v.polar.toFixed(6)} against ${polar.toFixed(6)})`);
    assert.ok(v.depth && v.most <= FILL + 1e-6 && Math.abs(v.mid[0]!) < 1e-6 && Math.abs(v.mid[1]!) < 1e-6, `${along}: inside the planes and FILL, and centered (${v.depth}, ${v.most.toFixed(6)}, ${v.mid.map((x) => x.toFixed(9))})`);
  }
  // Within the limits, the direction is kept as given.
  const inside = keptAlong([-0.3, -0.75, 0.55]);
  const given = Math.hypot(-0.3, -0.75, 0.55);
  assert.deepEqual(inside.map((x) => x.toFixed(9)), [-0.3 / given, -0.75 / given, 0.55 / given].map((x) => x.toFixed(9)));
});

test("HS2 review 2, M1: the review's two cases survive the renderer's clipping planes: a 2 km box along [3, -1, 0.2], and a far light straight above", () => {
  // The far light is 1000 m toward the eye, which stands at the least distance before it (0.5 m): the rest, 1000 m on,
  // cannot fill the screen, and are centered as near as allowed (fitPoints says so); the box fills FILL.
  const cases: [string, Vec[], Vec, number, boolean][] = [
    ['a 2 km long box', boxCorners([-1000, -1, 0, 1000, 1, 1]), [3, -1, 0.2], 2, true],
    ['a far light', [[0, 0, 0], [1, 0, 1], [0, 2, 0], [0, 0, 1000]], [0, 0, 1], 390 / 400, false],
  ];
  for (const [what, pts, along, aspect, fills] of cases) {
    const pose = fitPoints(pts, along, 35, aspect);
    const v = asRendered(pose, aspect, pts);
    assert.ok(v.depth, `${what}: every framed point inside the clipping planes (near ${clipFor(pose).near.toFixed(6)})`);
    assert.ok(v.most <= FILL + 1e-6 && Math.abs(v.mid[0]!) < 1e-6 && Math.abs(v.mid[1]!) < 1e-6, `${what}: inside FILL and centered (${v.most.toFixed(6)}, ${v.mid.map((x) => x.toFixed(9))})`);
    if (fills) assert.ok(v.fills >= FILL - 1e-6, `${what}: at FILL (${v.fills.toFixed(6)})`);
  }
  // A pose with no planes of its own has the renderer's as they always were.
  assert.deepEqual(clipFor({ from: [0, -100, 0], to: [0, 0, 0], fov: 35 }), { near: 0.2, far: 2000 });
  assert.deepEqual(clipFor({ from: [0, -10, 0], to: [0, 0, 0], fov: 35 }), { near: 0.05, far: 200 });
});

test('HS3: with part of the screen covered, the points are fitted into what is left, centered there, FILL of it on one axis; nothing covered is the whole screen', () => {
  const pts = boxCorners([-8, -3, 0, 14, 6, 7]);
  const aspect = 513 / 248;
  for (const [what, covered] of [['the transport under it', { bottom: 92 }], ['a key at the right', { right: 160 }], ['two edges', { top: 30, left: 60, bottom: 50 }]] as const) {
    const win = clearWindow(covered, 513, 248)!;
    for (const along of [homeAlong({ direction: [-0.3, -0.75, 0.55], fov: 35 }), turned(homeAlong(null))]) {
      const v = asRendered(fitPoints(pts, along, 35, aspect, win), aspect, pts);
      const half = [(win.x1 - win.x0) / 2, (win.y1 - win.y0) / 2];
      const mid = [(win.x0 + win.x1) / 2, (win.y0 + win.y1) / 2];
      // Each point inside the clear part's FILL, about its middle.
      const most = Math.max((mid[0]! - v.lo[0]!) / half[0]!, (v.hi[0]! - mid[0]!) / half[0]!, (mid[1]! - v.lo[1]!) / half[1]!, (v.hi[1]! - mid[1]!) / half[1]!);
      const fills = Math.max((v.hi[0]! - v.lo[0]!) / 2 / half[0]!, (v.hi[1]! - v.lo[1]!) / 2 / half[1]!);
      assert.ok(v.depth && most <= FILL + 1e-6, `${what}: every point inside the clear part (${most.toFixed(6)})`);
      assert.ok(fills >= FILL - 1e-6, `${what}: FILL of the clear part on one axis (${fills.toFixed(6)})`);
      assert.ok(Math.abs(v.mid[0]! - mid[0]!) < 1e-6 && Math.abs(v.mid[1]! - mid[1]!) < 1e-6, `${what}: centered on the clear part (${v.mid.map((x) => x.toFixed(9))} against ${mid.map((x) => x.toFixed(9))})`);
    }
  }
  assert.equal(clearWindow(null, 513, 248), null, 'nothing covered: the whole screen');
  assert.equal(clearWindow({}, 513, 248), null, 'no edge covered: the whole screen');
  // HS3 review 1, M1: the clear part is the one really there, however small; under LEAST_CLEAR, that least about its
  // middle. A cover one pixel larger only ever makes the clear part smaller.
  const at = (c: Parameters<typeof clearWindow>[0], w: number, h: number) => clearWindow(c, w, h)!;
  const tall = (c: Parameters<typeof clearWindow>[0]) => { const x = at(c, 800, 400); return [(1 - x.y1) * 200, (1 - x.y0) * 200]; };
  const wide = (c: Parameters<typeof clearWindow>[0]) => { const x = at(c, 800, 400); return [(x.x0 + 1) * 400, (x.x1 + 1) * 400]; };
  for (const [what, read, under, over] of [['bottom', tall, { bottom: 360 }, { bottom: 361 }], ['right', wide, { right: 720 }, { right: 721 }]] as const) {
    assert.deepEqual(read(under).map((v) => +v.toFixed(9)), what === 'bottom' ? [0, 40] : [0, 80], `${what}: just above a tenth, the clear part as it is`);
    assert.deepEqual(read(over).map((v) => +v.toFixed(9)), what === 'bottom' ? [0, 39] : [0, 79], `${what}: one more pixel covered, one pixel less clear, never the whole canvas`);
  }
  assert.deepEqual(tall({ top: 200, bottom: 200 }).map((v) => +v.toFixed(9)), [199.5, 200.5], 'nothing left: the least clear part, about where the clear part would be');
  assert.deepEqual(tall({ bottom: 400 }).map((v) => +v.toFixed(9)), [0, 1], 'nothing left at the top: the least clear part within the canvas');
  assert.deepEqual(fitPoints(pts, [-0.3, -0.75, 0.55], 35, aspect, null), fitPoints(pts, [-0.3, -0.75, 0.55], 35, aspect), 'no window: the fit as always');
});

test('HS3 review 1, M3: a cover is one value, its four edges in one order, a missing edge 0, all 0 none', () => {
  assert.equal(coveredKey({ bottom: 90, top: 30 }), coveredKey({ top: 30, bottom: 90 }));
  assert.equal(coveredKey({ top: 30, bottom: 90 }), coveredKey({ top: 30, bottom: 90, left: 0, right: 0 }));
  assert.notEqual(coveredKey({ top: 30, bottom: 90 }), coveredKey({ top: 30, bottom: 91 }));
  assert.equal(coveredKey({ left: 0, right: 0 }), '');
  assert.equal(coveredKey(null), '');
  assert.equal(coveredKey({ top: -4 }), '', 'a negative edge is 0');
});

test('FX13: the controls\' polar range is the whole way round: a view from straight below or from under the house is kept as given', () => {
  assert.ok(POLAR_MIN < 1e-3 && POLAR_MAX > Math.PI - 1e-3, `${POLAR_MIN} to ${POLAR_MAX}`);
  const under = keptAlong([0.03, -0.04, -1]);
  const n = Math.hypot(0.03, -0.04, -1);
  assert.deepEqual(under.map((x) => x.toFixed(9)), [0.03 / n, -0.04 / n, -1 / n].map((x) => x.toFixed(9)));
});
