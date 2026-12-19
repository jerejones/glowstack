// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import type { RehearsalClock } from './model.ts';

/**
 * Raw playhead in show seconds for the preview socket.
 * A non-holding show runs past its last cue so it stays dark on reconnect.
 * Length zero means the show never ends.
 */
export function wireTime(c: RehearsalClock, length: number, now = performance.now()): number {
  const t = Math.max(0, c.at + (c.playing && c.rate > 0 ? (Math.max(0, now - c.since) / 1000) * c.rate : 0));
  if (length <= 0) return t;
  if (c.loop) return t % length;
  return c.hold ? Math.min(t, length) : t;
}

/**
 * Displayed playhead in show seconds for the editor timeline and controls.
 * Clamps at the show's length once a non-looping show reaches its end.
 */
export function showTime(c: RehearsalClock, length: number, now = performance.now()): number {
  const t = wireTime(c, length, now);
  return length > 0 && !c.loop ? Math.min(t, length) : t;
}

/** When the transport should offer Play again, or null if it won't reach the end. */
export function msToEnd(c: RehearsalClock, length: number, now = performance.now()): number | null {
  if (!c.playing || c.rate <= 0 || length <= 0 || c.loop) return null;
  return Math.max(0, ((length - wireTime(c, length, now)) / c.rate) * 1000);
}
