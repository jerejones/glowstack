// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// One value drawn by two controls (FX2b, SB24): the chosen row's brightness
// strip and the panel's Brightness are one value by the design, so while a
// press holds one of them the other shows what it holds, at every moment, and
// not a step behind (it followed the server's answers before). Each control
// keeps its own setting and its own sends; only what is drawn is shared. The
// holder publishes at its commit (never in a render, decision 34); a twin
// that holds nothing draws the holder's value while it holds one, else its own.

import { useId, useLayoutEffect, useSyncExternalStore } from 'react';

interface Held {
  owner: string;
  value: number;
}

const held = new Map<string, Held>();
const fns = new Set<() => void>();
let version = 0;
const tell = () => {
  version++;
  for (const f of [...fns]) f();
};
const subscribe = (f: () => void) => {
  fns.add(f);
  return () => fns.delete(f);
};

/** publish says what owner holds of key now (null: nothing); the store's own, for twin's commit and tests. */
export function publish(key: string, owner: string, value: number | null): void {
  const was = held.get(key);
  if (value === null) {
    if (was?.owner !== owner) return;
    held.delete(key);
  } else {
    if (was && was.owner === owner && was.value === value) return;
    held.set(key, { owner, value });
  }
  tell();
}

/** shownOf is what a control of key draws: another's held value while it holds one, else its own. */
export function shownOf(key: string, owner: string, own: number): number {
  const h = held.get(key);
  return h && h.owner !== owner ? h.value : own;
}

/** useTwin is a control's value as drawn, given its setting's (active: a press of its own holds one). */
export function useTwin(key: string, active: boolean, value: number): number {
  const owner = useId();
  useSyncExternalStore(subscribe, () => version, () => version);
  useLayoutEffect(() => {
    publish(key, owner, active ? value : null);
  });
  useLayoutEffect(() => () => publish(key, owner, null), [key, owner]);
  return active ? value : shownOf(key, owner, value);
}
