// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's open setting, place or time as an address (review
// 1, S3): the address says what is open, so a reload or a link opens it,
// and Back closes it. A chosen row's use the phone's own routes
// (look/:look/setting?name=…&band=…, look/:look/place, look/:look/time:
// S6, S18); a try-on's are
// try/place, try/time and try?setting=…&band=…. The studio keeps the two
// in step (Studio.tsx): from the address when it changes, to it when the
// panel opens or closes one.

import { pathTo, type Match } from '../app/routes.ts';
import type { Sub } from './state.ts';

/** Where a sub's address hangs from: a chosen row (its look's id) or the try-on. */
export type SubBase = { kind: 'look'; look: string } | { kind: 'try' };

/** baseOf is the base the address is on, or null where the panel's subs have no address. */
export function baseOf(m: Match | null): SubBase | null {
  if (!m) return null;
  switch (m.route.name) {
    case 'look':
    case 'look-setting':
    case 'look-place':
    case 'look-time':
      return m.params.look ? { kind: 'look', look: m.params.look } : null;
    case 'try':
    case 'try-place':
    case 'try-time':
    case 'try-more':
    case 'try-setting':
      return { kind: 'try' };
  }
  return null;
}

const bandOf = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** subOf is what the address has open in the panel, or null. */
export function subOf(m: Match | null): Sub | null {
  if (!m) return null;
  switch (m.route.name) {
    case 'look-setting':
      return m.query.name ? { kind: 'setting', key: m.query.name, band: bandOf(m.query.band) } : null;
    case 'look-place':
    case 'try-place':
      return { kind: 'place' };
    case 'try-time':
    case 'look-time':
      return { kind: 'time' };
    case 'try':
      return m.query.setting ? { kind: 'setting', key: m.query.setting, band: bandOf(m.query.band) } : null;
    // The phone's addresses for a try-on's settings, at a desk (S10): the panel's own (try?setting=…, or its top).
    case 'try-setting':
      return m.query.name ? { kind: 'setting', key: m.query.name, band: bandOf(m.query.band) } : null;
  }
  return null;
}

/** pathOfSub is the address of sub on base: a chosen row's look's own routes, or the try-on's. */
export function pathOfSub(sub: Sub | null, base: SubBase): string | null {
  const band = (b: number | null): Record<string, string> => (b === null ? {} : { band: String(b) });
  if (base.kind === 'look') {
    const look = { look: base.look };
    if (sub === null) return pathTo('look', look);
    if (sub.kind === 'setting') return pathTo('look-setting', look, { name: sub.key, ...band(sub.band) });
    if (sub.kind === 'place') return pathTo('look-place', look);
    return pathTo('look-time', look);
  }
  if (sub === null) return pathTo('try');
  if (sub.kind === 'setting') return pathTo('try', {}, { setting: sub.key, ...band(sub.band) });
  return pathTo(sub.kind === 'place' ? 'try-place' : 'try-time');
}

/** sameSub says whether two subs open the same thing. */
export function sameSub(a: Sub | null, b: Sub | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind !== b.kind) return false;
  return a.kind !== 'setting' || (b.kind === 'setting' && a.key === b.key && a.band === b.band);
}
