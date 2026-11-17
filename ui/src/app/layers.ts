// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which of the house model's drawing layers this device draws (FX8, the
// owner's: "a per-device setting, as the old one was"). The site config
// marks each layer shown or hidden (map.layers' visible); a device starts
// there, and its own choice is kept beside its other settings
// (deviceStore.ts's record, under "layers"), per site, never sent anywhere.
//
// What is kept is only where this device differs from the config's
// marking, by layer name, for the layers the model has:
//
//   a layer the model no longer has     forgotten
//   a layer new to the model            as the config marks it
//   the config's marking changes        a choice it now agrees with is
//                                       forgotten, so the layer follows
//                                       the config again from there
//
// "Per site" is per API root (api/base.ts): the browser already keeps
// each address's storage apart, and one address can serve two sites only
// under two prefixes, which have two roots.
//
// Every picture of the house on this device follows it (HouseStage gives
// the renderer the choice); a change made in another window of the same
// browser arrives by the storage event.

import { useSyncExternalStore } from 'react';
import { pageAPIBase } from '../api/base.ts';
import { DEVICE_KEY, stored } from './deviceStore.ts';
import { humanize } from '../kit/labels.ts';
import { NOT_WIRED_LAYER } from '../house/states.ts';

/** A drawing layer of the house model, as the site document gives it (api/types.gen.ts SceneLayer). */
export interface ModelLayer {
  name: string;
  kind: 'lines' | 'surfaces';
  visible?: boolean | undefined;
}

/** A device's choice: for some layers, whether it draws them. A layer it does not name is as the config marks it. */
export type Choice = Readonly<Record<string, boolean>>;

const NONE: Choice = Object.freeze({});

/**
 * The runs not wired yet, as one more switch beside the model's layers (FX13): shown unless this device hides them,
 * kept and put back as the layers are. Not a layer of the model: the renderer reads it from the choice
 * (house/states.ts, NOT_WIRED_LAYER).
 */
export const NOT_WIRED: ModelLayer = { name: NOT_WIRED_LAYER, kind: 'lines' };

/** withRuns is the model's layers and the runs not wired yet: every switch the device has. */
function withRuns(layers: readonly ModelLayer[]): readonly ModelLayer[] {
  return [...layers, NOT_WIRED];
}

/** marked is whether the site config shows a layer: shown unless it says visible: false. */
export function marked(l: ModelLayer): boolean {
  return l.visible !== false;
}

/** isShown is whether this device draws a layer under its choice. */
export function isShown(l: ModelLayer, choice: Choice): boolean {
  return Object.hasOwn(choice, l.name) ? choice[l.name] === true : marked(l);
}

/**
 * kept is a choice as it is kept against the model's layers now: only layers the model has, and only where the choice
 * differs from the config's marking. The same choice comes back (the same object) when nothing is dropped.
 */
export function kept(layers: readonly ModelLayer[], choice: Choice): Choice {
  const out: Record<string, boolean> = {};
  let n = 0;
  for (const l of withRuns(layers)) {
    if (!Object.hasOwn(choice, l.name) || choice[l.name] === marked(l)) continue;
    out[l.name] = choice[l.name] === true;
    n++;
  }
  return n === Object.keys(choice).length ? choice : n === 0 ? NONE : out;
}

/** choose is the choice with one layer switched to on, as kept. */
export function choose(layers: readonly ModelLayer[], choice: Choice, name: string, on: boolean): Choice {
  return kept(layers, { ...choice, [name]: on });
}

/** differs is whether the device draws any layer otherwise than the config marks it (its "As the site has it" row). */
export function differs(layers: readonly ModelLayer[], choice: Choice): boolean {
  return withRuns(layers).some((l) => isShown(l, choice) !== marked(l));
}

/** The model's layer names that say nothing on their own. */
const PART_WORDS: Readonly<Record<string, string>> = { detail: 'Fine detail', site: 'Site' };

/**
 * layerLabel is how a layer reads (FX8, D): a person's words, never its raw name. A layer's own word for its kind at
 * its end is dropped, and the kind is said as the old page said it: "walls lines", lines, is "Walls outline"; "walls
 * faces", surfaces, is "Walls surfaces"; "shed outline", lines, is "Shed outline". Dashes, underscores and dots are
 * spaces; a name with no words is "Unnamed".
 */
export function layerLabel(name: string, kind: ModelLayer['kind']): string {
  const part = name.trim().replace(/[\s._-]+(lines?|faces?|surfaces?|outlines?|edges?)$/i, '');
  const words = humanize(part.replace(/[\s._-]+/g, ' '));
  const base = PART_WORDS[part.toLowerCase()] ?? (words || 'Unnamed');
  return `${base} ${kind === 'lines' ? 'outline' : 'surfaces'}`;
}

/** parseChoices reads the record's "layers": each site's choice, anything that is not a layer's true or false dropped. */
export function parseChoices(v: unknown): Record<string, Choice> {
  const out: Record<string, Choice> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [site, c] of Object.entries(v as Record<string, unknown>)) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    const one: Record<string, boolean> = {};
    for (const [name, on] of Object.entries(c as Record<string, unknown>)) if (typeof on === 'boolean') one[name] = on;
    if (Object.keys(one).length > 0) out[site] = one;
  }
  return out;
}

// ---- kept on this device ----

// The choices as last read, and the window whose storage events keep them true. The listener is put on once, when they
// are first read, and stays as long as they do: a window that has no picture for a while (the Workshop's landing page)
// still hears another window's change, so it never draws, or writes back, a choice that is no longer so (FX8 review 1,
// M1: with the listener taken off with the last picture, a later switch there wrote the old choice over the newer).
let all: Record<string, Choice> | null = null;
let heard: object | null = null;
const listeners = new Set<() => void>();

function onStorage(e: StorageEvent) {
  if (e.key !== DEVICE_KEY && e.key !== null) return;
  all = null;
  for (const fn of [...listeners]) fn();
}

/** fromStorage is every site's choice as storage holds it now, or null when storage refuses (a private window). */
function fromStorage(): Record<string, Choice> | null {
  try {
    window.localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
  return parseChoices(stored().layers);
}

/** listen puts the storage listener on this window, once. */
function listen() {
  if (typeof window === 'undefined' || heard === window) return;
  heard = window;
  window.addEventListener('storage', onStorage);
}

function now(): Record<string, Choice> {
  if (all) return all;
  if (typeof window === 'undefined') return (all = {});
  listen();
  return (all = fromStorage() ?? {});
}

/** siteKey is this page's site: its API root. */
export function siteKey(): string {
  return pageAPIBase(document);
}

/** choiceFor is this device's choice on a site now. */
export function choiceFor(site: string): Choice {
  return now()[site] ?? NONE;
}

/**
 * changeChoice changes this device's choice on a site and keeps it, and tells every picture and list of it on this
 * page. The change is made to the choice as storage holds it at that moment (as this page last read it, where storage
 * refuses), never to an older copy: another window's newer choice is changed, not written over.
 */
export function changeChoice(site: string, change: (c: Choice) => Choice): void {
  const base = fromStorage() ?? now();
  const was = base[site] ?? NONE;
  const choice = change(was);
  const next = { ...base };
  if (Object.keys(choice).length === 0) delete next[site];
  else next[site] = choice;
  all = next;
  listen();
  if (choice !== was) {
    try {
      window.localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...stored(), layers: next }));
    } catch {
      // Kept for this visit only (storage refuses: a private window).
    }
  }
  for (const fn of [...listeners]) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** useChoice is this device's choice on a site, drawn again when it changes here or in another window. */
export function useChoice(site: string): Choice {
  return useSyncExternalStore(subscribe, () => choiceFor(site));
}
