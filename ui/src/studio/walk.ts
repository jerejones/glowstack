// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Walking the strips from the keyboard (D5): with the keyboard on the
// house, an arrow key moves to the nearest strip that way on the picture,
// as it is drawn now (the camera may have turned since the last step).
// Enter chooses the strip's place, Escape widens it a rung. Pure, so node
// --test runs it (walk.test.ts).

export type Direction = 'left' | 'right' | 'up' | 'down';

export interface StripPoint {
  strip: number;
  x: number;
  y: number;
}

const UNIT: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** directionOf names an arrow key, or null for another key. */
export function directionOf(key: string): Direction | null {
  return ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const)[key as 'ArrowLeft'] ?? null;
}

/**
 * step is the strip the keyboard moves to: from no strip, the one nearest
 * the picture's middle; from a strip, the nearest one no more than 45° off the
 * arrow's way, nearness counting the sideways distance three times. The same
 * strip when there is none that way (the walk stops at the edge); null
 * when no strip is on the picture.
 */
export function step(from: number | null, dir: Direction, points: readonly StripPoint[], middle: { x: number; y: number }): number | null {
  if (points.length === 0) return null;
  const at = from === null ? null : points.find((p) => p.strip === from);
  if (!at) {
    let best = points[0] as StripPoint;
    let d = Infinity;
    for (const p of points) {
      const e = (p.x - middle.x) ** 2 + (p.y - middle.y) ** 2;
      if (e < d) {
        d = e;
        best = p;
      }
    }
    return best.strip;
  }
  const [ux, uy] = UNIT[dir];
  let best: StripPoint | null = null;
  let score = Infinity;
  for (const p of points) {
    if (p.strip === at.strip) continue;
    const dx = p.x - at.x;
    const dy = p.y - at.y;
    const along = dx * ux + dy * uy;
    const across = Math.abs(dx * uy - dy * ux);
    if (along <= 0 || across > along) continue;
    const s = along + 3 * across;
    if (s < score) {
      score = s;
      best = p;
    }
  }
  return best ? best.strip : at.strip;
}

/** A rung of a strip's ladder (the site document's): a place that holds the strip, smallest first. */
export interface RungIn {
  place: string;
}

/** wider is the place one rung wider than place on the ladder, or null past the last (Everything): the choice ends. */
export function wider(place: string, ladder: readonly RungIn[]): string | null {
  const i = ladder.findIndex((r) => r.place === place);
  if (i < 0) return null;
  return ladder[i + 1]?.place ?? null;
}
