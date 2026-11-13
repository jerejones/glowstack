// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether a look's thumbnail moves, and which frame it shows (Thumb.tsx,
// LookThumb). It moves through its sprite's frames at the sprite's rate,
// unless it is held still (a stale screen) or reduced motion is asked
// for: then it shows the look at rest. Reduced motion is followed as it
// changes, not read once: a thumbnail already moving stops when it is
// asked for, and moves again when it is not. While off screen or while
// the page is hidden it draws nothing (and so costs nothing).
//
// The page's animation loop and what is on screen are given, and the
// reduced-motion setting is the page's own unless a test gives one, so
// thumbMotion.test.ts can drive them all.

import { onReducedMotion } from '../styles/motion.ts';

/** What a thumbnail's sprite says of its motion. */
export interface SpriteMotion {
  /** Frames in the loop. */
  frames: number;
  /** Frames a second. */
  fps: number;
  /** The frame that shows the look at rest. */
  rest: number;
}

export interface ThumbWorld {
  /** draw shows a frame (the caller skips one already shown). */
  draw(frame: number): void;
  /** animate runs fn on every animation frame, with its time in ms, until the returned stop. */
  animate(fn: (now: number) => void): () => void;
  /**
   * follow calls fn with reduced motion now and on every change, until the
   * returned stop. The page's own (styles/motion.ts, onReducedMotion) when
   * not given: a thumbnail has no say in it, so nothing between it and the
   * setting can stop it following (tests give their own).
   */
  follow?: (fn: (reduced: boolean) => void) => () => void;
  /** shown says whether the thumbnail is on screen and the page shown: only then is a frame drawn. */
  shown(): boolean;
}

/** frameAt is the frame a moving thumbnail shows at time now (ms). */
export function frameAt(sprite: SpriteMotion, now: number): number {
  return Math.floor((now / 1000) * sprite.fps) % sprite.frames;
}

/**
 * followMotion draws the thumbnail at rest, then moves it or holds it at
 * rest as still and reduced motion say. It gives the function that stops
 * it all, and whether it is at rest now (what a redraw after a resize
 * shows).
 */
export function followMotion(sprite: SpriteMotion, still: boolean, world: ThumbWorld): { stop: () => void; atRest: () => boolean } {
  let stop: () => void = () => undefined;
  let reduced = false;
  world.draw(sprite.rest);
  const run = (on: boolean) => {
    reduced = on;
    stop();
    if (still || reduced) {
      stop = () => undefined;
      world.draw(sprite.rest);
      return;
    }
    stop = world.animate((now) => {
      if (world.shown()) world.draw(frameAt(sprite, now));
    });
  };
  const unfollow = (world.follow ?? onReducedMotion)(run);
  return {
    stop: () => {
      stop();
      unfollow();
    },
    atRest: () => still || reduced,
  };
}
