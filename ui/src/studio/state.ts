// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the studio holds on this screen besides the server's state: where
// the keyboard is (for the key table and its hints), whether Space is held
// (the house shows what is on now), and which one setting the panel has
// open. Nothing here is the house's: the try-on, the stack and Undo are
// the server's (mine, house), read with useTopic.

import { useSyncExternalStore } from 'react';
import { sameChoice, type Choice } from './choice.ts';
import type { Where } from '../app/keys.ts';

/** What the settings panel has open instead of its list: a setting (and a band of it), the place or the time. */
export type Sub = { kind: 'setting'; key: string; band: number | null } | { kind: 'place' } | { kind: 'time' };

/** The chosen row's menu (D3a): open, anchored at a cell right-clicked, at the row's menu button, or at the row (the menu key). */
export type RowMenuOpen = { at: 'cell' | 'button' | 'row'; row: string; /** Its second step, the look's places (S16). */ one?: boolean } | null;

export interface StudioState {
  where: Where;
  /**
   * What is chosen (D3a, FX7): one place (a strip's own, a column's place, a zone's or a group's), a set of them that
   * Shift and a click built (choice.ts), or null. Its own state, so a row and a place can be chosen together (WP10's
   * report: they shared /looks?for=). /looks?for= chooses it, and with no row chosen the address follows it; a row's
   * address does not carry it.
   */
  places: Choice;
  menu: RowMenuOpen;
  /** "Try another look with it": Looks is beside the panel, and a look clicked there is added to what waits. */
  adding: boolean;
  holding: boolean;
  sub: Sub | null;
  /** The strip the keyboard is on, walking the house (D5), by its index in the site; null when not walking. */
  walk: number | null;
  /** Put on was pressed while no list of what it sends was wholly in view: its question shows the list whole (M2). */
  askSends: boolean;
  /** The settings' group open (FX2d): the column keeps it when another row is chosen; back to the look's own when it closes. */
  group: 'own' | 'travel' | 'every';
  /** Put on: sent and unanswered, and the line of its last answer when it did not go on. */
  putting: boolean;
  putError: string | null;
}

let state: StudioState = { where: 'none', places: null, menu: null, adding: false, holding: false, sub: null, walk: null, askSends: false, group: 'own', putting: false, putError: null };
const listeners = new Set<() => void>();
let travels: (() => void) | null = null;

function set(next: Partial<StudioState>) {
  const merged = { ...state, ...next };
  if (merged.where === state.where && merged.places === state.places && merged.menu === state.menu && merged.adding === state.adding && merged.holding === state.holding && merged.sub === state.sub && merged.walk === state.walk && merged.askSends === state.askSends && merged.group === state.group && merged.putting === state.putting && merged.putError === state.putError) return;
  state = merged;
  for (const fn of listeners) fn();
}

export const studio = {
  get: (): StudioState => state,
  setWhere: (where: Where) => set({ where }),
  setHolding: (holding: boolean) => set({ holding }),
  open: (sub: Sub | null) => set({ sub }),
  setWalk: (walk: number | null) => set({ walk }),
  /** The same places again is no change: the state keeps the one it has. */
  setPlaces: (places: Choice) => set({ places: sameChoice(places, state.places) ? state.places : places }),
  setMenu: (menu: RowMenuOpen) => set({ menu }),
  setAdding: (adding: boolean) => set({ adding }),
  setAskSends: (askSends: boolean) => set({ askSends }),
  setGroup: (group: StudioState['group']) => set({ group }),
  setPut: (putting: boolean, putError: string | null) => set({ putting, putError }),
  /** The panel's Travels brought into view (FX2b, SB8): the travel's label on the house asks it; the panel open answers. */
  toTravels: () => travels?.(),
  onTravels(fn: () => void): () => void {
    travels = fn;
    return () => {
      if (travels === fn) travels = null;
    };
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** useStudio reads the studio's own state. */
export function useStudio(): StudioState {
  return useSyncExternalStore(studio.subscribe, studio.get);
}
