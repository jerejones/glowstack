// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Places view (slice W5b): "which place and zone is each strip in?"
// From the site document: the zones in the stack's order, each with its
// places (the zone's columns) and their strips. Each zone has a color and
// a mark with a shape, so color never tells two zones apart alone: eight
// colors, four shapes (circle, square, diamond, triangle) in turn from the
// fifth zone, and after eight zones the colors start again with the
// shapes shifted by one, so color and shape together differ for 32 zones.
// Each place is named once on the house; names that would touch go in
// rows above the picture, each with a line to its place, and keep 8 px
// from one another. Pure (places.test.ts).

import type { Site } from '../../api/types.gen.ts';

export type Shape = 'circle' | 'square' | 'diamond' | 'triangle';
export const SHAPES: readonly Shape[] = ['circle', 'square', 'diamond', 'triangle'];
export const ZONE_COLORS = 8;

/** zoneMark is the i-th zone's (from 0) color, 1 to 8, and shape. */
export function zoneMark(i: number): { color: number; shape: Shape } {
  return { color: (i % ZONE_COLORS) + 1, shape: SHAPES[(i + Math.floor(i / ZONE_COLORS)) % SHAPES.length]! };
}

/** A place in the view: a zone's place (its column), its strips and lights. */
export interface ViewPlace {
  id: string;
  name: string;
  strips: number[];
  lights: number;
}

/** A zone in the view, in the stack's order, with its mark and its places. */
export interface ViewZone {
  id: string;
  name: string;
  color: number;
  shape: Shape;
  strips: number[];
  lights: number;
  places: ViewPlace[];
}

/** zonesOf are the zones as the Places view lists them; with no zones, one zone of everything ("Everything"). */
export function zonesOf(site: Site): ViewZone[] {
  const strips = site.strips ?? [];
  const lightsOf = (ks: readonly number[]) => ks.reduce((a, k) => a + (strips[k]?.lights ?? 0), 0);
  const zones = site.zones ?? [];
  if (zones.length === 0) {
    const all = strips.map((_, k) => k);
    const cols = site.columns ?? [];
    return [{ id: '', name: 'Everything', ...zoneMark(0), strips: all, lights: lightsOf(all), places: cols.map((c) => ({ id: c.place, name: c.name, strips: [...(c.strips ?? [])], lights: lightsOf(c.strips ?? []) })) }];
  }
  return zones.map((z, i) => {
    const ks = [...(z.strips ?? [])];
    return {
      id: z.id, name: z.name, ...zoneMark(i), strips: ks, lights: lightsOf(ks),
      // A column may reach across zones: under this zone it holds this zone's strips.
      places: (z.columns ?? []).map((c) => {
        const own = (c.strips ?? []).filter((k) => ks.includes(k));
        return { id: c.place, name: c.name, strips: own, lights: lightsOf(own) };
      }).filter((p) => p.strips.length > 0),
    };
  });
}

/** inNoPlace are the strips in no zone's place: hairlines, and the last row ("In no place") when there are any. */
export function inNoPlace(site: Site, zones: readonly ViewZone[]): number[] {
  const placed = new Set(zones.flatMap((z) => z.places.flatMap((p) => p.strips)));
  return (site.strips ?? []).map((_, k) => k).filter((k) => !placed.has(k));
}

/** zoneOfStrip is each strip's zone's color (1 to 8), or 0 for a strip in no place. */
export function zoneColors(site: Site, zones: readonly ViewZone[]): number[] {
  const out = (site.strips ?? []).map(() => 0);
  for (const z of zones) for (const p of z.places) for (const k of p.strips) out[k] = z.color;
  return out;
}

/** A name to place on the picture: its words' width and height, and the point of its place it names. */
export interface Label {
  id: string;
  w: number;
  h: number;
  /** The point of its place nearest the middle of its lights, on screen. */
  anchor: { x: number; y: number };
}

/** Where a name went: its box, and for one set in a row, the line from it to its place. */
export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  line: { x1: number; y1: number; x2: number; y2: number } | null;
}

/** The space kept between two names, and between a name and the picture's edge. */
export const LABEL_GAP = 8;

/**
 * placeLabels sets each name beside its place when its pill touches no
 * other pill and no edge; the others go in rows above the picture (below
 * it for a place low on the picture), in the left-to-right order of the
 * places they name, each with a thin line to its place. Every pill keeps
 * LABEL_GAP from every other and from the edges.
 */
type Seg = { x1: number; y1: number; x2: number; y2: number };
type Box = { x: number; y: number; w: number; h: number };

function pointSeg(px: number, py: number, s: Seg): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const l = dx * dx + dy * dy;
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / l));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

function crosses(a: Seg, b: Seg): boolean {
  const side = (s: Seg, x: number, y: number) => Math.sign((s.x2 - s.x1) * (y - s.y1) - (s.y2 - s.y1) * (x - s.x1));
  return side(a, b.x1, b.y1) * side(a, b.x2, b.y2) < 0 && side(b, a.x1, a.y1) * side(b, a.x2, a.y2) < 0;
}

/** segGap is how near two segments come (0 where they cross). */
export function segGap(a: Seg, b: Seg): number {
  if (crosses(a, b)) return 0;
  return Math.min(pointSeg(a.x1, a.y1, b), pointSeg(a.x2, a.y2, b), pointSeg(b.x1, b.y1, a), pointSeg(b.x2, b.y2, a));
}

/** boxGap is how near a segment comes to a box (0 where it enters it). */
export function boxGap(s: Seg, b: Box): number {
  const inBox = (x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  if (inBox(s.x1, s.y1) || inBox(s.x2, s.y2)) return 0;
  const r = b.x + b.w;
  const u = b.y + b.h;
  return Math.min(...[
    { x1: b.x, y1: b.y, x2: r, y2: b.y }, { x1: r, y1: b.y, x2: r, y2: u }, { x1: r, y1: u, x2: b.x, y2: u }, { x1: b.x, y1: u, x2: b.x, y2: b.y },
  ].map((e) => segGap(s, e)));
}

/**
 * placeLabels puts each place's name beside its place, or, where that is
 * crowded, in a row along the top or bottom with a line to it. Every name
 * keeps LABEL_GAP from every other, and every line keeps it from every
 * other line and from every name but its own (W5b; review 1, S3): a name
 * whose line cannot is not drawn on the house (null), and is read in the
 * list and the panel instead. Names beside their place are kept first,
 * then the lined ones in order.
 */
export function placeLabels(labels: readonly Label[], box: { w: number; h: number }): (PlacedLabel | null)[] {
  return keepLines(placeRows(labels, box));
}

function keepLines(placed: readonly PlacedLabel[]): (PlacedLabel | null)[] {
  const g = LABEL_GAP;
  const out: (PlacedLabel | null)[] = placed.map((p) => (p && !p.line ? p : null));
  const kept = () => out.filter((p): p is PlacedLabel => !!p);
  placed.forEach((p, i) => {
    if (!p?.line) return;
    const line = p.line;
    const ok = kept().every((o) => boxGap(line, o) >= g && (!o.line || (segGap(line, o.line) >= g && boxGap(o.line, p) >= g)));
    if (ok) out[i] = p;
  });
  return out;
}

function placeRows(labels: readonly Label[], box: { w: number; h: number }): PlacedLabel[] {
  const g = LABEL_GAP;
  const beside = labels.map((l) => ({ id: l.id, x: l.anchor.x - l.w / 2, y: l.anchor.y - l.h - 6, w: l.w, h: l.h }));
  const inside = (b: { x: number; y: number; w: number; h: number }) => b.x >= g && b.y >= g && b.x + b.w <= box.w - g && b.y + b.h <= box.h - g;
  const touch = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w + g && b.x < a.x + a.w + g && a.y < b.y + b.h + g && b.y < a.y + a.h + g;
  const out: PlacedLabel[] = [];
  const moved: number[] = [];
  beside.forEach((b, i) => {
    const alone = inside(b) && beside.every((o, j) => j === i || !touch(b, o));
    if (alone) out[i] = { ...b, line: null };
    else moved.push(i);
  });
  // The others in rows, top and bottom, left to right by their places.
  const top = moved.filter((i) => labels[i]!.anchor.y <= box.h / 2).sort((a, b) => labels[a]!.anchor.x - labels[b]!.anchor.x);
  const bottom = moved.filter((i) => labels[i]!.anchor.y > box.h / 2).sort((a, b) => labels[a]!.anchor.x - labels[b]!.anchor.x);
  const kept = () => out.filter(Boolean);
  const rows = (ids: number[], down: boolean) => {
    let row = 0;
    let x = g;
    for (const i of ids) {
      const l = labels[i]!;
      const h = l.h;
      for (;;) {
        if (x + l.w > box.w - g && x > g) {
          row++;
          x = g;
        }
        const y = down ? box.h - g - h - row * (h + g) : g + row * (h + g);
        const want = Math.max(x, Math.min(l.anchor.x - l.w / 2, box.w - g - l.w));
        const b = { x: want, y, w: l.w, h };
        if (kept().every((o) => !touch(b, o))) {
          out[i] = { id: l.id, ...b, line: { x1: b.x + b.w / 2, y1: down ? b.y : b.y + b.h, x2: l.anchor.x, y2: l.anchor.y } };
          x = b.x + b.w + g;
          break;
        }
        // Taken: the next place along this row, past what is there.
        const blocker = kept().filter((o) => touch(b, o)).reduce((m, o) => Math.max(m, o.x + o.w + g), x + 1);
        x = blocker;
        if (row > 20) {
          out[i] = { id: l.id, ...b, line: null };
          break;
        }
      }
    }
  };
  rows(top, false);
  rows(bottom, true);
  return out;
}
