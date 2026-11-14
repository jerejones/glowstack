// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A held key belongs to the subject it went down on (decision 31 for keys;
// WP20 review 1, M4). A key held down repeats its keydown; each repeat acts
// only while the keyboard is still on the subject its first keydown acted
// on. When the keyboard moves to another subject, or that subject is gone
// and another took its place, the held sequence is over: no repeat acts
// until the key is let go and pressed again. A fresh press always acts.
// Both desk dispatchers (studio/useKeys.ts, show/useShowKeys.ts) ask it
// before anything else a key does, native keys included, so a held arrow
// cannot walk on into the next control. Pure, so node --test runs it.
//
// A subject is compared by identity: the focused element, which a keyed
// component's removal replaces with another object even in the same place.

export interface HeldKeys<S> {
  /** A keydown: whether it may act. repeat is the event's; subject is where the keyboard is now. */
  down(key: string, repeat: boolean, subject: S): boolean;
  /** The key let go: its next keydown is a fresh press. */
  up(key: string): void;
  /**
   * The keyboard moved (a focus change, seen as it happens: K2b, item 4): every held sequence is over until its key
   * is let go, even if the keyboard comes back to where it went down before another repeat.
   */
  moved(): void;
}

export function createHeldKeys<S>(): HeldKeys<S> {
  // The subject each held key went down on; null once its sequence is over.
  const held = new Map<string, S | null>();
  return {
    down(key, repeat, subject) {
      if (!repeat) {
        held.set(key, subject);
        return true;
      }
      const first = held.get(key);
      if (first === undefined || first === null) return false; // a repeat whose first press was not seen here, or is over
      if (first !== subject) {
        held.set(key, null); // the keyboard moved: over until let go
        return false;
      }
      return true;
    },
    up(key) {
      held.delete(key);
    },
    moved() {
      for (const k of held.keys()) held.set(k, null);
    },
  };
}

/**
 * listenHeld holds every shell to the rule (K2c, after K2b review 1, M2): the document's keydowns, keyups and focus
 * changes, in the capture phase, before any control or the browser's own action sees them (a native range's step
 * among them), feed one record, the subject being the focused element. A repeat that may not act is stopped there:
 * its default prevented and its propagation ended, so no control, shell or dispatcher after it acts on it. A fresh
 * press always acts, and an ordinary field's held key repeats where it went down. control.tsx starts it with the
 * guard; the desk dispatchers keep their own (they listen on the window, before the document) as users of the same
 * rule. Its stop is returned.
 */
export function listenHeld(doc: EventTarget, active: () => unknown): () => void {
  const held = createHeldKeys<unknown>();
  const capture = { capture: true };
  const down = (e: Event) => {
    const k = e as Event & { key?: string; repeat?: boolean; isComposing?: boolean };
    if (k.isComposing) return;
    if (held.down(k.key ?? '', k.repeat ?? false, active())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const up = (e: Event) => held.up((e as Event & { key?: string }).key ?? '');
  const moved = () => held.moved();
  doc.addEventListener('keydown', down, capture);
  doc.addEventListener('keyup', up, capture);
  doc.addEventListener('focusin', moved, capture);
  return () => {
    doc.removeEventListener('keydown', down, capture);
    doc.removeEventListener('keyup', up, capture);
    doc.removeEventListener('focusin', moved, capture);
  };
}
