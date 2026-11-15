// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The unit this device shows a gap's length in (FX3b review 1, S2): one
// source, kept on the device, that every mounted reader follows. A gap's
// swap changes it here, and the line that says what was done, its Undo's
// words and the gap's own figures all show the new unit at once. Another
// tab's change (the storage event) is followed too.

import { useSyncExternalStore } from 'react';
import type { LengthUnit } from './cal.ts';

const KEY = 'glowstack.calibrate.unit';
const subs = new Set<() => void>();
let current: LengthUnit | null = null;

/** stored is the unit this device chose last, else feet and inches where the region uses them. */
function stored(): LengthUnit {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'ft' || v === 'm') return v;
  } catch {
    // no storage: the region decides
  }
  const region = (() => {
    try {
      return new Intl.Locale(navigator.language).maximize().region;
    } catch {
      return undefined;
    }
  })();
  return region === 'US' || region === 'LR' || region === 'MM' || region === undefined ? 'ft' : 'm';
}

/** unitNow is the device's unit. */
export function unitNow(): LengthUnit {
  if (current === null) current = stored();
  return current;
}

/** setUnit changes the device's unit, keeps it, and tells every reader. */
export function setUnit(u: LengthUnit): void {
  current = u;
  try {
    localStorage.setItem(KEY, u);
  } catch {
    // the choice holds for this visit
  }
  for (const fn of [...subs]) fn();
}

function subscribe(fn: () => void): () => void {
  subs.add(fn);
  const other = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    current = null;
    fn();
  };
  window.addEventListener('storage', other);
  return () => {
    subs.delete(fn);
    window.removeEventListener('storage', other);
  };
}

/** useUnit is the device's unit, followed. */
export function useUnit(): LengthUnit {
  return useSyncExternalStore(subscribe, unitNow, () => 'ft');
}
