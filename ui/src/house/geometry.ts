// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The light table, GET /api/ui/v1/geometry (docs/architecture.md, "The
// new UI"; uiapi geometry.go). Little-endian: "GSG1", u32 generation, u32
// light count, u32 strip count, then 16 bytes a light in global-id order:
// x, y, z as f32 meters (Z up; NaN where the position is not known), the
// strip's index in the site document as u16 (0xffff for a light on no
// strip), flags as u16 (bit 0: dead). Pure, so node --test runs it.

export const MAGIC = 'GSG1';
export const HEADER = 16;
export const STRIDE = 16;
/** The strip index of a light on no strip. */
export const NO_STRIP = 0xffff;
/** Flag bit: the light is dead, drawn as a gap. */
export const DEAD = 1;

export interface Geometry {
  /** The config generation the table is for (its low 32 bits). */
  gen: number;
  /** How many lights, and how many strips the site document lists. */
  count: number;
  strips: number;
  /** x, y, z per light; NaN where not known. */
  positions: Float32Array;
  /** The strip each light is on, NO_STRIP for none. */
  strip: Uint16Array;
  /** Flags per light (DEAD). */
  flags: Uint16Array;
}

/** parseGeometry reads the table, or throws saying what is wrong with it. */
export function parseGeometry(buf: ArrayBuffer): Geometry {
  if (buf.byteLength < HEADER) throw new Error('The light table is too short.');
  const view = new DataView(buf);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== MAGIC) throw new Error(`The light table starts ${JSON.stringify(magic)}, not ${MAGIC}.`);
  const gen = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  const strips = view.getUint32(12, true);
  if (buf.byteLength !== HEADER + STRIDE * count) throw new Error(`The light table says ${count} lights but holds ${(buf.byteLength - HEADER) / STRIDE}.`);
  const positions = new Float32Array(count * 3);
  const strip = new Uint16Array(count);
  const flags = new Uint16Array(count);
  for (let i = 0, o = HEADER; i < count; i++, o += STRIDE) {
    positions[i * 3] = view.getFloat32(o, true);
    positions[i * 3 + 1] = view.getFloat32(o + 4, true);
    positions[i * 3 + 2] = view.getFloat32(o + 8, true);
    strip[i] = view.getUint16(o + 12, true);
    flags[i] = view.getUint16(o + 14, true);
  }
  return { gen, count, strips, positions, strip, flags };
}

/** placed says whether light i has a position to draw. */
export function placed(g: Geometry, i: number): boolean {
  const p = g.positions;
  return Number.isFinite(p[i * 3]!) && Number.isFinite(p[i * 3 + 1]!) && Number.isFinite(p[i * 3 + 2]!);
}

/** Box is an axis-aligned box: min x, y, z then max x, y, z. */
export type Box = [number, number, number, number, number, number];

/** bounds is the box around every placed light, or null when none is placed. */
export function bounds(g: Geometry): Box | null {
  const b: Box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let any = false;
  for (let i = 0; i < g.count; i++) {
    if (!placed(g, i)) continue;
    any = true;
    for (let k = 0; k < 3; k++) {
      const v = g.positions[i * 3 + k]!;
      if (v < b[k]!) b[k] = v;
      if (v > b[k + 3]!) b[k + 3] = v;
    }
  }
  return any ? b : null;
}

/**
 * spacing is the typical distance between neighboring lights of a strip,
 * in meters: the median over a sample of neighbors. The renderer keeps
 * dots apart on the screen with it. 0 when there are no neighbors.
 */
export function spacing(g: Geometry): number {
  const ds: number[] = [];
  const step = Math.max(1, Math.floor(g.count / 4000));
  for (let i = 0; i + 1 < g.count; i += step) {
    if (g.strip[i] === NO_STRIP || g.strip[i] !== g.strip[i + 1] || !placed(g, i) || !placed(g, i + 1)) continue;
    const p = g.positions;
    const d = Math.hypot(p[i * 3]! - p[i * 3 + 3]!, p[i * 3 + 1]! - p[i * 3 + 4]!, p[i * 3 + 2]! - p[i * 3 + 5]!);
    if (d > 0) ds.push(d);
  }
  if (ds.length === 0) return 0;
  ds.sort((a, b) => a - b);
  return ds[Math.floor(ds.length / 2)]!;
}

/**
 * nextDead gives each light how many lights on from it, along its strip,
 * the next dead one is (0 for a dead light; 65535 for none). With
 * prevDead, the renderer keeps a gap round a dead light at every zoom
 * (shaders.ts, LIGHTS_VERTEX): the lights near it stop short of it.
 */
export function nextDead(g: Geometry): Uint16Array {
  const out = new Uint16Array(g.count);
  for (let i = g.count - 1; i >= 0; i--) {
    if ((g.flags[i]! & DEAD) !== 0) out[i] = 0;
    else if (i + 1 < g.count && g.strip[i] === g.strip[i + 1] && out[i + 1]! < 65534) out[i] = out[i + 1]! + 1;
    else out[i] = 65535;
  }
  return out;
}

/** prevDead is nextDead the other way: how many lights back along its strip the last dead one is (65535 for none). */
export function prevDead(g: Geometry): Uint16Array {
  const out = new Uint16Array(g.count);
  for (let i = 0; i < g.count; i++) {
    if ((g.flags[i]! & DEAD) !== 0) out[i] = 0;
    else if (i > 0 && g.strip[i] === g.strip[i - 1] && out[i - 1]! < 65534) out[i] = out[i - 1]! + 1;
    else out[i] = 65535;
  }
  return out;
}

/** Neighbor bits (neighbors): the light before, and the light after, are this one's neighbors along its strip. */
export const PREV = 1;
export const NEXT = 2;

/**
 * neighbors marks, for each light, whether the light before it and the
 * light after it are its neighbors along a strip: on the same strip, both
 * placed, and no further apart than eight of that strip's own usual
 * spacing (the median between its neighboring lights; a longer jump is a
 * break in the strip). A light's mark reaches halfway to each neighbor,
 * and is round at a side with none (shaders.ts, LIGHTS_VERTEX). Each strip
 * is measured on its own: a strip of bulbs a foot apart beside strips of
 * sixty lights a meter is no less a strip.
 */
export function neighbors(g: Geometry): Uint8Array {
  const out = new Uint8Array(g.count);
  const p = g.positions;
  const step = new Float32Array(g.count).fill(NaN);
  const byStrip = new Map<number, number[]>();
  for (let i = 0; i + 1 < g.count; i++) {
    if (g.strip[i] === NO_STRIP || g.strip[i] !== g.strip[i + 1] || !placed(g, i) || !placed(g, i + 1)) continue;
    const d = Math.hypot(p[i * 3]! - p[i * 3 + 3]!, p[i * 3 + 1]! - p[i * 3 + 4]!, p[i * 3 + 2]! - p[i * 3 + 5]!);
    step[i] = d;
    let ds = byStrip.get(g.strip[i]!);
    if (!ds) byStrip.set(g.strip[i]!, (ds = []));
    ds.push(d);
  }
  const far = new Map<number, number>();
  for (const [s, ds] of byStrip) {
    ds.sort((a, b) => a - b);
    const m = ds[Math.floor((ds.length - 1) / 2)]!; // the lower middle: of two steps, the shorter
    far.set(s, m > 0 ? m * 8 : Infinity);
  }
  for (let i = 0; i + 1 < g.count; i++) {
    const d = step[i]!;
    if (Number.isNaN(d) || d > far.get(g.strip[i]!)!) continue;
    out[i]! |= NEXT;
    out[i + 1]! |= PREV;
  }
  return out;
}

/** A strip's lights: global-id spans in strip order, [from, to] inclusive, from > to where it runs backwards (wire Strip.spans). */
export type StripSpans = { spans: readonly (readonly [number, number])[] | null };

/** stripLights lists a strip's global ids in strip order, so the n-th is its n-th light (0-based). */
export function stripLights(st: StripSpans): number[] {
  const out: number[] = [];
  for (const [from, to] of st.spans ?? []) {
    const step = to < from ? -1 : 1;
    for (let i = from; ; i += step) {
      out.push(i);
      if (i === to) break;
    }
  }
  return out;
}

/** stripRanges gives a strip's lights as [low, high] global-id ranges, for tests of which lights it has. */
export function stripRanges(st: StripSpans): [number, number][] {
  return (st.spans ?? []).map(([a, b]) => [Math.min(a, b), Math.max(a, b)]);
}
