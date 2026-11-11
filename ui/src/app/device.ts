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
//
// Storage that refuses (a private window) is not an error: the settings
// then last until the page is reloaded.

import { useSyncExternalStore } from 'react';
import { apiURL, pageAPIBase } from '../api/base.ts';
import { store } from '../api/store.ts';
import { DEVICE_KEY } from './deviceStore.ts';

export interface DeviceSettings {
  tools: boolean;
  name: string;
  tryFirst: boolean;
}

export const DEFAULTS: DeviceSettings = { tools: true, name: '', tryFirst: false };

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
    tools: typeof o['tools'] === 'boolean' ? o['tools'] : DEFAULTS.tools,
    name: typeof o['name'] === 'string' ? o['name'].slice(0, MAX_NAME) : DEFAULTS.name,
    tryFirst: typeof o['tryFirst'] === 'boolean' ? o['tryFirst'] : DEFAULTS.tryFirst,
  };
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

let current: DeviceSettings = typeof window === 'undefined' ? { ...DEFAULTS } : read();
const listeners = new Set<() => void>();

/** device is this device's settings now. */
export function device(): DeviceSettings {
  return current;
}

/** setDevice changes some of this device's settings and keeps them. */
export function setDevice(change: Partial<DeviceSettings>): void {
  current = { ...current, ...change };
  try {
    storage()?.setItem(KEY, JSON.stringify(current));
  } catch {
    // Kept for this visit only.
  }
  for (const fn of listeners) fn();
}

/** useDevice is this device's settings, redrawn when they change (here or in another tab). */
export function useDevice(): DeviceSettings {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      const other = (e: StorageEvent) => {
        if (e.key !== KEY) return;
        current = read();
        fn();
      };
      window.addEventListener('storage', other);
      return () => {
        listeners.delete(fn);
        window.removeEventListener('storage', other);
      };
    },
    () => current,
  );
}

/** applyAddress takes ?tools= from the address the app was opened at (main.tsx, once). */
export function applyAddress(search: string): void {
  const t = toolsAsked(search);
  if (t !== undefined && t !== current.tools) setDevice({ tools: t });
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
      body: JSON.stringify({ device: document.documentElement.dataset['shell'] ?? 'phone', name: n, resume: session, rename: true }),
    });
    if (!res.ok) return false;
    const reply = (await res.json()) as { session?: string; resumed?: boolean };
    return reply.resumed === true && reply.session === session;
  } catch {
    return false;
  }
}

/** tabsFor lists the tabs a phone shows: the Workshop's only with the owner's tools on (slice W1 adds that tab and calls this). */
export function tabsFor<T extends { id: string }>(tabs: readonly T[], tools: boolean): T[] {
  return tabs.filter((t) => t.id !== 'workshop' || tools);
}
