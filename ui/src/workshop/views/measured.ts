// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Measured view (slice W5b): "which positions are measured, and which
// are estimated?" From the calibration topic's progress by strip (E6):
// each corner where it is (the controller's light it is at) and whether it
// was measured. A part of a strip takes the ink where the corners at both
// its ends are measured, and is a hairline otherwise; a part between a
// corner and the strip's end goes by that one corner; a strip with no
// corners has no marks and is drawn as estimated; a strip not wired yet is
// its dashed hairline. Pure (measured.test.ts).

import type { CornerInfo, Site, StripProgress } from '../../api/types.gen.ts';
import type { RGB } from './path.ts';

const n = (x: number) => x.toLocaleString('en-US');

/** A corner on the house: the light it is at (a global id) and whether it was measured. */
export interface Corner {
  strip: number;
  light: number;
  measured: boolean;
}

/** cornersOf are every strip's corners, by global id, in each strip's order of corners. */
export function cornersOf(site: Site, progress: readonly Pick<StripProgress, 'run' | 'corners'>[]): Corner[] {
  const out: Corner[] = [];
  const strips = site.strips ?? [];
  for (const p of progress) {
    const k = strips.findIndex((s) => s.id === p.run);
    const s = strips[k];
    const c = s ? site.controllers?.[s.controller] : undefined;
    if (!s || !c) continue;
    for (const x of p.corners ?? []) out.push({ strip: k, light: c.first + x.index, measured: x.source === 'measured' });
  }
  return out;
}

/**
 * measuredInk paints the measured parts of each wired strip in ink, light
 * by light (3 bytes a light, 0 for a hairline): a part between two corners
 * when both are measured; a part between a corner and an end when that
 * corner is.
 */
export function measuredInk(site: Site, corners: readonly Corner[], count: number, ink: RGB): Uint8Array {
  const out = new Uint8Array(count * 3);
  const strips = site.strips ?? [];
  const by = new Map<number, Corner[]>();
  for (const c of corners) by.set(c.strip, [...(by.get(c.strip) ?? []), c]);
  for (const [k, cs] of by) {
    const s = strips[k];
    if (!s || s.condition === 'not_wired' || cs.length === 0) continue;
    const sorted = [...cs].sort((a, b) => a.light - b.light);
    const paint = (a: number, b: number) => {
      for (let i = Math.max(a, s.first); i <= Math.min(b, s.last, count - 1); i++) {
        out[i * 3] = ink[0];
        out[i * 3 + 1] = ink[1];
        out[i * 3 + 2] = ink[2];
      }
    };
    if (sorted[0]!.measured) paint(s.first, sorted[0]!.light);
    for (let j = 1; j < sorted.length; j++) if (sorted[j - 1]!.measured && sorted[j]!.measured) paint(sorted[j - 1]!.light, sorted[j]!.light);
    if (sorted[sorted.length - 1]!.measured) paint(sorted[sorted.length - 1]!.light, s.last);
  }
  return out;
}

/** The view's counts: corners measured of all, and the strips that have corners and those that are straight. */
export function measuredCounts(progress: readonly Pick<StripProgress, 'measured' | 'total'>[]): { measured: number; total: number; withCorners: number; straight: number } {
  let measured = 0;
  let total = 0;
  let withCorners = 0;
  for (const p of progress) {
    measured += p.measured;
    total += p.total;
    if (p.total > 0) withCorners++;
  }
  return { measured, total, withCorners, straight: progress.length - withCorners };
}

/** measuredTitle is the view's line of total: "41 of 97 corners measured", "Every corner is measured.", "0 of 97 corners measured". */
export function measuredTitle(c: { measured: number; total: number }): string {
  if (c.total === 0) return 'No strip has a corner to measure.';
  if (c.measured === c.total) return 'Every corner is measured.';
  return `${n(c.measured)} of ${n(c.total)} corners measured`;
}

/** straightLine is the last row's words: the strips with no corner, which sit where the plan puts them. */
export function straightLine(straight: number): string {
  return straight === 1 ? '1 straight strip' : `${n(straight)} straight strips`;
}

/** cornerCount is a strip's value: "2 of 4". */
export function cornerCount(p: Pick<StripProgress, 'measured' | 'total'>): string {
  return `${n(p.measured)} of ${n(p.total)}`;
}

/** cornerPips are a strip's corners as pips, filled when measured, in its order of corners. */
export function cornerPips(corners: readonly Pick<CornerInfo, 'source'>[] | null): boolean[] {
  return (corners ?? []).map((c) => c.source === 'measured');
}
