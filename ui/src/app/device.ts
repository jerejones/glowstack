// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This device's own settings (plan 3.4: "Device settings are in
// localStorage"), the three This phone shows:
//
//   tools     Owner tools on this phone: whether the Workshop's tab is in
//             the tab bar. On by default (the orchestrator's decision O1:
//             the Workshop is shown on a new phone); ?tools=off on any
//             address turns it off, ?tools=on on again, and that is kept.
//   name      what other screens call this one ("Changed on Porch
//             tablet"); "" for none, when the server calls it by its kind
//             and a number ("Phone 3"). Sent with every session the tab
//             asks for, and at once when it changes (renameScreen).
//   tryFirst  try on screen first: a look's arrow on Tonight starts a
//             try-on of it as an edit, in place of changing it live on
//             Adjust (the desktop's default; the phone's is live).
//   leftPanel the studio's left column at a desk (FX10): shown (the
//             default) or hidden by its button in the top bar.
//
// Storage that refuses (a private window) is not an error: the settings
// then last until the page is reloaded.

import { useSyncExternalStore } from 'react';
import { apiURL, pageAPIBase } from '../api/base.ts';
import { store } from '../api/store.ts';
import { DEVICE_KEY, stored } from './deviceStore.ts';

export interface DeviceSettings {
  tools: boolean;
  name: string;
  tryFirst: boolean;
  leftPanel: boolean;
}

export const DEFAULTS: DeviceSettings = { tools: true, name: '', tryFirst: false, leftPanel: true };

const KEY = DEVICE_KEY;

/** The longest name the server keeps for a screen. */
export const MAX_NAME = 40;

/** parse reads stored settings, keeping the defaults for anything missing or wrong. */
export function parse(raw: string | null): DeviceSettings {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    tools: typeof o.tools === 'boolean' ? o.tools : DEFAULTS.tools,
    name: typeof o.name === 'string' ? o.name.slice(0, MAX_NAME) : DEFAULTS.name,
    tryFirst: typeof o.tryFirst === 'boolean' ? o.tryFirst : DEFAULTS.tryFirst,
    leftPanel: typeof o.leftPanel === 'boolean' ? o.leftPanel : DEFAULTS.leftPanel,
  };
}

/** The phone's tabs. */
/**
 * tryFirstSays explains This phone's "Try changes on screen first" switch by what each setting does (FX1c, PT25):
 * what it does as it is, then what the other setting would, so Off also says what turning it on does.
 */
export function tryFirstSays(on: boolean): string {
  const tries = 'a look’s arrow on Tonight tries it on this screen first, and Put on sends it to the house';
  const shows = 'changes to a look that is on show on the house as you make them';
  return on ? `On: ${tries}. Off, ${shows}.` : `Off: ${shows}. On, ${tries}.`;
}

export type TabId = 'tonight' | 'looks' | 'workshop';

/** tabsFor is the phone's tabs for this device's settings: the Workshop's only while owner tools are on (decision O1). */
export function tabsFor(s: Pick<DeviceSettings, 'tools'>): TabId[] {
  return s.tools ? ['tonight', 'looks', 'workshop'] : ['tonight', 'looks'];
}

/** toolsAsked reads ?tools= from an address: true, false, or undefined when it says nothing. */
export function toolsAsked(search: string): boolean | undefined {
  const v = new URLSearchParams(search).get('tools');
  return v === 'off' ? false : v === 'on' ? true : undefined;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(): DeviceSettings {
  try {
    return parse(storage()?.getItem(KEY) ?? null);
  } catch {
    return { ...DEFAULTS };
  }
}

// Read at first use, not at import: main.tsx keeps ?tools= from the address (keepTools) after the
// modules are loaded and before anything reads the settings, so the address's setting holds at once.
let read0: DeviceSettings | null = null;
const listeners = new Set<() => void>();
const now = (): DeviceSettings => (read0 ??= typeof window === 'undefined' ? { ...DEFAULTS } : read());

/** device is this device's settings now. */
export function device(): DeviceSettings {
  return now();
}

/** setDevice changes some of this device's settings and keeps them. */
export function setDevice(change: Partial<DeviceSettings>): void {
  read0 = { ...now(), ...change };
  try {
    // With what the record keeps that these are not (the picture's layers, app/layers.ts), as it is now.
    storage()?.setItem(KEY, JSON.stringify({ ...stored(), ...read0 }));
  } catch {
    // Kept for this visit only.
  }
  for (const fn of listeners) fn();
}

/**
 * hideTools hides owner tools on this device, from the Workshop's "Hide owner tools on this phone" (FX1b, WS48): one
 * tap, then Tonight says so, with the way back and an Undo (useJustHid). undoHideTools is that Undo. The mark lasts
 * for that visit to Tonight: forgetHidden, as it goes, or the Undo, ends it.
 */
let hidNow = false;
export function hideTools(): void {
  hidNow = true;
  setDevice({ tools: false });
}
export function undoHideTools(): void {
  hidNow = false;
  setDevice({ tools: true });
}
export function forgetHidden(): void {
  if (!hidNow) return;
  hidNow = false;
  for (const fn of listeners) fn();
}
/** useJustHid is whether owner tools were just hidden here, for Tonight's notice. */
export function useJustHid(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => hidNow,
  );
}

/** useDevice is this device's settings, redrawn when they change (here or in another tab). */
export function useDevice(): DeviceSettings {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      const other = (e: StorageEvent) => {
        if (e.key !== KEY) return;
        read0 = read();
        fn();
      };
      window.addEventListener('storage', other);
      return () => {
        listeners.delete(fn);
        window.removeEventListener('storage', other);
      };
    },
    now,
  );
}

/**
 * renameScreen keeps the name and tells the server, for this screen's
 * session (POST sessions with rename: the server gives the session the
 * name, or with "" calls it by its kind and a number again). Later
 * sessions carry it from storage (main.tsx). It resolves to whether the
 * server took it now.
 */
export async function renameScreen(name: string): Promise<boolean> {
  const n = name.trim().slice(0, MAX_NAME);
  setDevice({ name: n });
  const session = store.getSnapshot().session;
  if (!session) return false;
  try {
    const res = await fetch(apiURL(pageAPIBase(document), 'sessions'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: document.documentElement.dataset.shell ?? 'phone', name: n, resume: session, rename: true }),
    });
    if (!res.ok) return false;
    const reply = (await res.json()) as { session?: string; resumed?: boolean };
    return reply.resumed === true && reply.session === session;
  } catch {
    return false;
  }
}
