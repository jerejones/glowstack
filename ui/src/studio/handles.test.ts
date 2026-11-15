// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addStrip, ARC_POINTS, aroundArc, arrowAt, pathShown, SWITCH_STEPS, switchAt, dropLast, ends, FRONTS, modelOf, nudge, pieceArrow, pinTo, stepNode, routeLabels, routeLine, stripEnds, travelOf, turnAcross, turnBy, turnTo, ACROSS_AT, UPRIGHT_MIN, UPRIGHT_OUT, waveFronts,
  type Def, type Lens, type Lights, type Model, type NodeAt, type Vec,
} from './handles.ts';

// A camera looking straight down at the house, 10 px a meter, the origin at (200, 200), +y up the screen; turned by
// `yaw` degrees (the house turned counter-clockwise on the screen), as the orbit turns it. Ground or not, a point
// keeps its x and y (straight down), so unproject is exact at any height.
function lens(yaw = 0): Lens {
  const r = (yaw * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    project: ([x, y]) => ({ x: 200 + 10 * (x * c - y * s), y: 200 - 10 * (x * s + y * c), visible: true }),
    unproject: (sx, sy, onto) => {
      const u = (sx - 200) / 10;
      const v = (200 - sy) / 10;
      return [u * c + v * s, -u * s + v * c, onto];
    },
  };
}

// A house of four strips: two level ones at 3 m, one level at 0 m, one upright from 0 to 3 m. Light 0 is first.
const P: number[][] = [
  [0, 0, 3], [2, 0, 3], [4, 0, 3], // strip 0, level, high
  [4, 2, 3], [4, 4, 3], // strip 1, level, high
  [0, 4, 0], [2, 4, 0], // strip 2, level, low
  [6, 0, 0], [6, 0, 1.5], [6, 0, 3], // strip 3, upright
];
const STRIP = [0, 0, 0, 1, 1, 2, 2, 3, 3, 3];
const LIGHTS: Lights = { count: P.length, positions: P.flat(), strip: STRIP };
const NODES: NodeAt[] = [
  { id: 'a', at: { x: 0, y: 0, z: 3 } },
  { id: 'b', at: { x: 4, y: 4, z: 3 } },
  { id: 'hidden', at: null },
  { id: 'c', at: { x: 0, y: 4, z: 0 } },
];

const arrow = (m: Model) => {
  assert.equal(m.kind, 'arrow');
  return m as Extract<Model, { kind: 'arrow' }>;
};
const near = (a: Vec, b: readonly number[], what: string) =>
  assert.ok(a.every((v, i) => Math.abs(v - (b[i] as number)) < 1e-9), `${what}: ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);

// Each kind's handle onto the screen and back: where its grip is drawn, a drag to a point of the screen, and the
// definition that comes back. One row per kind, and the path straight down among them.
test('each handle onto the screen and back', () => {
  const L = lens();
  const rows: { name: string; def: Def; grip: (m: Model) => Vec | null; to: { x: number; y: number }; back: (m: Model, to: { x: number; y: number }) => unknown; want: unknown }[] = [
    {
      name: 'a path along the roofline: its start pin, dragged near another node, starts there',
      def: { origin: 'a', loops: 'meet' },
      grip: (m) => (m.kind === 'path' ? (m.start?.at ?? null) : null),
      to: { x: 238, y: 162 }, // 4 px from node b
      back: (_m, to) => {
        const n = NODES.filter((x) => x.at).map((x) => ({ x, s: L.project([x.at!.x, x.at!.y, x.at!.z]) }));
        return n.sort((p, q) => Math.hypot(p.s.x - to.x, p.s.y - to.y) - Math.hypot(q.s.x - to.x, q.s.y - to.y))[0]!.x.id;
      },
      want: 'b',
    },
    {
      name: 'an arrow across the property: its head, dragged a quarter turn, points that way',
      def: { kind: 'axis', angle: '0 deg' },
      grip: (m) => arrowAt(arrow(m), L, LIGHTS).head,
      to: { x: 230, y: 100 }, // straight up the screen from the arrow's middle (3, 2): +y
      back: (m, to) => turnTo(arrow(m), to, L, LIGHTS),
      want: { kind: 'axis', angle: '90 deg' },
    },
    {
      name: 'a path straight down: upright beside the house, and a drag does not turn it',
      def: { kind: 'axis', direction: [0, 0, -1] },
      grip: (m) => arrowAt(arrow(m), L, LIGHTS).head,
      to: { x: 300, y: 300 },
      back: (m, to) => turnTo(arrow(m), to, L, LIGHTS),
      want: null,
    },
    {
      name: 'a pin out from a point: dragged to open ground, it stands there at its height',
      def: { kind: 'radial', center: [1, 1, 3] },
      grip: (m) => (m.kind === 'pin' ? (m.at?.at ?? null) : null),
      to: { x: 225, y: 175 },
      back: (m, to) => pinTo(m.kind === 'pin' ? m.at : null, to, L, NODES, 0),
      want: [2.5, 2.5, 3],
    },
    {
      name: 'a pin dragged within reach of a node snaps to it',
      def: { kind: 'radial', center: [1, 1, 3] },
      grip: (m) => (m.kind === 'pin' ? (m.at?.at ?? null) : null),
      to: { x: 205, y: 205 }, // 5 px from node a
      back: (m, to) => pinTo(m.kind === 'pin' ? m.at : null, to, L, NODES, 0),
      want: 'a',
    },
    {
      name: 'the middle a travel goes around, given as a node',
      def: { kind: 'angular', center: 'c', lap: '30 m', angle: '90 deg' },
      grip: (m) => (m.kind === 'around' ? (m.at?.at ?? null) : null),
      to: { x: 260, y: 140 },
      back: (m, to) => pinTo(m.kind === 'around' ? m.at : null, to, L, NODES, 0),
      want: [6, 6, 0],
    },
  ];
  for (const r of rows) {
    const m = modelOf(r.def, NODES, LIGHTS);
    const g = r.grip(m);
    assert.ok(g, `${r.name}: a grip`);
    const s = L.project(g!);
    // Onto the screen and back to the world, exactly, at the grip's height.
    near(L.unproject(s.x, s.y, g![2])!, g!, `${r.name}: the grip back from the screen`);
    assert.deepEqual(r.back(m, r.to), r.want, r.name);
  }
});

test('the start mark of a path straight down: upright, from the highest light to the lowest, at the corner furthest right on the screen, named at the light that comes first in the house’s order', () => {
  const m = arrow(modelOf({ kind: 'axis', direction: [0, 0, -1] }, NODES, LIGHTS));
  assert.equal(m.upright, true);
  assert.equal(m.heading, null);
  // Every light at 3 m ties for nearest: the first in the house's order is named.
  assert.equal(m.near, 0);
  // The bounds are x 0 to 6, y 0 to 4, z 0 to 3. Seen straight down and unturned, the furthest right corners are at
  // x 6; the first of them in the corners' order is (6, 0). The arrow stands 1 m out from there, away from the middle.
  const a = arrowAt(m, lens(), LIGHTS);
  const out = Math.hypot(3, 2);
  const at = [6 + (3 / out) * UPRIGHT_OUT, 0 - (2 / out) * UPRIGHT_OUT];
  near(a.tail, [at[0]!, at[1]!, 3], 'from the highest light');
  near(a.head, [at[0]!, at[1]!, 0], 'to the lowest, pointing down');
  near(a.label, P[0]!, 'labeled at the light that comes first');
  // The camera turned three eighths: the corner at (0, 0) is furthest right now, and the arrow moves to it.
  const turned = arrowAt(m, lens(135), LIGHTS);
  near(turned.head, [0 - (3 / out) * UPRIGHT_OUT, 0 - (2 / out) * UPRIGHT_OUT, 0], 'beside the house as it is seen now');
  // Pointing up, it runs the other way; its switch flips it.
  const up = arrowAt(arrow(modelOf({ kind: 'axis', direction: [0, 0.1, 1] }, NODES, LIGHTS)), lens(), LIGHTS);
  assert.ok(up.head[2] > up.tail[2], 'up: from the lowest to the highest');
  assert.deepEqual(turnBy(m, 5), { kind: 'axis', direction: [0, 0, 1] }, 'a key flips down to up');
  // Tilted a little, it is across the ground: not upright.
  assert.equal(arrow(modelOf({ kind: 'axis', direction: [1, 0, -0.9] }, NODES, LIGHTS)).upright, false);
});

test('an arrow across the ground spans the house the way it points, and a key turns it', () => {
  const m = arrow(modelOf({ kind: 'axis', angle: '0 deg' }, NODES, LIGHTS));
  const a = arrowAt(m, lens(), LIGHTS);
  near(a.tail, [0, 2, 0], 'tail at the house’s west edge, on the ground');
  near(a.head, [6, 2, 0], 'head at its east edge');
  assert.deepEqual(turnBy(m, 5), { kind: 'axis', angle: '5 deg' });
  assert.deepEqual(turnBy(m, -15), { kind: 'axis', angle: '345 deg' });
  assert.equal(arrow(modelOf({ kind: 'axis', angle: '1.5708 rad' }, NODES, LIGHTS)).heading?.toFixed(1), '90.0');
});

test('ends: the smallest and the largest along a direction, ties to the light that comes first', () => {
  assert.deepEqual(ends(LIGHTS, (p) => p[0]), { near: 0, far: 7 });
  assert.equal(ends({ count: 1, positions: [NaN, NaN, NaN], strip: [0] }, (p) => p[0]), null);
});

test('a key moves a pin the way it points on the screen, whichever way the camera looks', () => {
  const pin = { node: '', at: [1, 1, 3] as Vec };
  assert.deepEqual(nudge(pin, 1, 0, 0.5, lens()), [1.5, 1, 3], 'right, seen straight down: +x');
  assert.deepEqual(nudge(pin, 1, 0, 0.5, lens(90)), [1, 0.5, 3], 'right, the house turned a quarter: -y');
  assert.deepEqual(nudge(pin, 0, -1, 2, lens()), [1, 3, 3], 'up the screen, by the big step');
  assert.equal(nudge({ node: 'hidden', at: null }, 1, 0, 0.5, lens()), null, 'a pin with no position does not move');
});

test('a key steps a path’s start through the nodes with a position, in the layout’s order', () => {
  assert.equal(stepNode(NODES, 'a', 1), 'b');
  assert.equal(stepNode(NODES, 'b', 1), 'c', 'past a node with no position');
  assert.equal(stepNode(NODES, 'c', 1), 'a', 'round to the first');
  assert.equal(stepNode(NODES, 'a', -1), 'c');
  assert.equal(stepNode(NODES, 'gone', 1), 'a', 'from a node not drawn: the first');
});

test('a route: a strip clicked is added along itself from the nearer end; the last taken away', () => {
  const s1 = stripEnds(LIGHTS, 1)!;
  near(s1[0], [4, 2, 3], 'strip 1 starts');
  near(s1[1], [4, 4, 3], 'and ends');
  const one = addStrip({ kind: 'route', points: [[0, 0, 3], [4, 0, 3]], closed: false }, s1);
  assert.deepEqual(one['points'], [[0, 0, 3], [4, 0, 3], [4, 2, 3], [4, 4, 3]]);
  // Strip 0 clicked after it: its end at (4, 0) is nearer (4, 4) than its start is, so it goes from there.
  const two = addStrip(one, stripEnds(LIGHTS, 0)!);
  assert.deepEqual((two['points'] as unknown[]).slice(4), [[4, 0, 3], [0, 0, 3]]);
  assert.deepEqual(dropLast(two)?.['points'], one['points']);
  assert.equal(dropLast({ kind: 'route', points: [[0, 0, 0], [1, 0, 0]] }), null, 'never fewer than two points');
  const m = modelOf(two, NODES, LIGHTS);
  assert.equal(m.kind === 'route' && m.points.length, 6, 'they number themselves: one point after another');
});

test('each strip by itself, the wiring’s order and the plan’s draw no handle', () => {
  for (const kind of ['local', 'index', 'plan']) assert.equal(modelOf({ kind }, NODES, LIGHTS).kind, 'none');
});

test('a look’s mapping: its own (moved), a saved travel by id, or its place’s', () => {
  const travels = [{ id: 'sweep', name: 'Sweep', def: { kind: 'axis', angle: '0 deg' } }, { id: 'front', name: 'Front', def: { origin: 'a' } }];
  assert.deepEqual(travelOf({ kind: 'axis', angle: '5 deg' }, 'front', travels), { def: { kind: 'axis', angle: '5 deg' }, saved: null, moved: true, gone: '' });
  assert.equal(travelOf('sweep', 'front', travels).saved?.name, 'Sweep');
  assert.equal(travelOf('', 'front', travels).saved?.id, 'front', 'none named: its place’s');
  assert.equal(travelOf(undefined, 'front', travels).saved?.id, 'front');
  assert.deepEqual(travelOf('gone', 'front', travels), { def: null, saved: null, moved: false, gone: 'gone' }, 'a travel deleted meanwhile draws nothing, and is said to be gone');
  assert.equal(travelOf('', 'front', travels).gone, '', 'its place’s is not gone');
});

test('a sweep’s wave fronts: square to its heading, over the middle of the arrow, as wide as the lights; none upright', () => {
  const m = arrow(modelOf({ kind: 'axis', angle: '0 deg' }, NODES, LIGHTS));
  const f = waveFronts(m, lens(), LIGHTS);
  assert.equal(f.length, FRONTS);
  for (const [a, b] of f) {
    assert.equal(a[0], b[0], 'square to an arrow along x: each front runs along y');
    near([a[1], b[1], a[2]], [0, 4, 0], 'as wide as the lights, on the ground');
  }
  assert.deepEqual(f.map(([a]) => Number(a[0].toFixed(2))), [1.8, 2.4, 3, 3.6, 4.2], 'over the middle of the arrow, the way it points');
  assert.deepEqual(waveFronts(arrow(modelOf({ kind: 'axis', direction: [0, 0, -1] }, NODES, LIGHTS)), lens(), LIGHTS), []);
});

test('an Around’s curved arrow: counter-clockwise from where its lap starts, round its middle', () => {
  const m = modelOf({ kind: 'angular', center: [3, 2, 0], lap: '20 m', angle: '90 deg' }, NODES, LIGHTS);
  assert.equal(m.kind, 'around');
  const arc = aroundArc(m as Extract<Model, { kind: 'around' }>, { min: [0, 0, 0], max: [6, 4, 3] })!;
  assert.equal(arc.length, ARC_POINTS + 1);
  near(arc[0]!, [3, 3, 0], 'starts where the lap starts (90°), a meter out: the nearest edge is 2 m away');
  near(arc[ARC_POINTS / 3]!, [2, 2, 0], 'a third of the way, 90° further counter-clockwise');
  assert.equal(aroundArc({ kind: 'around', at: { node: 'hidden', at: null }, lap: 10, angle: 0 }, null), null);
});

test('a roofline piece’s arrow: at its middle, the way the pattern moves, only when long enough on the screen and not lit together', () => {
  assert.deepEqual(pieceArrow([0, 0, 0], [6, 0, 0], true, lens()), { x: 230, y: 200, deg: 0 });
  assert.equal(pieceArrow([6, 0, 0], [0, 0, 0], true, lens())?.deg, 180, 'the other way');
  assert.equal(pieceArrow([0, 0, 0], [3, 0, 0], true, lens()), null, '30 px on the screen: too short');
  assert.equal(pieceArrow([0, 0, 0], [6, 0, 0], false, lens()), null, 'reached all at once: no arrow');
});

test('a route’s numbers: points at one place share one label, every step in order; a closed route is drawn closed', () => {
  const at = (x: number, y: number) => ({ x, y, visible: true });
  // A four-point walk repeated: steps 1 and 5 at one corner, and so on; a point not in view left out.
  const pts = [at(0, 0), at(100, 0), at(100, 100), at(0, 100), at(2, 1), at(101, 0), at(100, 99), at(0, 100), null];
  assert.deepEqual(routeLabels(pts).map((g) => g.steps), [[1, 5], [2, 6], [3, 7], [4, 8]]);
  assert.deepEqual(routeLabels([at(0, 0), at(40, 0)]).map((g) => g.steps), [[1], [2]], 'apart: one label each');
  assert.deepEqual(routeLine(['a', 'b', 'c'], true), ['a', 'b', 'c', 'a']);
  assert.deepEqual(routeLine(['a', 'b', 'c'], false), ['a', 'b', 'c']);
});

test('review 4, S1: the upright switch stands whole in the picture, on its arrow or moved in beside it; never cut', () => {
  // From the side: 10 px a meter, height up the screen; a 400 px picture; the switch's middle 48 px in from a side, 20 from the top and foot.
  const side: Lens = { project: ([x, , z]) => ({ x: 200 + 10 * x, y: 200 - 10 * z, visible: true }), unproject: () => null };
  const frame = { w: 400, h: 400 };
  const inset = { x: 48, y: 20 };
  const fits = (s: { x: number; y: number }) => s.x >= 48 && s.y >= 20 && s.x <= 352 && s.y <= 380;
  const tail: Vec = [0, 0, 10];
  // The head 0.3 px inside the picture's foot: the switch goes back along the arrow, to the first step where it fits.
  const head: Vec = [0, 0, -19.97];
  const up = switchAt(tail, head, side, frame, inset);
  assert.ok(up, 'the switch is drawn');
  assert.deepEqual([up.x, up.y], [side.project(up.at).x, side.project(up.at).y], 'on the arrow, not moved off it');
  assert.ok(fits(up), `whole inside: ${up.y}`);
  const step = (tail[2] - head[2]) / SWITCH_STEPS;
  const k = Math.round((up.at[2] - head[2]) / step);
  assert.ok(k > 0 && Math.abs(up.at[2] - (head[2] + k * step)) < 1e-9, `a step back along the arrow: ${up.at[2]}`);
  assert.ok(!fits(side.project([0, 0, head[2] + (k - 1) * step])), 'the first step that fits');
  // The house at the picture's side as it loads (the real house at 1024 px): the whole arrow 0.3 px inside the
  // right edge, its tail above the top. No point of it leaves room: the switch is moved in beside its head.
  const right = switchAt([19.97, 0, 30], [19.97, 0, 0], side, frame, inset);
  assert.ok(right, 'the switch is drawn');
  assert.deepEqual(right, { at: [19.97, 0, 0], x: 352, y: 200 }, 'beside the head, just inside');
  assert.ok(Math.abs(side.project(right.at).x - right.x) <= inset.x, 'moved in no further than its inset');
  // A head well inside: the switch at the head.
  assert.deepEqual(switchAt(tail, [0, 0, 0], side, frame, inset), { at: [0, 0, 0], x: 200, y: 200 });
  // An arrow off the picture, if only just: no switch, not one standing for an arrow nobody sees.
  assert.equal(switchAt([20.01, 0, 10], [20.01, 0, 0], side, frame, inset), null);
  assert.equal(switchAt(tail, head, side, { w: 80, h: 400 }, inset), null, 'a picture too narrow for it');
});

test('review 4, S2: a path is drawn only for the definition shown, in the generation shown', () => {
  const got = { key: '{"origin":"a"}', path: { gen: 4, pieces: [] } };
  assert.equal(pathShown(got, '{"origin":"a"}', 4), got.path);
  assert.equal(pathShown(got, '{"origin":"a"}', 5), null, 'answered before a reload');
  assert.equal(pathShown(got, '{"origin":"a"}', 3), null, 'answered after a reload the screen has not read');
  assert.equal(pathShown(got, '{"origin":"b"}', 4), null, 'another definition');
  assert.equal(pathShown(null, '{"origin":"a"}', 4), null);
});

test('FX2b, SB3: in the studio an upright sweep is drawn on the lights its look covers, and one drag of its grip lays it across the ground', () => {
  const m = arrow(modelOf({ kind: 'axis', direction: [0, 0, -1] }, NODES, LIGHTS));
  // The look covers strip 3 only (lights 7 to 9, upright at x 6, y 0, from 0 to 3 m): the arrow runs down through them.
  const a = arrowAt(m, lens(), LIGHTS, [[7, 9]]);
  near(a.tail, [6, 0, 3], 'from the top of its lights');
  near(a.head, [6, 0, 0], 'to their foot, pointing down');
  // A look on one level strip (lights 0 to 2, at 3 m): at least UPRIGHT_MIN long, about its height.
  const flat = arrowAt(m, lens(), LIGHTS, [[0, 2]]);
  near(flat.tail, [2, 0, 3 + UPRIGHT_MIN / 2], 'a level look: from half the least length above');
  near(flat.head, [2, 0, 3 - UPRIGHT_MIN / 2], 'to half below');
  // Without the lights it covers (the Workshop's views), the rule at the top of handles.ts as before.
  assert.ok(Math.abs(arrowAt(m, lens(), LIGHTS).head[0] - 6) > 0.5, 'beside the house, as W5a and W6b draw it');
  // A drag of the grip: near its foot it stays upright; ACROSS_AT or more across the ground, it points that way.
  const L = lens();
  const foot = L.project([6, 0, 0]);
  assert.equal(turnAcross(m, { x: foot.x + 10 * (ACROSS_AT / 2), y: foot.y }, L, LIGHTS, [[7, 9]]), null, 'a little way out: still upright');
  assert.deepEqual(turnAcross(m, { x: foot.x, y: foot.y - 10 * 2 }, L, LIGHTS, [[7, 9]]), { kind: 'axis', angle: '90 deg' }, 'out along +y: across the ground, at 90°');
  // Across already, it turns as turnTo does.
  const g = arrow(modelOf({ kind: 'axis', angle: '0 deg' }, NODES, LIGHTS));
  assert.deepEqual(turnAcross(g, { x: 230, y: 100 }, L, LIGHTS, null), turnTo(g, { x: 230, y: 100 }, L, LIGHTS));
});
