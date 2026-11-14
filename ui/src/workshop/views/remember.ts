// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What this device remembers of the views (the design: "Views opens on the
// view last used on this device, and on Wiring the first time"; "a view
// opens on the path chosen last on this device, and the first time on the
// first in the list"). Kept in localStorage; storage that refuses (a
// private window) is not an error: it then lasts until the page reloads.

const KEY = 'glowstack.views';

let memory: { view?: string; path?: string } = {};

function read(): { view?: string; path?: string } {
  try {
    const raw = localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return { ...(typeof o.view === 'string' ? { view: o.view } : {}), ...(typeof o.path === 'string' ? { path: o.path } : {}) };
    }
  } catch {
    // Not kept: memory stands.
  }
  return memory;
}

/** lastView is the view last used here, or 'wiring'. */
export function lastView(views: readonly string[]): string {
  const v = read().view;
  return v && views.includes(v) ? v : 'wiring';
}

/** lastPath is the path chosen last here, or null. */
export function lastPath(): string | null {
  return read().path ?? null;
}

/** remember keeps the view or the path shown. */
export function remember(next: { view?: string; path?: string }): void {
  memory = { ...read(), ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    // Kept in memory only.
  }
}
