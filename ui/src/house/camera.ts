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
 * fitPoints is a pose looking at points along along (from the target to the eye), standing back so every point is on
 * the screen with FILL of it used, as fitDistance does for a box's corners, and with their extent centered on the
 * screen: the target moves across the view until the extent's middle is the screen's (eight passes settle it), and
 * the eye stands back once more for where it ended.
 */
export function fitPoints(points: readonly Vec[], along: Vec, fov: number, aspect: number): Pose {
  const back = norm(along);
  const f: Vec = [-back[0], -back[1], -back[2]];
  const worldUp: Vec = Math.abs(f[2]) > 0.999 ? [0, 1, 0] : [0, 0, 1];
  const r = norm(cross(f, worldUp));
  const u = cross(r, f);
  const ty = Math.tan(((fov * Math.PI) / 180) / 2) * FILL;
  const tx = ty * aspect;
  let lo: Vec = [Infinity, Infinity, Infinity];
  let hi: Vec = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1]), Math.min(lo[2], p[2])];
    hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1]), Math.max(hi[2], p[2])];
  }
  if (!points.length) return { from: [back[0] * 10, back[1] * 10, back[2] * 10], to: [0, 0, 0], fov };
  let to: Vec = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const stand = () => {
    let d = 0;
    for (const c of points) {
      const p = sub(c, to);
      const z = dot(p, f);
      d = Math.max(d, Math.abs(dot(p, r)) / tx - z, Math.abs(dot(p, u)) / ty - z);
    }
    return Math.max(d, 0.5);
  };
  let d = 0.5;
  for (let pass = 0; pass < 8; pass++) {
    d = stand();
    // Where each point falls on the screen (its offset over its depth), and the depths of the extreme ones: the target
    // moves across by the extent's middle at the mean depth of the two points that bound it, on each axis.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    let dx0 = d, dx1 = d, dy0 = d, dy1 = d;
    for (const c of points) {
      const p = sub(c, to);
      const depth = dot(p, f) + d;
      if (depth <= 0) continue;
      const x = dot(p, r) / depth, y = dot(p, u) / depth;
      if (x < x0) [x0, dx0] = [x, depth];
      if (x > x1) [x1, dx1] = [x, depth];
      if (y < y0) [y0, dy0] = [y, depth];
      if (y > y1) [y1, dy1] = [y, depth];
    }
    if (!Number.isFinite(x0)) break;
    const sx = ((x0 + x1) / 2) * ((dx0 + dx1) / 2);
    const sy = ((y0 + y1) / 2) * ((dy0 + dy1) / 2);
    to = [to[0] + r[0] * sx + u[0] * sy, to[1] + r[1] * sx + u[1] * sy, to[2] + r[2] * sx + u[2] * sy];
  }
  // Standing back again for the target the last pass centered.
  d = stand();
  return { from: [to[0] + back[0] * d, to[1] + back[1] * d, to[2] + back[2] * d], to, fov };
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
export function planView(box: Box, aspect: number): { x: number; y: number; height: number } {
  const w = Math.max(box[3] - box[0], 0.5);
  const h = Math.max(box[4] - box[1], 0.5);
  return { x: (box[0] + box[3]) / 2, y: (box[1] + box[4]) / 2, height: Math.max(h, w / aspect) / FILL };
}

/** merge is the box around two boxes, either of which may be missing. */
export function merge(a: Box | null, b: Box | null): Box | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])];
}

/**
 * thinning is the step between dots kept on the screen: 1 keeps every
 * light, 2 every other, and so on in powers of two, so zooming in adds
 * dots between the ones there and none move. Lights pitchPx apart on the
 * screen are thinned until kept dots are at least minPx apart.
 */
export function thinning(pitchPx: number, minPx: number): number {
  if (!(pitchPx > 0)) return 1;
  let s = 1;
  while (s * pitchPx < minPx && s < 1024) s *= 2;
  return s;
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
