// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one rule for what a setting control shows (WP5 review 2): the
// server's value, except while the control's own gesture is in progress.
// When the gesture ends, by being sent, cancelled or refused, or the link
// closes, it shows the server's value again at once. So no local value
// outlives its gesture, a cancelled or refused gesture snaps back, and a
// change from elsewhere always shows unless a gesture is in progress on
// that very control. Pure, so node --test runs it; useHeldValue.ts is the
// hook every setting control takes its value from.

export interface Held<T> {
  /** The value the gesture in progress has reached; meaningful only while active. */
  local: T | undefined;
  active: boolean;
}

export const IDLE: Held<never> = { local: undefined, active: false };

export type HeldEvent<T> =
  | { type: 'move'; value: T } //  the gesture moved the value (it begins one if none is in progress)
  | { type: 'end' } //              let go: what it reached is sent; the server says from now
  | { type: 'cancel' } //           the gesture is abandoned: nothing more is sent
  | { type: 'closed' }; //          the link closed: as cancel

export function step<T>(h: Held<T>, e: HeldEvent<T>): Held<T> {
  if (e.type === 'move') return { local: e.value, active: true };
  return IDLE;
}

/** shown is what the control shows: the gesture's value while one is in progress, else the server's. */
export function shown<T>(h: Held<T>, server: T): T {
  return h.active ? (h.local as T) : server;
}
