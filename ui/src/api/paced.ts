// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// paced sends no more than the screen needs while a control is dragged:
// at most one value every `gap` ms (34: under 30 a second, the plan's
// limit for a setting that moves real lights). A value set sooner waits,
// and only the newest waiting value is sent when the gap is over; values
// in between are dropped, never queued. The last value of a drag is
// always sent. Pure, so node --test runs it; pair it with commands.ts's
// newest(), which keeps one command in flight.

export interface PacedOptions {
  gap?: number;
  now?: () => number;
  later?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface Paced<T> {
  (value: T): void;
  /** stop drops a waiting value (the screen is leaving). */
  stop(): void;
}

export function paced<T>(send: (value: T) => void, o: PacedOptions = {}): Paced<T> {
  const gap = o.gap ?? 34;
  const now = o.now ?? (() => performance.now());
  const later = o.later ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = o.cancel ?? ((h: unknown) => clearTimeout(h as number));
  let last = -Infinity;
  let timer: unknown = null;
  let held: { value: T } | null = null;
  const fire = () => {
    timer = null;
    const h = held;
    held = null;
    if (!h) return;
    last = now();
    send(h.value);
  };
  const f = ((value: T) => {
    const t = now();
    if (timer === null && t - last >= gap) {
      last = t;
      send(value);
      return;
    }
    held = { value };
    if (timer === null) timer = later(fire, Math.max(0, gap - (t - last)));
  }) as Paced<T>;
  f.stop = () => {
    if (timer !== null) cancel(timer);
    timer = null;
    held = null;
  };
  return f;
}
