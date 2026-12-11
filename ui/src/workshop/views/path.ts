// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Travel and Stretch views (slices W5a, W5b): "how does this path
// flow, and which way?" and "where is a pattern stretched or squeezed on
// this path?". Every figure is the engine's distance and stretch at each
// light (GET /overlays/travel); this module makes them a PathView
// (pathViewOf), says them and paints them. Pure, so node --test runs it
// (path.test.ts).
//
// Distances along a path are in the home unit with one decimal ("59.7 ft";
// the start, exactly 0, is "0 ft"), by one function, pathMeters (kit/units.ts,
// homeLength), everywhere a view writes one; the engine's figures stay
// meters. A stretch is "×" and two figures ("×0.34", "×2.8"); above ×20 it
// is "over ×20".

import type { PathJoin, PathPiece, PathStrip, PathView, Point, Site, Travel, TravelGap, TravelLight } from '../../api/model.ts';
import { meters as metersOf } from '../../api/travelDef.ts';
import { HOME_UNIT, homeFigure, homeLength, homeWhole } from '../../kit/units.ts';

export type RGB = readonly [number, number, number];

/** A light not on the path, in PathView's levels and steps. */
export const OFF = 255;
/** The lighter end of the scale in PathView's levels. */
export const TOP = 250;

/** decode reads PathView's base64 bytes. */
export function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A stretch's step, 0 (squeezed, under ×0.5) to 4 (stretched, over ×2). */
export function stretchStep(s: number): number {
  return s < 0.5 ? 0 : s < 0.8 ? 1 : s <= 1.25 ? 2 : s <= 2 ? 3 : 4;
}

/** A point a travel's definition names: a node of the site, or [x, y, z] in meters. */
function pointOf(site: Pick<Site, 'nodes'>, ref: unknown): Point | null {
  if (typeof ref === 'string') return site.nodes?.find((n) => n.id === ref)?.at ?? null;
  if (Array.isArray(ref) && ref.length >= 2) return { x: Number.parseFloat(ref[0]), y: Number.parseFloat(ref[1]), z: Number.parseFloat(ref[2] ?? 0) };
  return null;
}

/**
 * pathViewOf is what the Travel and Stretch views draw for a path, from
 * GET /overlays/travel's distance (u), stretch, pieces, gaps, and joins:
 * the scale's ends, each light's level and step, the strips the path reaches
 * and how far along it, its nearest and farthest lights, and its 3-D marks.
 */
export function pathViewOf(
  gen: number,
  travel: string,
  def: Record<string, unknown>,
  tv: {
    u: (number | null)[] | null;
    stretch: (number | null)[] | null;
    pieces?: PathPiece[] | null;
    gaps?: TravelGap[] | null;
    joins?: PathJoin[] | null;
    near?: TravelLight;
    far?: TravelLight;
    lap_line?: Point[];
  },
  site: Pick<Site, 'strips' | 'nodes'>,
): PathView {
  const u = tv.u ?? [];
  const stretch = tv.stretch ?? [];
  const n = u.length;
  const kind = (typeof def.kind === 'string' ? def.kind : 'flow') as PathView['kind'];
  const on = (i: number) => typeof u[i] === 'number' && Number.isFinite(u[i]);
  let hi = -Infinity;
  for (let i = 0; i < n; i++) if (on(i)) hi = Math.max(hi, u[i]!);
  const given = metersOf(def.lap) ?? 0;
  const laps = kind === 'angular' || (kind === 'route' && def.closed !== false);
  const lap = kind === 'angular' ? (given > 0 ? given : 10) : kind === 'route' ? (given > 0 ? given : Math.max(0, hi)) : 0;
  const d = (i: number) => (laps && lap > 0 ? u[i]! - Math.floor(u[i]! / lap) * lap : u[i]!);
  let lo = Infinity;
  hi = -Infinity;
  let near = -1;
  let far = -1;
  for (let i = 0; i < n; i++) {
    if (!on(i)) continue;
    const x = d(i);
    if (near < 0 || x < d(near)) near = i;
    if (far < 0 || x > d(far)) far = i;
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  const [from, to] = near < 0 ? [0, 0] : laps ? [0, lap] : kind === 'axis' ? [lo, hi] : kind === 'route' ? [Math.min(0, lo), lap] : [Math.min(0, lo), hi];
  const levels = new Uint8Array(n).fill(OFF);
  const steps = new Uint8Array(n).fill(OFF);
  const meters = [0, 0, 0, 0, 0];
  const strips: PathStrip[] = [];
  const unreached: number[] = [];
  let even = true;
  (site.strips ?? []).forEach((s, k) => {
    const lights = (s.spans ?? []).flatMap(([a, b]) => Array.from({ length: Math.abs(b - a) + 1 }, (_, j) => (a <= b ? a + j : a - j))).filter((i) => i < n);
    const reached = lights.filter(on);
    if (reached.length === 0) return unreached.push(k);
    const ds = reached.map(d);
    const ss = reached.map((i) => stretch[i] ?? 1);
    for (const [j, i] of reached.entries()) {
      levels[i] = to > from ? Math.round(Math.max(0, Math.min(TOP, ((ds[j]! - from) / (to - from)) * TOP))) : 0;
      steps[i] = stretchStep(ss[j]!);
      meters[steps[i]!]! += s.pitch ?? 0;
      if (Math.abs(ss[j]! - 1) > 1e-3) even = false;
    }
    // The way it runs, from each step along it; a step across where a lap starts over says nothing.
    let up = 0;
    let down = 0;
    let wrapped = false;
    for (let j = 1; j < reached.length; j++) {
      const step = ds[j]! - ds[j - 1]!;
      if (laps && Math.abs(step) > lap / 2) wrapped = true;
      else if (step > 0) up += step;
      else down -= step;
    }
    const runs = up + down < 0.1 * s.length ? 'together' : up > 0.1 * (up + down) && down > 0.1 * (up + down) ? 'both' : up > down ? 'with' : 'against';
    strips.push({ strip: k, ranges: ranges(ds, wrapped ? lap : 0), stretch: [Math.min(...ss), Math.max(...ss)], runs });
  });
  strips.sort((x, y) => x.ranges![0]![0]! - y.ranges![0]![0]!);
  const light = (i: number) => (i < 0 ? null : { light: i, at: null, distance: d(i) });
  const points = def.points as unknown[] | undefined;
  const last = kind === 'route' && !laps && points?.length ? pointOf(site, points[points.length - 1]) : null;
  const b64 = (b: Uint8Array) => {
    let bin = '';
    for (const x of b) bin += String.fromCharCode(x);
    return btoa(bin);
  };
  const start = kind === 'flow' ? pointOf(site, def.origin) : kind === 'route' ? pointOf(site, (def.points as unknown[] | undefined)?.[0]) : kind === 'axis' ? null : pointOf(site, def.center);
  return {
    gen, travel, kind, laps, lap, from, to, levels: b64(levels), steps: b64(steps), strips, unreached, pieces: tv.pieces ?? [], start,
    near: tv.near ?? light(near), far: tv.far ?? light(far), gaps: tv.gaps ?? [], joins: tv.joins ?? [], meters, length: meters.reduce((x, y) => x + y, 0), even,
    ...(tv.lap_line ? { lap_line: tv.lap_line } : {}), ...(last ? { end: { light: -1, at: last, distance: lap } } : {}),
  };
}

/**
 * ranges are a strip's distances as one range, or, across where a lap starts (lap > 0), two: from its lights just
 * before the lap's end to the lap, then from 0, split at the largest gap between its distances.
 */
function ranges(ds: readonly number[], lap: number): [number, number][] {
  const v = [...ds].sort((a, b) => a - b);
  const lo = v[0]!;
  const hi = v[v.length - 1]!;
  if (lap > 0) {
    let gap = lo + lap - hi;
    let at = -1;
    for (let j = 1; j < v.length; j++) if (v[j]! - v[j - 1]! > gap) [gap, at] = [v[j]! - v[j - 1]!, j];
    if (at > 0) return [[v[at]!, lap], [0, v[at - 1]!]];
  }
  return [[lo, hi]];
}

/** pathMeters is a distance along a path in the home unit, one decimal, "0 ft" for the start (kit/units.ts, homeLength). */
export function pathMeters(m: number): string {
  return homeLength(m);
}

/** times is a stretch: two figures, "over ×20" above ×20. */
export function times(x: number): string {
  if (x > 20) return 'over ×20';
  const v = x >= 10 ? Math.round(x) : Number(x.toPrecision(2));
  return `×${v}`;
}

/** stretchRange is a strip's stretch in words: "×0.34 to ×2.8", or one figure. */
export function stretchRange(r: readonly [number, number]): string {
  const a = times(r[0]);
  const b = times(r[1]);
  return a === b ? a : `${a} to ${b}`;
}

/** rangeWords is where a strip lies on a path: "59.7 to 78.4 ft", and a second range across a lap's start ("154.2 to 164.0 ft and 0 to 8.5 ft"). */
export function rangeWords(ranges: readonly (readonly [number, number])[]): string {
  const one = ([a, b]: readonly [number, number]) => {
    const lo = homeFigure(a);
    const hi = pathMeters(b);
    return lo === homeFigure(b) ? hi : `${lo} to ${hi}`;
  };
  return ranges.map(one).join(' and ');
}

/** ramp blends three colors evenly, from the first (t 0) through the second to the third (t 1): the less-to-more scale. */
export function ramp(t: number, stops: readonly [RGB, RGB, RGB]): RGB {
  const x = Math.max(0, Math.min(1, t)) * 2;
  const [a, b] = x <= 1 ? [stops[0], stops[1]] : [stops[1], stops[2]];
  const k = x <= 1 ? x : x - 1;
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

/** The five stretch steps, squeezed to stretched, and their words. */
export const STEP_WORDS: readonly string[] = ['Squeezed, under ×0.5', 'Squeezed, ×0.5 to ×0.8', 'Even, ×0.8 to ×1.25', 'Stretched, ×1.25 to ×2', 'Stretched, over ×2'];

/** How far apart a step's marks are along a strip, in meters: each 1.6 times the one before, so how much is the spacing. */
export const STEP_SPACING: readonly number[] = [0.12, 0.19, 0.31, 0.49, 0.79];

/** stepColor is a stretch step's color: green squeezed, gray even, pink stretched (the step's spacing says how much). */
export function stepColor(step: number, sq: RGB, ev: RGB, st: RGB): RGB {
  return step < 2 ? sq : step === 2 ? ev : st;
}

/**
 * paintLevels paints each light by its place on the less-to-more scale,
 * 3 bytes a light; a light not on the path is 0, 0, 0 (no answer).
 */
export function paintLevels(levels: Uint8Array, stops: readonly [RGB, RGB, RGB]): Uint8Array {
  const out = new Uint8Array(levels.length * 3);
  const table: RGB[] = [];
  for (let v = 0; v <= TOP; v++) table.push(ramp(v / TOP, stops));
  for (let i = 0; i < levels.length; i++) {
    const v = levels[i]!;
    if (v === OFF) continue;
    const c = table[Math.min(v, TOP)]!;
    out[i * 3] = c[0];
    out[i * 3 + 1] = c[1];
    out[i * 3 + 2] = c[2];
  }
  return out;
}

/**
 * paintSteps paints the Stretch view: a mark every STEP_SPACING[step]
 * meters along each strip, in its step's color; between marks a light has
 * no answer. positions are 3 floats a light (meters), strip each light's
 * strip (0xffff for none).
 */
export function paintSteps(steps: Uint8Array, strip: Uint16Array, positions: Float32Array, colors: readonly [RGB, RGB, RGB]): Uint8Array {
  const out = new Uint8Array(steps.length * 3);
  let along = 0;
  let next = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]!;
    if (s === OFF) continue;
    const same = i > 0 && strip[i] === strip[i - 1] && steps[i - 1] !== OFF;
    if (!same) {
      along = 0;
      next = 0;
    } else {
      const dx = positions[i * 3]! - positions[(i - 1) * 3]!;
      const dy = positions[i * 3 + 1]! - positions[(i - 1) * 3 + 1]!;
      const dz = positions[i * 3 + 2]! - positions[(i - 1) * 3 + 2]!;
      const d = Math.hypot(dx, dy, dz);
      along += Number.isFinite(d) ? d : 0;
    }
    if (along + 1e-9 < next) continue;
    next = along + STEP_SPACING[s]!;
    const c = stepColor(s, colors[0], colors[1], colors[2]);
    out[i * 3] = c[0];
    out[i * 3 + 1] = c[1];
    out[i * 3 + 2] = c[2];
  }
  return out;
}

/** The ×1 sentence's subject: how a path travels, for the words the panel and the key use. */
export type PathKind = PathView['kind'];

/** HOW is how each kind of path travels, in the words of the Travel paths list. */
export const HOW: Readonly<Record<PathKind, string>> = {
  flow: 'Along the roofline',
  route: 'Along a drawn route',
  angular: 'Around the house',
  radial: 'Out from a point',
  axis: 'Across the property',
};

/** scaleWords is the key's line for the scale, in that path's words (the design's three forms). */
export function scaleWords(pv: Pick<PathView, 'kind' | 'laps' | 'lap' | 'from' | 'to'>): string {
  if (pv.to <= pv.from) return `Every light at ${pathMeters(pv.from)}: the path reaches them all at once`;
  if (pv.laps) return `Distance along the path, from ${pathMeters(0)} (darker) to one lap, ${pathMeters(pv.lap)} (lighter)`;
  if (pv.kind === 'axis') return `Distance along the path, from the nearest light, ${pathMeters(pv.from)} (darker), to the farthest, ${pathMeters(pv.to)} (lighter)`;
  if (pv.kind === 'radial') return `Distance from the point, from ${pathMeters(pv.from)} (darker) to the farthest light, ${pathMeters(pv.to)} (lighter)`;
  return `Distance along the path, from ${pathMeters(pv.from)} (darker) to its end, ${pathMeters(pv.to)} (lighter)`;
}

/**
 * scaleShort is scaleWords in fewer words, for the phone's key (FX5a, WR13: "the desktop's marks, in fewer words"): the
 * two ends and which is darker, without the sentence around them.
 */
export function scaleShort(pv: Pick<PathView, 'kind' | 'laps' | 'lap' | 'from' | 'to'>): string {
  if (pv.to <= pv.from) return `All at ${pathMeters(pv.from)}, at once`;
  if (pv.laps) return `${pathMeters(0)} to a lap, ${pathMeters(pv.lap)}: darker to lighter`;
  if (pv.kind === 'radial') return `${pathMeters(pv.from)} to ${pathMeters(pv.to)} from the point: darker to lighter`;
  return `${pathMeters(pv.from)} to ${pathMeters(pv.to)} along it: darker to lighter`;
}

/** A word written on the house at a point (meters), and what it marks. */
export interface Mark {
  kind: 'start' | 'end' | 'join' | 'gap' | 'lap';
  at: { x: number; y: number; z: number };
  text: string;
}

/**
 * marks are the words Travel writes on the house (the design's table):
 * the start, the end, the farthest or the nearest and farthest, a lap's
 * length, each join's distance, a gap's length when it is 1 m or more.
 */
export function marks(pv: PathView): Mark[] {
  const out: Mark[] = [];
  const at = (p: { x: number; y: number; z: number } | null | undefined) => p ?? null;
  const start = at(pv.start);
  switch (pv.kind) {
    case 'flow':
      if (start) out.push({ kind: 'start', at: start, text: `Start · ${pathMeters(0)}` });
      if (pv.far?.at) out.push({ kind: 'end', at: pv.far.at, text: `End · ${pathMeters(pv.far.distance)}` });
      for (const j of pv.joins ?? []) out.push({ kind: 'join', at: j.at, text: pathMeters(j.distance) });
      for (const g of pv.gaps ?? []) {
        if (g.length >= 1) out.push({ kind: 'gap', at: { x: (g.from.x + g.to.x) / 2, y: (g.from.y + g.to.y) / 2, z: (g.from.z + g.to.z) / 2 }, text: `Gap · ${pathMeters(g.length)} gap` });
      }
      break;
    case 'route':
      if (start) out.push({ kind: 'start', at: start, text: pv.laps ? `Start · one lap, ${pathMeters(pv.lap)}` : `Start · ${pathMeters(0)}` });
      if (!pv.laps && pv.end?.at) out.push({ kind: 'end', at: pv.end.at, text: `End · ${pathMeters(pv.end.distance)}` });
      break;
    case 'angular': {
      const line = pv.lap_line;
      if (line && line.length === 2) out.push({ kind: 'lap', at: line[1]!, text: `One lap, ${pathMeters(pv.lap)}` });
      break;
    }
    case 'radial':
      if (pv.far?.at) out.push({ kind: 'end', at: pv.far.at, text: `Farthest · ${pathMeters(pv.far.distance)}` });
      break;
    case 'axis':
      if (pv.near?.at) out.push({ kind: 'start', at: pv.near.at, text: `Nearest · ${pathMeters(pv.near.distance)}` });
      if (pv.far?.at && pv.far.light !== pv.near?.light) out.push({ kind: 'end', at: pv.far.at, text: `Farthest · ${pathMeters(pv.far.distance)}` });
      break;
  }
  return out;
}

/** A label placed on the screen: its box, and the distance along the path it writes (for which to keep). */
export interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Its order from the start: the one nearer the start is kept where two would touch. */
  order: number;
}

/** keepApart is which labels are kept: in order from the start, each that touches none kept before it (the design: the one nearer the start is kept). */
export function keepApart(boxes: readonly Placed[], gap = 4): boolean[] {
  const idx = boxes.map((_, i) => i).sort((a, b) => boxes[a]!.order - boxes[b]!.order || a - b);
  const keep = boxes.map(() => false);
  const kept: Placed[] = [];
  for (const i of idx) {
    const b = boxes[i]!;
    const touches = kept.some((k) => b.x < k.x + k.w + gap && k.x < b.x + b.w + gap && b.y < k.y + k.h + gap && k.y < b.y + b.h + gap);
    if (!touches) {
      keep[i] = true;
      kept.push(b);
    }
  }
  return keep;
}

/** runsWords is how a strip's data runs against the path, in the design's words. */
export function runsWords(r: string): string {
  switch (r) {
    case 'with':
      return 'With the path';
    case 'against':
      return 'Against the path';
    case 'both':
      return 'Both ways';
    default:
      return 'Lit together';
  }
}

/** A row of the Travel or Stretch list: a strip on the path, its value. */
export interface PathRow {
  strip: number;
  value: string;
  ranges: readonly (readonly [number, number])[];
  stretch: readonly [number, number];
  runs: string;
}

/** travelRows are the strips on the path in the order it reaches them, each with where it lies ("59.7 to 78.4 ft"). */
export function travelRows(pv: PathView): PathRow[] {
  return (pv.strips ?? []).map((s) => {
    const ranges = (s.ranges ?? []) as [number, number][];
    return { strip: s.strip, value: rangeWords(ranges), ranges, stretch: s.stretch as [number, number], runs: s.runs };
  });
}

/** fromOne is how far a stretch range reaches from ×1, either way. */
function fromOne(r: readonly [number, number]): number {
  return Math.max(Math.abs(Math.log(r[0])), Math.abs(Math.log(r[1])));
}

/** stretchRows are the strips on the path, furthest from ×1 first, each with its range ("×0.34 to ×2.8"); the house's order breaks a tie. */
export function stretchRows(pv: PathView): PathRow[] {
  return travelRows(pv)
    .map((r) => ({ ...r, value: stretchRange(r.stretch) }))
    .sort((a, b) => fromOne(b.stretch) - fromOne(a.stretch) || a.strip - b.strip);
}

/** mostStretched and mostSqueezed are up to five strips reaching furthest into the stretched and the squeezed steps. */
export function mostStretched(pv: PathView, n = 5): PathRow[] {
  return travelRows(pv).filter((r) => r.stretch[1] > 1.25).sort((a, b) => b.stretch[1] - a.stretch[1] || a.strip - b.strip).slice(0, n).map((r) => ({ ...r, value: stretchRange(r.stretch) }));
}
export function mostSqueezed(pv: PathView, n = 5): PathRow[] {
  return travelRows(pv).filter((r) => r.stretch[0] < 0.8).sort((a, b) => a.stretch[0] - b.stretch[0] || a.strip - b.strip).slice(0, n).map((r) => ({ ...r, value: stretchRange(r.stretch) }));
}

/**
 * oneIs is what ×1 is on this path, in one sentence (W5a, S5): across the
 * property, out from a point and around the house the distance is
 * measured the way the pattern travels, not along the strip; a path that
 * is ×1 everywhere says so, and says Travel marks what is lit together.
 */
export function oneIs(pv: PathView): string {
  // In the device's home unit, as every length a view writes (FX3a, WS51).
  const unit = HOME_UNIT === 'ft' ? 'foot' : 'meter';
  const base = `At ×1, one ${unit} of the pattern is one ${unit} on the house.`;
  const how = pv.kind === 'axis' || pv.kind === 'radial' || pv.kind === 'angular' ? ' Measured the way the pattern travels, not along the strip.' : '';
  let lap = '';
  if (pv.kind === 'angular') lap = ` One turn of this path is ${pathMeters(pv.lap)} of pattern, so it is even ${pathMeters(pv.lap / (2 * Math.PI))} from the middle.`;
  if (pv.kind === 'route' && pv.laps) lap = ` One lap of this route is ${pathMeters(pv.lap)} of pattern.`;
  const even = pv.even ? ' Nothing on this path is stretched or squeezed. Strips a pattern reaches all at once are marked in Travel.' : '';
  return base + how + lap + even;
}

/**
 * noneShowsFrom is whether none of a path shows from one side (FX3a, WS28): every piece's middle is behind the house
 * there. Only with a second picture to tell behind from in front (hasOther); a path with no pieces shows nothing to say.
 */
export function noneShowsFrom<P>(mids: readonly P[], hasOther: boolean, behind: (p: P) => boolean): boolean {
  return hasOther && mids.length > 0 && mids.every(behind);
}

/**
 * twoLengths names the two lengths a path has, each for what it is (FX3a, WS27): the path's own (Travel's figure: its
 * end, or one lap) and the strip it reaches (Stretch's: every strip it reaches, end to end), with why they differ.
 */
export function twoLengths(pv: Pick<PathView, 'laps' | 'lap' | 'to' | 'length'>): { path: string; strip: string; line: string } {
  const path = pathMeters(pv.laps ? pv.lap : pv.to);
  const strip = homeWhole(pv.length);
  return {
    path,
    strip,
    line: `The path is ${path} long${pv.laps ? ' a lap' : ''}, as Travel says; it reaches ${strip} of strip, since several strips can be at one distance along it.`,
  };
}

/** stepMeters are the meters of strip in each step, for the bar and its rows ("2 m"). */
export function stepMeters(pv: PathView): { step: number; words: string; meters: string; share: number }[] {
  const total = pv.length || 1;
  return (pv.meters ?? []).map((m, step) => ({ step, words: STEP_WORDS[step]!, meters: homeWhole(m), share: m / total }));
}

/** cardFirst is the card's first line in Travel or Stretch: where the strip is on the path and how its data runs, or its stretch. */
export function cardFirst(view: 'travel' | 'stretch', pv: PathView | null, strip: number, travel: Pick<Travel, 'name'> | null): { label: string; value: string; more?: string } {
  const name = travel?.name ?? 'this path';
  const row = pv?.strips?.find((s) => s.strip === strip);
  if (!pv) return { label: view === 'travel' ? 'On the path' : 'Stretch', value: 'Reading the path…' };
  if (!row) return { label: view === 'travel' ? 'On the path' : 'Stretch', value: 'Not on this path', more: 'A pattern travels along this strip by itself.' };
  if (view === 'travel') return { label: 'On the path', value: `${rangeWords((row.ranges ?? []) as [number, number][])} along ${name}`, more: `Its data runs ${runsWords(row.runs).toLowerCase()}` };
  return { label: 'Stretch', value: stretchRange(row.stretch as [number, number]), more: `Of 1 m of pattern, on the path ${name}` };
}

/** pathOf is the travel a Travel or Stretch view shows: the one asked for, else the one chosen last here, else the first path in the list. */
export function pathOf(site: Pick<Site, 'travels'>, asked: string | undefined, last: string | null): Travel | null {
  const paths = (site.travels ?? []).filter((t) => t.path && !t.fallback);
  return paths.find((t) => t.id === asked) ?? paths.find((t) => t.id === last) ?? paths[0] ?? null;
}
