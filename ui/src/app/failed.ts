// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A change that was not confirmed is seen at that moment (FX1c, PT20; review 1, M3): a control says it on its own
// line, where it may be below the fold, and publishes it to the surface it is drawn in (the phone's screen, or the
// sheet open over it); that surface's dock (Failed.tsx) shows the newest of its own in view and announces it. Each
// line is published while it shows and withdrawn as it goes. Pure, so node --test runs it.

const shown = new Map<string, Map<symbol, string>>();
const listeners = new Set<() => void>();

/** publish says that the line id, in the surface named, now shows text (null: it shows nothing). */
export function publish(surface: string, id: symbol, text: string | null): void {
  let lines = shown.get(surface);
  if (text) {
    if (!lines) shown.set(surface, (lines = new Map()));
    lines.delete(id); // the newest is last
    lines.set(id, text);
  } else if (!lines?.delete(id)) return;
  for (const fn of listeners) fn();
}

/** newestFailed is a surface's dock's words now: the newest line published in it, or null. */
export function newestFailed(surface: string): string | null {
  const all = [...(shown.get(surface)?.values() ?? [])];
  return all.length ? (all[all.length - 1] ?? null) : null;
}

export function subscribeFailed(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
