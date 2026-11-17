// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where the camera starts: a site's camera (from a point toward another,
// or along a direction with the distance fitted to the screen), fitted to
// the box around what is drawn. Meters, Z up. Pure, so node --test runs it.

import type { Box } from './geometry.ts';

export type Vec = [number, number, number];

/** A camera as the site document gives it (uiapi Camera). */
export interface SiteCamera {
  from?: number[] | undefined;
  to?: number[] | undefined;
  direction?: number[] | undefined;
  /** Vertical field of view in degrees; 0 for the default. */
  fov: number;
}

/** A pose: where the camera is, what it looks at, its vertical field of view. */
export interface Pose {
  from: Vec;
  to: Vec;
  fov: number;
  /** The clipping planes, where the pose says them (a home's, fitPoints): else clipFor's, from the distance to the target. */
  near?: number | undefined;
  far?: number | undefined;
}

/**
 * clipFor is the perspective eye's clipping planes for a pose, as the renderer applies them: the pose's own, where it
 * gives them, else from the distance to its target (near a five-hundredth of it, at least 5 cm; far twenty times it).
 */
export function clipFor(p: Pose): { near: number; far: number } {
  const d = Math.hypot(p.from[0] - p.to[0], p.from[1] - p.to[1], p.from[2] - p.to[2]);
  return { near: p.near ?? Math.max(0.05, d / 500), far: p.far ?? d * 20 };
}

export const DEFAULT_FOV = 35;
/** Looking at the house from the front, a little to the left and above, as the mockups do. */
export const DEFAULT_DIRECTION: Vec = [-0.3, -0.75, 0.55];
/** The share of the screen the fitted house may fill. */
export const FILL = 0.92;

const vec = (v: number[] | undefined): Vec | null =>
  v && v.length === 3 && v.every((x) => Number.isFinite(x)) ? [v[0]!, v[1]!, v[2]!] : null;
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec): Vec => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** center is the middle of a box. */
export function center(b: Box): Vec {
  return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
}

/**
 * fitDistance is how far back along dir (pointing from the target to the
 * camera) the camera must stand so every corner of box is on the screen,
 * with FILL of it used, at a vertical field of view of fov degrees and an
 * aspect of width over height.
 */
export function fitDistance(box: Box, to: Vec, dir: Vec, fov: number, aspect: number): number {
  const back = norm(dir);
  const f: Vec = [-back[0], -back[1], -back[2]]; // the way the camera looks
  // Z up; looking straight down, take Y as up on the screen.
  const worldUp: Vec = Math.abs(f[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  const r = norm(cross(f, worldUp));
  const u = cross(r, f);
  const ty = Math.tan(((fov * Math.PI) / 180) / 2) * FILL;
  const tx = ty * aspect;
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const c: Vec = [box[i & 1 ? 3 : 0], box[i & 2 ? 4 : 1], box[i & 4 ? 5 : 2]];
    const p = sub(c, to);
    const z = dot(p, f);
    d = Math.max(d, Math.abs(dot(p, r)) / tx - z, Math.abs(dot(p, u)) / ty - z);
  }
  return Math.max(d, 0.5);
}

/** poseFor turns a site's camera, or none, into a pose fitted to box. */
export function poseFor(cam: SiteCamera | null, box: Box, aspect: number): Pose {
  const fov = cam && cam.fov > 0 ? cam.fov : DEFAULT_FOV;
  const from = vec(cam?.from);
  const to = vec(cam?.to) ?? center(box);
  if (from) return { from, to, fov };
  const dir = norm(vec(cam?.direction) ?? DEFAULT_DIRECTION);
  const d = fitDistance(box, to, dir, fov, aspect);
  return { from: [to[0] + dir[0] * d, to[1] + dir[1] * d, to[2] + dir[2] * d], to, fov };
}

/**
 * framePose frames a box from the direction the site's camera looks along (its direction, or from its from toward its
 * to), with its field of view; with no camera, from the default direction. Calibrate's locator frames the strip being
 * measured with it (WP17, N2; review 5, S3): the house as the site's camera shows it, nearer.
 */
export function framePose(cam: SiteCamera | null, box: Box, aspect: number): Pose {
  const from = vec(cam?.from);
  const to = vec(cam?.to);
  const along = vec(cam?.direction) ?? (from && to ? ([from[0] - to[0], from[1] - to[1], from[2] - to[2]] as Vec) : null);
  return poseFor({ fov: cam?.fov ?? 0, direction: along && along.some((x) => x !== 0) ? along : undefined }, box, aspect);
}

/**
 * A screen's own view of the house (HS2): the picture starts there, is not moved until a person moves it, and Reset
 * view returns to it. A box of the site (meters, Z up) is framed; 'lights' frames the lights themselves, their extent
 * as the camera sees it, centered (the site's box takes in the yard, so the house filled about half its picture).
 */
export type Home = Box | 'lights';

/** homeAlong is the way from the target to the eye that a home is seen from: the site's camera's, else the default. */
export function homeAlong(cam: SiteCamera | null): Vec {
  const from = vec(cam?.from);
  const to = vec(cam?.to);
  const along = vec(cam?.direction) ?? (from && to ? sub(from, to) : null);
  return norm(along && along.some((x) => x !== 0) ? along : DEFAULT_DIRECTION);
}

/** turned is the same way seen from the other side of the house: half round about the vertical (as behind turns it). */
export function turned(along: Vec): Vec {
  return [-along[0], -along[1], along[2]];
}

/** corners lists a box's eight corners. */
export function corners(b: Box): Vec[] {
  return Array.from({ length: 8 }, (_, i): Vec => [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]]);
}

/**
 * The polar angles (from straight up) the picture's controls keep a perspective eye within: house.ts's makeControls. The
 * whole way round, from straight above to straight below (FX13, the owner: "Can we remove the camera limits? If I want
 * to look at the house from below, i should be able to do that"), short of the two poles only by what the orbit's
 * math needs to stay sound there (a direction straight along the up axis has no heading).
 */
export const POLAR_MIN = 1e-6;
export const POLAR_MAX = Math.PI - 1e-6;

/**
 * keptAlong is along as the renderer keeps it: its angle from straight up held within POLAR_MIN and POLAR_MAX, its
 * heading kept (HS2 review, M1: the controls clamp the eye after a pose is applied, so a fit for a direction outside
 * those limits came out clipped; the fit is made for the direction that is kept).
 */
export function keptAlong(along: Vec): Vec {
  const a = norm(along);
  const polar = Math.acos(Math.max(-1, Math.min(1, a[2])));
  const kept = Math.min(POLAR_MAX, Math.max(POLAR_MIN, polar));
  if (kept === polar) return a;
  const h = Math.hypot(a[0], a[1]);
  const [hx, hy] = h > 1e-9 ? [a[0] / h, a[1] / h] : [0, -1];
  return [hx * Math.sin(kept), hy * Math.sin(kept), Math.cos(kept)];
}

/** How near the eye may stand to the nearest point it frames, in meters (as fitDistance's least distance). */
const NEAREST = 0.5;

/**
 * fitPoints is a pose looking at points along along (from the target to the eye; as the renderer keeps it, keptAlong),
 * standing as near as it can with every point on the screen within FILL of it, and the points' extent centered on the
 * screen (HS2 review, M1: an iterated correction overshot for long, deep, lopsided extents; this is solved directly).
 *
 * The eye's axes are fixed by the direction: f the way it looks, r and u the screen's right and up. On each axis, the
 * nearest eye that keeps every point within that axis's half-angle has the extreme points on both edges: two lines of
 * the frustum, each through its extreme point, solved for where they meet (the eye's depth along f and its offset on
 * the axis). The eye stands at the deeper of the two axes' depths (and at least NEAREST before the nearest point), so
 * that axis is exactly fitted: both its edges touched, centered, FILL of the screen. On the other axis, at that depth,
 * the offset is the one whose projected extent is centered: its middle falls monotonically as the offset grows, so it
 * is bisected between the points' least and greatest offsets to a millionth of a millimeter, or 200 halvings at most
 * (where it stops at the bracket's middle, within that bracket's width of exact). A point, or points at the nearest
 * distance, cannot fill FILL of the screen: they are centered, as near as allowed.
 */
export function fitPoints(points: readonly Vec[], along: Vec, fov: number, aspect: number, win: Clear | null = null): Pose {
  const back = keptAlong(along);
  const f: Vec = [-back[0], -back[1], -back[2]];
  const worldUp: Vec = Math.abs(f[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  const r = norm(cross(f, worldUp));
  const u = cross(r, f);
  const ty = Math.tan(((fov * Math.PI) / 180) / 2) * FILL;
  const tx = ty * aspect;
  // Each axis's two edges as slopes from the eye's axis (HS3): the upper edge's and the lower edge's (as a positive
  // number to the other side). With no window both are FILL of the screen's half (tx, ty: as always); with a window,
  // FILL of the window's half about the window's middle.
  const edges = (lo: number, hi: number, full: number): [number, number] => {
    const m = (lo + hi) / 2, h = ((hi - lo) / 2) * FILL;
    return [(m + h) * full, (h - m) * full];
  };
  const tanY = Math.tan(((fov * Math.PI) / 180) / 2);
  const [xHi, xLo] = win ? edges(win.x0, win.x1, tanY * aspect) : [tx, tx];
  const [yHi, yLo] = win ? edges(win.y0, win.y1, tanY) : [ty, ty];
  if (!points.length) return { from: [back[0] * 10, back[1] * 10, back[2] * 10], to: [0, 0, 0], fov };
  const xs = points.map((p) => dot(p, r));
  const ys = points.map((p) => dot(p, u));
  const zs = points.map((p) => dot(p, f));
  // The nearest depth on one axis: the frustum's two edges through that axis's extreme points meet there.
  const depthFor = (vs: readonly number[], tHi: number, tLo: number) => {
    let hi = -Infinity, lo = -Infinity;
    for (let i = 0; i < vs.length; i++) {
      hi = Math.max(hi, vs[i]! - tHi * zs[i]!);
      lo = Math.max(lo, -vs[i]! - tLo * zs[i]!);
    }
    return -(hi + lo) / (tHi + tLo);
  };
  const zNear = Math.min(...zs);
  const cf = Math.min(depthFor(xs, xHi, xLo), depthFor(ys, yHi, yLo), zNear - NEAREST);
  // The offset on one axis whose projected extent is centered between its edges (on the window's middle; with no
  // window, the screen's), at depth cf.
  const centered = (vs: readonly number[], tHi: number, tLo: number) => {
    const target = tHi - tLo;
    const middle = (c: number) => {
      let a = Infinity, b = -Infinity;
      for (let i = 0; i < vs.length; i++) {
        const x = (vs[i]! - c) / (zs[i]! - cf);
        if (x < a) a = x;
        if (x > b) b = x;
      }
      return a + b - target;
    };
    let lo = Math.min(...vs), hi = Math.max(...vs);
    // With a window off the screen's middle the offset may lie outside the points' own: the bracket widens until it
    // holds it (with none, it already does: the middle is 0 or more at the least, 0 or less at the greatest).
    const span = Math.max(hi - lo, 1);
    for (let k = 0; k < 64 && middle(lo) < 0; k++) lo -= span * 2 ** k;
    for (let k = 0; k < 64 && middle(hi) > 0; k++) hi += span * 2 ** k;
    for (let k = 0; k < 200 && hi - lo > 1e-9; k++) {
      const mid = (lo + hi) / 2;
      if (middle(mid) > 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const cr = centered(xs, xHi, xLo);
  const cu = centered(ys, yHi, yLo);
  const from: Vec = [r[0] * cr + u[0] * cu + f[0] * cf, r[1] * cr + u[1] * cu + f[1] * cf, r[2] * cr + u[2] * cu + f[2] * cf];
  // The target on the eye's axis, at the middle of the points' depths (what a person's orbit turns about).
  const zFar = Math.max(...zs);
  const toDepth = (zNear + zFar) / 2 - cf;
  // The clipping planes from the points' own depths (HS2 review 2, M1: a near plane from the distance to the target cut
  // off near points the fit had framed): near no farther than half the nearest point's depth (and no farther than
  // clipFor's own), far half as deep again as the farthest point (and no nearer than clipFor's).
  const plain = clipFor({ from, to: [from[0] + f[0] * toDepth, from[1] + f[1] * toDepth, from[2] + f[2] * toDepth], fov });
  const near = Math.min(plain.near, (zNear - cf) / 2);
  const far = Math.max(plain.far, (zFar - cf) * 1.5);
  return { from, to: [from[0] + f[0] * toDepth, from[1] + f[1] * toDepth, from[2] + f[2] * toDepth], fov, near, far };
}

/**
 * A part of the screen, as the screen's own coordinates from -1 to 1 (x right, y up): what is left clear of what a
 * screen draws over its picture (HS3).
 */
export interface Clear {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Covered: how much of the picture's box, at each edge, a screen draws over, in CSS px (HS3). */
export interface Covered {
  top?: number | undefined;
  right?: number | undefined;
  bottom?: number | undefined;
  left?: number | undefined;
}

/** The least clear part a fit is made for, in CSS px (HS3 review 1, M1): a cover that leaves less is fitted into this. */
export const LEAST_CLEAR = 1;

/** coveredEdges is a cover's four edges, top, right, bottom, left, each 0 or more, or null when none is covered. */
export function coveredEdges(covered: Covered | null | undefined): [number, number, number, number] | null {
  if (!covered) return null;
  const c = (v: number | undefined) => (typeof v === 'number' && v > 0 ? v : 0);
  const e: [number, number, number, number] = [c(covered.top), c(covered.right), c(covered.bottom), c(covered.left)];
  return e.every((x) => x === 0) ? null : e;
}

/**
 * coveredKey is a cover as one value (HS3 review 1, M3): its four edges in one order, a missing edge 0, '' for none, so
 * the same cover written in another order, or with its zeros written out, is the same value and refits nothing.
 */
export function coveredKey(covered: Covered | null | undefined): string {
  const e = coveredEdges(covered);
  return e ? JSON.stringify(e) : '';
}

/**
 * clearWindow is what is left clear of covered on a canvas w by h, as a Clear; null with nothing covered (the whole
 * screen, as always). The clear part is the one really there, however small (HS3 review 1, M1: a part under a tenth
 * of a side was once taken for the whole canvas, and a one-pixel growth of a cover put the subject under it): where
 * less than LEAST_CLEAR is left, the fit is made for LEAST_CLEAR about the clear part's middle, within the canvas, so a
 * cover that grows only ever makes the subject smaller, never larger under it.
 */
export function clearWindow(covered: Covered | null | undefined, w: number, h: number): Clear | null {
  const e = coveredEdges(covered);
  if (!e || w <= 0 || h <= 0) return null;
  const [t, r, b, l] = e;
  // The clear span along one side, in px from its start: at least LEAST_CLEAR (or the side, if shorter), about its middle.
  const span = (lo: number, hi: number, size: number): [number, number] => {
    const a = lo, z = size - hi;
    const least = Math.min(LEAST_CLEAR, size);
    if (z - a >= least) return [a, z];
    const m = Math.min(size - least / 2, Math.max(least / 2, (a + z) / 2));
    return [m - least / 2, m + least / 2];
  };
  const [x0, x1] = span(l, r, w);
  const [y0, y1] = span(t, b, h); // from the top
  return { x0: -1 + (2 * x0) / w, x1: -1 + (2 * x1) / w, y0: 1 - (2 * y1) / h, y1: 1 - (2 * y0) / h };
}

/** boxAround is the box around points (lo, hi), or null for none. */
export function boxAround(points: readonly Vec[]): Box | null {
  if (!points.length) return null;
  const b: Box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of points) for (let k = 0; k < 3; k++) {
    b[k] = Math.min(b[k]!, p[k]!);
    b[k + 3] = Math.max(b[k + 3]!, p[k]!);
  }
  return b;
}

/**
 * planView is the flat plan's view: the box's x and y on the screen (y
 * down, as the drawing is), with FILL of it used. It gives the center and
 * the height of the view in meters.
 */
export function planView(box: Box, aspect: number, share = 1): { x: number; y: number; height: number } {
  const w = Math.max(box[3] - box[0], 0.5);
  const h = Math.max(box[4] - box[1], 0.5);
  // share (HS3): the part of the screen's height the plan is fitted into (its aspect then that part's); 1, the whole.
  return { x: (box[0] + box[3]) / 2, y: (box[1] + box[4]) / 2, height: share === 1 ? Math.max(h, w / aspect) / FILL : Math.max(h, w / aspect) / FILL / share };
}

/** merge is the box around two boxes, either of which may be missing. */
export function merge(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])];
}

/**
 * ringLevel is how far a chain of marks (the outline's rings) is thinned so
 * that marks pitchPx apart on the screen stay about minPx apart: 0 keeps
 * every mark, and each 1 more halves them. It changes with the zoom with no
 * step (log2(minPx / pitchPx), from 0 to 10): the marks between those kept
 * fade as it rises through each whole number (shaders.ts, MARK_VERTEX), so
 * none appears or goes at a threshold.
 */
export function ringLevel(pitchPx: number, minPx: number): number {
  if (!(pitchPx > 0) || !(minPx > 0)) return 0;
  return Math.min(10, Math.max(0, Math.log2(minPx / pitchPx)));
}

/**
 * behind is a pose from the other side of the house (a view's back yard,
 * W2a): the same eye's direction turned half round about the vertical,
 * looking at the middle of box and standing back as far as fits box on a
 * screen of that aspect (review 1, S2: a turned eye kept the front's
 * distance and target, and cut the house off).
 */
export function behind(p: Pose, box: Box, aspect: number): Pose {
  const dir = norm([p.to[0] - p.from[0], p.to[1] - p.from[1], p.from[2] - p.to[2]]);
  const to = center(box);
  const d = fitDistance(box, to, dir, p.fov, aspect);
  return { from: [to[0] + dir[0] * d, to[1] + dir[1] * d, to[2] + dir[2] * d], to, fov: p.fov };
}
