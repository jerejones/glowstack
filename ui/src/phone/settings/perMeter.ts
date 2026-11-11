// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// How many lights a meter of a look holds: its strips' lights over their
// length, counted over the lights the look is on. A length in lights
// ("18 px") is said in meters with it. Pure, so node --test runs it.

/** The site's strips, as perMeter reads them. */
export interface StripSpan {
  first: number;
  last: number;
  lights: number;
  /** Meters; 0 when not measured. */
  length: number;
}

/** The lights per meter the design's pictures assume when nothing is measured. */
export const USUAL = 60;

/** perMeter gives a look's lights per meter, over the strips its spans touch, weighted by the lights it has on each. */
export function perMeter(strips: readonly StripSpan[], spans: readonly (readonly [number, number])[]): number {
  let lights = 0;
  let meters = 0;
  for (const s of strips) {
    if (s.length <= 0 || s.lights <= 0) continue;
    let on = 0;
    for (const [a, b] of spans) on += Math.max(0, Math.min(b, s.last) - Math.max(a, s.first) + 1);
    if (!on) continue;
    lights += on;
    meters += (on * s.length) / s.lights;
  }
  return meters > 0 ? lights / meters : USUAL;
}
