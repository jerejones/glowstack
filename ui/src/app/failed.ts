// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A change that was not confirmed is seen at that moment (FX1c, PT20): a control says it on its own line, where it may
// be below the fold under the Undo and Redo rows, and also publishes it here; the phone's shell draws the newest one
// docked in view (FailDock.tsx), announced. Each line is published while it shows and withdrawn as it goes.

const shown = new Map<symbol, string>();
const listeners = new Set<() => void>();
let newest: string | null = null;

function notify() {
  const all = [...shown.values()];
  newest = all.length ? (all[all.length - 1] ?? null) : null;
  for (const fn of listeners) fn();
}

/** publish says that the line id now shows text (null: it shows nothing). The newest published shows in the dock. */
export function publish(id: symbol, text: string | null): void {
  if (text) {
    shown.delete(id); // the newest is last
    shown.set(id, text);
  } else if (!shown.delete(id)) return;
  notify();
}

/** newestFailed is the dock's words now, or null. */
export function newestFailed(): string | null {
  return newest;
}

export function subscribeFailed(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
