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
// Another hand (decision 31's addendum, item 3): a list is written whole (a
// tick, a drag, a typed width, a band's color all write every member from
// what this screen showed), and the wire gives its members no ids, so a
// change of membership from another screen cannot always be told from
// changes of value (a reorder, a replacement of the same length). So the
// rule is on what is known: while an interaction is live on the list (a
// press claimed inside its editor, a value held, focus in one of its
// fields), a value of the list from the server that this editor did not
// send ends every interaction on it and remounts the whole editor, strip
// and rows, on the server's list (useWholeList). Nothing is sent by
// ending: the person sees the other hand's list and starts again. The
// editor's own echo is not another hand, and is continuous.

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { abandonEverywhere, abandonWithin, pressesWithin } from './press.ts';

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

/**
 * createHands is a list editor's record of what its interaction sent (K2b, item 2: "this interaction sent", not
 * "this editor ever sent"). The values an interaction sends are kept, in order, from its first send; a value of the
 * server's that is one of them is its echo, and answers it and every value sent before it; anything else is another
 * hand's. When the interaction is over (nothing live) as a value arrives, what was not echoed by then is forgotten:
 * a value only a finished interaction sent is another hand's, as is one recorded and never in fact sent (the sender
 * paced it away) once its interaction is over. arrive returns 'same' (nothing changed), 'own' or 'other'.
 */
export interface Hands {
  /** A whole list this editor's interaction is sending. */
  sent(list: unknown): void;
  /** The server's list arrived (live: an interaction is live on the editor now). */
  arrive(list: unknown, live: boolean): 'same' | 'own' | 'other';
}

export function createHands(first: unknown): Hands {
  let was = JSON.stringify(first);
  let owed: string[] = [];
  return {
    sent(list) {
      owed.push(JSON.stringify(list));
    },
    arrive(list, live) {
      const now = JSON.stringify(list);
      let hand: 'same' | 'own' | 'other';
      if (now === was) hand = 'same';
      else {
        const at = owed.lastIndexOf(now);
        hand = at >= 0 ? 'own' : 'other';
        if (at >= 0) owed = owed.slice(at + 1); // it and every value sent before it are answered
      }
      was = now;
      if (hand === 'other' || !live) owed = []; // the other hand's list starts again; a finished interaction's values go
      return hand;
    },
  };
}

export interface WholeList {
  /** What keys the whole editor (strip and rows): raised when another hand changed the list under a live interaction. */
  readonly gen: number;
  /** A whole list this editor is sending: its echo will not be another hand, while its interaction lasts. */
  sent(list: unknown): void;
}

/**
 * useWholeList watches a list's server value for another hand (decision 31's addendum, item 3), outside the editor's
 * held value: root is the editor's element; held says whether a value is held now (a drag, typing); lapse lets it go.
 * Another hand's value while an interaction is live ends the presses inside root and what is held, and raises gen.
 */
export function useWholeList(list: unknown, root: RefObject<HTMLElement | null>, held: () => boolean = () => false, lapse: () => void = () => {}): WholeList {
  const [gen, setGen] = useState(0);
  const hands = useRef<Hands | null>(null);
  hands.current ??= createHands(list);
  const now = JSON.stringify(list);
  useLayoutEffect(() => {
    const el = root.current;
    const focused = !!el && document.activeElement instanceof HTMLElement && el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName);
    const live = held() || (!!el && pressesWithin(el)) || focused;
    const hand = hands.current!.arrive(JSON.parse(now) as unknown, live);
    if (hand !== 'other' || !live) return;
    if (el) abandonWithin(el);
    lapse();
    setGen((g) => g + 1);
  }, [now, root, held, lapse]);
  return { gen, sent: (v) => hands.current!.sent(v) };
}
