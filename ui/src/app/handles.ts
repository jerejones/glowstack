// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Aiming travel on the house (slice D6): each way a pattern travels has
// its own handle, drawn over the picture and dragged there (the design's
// table, "Travel is edited on the house"):
//
//   Along the roofline (flow)    a start pin, at the path's origin node:
//                                dragged, it snaps to the nearest node
//   Across the property (axis)   an arrow on the ground under the house,
//                                with a turn handle at its head
//   Out from a point (radial)    a pin, where the rings spread from
//   Around the house (angular)   a center pin
//   Along a drawn route (route)  its points, numbered; a strip clicked is
//                                added to its end
//   Each strip by itself         nothing
//
// Everything here is pure: what a travel's definition (a mappings.yaml
// entry's fields, Travel.def) draws, in meters (Z up); where that is on
// the screen through a lens (the renderer's project and unproject); and,
// the other way, what a drag to a point of the screen or a key makes of
// the definition. The handles layer (Handles.tsx) only draws these and
// hands the definitions to the panel's one sender.
//
// THE START MARK OF A PATH THAT POINTS STRAIGHT DOWN (or up), the rule
// D6 settles for every view that draws a travel (W5a and W6b use it and
// write no other): an arrow whose direction points more up or down than
// across has little or no length on the ground, so it stands upright
// beside the house instead, from the height of the highest light to the
// lowest (pointing down) or the lowest to the highest (up). It stands at
// the ground corner of the lights' bounds that is furthest right on the
// screen, 1 m out from the house, and moves to another corner when the
// camera turns past it. Its turn handle is a switch between down and up.
// Its distances are labeled at the light the path reaches first (Near):
// thousands of lights tie on such a path, and the first of them in the
// house's order is the one named (W5a's rule for ties, ends below).

import { humanize } from '../kit/labels.ts';

/** Labels and spoken words for travel handles on the house (app/Handles.tsx). */
export const HANDLE_WORDS = {
  labelToTravels: (said: string) => `${said}: its Travels`,
  handleStart: 'Where the path starts',
  handleTurn: 'Which way it sweeps: drag its head around to turn it',
  sweepsDown: 'Down the house; drag it out across the ground to sweep across',
  sweepsUp: 'Up the house; drag it out across the ground to sweep across',
  sweepWay: 'Up or down the house',
  handlePin: 'Where it spreads from',
  offPicture: (handle: string) => `${handle}: off the picture. Show it`,
  handleMiddle: 'What it goes around',
  down: 'Down',
  up: 'Up',
  startsAt: (node: string) => (node ? `Starts at ${humanize(node)}` : 'Starts nowhere yet'),
  heading: (deg: number) => `Heading ${deg}°, counter-clockwise from the plan's x`,
  headingShort: (deg: number) => `Heading ${deg}°`,
  atPlace: (place: string) => `At ${place}`,
  nearPlace: (place: string, far: string) => `Near ${place}, ${far} away`,
  notPlaced: 'Not placed on the house',
} as const;

export type Vec = readonly [number, number, number];

/** A point on the canvas, in CSS pixels from its top left; visible when in front of the camera and inside the canvas. */
export interface Screen {
  x: number;
  y: number;
  visible: boolean;
}

/** The renderer's projection (house.ts project and unproject), or a test's. */
export interface Lens {
  project(p: Vec): Screen;
  /** The point under (x, y) at height `onto`, or null (behind the camera, or looking along the plane). */
  unproject(x: number, y: number, onto: number): Vec | null;
}

/** The lights, as the geometry has them: x, y, z per light (NaN where not known), and each one's strip. */
export interface Lights {
  count: number;
  positions: ArrayLike<number>;
  strip: ArrayLike<number>;
}

/** A node of the layout (Site.nodes). */
export interface NodeAt {
  id: string;
  at: { x: number; y: number; z: number } | null;
}

/** A travel's definition: a mappings.yaml entry's fields (Travel.def), without its id; the ones a handle reads by name. */
export interface Def {
  readonly kind?: unknown;
  readonly origin?: unknown;
  readonly angle?: unknown;
  readonly direction?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
  readonly center?: unknown;
  readonly horizontal?: unknown;
  readonly lap?: unknown;
  readonly points?: unknown;
  readonly closed?: unknown;
  readonly [field: string]: unknown;
}

/** A point a handle draws: a node of the layout (its id), or a point given in meters (node ""); at is null when not known. */
export interface Point {
  node: string;
  at: Vec | null;
}

export type Model =
  | { kind: 'none' }
  | { kind: 'path'; start: Point | null }
  | {
      kind: 'arrow';
      /** The direction, a unit vector. */
      dir: Vec;
      /** Points more up or down than across: drawn upright beside the house (the rule above). */
      upright: boolean;
      /** Across the ground, in degrees counter-clockwise from +x seen from above; null when upright. */
      heading: number | null;
      /** The lights' bounds, which the arrow is drawn against. */
      bounds: Bounds;
      /** The lights the path reaches first and last (indices), or null. */
      near: number | null;
      far: number | null;
    }
  | { kind: 'pin'; at: Point | null; horizontal: boolean }
  | { kind: 'around'; at: Point | null; lap: number; angle: number }
  | { kind: 'route'; points: Point[]; closed: boolean };

export interface Bounds {
  min: Vec;
  max: Vec;
}

const BUILT_IN = new Set(['local', 'index', 'plan']);

/** kindOf is a definition's kind, as the loader reads it: its kind, else a flow when it has an origin. */
export function kindOf(def: Def): string {
  const k = def.kind;
  if (typeof k === 'string' && k !== '') return k;
  return def.origin !== undefined ? 'flow' : '';
}

/** A length as a definition writes it ("3 m", "30 cm", 3), in meters; null for anything else. */
export function meters(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v !== 'string') return null;
  const m = /^\s*(-?[\d.]+)\s*(m|cm|mm|ft|in)?\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  const scale = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 }[(m[2] ?? 'm') as 'm'];
  return Number.isFinite(n) ? n * scale : null;
}

/** An angle as a definition writes it ("90 deg", "1.5 rad", "0.25 turn", 0), in degrees; null for anything else. */
export function degrees(v: unknown): number | null {
  if (v === 0) return 0;
  if (typeof v !== 'string') return null;
  const m = /^\s*(-?[\d.]+)\s*(deg|°|rad|turn)\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  return m[2] === 'rad' ? (n * 180) / Math.PI : m[2] === 'turn' ? n * 360 : n;
}

/** pointOf reads a point a definition names: a node's id, or [x, y] or [x, y, z] in meters (a point without z is at the ground, z 0). */
export function pointOf(v: unknown, nodes: readonly NodeAt[]): Point | null {
  if (typeof v === 'string') {
    const n = nodes.find((x) => x.id === v);
    return { node: v, at: n?.at ? [n.at.x, n.at.y, n.at.z] : null };
  }
  if (Array.isArray(v) && (v.length === 2 || v.length === 3)) {
    const xs = v.map(meters);
    if (xs.some((x) => x === null)) return null;
    return { node: '', at: [xs[0] as number, xs[1] as number, (xs[2] ?? 0) as number] };
  }
  return null;
}

/** Light index ranges, each inclusive (Where.spans): the lights a look's place covers. */
export type Spans = readonly (readonly [number, number])[];

/** boundsOf is the box around every light whose position is known (of spans only, when given), or null when none is. */
export function boundsOf(lights: Lights, spans?: Spans | null): Bounds | null {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const each = spans ? spans.flatMap(([lo, hi]) => (hi >= lo ? [[Math.max(0, lo), Math.min(lights.count - 1, hi)] as const] : [])) : [[0, lights.count - 1] as const];
  for (const [lo, hi] of each) for (let i = lo; i <= hi; i++) {
    const x = lights.positions[i * 3] as number;
    if (Number.isNaN(x)) continue;
    const y = lights.positions[i * 3 + 1] as number;
    const z = lights.positions[i * 3 + 2] as number;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    z1 = Math.max(z1, z);
  }
  return x0 === Infinity ? null : { min: [x0, y0, z0], max: [x1, y1, z1] };
}

const unit = (v: Vec): Vec | null => {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : null;
};

/** axisDirection is an axis travel's direction as the solver takes it (its direction, its angle, or from one point to another), a unit vector. */
export function axisDirection(def: Def, nodes: readonly NodeAt[]): Vec {
  const d = def.direction;
  if (Array.isArray(d) && d.length === 3 && d.every((x) => typeof x === 'number')) return unit(d as unknown as Vec) ?? [1, 0, 0];
  const a = degrees(def.angle);
  if (a !== null) return [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180), 0];
  const from = pointOf(def.from, nodes);
  const to = pointOf(def.to, nodes);
  if (from?.at && to?.at) return unit([to.at[0] - from.at[0], to.at[1] - from.at[1], to.at[2] - from.at[2]]) ?? [1, 0, 0];
  return [1, 0, 0];
}

/**
 * ends are the lights a travel reaches first and last: the smallest and the largest of `along` over the lights
 * with a position. A tie goes to the light that comes first in the house's order (W5a's rule): on a path straight
 * down every light at one height ties, and the first of them is the one named.
 */
export function ends(lights: Lights, along: (p: Vec) => number): { near: number; far: number } | null {
  let near = -1;
  let far = -1;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < lights.count; i++) {
    const p: Vec = [lights.positions[i * 3] as number, lights.positions[i * 3 + 1] as number, lights.positions[i * 3 + 2] as number];
    if (Number.isNaN(p[0])) continue;
    const u = along(p);
    if (u < lo) [lo, near] = [u, i];
    if (u > hi) [hi, far] = [u, i];
  }
  return near < 0 ? null : { near, far };
}

/** modelOf is what a travel's definition draws on the house: its handle, in meters. */
export function modelOf(def: Def, nodes: readonly NodeAt[], lights: Lights): Model {
  const kind = kindOf(def);
  switch (kind) {
    case 'flow':
      return { kind: 'path', start: typeof def.origin === 'string' ? pointOf(def.origin, nodes) : null };
    case 'axis': {
      const bounds = boundsOf(lights);
      if (!bounds) return { kind: 'none' };
      const dir = axisDirection(def, nodes);
      const across = Math.hypot(dir[0], dir[1]);
      const upright = Math.abs(dir[2]) > across;
      const e = ends(lights, (p) => p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2]);
      return {
        kind: 'arrow',
        dir,
        upright,
        heading: across > 1e-9 ? wrap((Math.atan2(dir[1], dir[0]) * 180) / Math.PI) : null,
        bounds,
        near: e?.near ?? null,
        far: e?.far ?? null,
      };
    }
    case 'radial':
      return { kind: 'pin', at: pointOf(def.center, nodes), horizontal: def.horizontal === true };
    case 'angular':
      return { kind: 'around', at: pointOf(def.center, nodes), lap: meters(def.lap) ?? 10, angle: degrees(def.angle) ?? 0 };
    case 'route': {
      const pts = Array.isArray(def.points) ? (def.points as unknown[]) : [];
      return { kind: 'route', points: pts.map((p) => pointOf(p, nodes) ?? { node: '', at: null }), closed: def.closed !== false };
    }
  }
  return { kind: 'none' };
}

/** wrap is an angle in degrees in [0, 360). */
export const wrap = (d: number): number => ((d % 360) + 360) % 360;

/** The arrow as drawn: its tail, its head (where the turn handle, or the up and down switch, is) and its label's point, in meters. */
export interface ArrowAt {
  tail: Vec;
  head: Vec;
  /** Where the distance is labeled: the light the path reaches first, or the head when there is none. */
  label: Vec;
}

/** How far out from the house the upright arrow stands, in meters. */
export const UPRIGHT_OUT = 1;

/** The shortest an upright arrow drawn on the house is, in meters (a look on one level of strips). */
export const UPRIGHT_MIN = 1;

/** How far across the ground a drag must take an upright arrow's grip, in meters, before it turns it across (SB3). */
export const ACROSS_AT = 0.75;

/**
 * arrowAt places an arrow (the design's "an arrow on the ground with a turn handle"): across the ground under the
 * middle of the lights, as long as the lights reach along it; or, pointing more up or down than across, upright
 * beside the house (the rule at the top of this file), at the ground corner of the bounds furthest right on the
 * screen through lens, UPRIGHT_OUT meters out.
 */
export function arrowAt(m: Extract<Model, { kind: 'arrow' }>, lens: Lens, lights: Lights, covers?: Spans | null): ArrowAt {
  const { min, max } = m.bounds;
  const light = (i: number | null): Vec | null =>
    i === null ? null : [lights.positions[i * 3] as number, lights.positions[i * 3 + 1] as number, lights.positions[i * 3 + 2] as number];
  // The studio's (FX2b, SB3): an upright arrow drawn on the house, through the middle of the lights its look covers,
  // from their highest to their lowest (at least UPRIGHT_MIN long), so it is on the picture wherever the house is.
  const on = m.upright && covers ? boundsOf(lights, covers) : null;
  if (on) {
    const x = (on.min[0] + on.max[0]) / 2;
    const y = (on.min[1] + on.max[1]) / 2;
    const mid = (on.min[2] + on.max[2]) / 2;
    const half = Math.max((on.max[2] - on.min[2]) / 2, UPRIGHT_MIN / 2);
    const down = m.dir[2] < 0;
    const top: Vec = [x, y, mid + half];
    const bottom: Vec = [x, y, mid - half];
    return { tail: down ? top : bottom, head: down ? bottom : top, label: down ? top : bottom };
  }
  if (m.upright) {
    const corners: Vec[] = [
      [min[0], min[1], min[2]],
      [max[0], min[1], min[2]],
      [max[0], max[1], min[2]],
      [min[0], max[1], min[2]],
    ];
    let best = 0;
    let bx = -Infinity;
    corners.forEach((c, i) => {
      const s = lens.project(c);
      if (s.x > bx) [bx, best] = [s.x, i];
    });
    const c = corners[best] as Vec;
    const cx = (min[0] + max[0]) / 2;
    const cy = (min[1] + max[1]) / 2;
    const out = unit([c[0] - cx, c[1] - cy, 0]) ?? [1, 0, 0];
    const x = c[0] + out[0] * UPRIGHT_OUT;
    const y = c[1] + out[1] * UPRIGHT_OUT;
    const down = m.dir[2] < 0;
    const top: Vec = [x, y, max[2]];
    const bottom: Vec = [x, y, min[2]];
    return { tail: down ? top : bottom, head: down ? bottom : top, label: light(m.near) ?? (down ? top : bottom) };
  }
  const h = unit([m.dir[0], m.dir[1], 0]) ?? [1, 0, 0];
  const center: Vec = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  // As long as the lights reach along it, across the ground.
  const corners: Vec[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) corners.push([x, y, min[2]]);
  const along = corners.map((p) => (p[0] - center[0]) * h[0] + (p[1] - center[1]) * h[1]);
  const lo = Math.min(...along);
  const hi = Math.max(...along);
  return {
    tail: [center[0] + h[0] * lo, center[1] + h[1] * lo, center[2]],
    head: [center[0] + h[0] * hi, center[1] + h[1] * hi, center[2]],
    label: light(m.near) ?? [center[0] + h[0] * lo, center[1] + h[1] * lo, center[2]],
  };
}

/** The axis definition that points at `heading` degrees across the ground (a turn), whatever form the old one had. */
export function headingDef(heading: number): Def {
  return { kind: 'axis', angle: `${Math.round(wrap(heading))} deg` };
}

/** The axis definition that points straight down (down) or up: the upright arrow's switch. */
export function verticalDef(down: boolean): Def {
  return { kind: 'axis', direction: [0, 0, down ? -1 : 1] };
}

/**
 * turnTo is an arrow turned so its head points at the canvas point (x, y): the heading of that point, on the
 * ground, from the middle of the arrow. Null when the point is not on the ground (behind the camera) or is the
 * middle itself. An upright arrow is not turned by a drag; its switch flips it (verticalDef).
 */
export function turnTo(m: Extract<Model, { kind: 'arrow' }>, at: { x: number; y: number }, lens: Lens, lights: Lights): Def | null {
  if (m.upright) return null;
  const a = arrowAt(m, lens, lights);
  const mid: Vec = [(a.tail[0] + a.head[0]) / 2, (a.tail[1] + a.head[1]) / 2, a.tail[2]];
  const p = lens.unproject(at.x, at.y, mid[2]);
  if (!p) return null;
  const dx = p[0] - mid[0];
  const dy = p[1] - mid[1];
  if (Math.hypot(dx, dy) < 1e-6) return null;
  return headingDef((Math.atan2(dy, dx) * 180) / Math.PI);
}

/**
 * turnAcross is an upright arrow's grip dragged to the canvas point (x, y) (FX2b, SB3; the engine takes an axis's
 * direction in any way, so one drag turns a sweep from down the house to across it): once the point, on the ground
 * at the arrow's foot, is ACROSS_AT or more from the foot, the arrow points across the ground that way; nearer, it
 * stays as it is (null). A ground arrow turns as turnTo has it.
 */
export function turnAcross(m: Extract<Model, { kind: 'arrow' }>, at: { x: number; y: number }, lens: Lens, lights: Lights, covers?: Spans | null): Def | null {
  if (!m.upright) return turnTo(m, at, lens, lights);
  const a = arrowAt(m, lens, lights, covers);
  const foot: Vec = a.head[2] < a.tail[2] ? a.head : a.tail;
  const p = lens.unproject(at.x, at.y, foot[2]);
  if (!p) return null;
  const dx = p[0] - foot[0];
  const dy = p[1] - foot[1];
  if (Math.hypot(dx, dy) < ACROSS_AT) return null;
  return headingDef((Math.atan2(dy, dx) * 180) / Math.PI);
}

/** The steps a key turns an arrow by, in degrees: an arrow key, and with Shift or Page Up and Down. */
export const TURN_STEP = 5;
export const TURN_BIG = 15;

/** turnBy is an arrow turned by `deg` (counter-clockwise seen from above); the upright arrow's switch for an upright one. */
export function turnBy(m: Extract<Model, { kind: 'arrow' }>, deg: number): Def {
  if (m.upright) return verticalDef(!(m.dir[2] < 0));
  return headingDef((m.heading ?? 0) + deg);
}

/** How near a node must be, on the screen, for a dragged pin to snap to it, in CSS pixels. */
export const SNAP_PX = 14;

const round = (v: number) => Math.round(v * 100) / 100;

/** nearestNode is the node with a position nearest the canvas point on the screen (visible ones only), within `within` pixels, or null. */
export function nearestNode(at: { x: number; y: number }, nodes: readonly NodeAt[], lens: Lens, within = Infinity): NodeAt | null {
  let best: NodeAt | null = null;
  let bd = within;
  for (const n of nodes) {
    if (!n.at) continue;
    const s = lens.project([n.at.x, n.at.y, n.at.z]);
    if (!s.visible) continue;
    const d = Math.hypot(s.x - at.x, s.y - at.y);
    if (d < bd) [bd, best] = [d, n];
  }
  return best;
}

/**
 * pinTo is where a pin dragged to the canvas point goes, as a definition writes it: a node's id when one is within
 * SNAP_PX on the screen, else the point under the pointer at the pin's height (the ground when it has none), in
 * meters rounded to the centimeter. Null when the point is not on that plane.
 */
export function pinTo(pin: Point | null, at: { x: number; y: number }, lens: Lens, nodes: readonly NodeAt[], ground: number): string | number[] | null {
  const snap = nearestNode(at, nodes, lens, SNAP_PX);
  if (snap) return snap.id;
  const z = pin?.at?.[2] ?? ground;
  const p = lens.unproject(at.x, at.y, z);
  return p ? [round(p[0]), round(p[1]), round(p[2])] : null;
}

/** How far a key moves a pin, in meters: an arrow key, and with Shift. */
export const NUDGE = 0.5;
export const NUDGE_BIG = 2;

/**
 * nudge is a pin moved by a key: `by` meters toward the screen's right (dx 1), left, up (dy -1) or down, on the
 * ground plane at the pin's height, so the key moves it the way it points on the screen whichever way the camera
 * looks. Null when the pin has no position or the screen's directions do not reach the plane.
 */
export function nudge(pin: Point | null, dx: number, dy: number, by: number, lens: Lens): number[] | null {
  const at = pin?.at;
  if (!at) return null;
  const s = lens.project(at);
  const here = lens.unproject(s.x, s.y, at[2]);
  const there = lens.unproject(s.x + dx * 20, s.y + dy * 20, at[2]);
  if (!here || !there) return null;
  const d = unit([there[0] - here[0], there[1] - here[1], 0]);
  if (!d) return null;
  return [round(at[0] + d[0] * by), round(at[1] + d[1] * by), round(at[2])];
}

/** stepNode is the next (by 1) or previous (by -1) node with a position, in the layout's order, after `current`; the first when it is none. */
export function stepNode(nodes: readonly NodeAt[], current: string, by: number): string | null {
  const placed = nodes.filter((n) => n.at);
  if (placed.length === 0) return null;
  const i = placed.findIndex((n) => n.id === current);
  if (i < 0) return (placed[0] as NodeAt).id;
  return (placed[(((i + by) % placed.length) + placed.length) % placed.length] as NodeAt).id;
}

/** stripEnds is a strip's two ends: the lights with a position that come first and last on it, or null. */
export function stripEnds(lights: Lights, strip: number): [Vec, Vec] | null {
  let first: Vec | null = null;
  let last: Vec | null = null;
  for (let i = 0; i < lights.count; i++) {
    if (lights.strip[i] !== strip) continue;
    const x = lights.positions[i * 3] as number;
    if (Number.isNaN(x)) continue;
    const p: Vec = [x, lights.positions[i * 3 + 1] as number, lights.positions[i * 3 + 2] as number];
    first ??= p;
    last = p;
  }
  return first && last ? [first, last] : null;
}

/**
 * addStrip is a route with a strip clicked added to its end (the design's "click strips in order; they number
 * themselves"): both of the strip's ends, the one nearer the route's last point first, so the route runs along the
 * strip. A route with no point takes the strip in its own order.
 */
export function addStrip(def: Def, ends: [Vec, Vec]): Def {
  const pts = Array.isArray(def.points) ? [...(def.points as unknown[])] : [];
  const last = pts.at(-1);
  let [a, b] = ends;
  if (Array.isArray(last) && last.length >= 2) {
    const l = last.map((v) => meters(v) ?? 0);
    const d = (p: Vec) => Math.hypot(p[0] - (l[0] as number), p[1] - (l[1] as number), p[2] - (l[2] ?? 0));
    if (d(b) < d(a)) [a, b] = [b, a];
  }
  const w = (p: Vec) => [round(p[0]), round(p[1]), round(p[2])];
  return { ...def, kind: 'route', points: [...pts, w(a), w(b)] };
}

/** dropLast is a route without its last strip (its last two points), never fewer than two points; null when it cannot lose one. */
export function dropLast(def: Def): Def | null {
  const pts = Array.isArray(def.points) ? (def.points as unknown[]) : [];
  if (pts.length < 4) return null;
  return { ...def, points: pts.slice(0, -2) };
}

/** withOrigin is a path's definition starting at node id, the rest kept. */
export function withOrigin(def: Def, id: string): Def {
  return { ...def, origin: id };
}

/** withCenter is a pin's (or a middle's) definition at center (a node's id, or a point), the rest kept. */
export function withCenter(def: Def, center: string | number[]): Def {
  return { ...def, center };
}

/** isPath says whether a definition is a path a handle can aim: not each strip by itself, the wiring's order or the plan's. */
export function isPath(def: Def): boolean {
  const k = kindOf(def);
  return k !== '' && !BUILT_IN.has(k);
}

/** The words for a handle's two directions, by kind (as the engine's TravelHandle has them, for a definition not saved). */
export function directionWords(m: Model): { forward: string; backward: string } {
  switch (m.kind) {
    case 'path':
      return { forward: 'Away from the start', backward: 'Toward the start' };
    case 'arrow':
      if (m.upright) return m.dir[2] < 0 ? { forward: 'Down', backward: 'Up' } : { forward: 'Up', backward: 'Down' };
      return { forward: 'The way the arrow points', backward: 'Against the arrow' };
    case 'pin':
      return { forward: 'Out from the pin', backward: 'In toward the pin' };
    case 'around':
      return { forward: 'Counter-clockwise, seen from above', backward: 'Clockwise, seen from above' };
    case 'route':
      return { forward: 'In the order drawn', backward: 'Against the order drawn' };
  }
  return { forward: 'Along each strip', backward: 'Back along each strip' };
}

/** sameDef compares two definitions as their fields, whatever order they were written in. */
export function sameDef(a: Def | null, b: Def | null): boolean {
  const canon = (d: Def | null): string => (d === null ? 'null' : JSON.stringify(Object.keys(d).sort().map((k) => [k, d[k]])));
  return canon(a) === canon(b);
}

/** What a look's `mapping` setting comes to: the definition its handles draw, the saved travel it is, and whether it is one of its own not saved. */
export interface TravelOf {
  def: Def | null;
  saved: { id: string; name: string; def: Def } | null;
  /** It carries a travel not saved (an inline mapping: a handle was turned on this screen). */
  moved: boolean;
  /** The id of the travel it names that is no longer saved (deleted, or its saving undone): it travels each strip by itself (review 3, S5); "" for none. */
  gone: string;
}

/**
 * travelOf reads a look's `mapping`: an object is a travel of its own, not saved (moved); a travel's id names a saved
 * one; none ("" or absent) is its place's, `effective` (the server's word for which). A saved travel not in the list
 * (deleted meanwhile) draws nothing.
 */
export function travelOf<T extends { id: string; name: string; def: Def | null }>(raw: unknown, effective: string, travels: readonly T[]): TravelOf {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return { def: raw as Def, saved: null, moved: true, gone: '' };
  const id = typeof raw === 'string' && raw !== '' ? raw : effective;
  const t = travels.find((x) => x.id === id) ?? null;
  return { def: t?.def ?? null, saved: t ? { id: t.id, name: t.name, def: t.def ?? {} } : null, moved: false, gone: t || !id ? '' : id };
}

/** How many wave fronts a sweep draws across the ground, and how far apart they spread along it (a share of its length). */
export const FRONTS = 5;

/**
 * waveFronts are a sweep's wave fronts (the design's "the wave fronts it makes"): FRONTS lines across the ground,
 * square to its heading, spread over the middle of the arrow, each as wide as the lights reach across it. None for
 * an upright arrow, whose fronts are level planes the picture cannot show as lines.
 */
export function waveFronts(m: Extract<Model, { kind: 'arrow' }>, lens: Lens, lights: Lights): [Vec, Vec][] {
  if (m.upright) return [];
  const a = arrowAt(m, lens, lights);
  const h = unit([m.dir[0], m.dir[1], 0]) ?? [1, 0, 0];
  const across: Vec = [-h[1], h[0], 0];
  const { min, max } = m.bounds;
  const center: Vec = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, a.tail[2]];
  const corners: Vec[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) corners.push([x, y, a.tail[2]]);
  const wide = corners.map((p) => (p[0] - center[0]) * across[0] + (p[1] - center[1]) * across[1]);
  const lo = Math.min(...wide);
  const hi = Math.max(...wide);
  const len = Math.hypot(a.head[0] - a.tail[0], a.head[1] - a.tail[1]);
  const out: [Vec, Vec][] = [];
  for (let i = 0; i < FRONTS; i++) {
    const t = 0.3 + (0.4 * i) / (FRONTS - 1); // over the middle 40% of the arrow
    const at: Vec = [a.tail[0] + h[0] * len * t, a.tail[1] + h[1] * len * t, a.tail[2]];
    out.push([
      [at[0] + across[0] * lo, at[1] + across[1] * lo, at[2]],
      [at[0] + across[0] * hi, at[1] + across[1] * hi, at[2]],
    ]);
  }
  return out;
}

/** How many points an Around's curved arrow is drawn through, and how far round it goes, in degrees. */
export const ARC_POINTS = 24;
export const ARC_TURN = 270;

/**
 * aroundArc is an Around's curved arrow (the design's "a center pin and a curved arrow"): from where its lap starts
 * (its angle), counter-clockwise seen from above (the way a pattern moving forward goes), ARC_TURN degrees round its
 * middle at the middle's height, a third of the way to the lights' nearest edge, never under a meter. Null when the
 * middle has no position.
 */
export function aroundArc(m: Extract<Model, { kind: 'around' }>, bounds: Bounds | null): Vec[] | null {
  const c = m.at?.at;
  if (!c) return null;
  let r = 1;
  if (bounds) {
    const reach = Math.min(c[0] - bounds.min[0], bounds.max[0] - c[0], c[1] - bounds.min[1], bounds.max[1] - c[1]);
    r = Math.max(1, reach / 3);
  }
  const out: Vec[] = [];
  for (let i = 0; i <= ARC_POINTS; i++) {
    const deg = m.angle + (ARC_TURN * i) / ARC_POINTS;
    const rad = (deg * Math.PI) / 180;
    out.push([c[0] + r * Math.cos(rad), c[1] + r * Math.sin(rad), c[2]]);
  }
  return out;
}

/** How long a piece of a roofline path must be on the screen to carry an arrow, in CSS pixels (the Travel view's rule). */
export const ARROW_MIN_PX = 34;

/**
 * pieceArrow is where a roofline path's piece carries its arrow: at its middle on the screen, pointing from the end
 * the pattern reaches first to the other, with the screen angle of that direction in degrees (0 to the right,
 * clockwise, as the screen's y runs down). Null for a piece reached all at once (no arrow: lit together), one not in
 * view, or one shorter than ARROW_MIN_PX on the screen.
 */
export function pieceArrow(from: Vec, to: Vec, rises: boolean, lens: Lens): { x: number; y: number; deg: number } | null {
  if (!rises) return null;
  const a = lens.project(from);
  const b = lens.project(to);
  if (!a.visible || !b.visible) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < ARROW_MIN_PX) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, deg: (Math.atan2(dy, dx) * 180) / Math.PI };
}

/** How near two of a route's points must be on the screen to share one label, in CSS pixels. */
export const SAME_PLACE_PX = 16;

/**
 * routeLabels groups a route's numbered points by where they are on the screen (review 3, S3): points within
 * SAME_PLACE_PX of a group's first share its label, which reads every step there in order ("1, 5, 9"), so a walk
 * repeated, or strips sharing an end, leave no number under another. Points not in view (null) are left out.
 */
export function routeLabels(points: readonly (Screen | null)[]): { x: number; y: number; steps: number[] }[] {
  const out: { x: number; y: number; steps: number[] }[] = [];
  points.forEach((p, i) => {
    if (!p || !p.visible) return;
    const g = out.find((q) => Math.hypot(q.x - p.x, q.y - p.y) <= SAME_PLACE_PX);
    if (g) g.steps.push(i + 1);
    else out.push({ x: p.x, y: p.y, steps: [i + 1] });
  });
  return out;
}

/** routeLine is the points a route's line is drawn through: back to its first when it is closed. */
export function routeLine<T>(points: readonly T[], closed: boolean): T[] {
  return closed && points.length > 2 ? [...points, points[0] as T] : [...points];
}

/** A path GET /travels/path answered: the definition it was asked for (its JSON) and the answer. */
export interface AskedPath {
  key: string;
  path: { gen: number };
}

/**
 * pathShown is the answer to draw for the definition shown (key) in the site generation shown (gen), or null
 * (review 4, S2): an answer for another definition, or solved in another generation (before a reload, or after one
 * the screen has not read yet), is not drawn.
 */
export function pathShown<A extends AskedPath>(got: A | null, key: string, gen: number): A['path'] | null {
  return got && got.key === key && got.path.gen === gen ? got.path : null;
}

/** How many steps along the upright arrow switchAt tries, from its head back to its tail. */
export const SWITCH_STEPS = 32;

/** Where the upright arrow's switch stands: the point of the arrow it belongs to, and the canvas point it is drawn at. */
export interface SwitchPlace {
  at: Vec;
  x: number;
  y: number;
}

/**
 * switchAt is where the upright arrow's switch stands (review 4, S1). It is drawn whole, its middle at least `inset`
 * inside the picture (`frame`), never cut by the edge: at the arrow's head when it fits there, else at the first
 * point back along the arrow, toward its tail, where it does; and when no point of the arrow leaves it room (an
 * upright arrow at the picture's side, as a house drawn to the edge as it loads has it), beside the arrow, moved in
 * just far enough (no further than `inset`). It is drawn while any of its arrow is on the picture: null when none is.
 */
export function switchAt(tail: Vec, head: Vec, lens: Lens, frame: { w: number; h: number }, inset: { x: number; y: number }): SwitchPlace | null {
  if (frame.w < 2 * inset.x || frame.h < 2 * inset.y) return null;
  let best: (SwitchPlace & { d: number }) | null = null;
  for (let i = 0; i <= SWITCH_STEPS; i++) {
    const t = i / SWITCH_STEPS;
    const at: Vec = [head[0] + (tail[0] - head[0]) * t, head[1] + (tail[1] - head[1]) * t, head[2] + (tail[2] - head[2]) * t];
    const s = lens.project(at);
    if (!s.visible || s.x < 0 || s.y < 0 || s.x > frame.w || s.y > frame.h) continue;
    const x = Math.min(Math.max(s.x, inset.x), frame.w - inset.x);
    const y = Math.min(Math.max(s.y, inset.y), frame.h - inset.y);
    const d = Math.hypot(x - s.x, y - s.y);
    if (d === 0) return { at, x, y };
    if (!best || d < best.d) best = { at, x, y, d };
  }
  return best && { at: best.at, x: best.x, y: best.y };
}

/**
 * nearestLight is the light nearest a point, by its position, and how far it is, in meters (FX2b, SB42: a pin is
 * said by the place it is near); null with no light placed.
 */
export function nearestLight(at: Vec, lights: Lights): { light: number; meters: number } | null {
  let best = -1;
  let d2 = Infinity;
  for (let i = 0; i < lights.count; i++) {
    const x = lights.positions[i * 3] as number;
    if (Number.isNaN(x)) continue;
    const dx = x - at[0];
    const dy = (lights.positions[i * 3 + 1] as number) - at[1];
    const dz = (lights.positions[i * 3 + 2] as number) - at[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < d2) [best, d2] = [i, d];
  }
  return best < 0 ? null : { light: best, meters: Math.sqrt(d2) };
}

/** How near a pin must be to its nearest light to be said to be at its place, in meters. */
export const AT_PLACE = 0.5;
