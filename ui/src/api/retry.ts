// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// "Try now" on the Workshop's can't-reach screen: the connection tries
// again at once, as it does by itself when the device comes back online
// (api/socket.ts, nudge). It sends no command and changes no light.

let nudge: (() => void) | null = null;

/** provideNudge gives the screens the connection's nudge (main.tsx). */
export function provideNudge(fn: () => void): void {
  nudge = fn;
}

/** tryNow asks the connection to try again now, if it is lost. */
export function tryNow(): void {
  nudge?.();
}
