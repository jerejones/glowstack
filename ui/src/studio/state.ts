// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the studio holds on this screen besides the server's state: where
// the keyboard is (for the key table and its hints), whether Space is held
// (the house shows what is on now), and which one setting the panel has
// open. Nothing here is the house's: the try-on, the stack and Undo are
// the server's (mine, house), read with useTopic.

import { useSyncExternalStore } from 'react';
import type { Where } from './keys.ts';

/** What the settings panel has open instead of its list: a setting (and a band of it), the place or the time. */
export type Sub = { kind: 'setting'; key: string; band: number | null } | { kind: 'place' } | { kind: 'time' };

export interface StudioState {
  where: Where;
  holding: boolean;
  sub: Sub | null;
}

let state: StudioState = { where: 'none', holding: false, sub: null };
const listeners = new Set<() => void>();

function set(next: Partial<StudioState>) {
  const merged = { ...state, ...next };
  if (merged.where === state.where && merged.holding === state.holding && merged.sub === state.sub) return;
  state = merged;
  for (const fn of listeners) fn();
}

export const studio = {
  get: (): StudioState => state,
  setWhere: (where: Where) => set({ where }),
  setHolding: (holding: boolean) => set({ holding }),
  open: (sub: Sub | null) => set({ sub }),
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** useStudio reads the studio's own state. */
export function useStudio(): StudioState {
  return useSyncExternalStore(studio.subscribe, studio.get);
}
