// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The server's time of day, as this screen estimates it (WP7 review 2, N2):
// every pong carries the server's clock (Unix ms), and the difference from
// the phone's own clock at that moment is kept. "9 min left", "ending now"
// and a look's end are counted on it, so a phone whose clock is wrong still
// counts down truly. The time a reply takes to travel is left out: under a
// second, below what any of those words say. Never used for a command's
// freshness, which has its own monotonic stamp (socket.ts).

let offset = 0;
const told = new Set<() => void>();

/** onServerClock tells fn when the estimate moves by a second or more (a screen counting down draws again). */
export function onServerClock(fn: () => void): () => void {
  told.add(fn);
  return () => told.delete(fn);
}

/** offsetOf is what to add to the phone's clock to read the server's: its time at a pong, less the phone's then. */
export function offsetOf(serverWall: number, phoneWall: number): number {
  return serverWall - phoneWall;
}

/** noteServerWall keeps the server's clock a pong carried (0, from an older server, says nothing). */
export function noteServerWall(serverWall: number | undefined, phoneWall: number): void {
  if (!serverWall || serverWall <= 0) return;
  const next = offsetOf(serverWall, phoneWall);
  const moved = Math.abs(next - offset) >= 1000;
  offset = next;
  if (moved) for (const fn of told) fn();
}

/** serverNow is the server's time of day now, as last estimated (the phone's own, before any pong). */
export function serverNow(phoneWall: number = Date.now()): number {
  return phoneWall + offset;
}
