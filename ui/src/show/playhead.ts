// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where the playhead is: the moment of the show the session's one
// rehearsal clock is at (slice E9a), never a clock of the page's. The
// server says where the clock was when it last changed (at, since) and how
// fast the show's time goes for it (rate, 0 while paused); between its
// messages the page carries that line on with its estimate of the server's
// time (api/serverClock.ts). So the timeline's playhead and the frames
// both houses draw follow one clock: the frames are drawn by it, and the
// playhead is read from it. Pure, so node --test runs it.

export interface ClockLine {
  playing: boolean;
  at: number;
  /** The server's time at at, as RFC 3339. */
  since: string;
  rate: number;
  /** The rehearsal loops (the clock's own setting). */
  loop: boolean;
}

/**
 * showTime is the moment of the show at the server's time nowMs: the line
 * carried on, wrapped at the length when the rehearsal or the show loops,
 * else held at the length. length 0 is a show that never ends.
 */
export function showTime(c: ClockLine, length: number, showLoops: boolean, nowMs: number): number {
  let t = c.at;
  if (c.playing && c.rate > 0) {
    const since = Date.parse(c.since);
    if (Number.isFinite(since)) t += (Math.max(0, nowMs - since) / 1000) * c.rate;
  }
  if (length > 0) {
    if (c.loop || showLoops) t = t % length;
    else t = Math.min(t, length);
  }
  return Math.max(0, t);
}

/**
 * msToEnd is how long until a playing rehearsal reaches the end of a show that does not loop (FX4, T56): 0 once it
 * has, null when it never will (paused, looping, or a show that never ends). At its end the transport offers Play,
 * which starts the show again.
 */
export function msToEnd(c: ClockLine, length: number, showLoops: boolean, nowMs: number): number | null {
  if (!c.playing || c.rate <= 0 || length <= 0 || c.loop || showLoops) return null;
  const since = Date.parse(c.since);
  if (!Number.isFinite(since)) return null;
  const end = since + ((length - c.at) / c.rate) * 1000;
  return Math.max(0, end - nowMs);
}

/** actAt is the index of the act a moment is in (the last that started at or before it), or -1 before the first. */
export function actAt(acts: readonly { at: number }[], t: number): number {
  let i = -1;
  acts.forEach((a, n) => {
    if (a.at <= t + 1e-9) i = n;
  });
  return i;
}
