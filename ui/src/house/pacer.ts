// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's frames, paced (house.ts, setFrame). Normally a frame is
// drawn as it comes. Under reduced motion the picture redraws slowly: at
// most one frame every SLOW_MS, always the newest. A frame that comes too
// soon is held back (a copy: the caller reuses its buffer) and drawn when
// its time comes, replacing any frame held before it. A frame drawn at
// once (reduced motion turned off, or its time already come) drops what
// is held: it is newer, and the older must not be drawn after it. Whether it may
// still be drawn is asked then, not when it came (still: the picture it
// was taken for is the one on screen). A new site committed drops what is
// held: it was taken for the site before.
//
// Pure: the clock and the timers are given, so pacer.test.ts can run every
// order of frames, ticks, commits and answers.

/** Under reduced motion, the least time between two frames drawn. */
export const SLOW_MS = 500;

/** The clock and timers the pacer runs on: the page's, in house.ts. */
export interface PacerClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(t: unknown): void;
}

/** What frame() did with a frame: drawn now, held back, or held back in place of one held before. */
export type Paced = 'drawn' | 'held' | 'replaced';

export interface Pacer<F> {
  /** frame takes a frame: drawn now unless reduced motion holds it back. */
  frame(f: F, reduced: boolean): Paced;
  /** drop forgets a held frame (a new site was committed). */
  drop(): void;
  /** held is the frame waiting for its time, or null. */
  held(): F | null;
}

/**
 * createPacer paces frames for draw, which draws a frame if it may (its
 * still() says yes, the link is live, the frame is new) and says whether it
 * drew one: only a frame drawn starts the next SLOW_MS. keep copies a frame
 * to hold it back.
 */
export function createPacer<F>(draw: (f: F) => boolean, keep: (f: F) => F, clock: PacerClock): Pacer<F> {
  let held: F | null = null;
  let timer: unknown = null;
  let last = -Infinity;
  const drawn = (f: F) => {
    if (draw(f)) last = clock.now();
  };
  const drop = () => {
    held = null;
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
  };
  return {
    frame(f, reduced) {
      if (reduced) {
        const wait = last + SLOW_MS - clock.now();
        if (wait > 0) {
          const was = held;
          held = keep(f);
          timer ??= clock.setTimeout(() => {
            timer = null;
            const h = held;
            held = null;
            if (h) drawn(h);
          }, wait);
          return was ? 'replaced' : 'held';
        }
      }
      // A frame drawn now is newer than any held: the held one must never follow it.
      drop();
      drawn(f);
      return 'drawn';
    },
    drop,
    held: () => held,
  };
}
