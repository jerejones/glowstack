// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Changes to one look being tried on, sent one at a time (the studio's
// settings panel). At a desk an edit is tried on first: the first change
// to a look that is on starts its edit in the try-on, and every change
// after it changes that edit. A change made while another is in flight
// waits, merged with any other waiting change, and goes when the answer
// comes; the newest value of each setting wins. So the edit is started
// once, and nothing is lost or sent twice. Pure, so node --test runs it
// (editQueue.test.ts).

/** One change: settings, a place or a time, any of them. */
export interface Change {
  settings?: Record<string, unknown>;
  place?: { targets: string[]; except: string[] };
  lifetime?: { for?: string; until?: string };
}

/** merge puts a later change over an earlier one: each setting, the place and the time by itself. */
export function merge(a: Change | null, b: Change): Change {
  if (!a) return { ...b, ...(b.settings ? { settings: { ...b.settings } } : {}) };
  const out: Change = { ...a, ...b };
  if (a.settings || b.settings) out.settings = { ...a.settings, ...b.settings };
  return out;
}

export interface Queue {
  /** push sends a change now, or holds it, merged, until the one in flight is answered. */
  push(c: Change): void;
  /** busy says whether a change is in flight or waiting. */
  busy(): boolean;
  /** forget drops settings still waiting (a gesture cancelled): what was sent stays sent. */
  forget(settings: readonly string[]): void;
}

/**
 * queue sends changes through send, one at a time. done is told each
 * change's outcome, by the change that was sent (merged).
 */
export function queue<O>(send: (c: Change) => Promise<O>, done?: (c: Change, out: O) => void): Queue {
  let flying = false;
  let held: Change | null = null;
  const go = () => {
    const c = held;
    held = null;
    if (!c) {
      flying = false;
      return;
    }
    flying = true;
    void send(c).then((out) => {
      done?.(c, out);
      go();
    });
  };
  return {
    push(c) {
      held = merge(held, c);
      if (!flying) go();
    },
    busy: () => flying || held !== null,
    forget(keys) {
      if (!held?.settings) return;
      const rest = { ...held.settings };
      for (const k of keys) delete rest[k];
      const { settings: _, ...others } = held;
      held = Object.keys(rest).length ? { ...others, settings: rest } : Object.keys(others).length ? others : null;
    },
  };
}
