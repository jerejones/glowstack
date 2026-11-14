// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A list whose members have no id on the wire (a band, a firework's
// center): a member is a position in one shape of the list (decision 31,
// item 4). So a row is keyed by the list's shape, a generation with the
// length and the index, never by the index alone: a change of membership,
// from this screen (the generation) or another (the length), remounts
// every row, and what a row held (a held stepper, a drag, typing) ends at
// its unmount. A change of a member's value changes no key, so the press
// changing it goes on.
//
// A membership press (Remove, Add, a move) ends every press at its source
// before it sends (membership below: press.ts's abandonEverywhere), as
// the link's loss does: a tick writes the whole list, and an index means
// something else the moment a member goes, before React unmounts anything.
// A tick already made has gone; the newer end replaces it in the queue.
//
// What is not distinguishable, and is not claimed: another screen
// replacing one member with another in one change of the same length looks
// like a change of value, and a hold then steps the member now at that
// position, the one shown.

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { abandonEverywhere } from './press.ts';

/**
 * membershipPress is a membership press's handler: every press ended at its source (press.ts), then the shape
 * changed (bump), then fn, which sends. Pure, so the owner's table holds it (press.test.ts).
 */
export function membershipPress<A extends unknown[]>(fn: (...a: A) => void, bump: () => void = () => {}): (...a: A) => void {
  return (...a: A) => {
    abandonEverywhere();
    bump();
    fn(...a);
  };
}

/** memberKey is a row's key: its position in one shape of the list. */
export const memberKey = (gen: number, length: number, index: number): string => `${gen}:${length}:${index}`;

export interface Members {
  /** The key of the row at index i of a list of length n, in this shape. */
  key(n: number, i: number): string;
  /** A membership press's handler, made of fn: every press ended at its source, the shape changed, then fn. */
  membership<A extends unknown[]>(fn: (...a: A) => void): (...a: A) => void;
  /** The shape: what a remount of the rows follows (for keepFocus). */
  readonly shape: string;
}

/** useMembers is a list's membership: its rows' keys and its membership presses. */
export function useMembers(length: number): Members {
  const [gen, setGen] = useState(0);
  const membership = useCallback(<A extends unknown[]>(fn: (...a: A) => void) => membershipPress(fn, () => setGen((g) => g + 1)), []);
  return { key: (n, i) => memberKey(gen, n, i), membership, shape: `${gen}:${length}` };
}

/**
 * useKeepFocus puts the keyboard back when a change of shape remounted the row it was in (the element is gone, and
 * focus with it): onto what to() names (the open row's heading, Add), and only when focus was inside the list.
 */
export function useKeepFocus(list: RefObject<HTMLElement | null>, shape: string, to: () => HTMLElement | null | undefined): void {
  const inside = useRef(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const on = () => (inside.current = true);
    const off = (e: FocusEvent) => {
      const next = e.relatedTarget;
      if (next instanceof Node) {
        if (!el.contains(next)) inside.current = false;
        return;
      }
      // Nowhere next: a click on the page (it left the list), or the element removed under it (a remount, where
      // the keyboard should come back). Which, once the element has had the chance to go.
      const from = e.target;
      queueMicrotask(() => {
        if (from instanceof Node && from.isConnected) inside.current = false;
      });
    };
    el.addEventListener('focusin', on);
    el.addEventListener('focusout', off);
    return () => {
      el.removeEventListener('focusin', on);
      el.removeEventListener('focusout', off);
    };
  }, [list]);
  const was = useRef(shape);
  useLayoutEffect(() => {
    if (was.current === shape) return;
    was.current = shape;
    const active = document.activeElement;
    const lost = !active || active === document.body || !document.contains(active);
    if (inside.current && lost) to()?.focus();
  }, [shape, to]);
}
