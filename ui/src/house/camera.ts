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
