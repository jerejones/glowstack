// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The private topic `mine` (slice F5b): this screen's try-on, what its
// Undo takes back, and a conflict to settle. Sent only to this screen.
//
// These shapes are F5b's wire contract as its implementer gave it; they
// stand here until its Go types are generated into types.gen.ts, and then
// this file only re-exports those.

import { useSyncExternalStore } from 'react';
import { store } from './store.ts';
import type { LifetimeSet, LookRef, PlaceSet, RaisedDimmer, Source, Where } from './types.gen.ts';

/** One look being tried on: new ("t1") or a change to a look on the house ("e<id>"). */
export interface TryOnLook {
  item: string;
  /** The id of the look on the house it changes, for an edit. */
  edit?: string;
  name: string;
  look: string;
  pattern: string;
  place: Where;
  settings: Record<string, unknown> | null;
  brightness: number;
  lifetime: LifetimeSet | null;
  /** The look on the house it changes has gone. */
  gone?: boolean;
}

export interface TryOn {
  looks: TryOnLook[] | null;
  /** Dimmers at 0% that would hide it, with the level a raise sets. */
  dark: RaisedDimmer[] | null;
  /** What raising them also lights. */
  also: LookRef[] | null;
  /** The looks on the house it goes on top of, top first. */
  over: LookRef[] | null;
  /** No frames of its own, because as many try-ons as can be drawn already are: the server's words. */
  too_many?: string;
}

export interface Mine {
  tryon: TryOn | null;
  undo: string | null;
  conflict: { look: string; name: string; by: Source; at: string } | null;
}

/** The try-on commands' own fields. */
export interface TryOnStart {
  look?: string;
  pattern?: string;
  edit?: string;
  place?: PlaceSet;
  settings?: Record<string, unknown>;
  lifetime?: LifetimeSet;
}
export interface TryOnChange {
  item: string;
  look?: string;
  pattern?: string;
  settings?: Record<string, unknown>;
  place?: PlaceSet;
  add?: string;
  lifetime?: LifetimeSet;
}
export interface TryOnItem {
  item: string;
}
export interface TryOnPutOn {
  only?: boolean;
}

/** mineOf reads the private topic from a snapshot's topics. */
export function mineOf(topics: object): Mine | undefined {
  return (topics as { mine?: Mine }).mine;
}

/** useMine is this screen's private topic; undefined until it comes. */
export function useMine(): Mine | undefined {
  return useSyncExternalStore(store.subscribe, () => mineOf(store.getSnapshot().topics));
}
