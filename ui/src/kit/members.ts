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
// Another hand (decision 31's addendum, item 3; decision 34): a list is
// written whole (a tick, a drag, a typed width, a band's color all write
// every member from what this screen showed), and the wire gives its
// members no ids, so a change of membership from another screen cannot be
// told from a change of value by looking at the list. Nor can this screen's
// own write be told from another hand's by its value: the same list from
// either is the same bytes. So the server says who: every write is listed
// with its source and the things it touched (StateMessage.touched, at
// decision 18's marking point). The rule: when a state message lists a
// write that covers this list and was not made by this screen (or says a
// gap: writes it can no longer list), every interaction on the list ends
// and the whole editor, strip and rows, remounts on the server's list
// (useWholeList), live or not. Nothing is sent by ending: the person sees
// the other hand's list and starts again. This screen's own writes, its
// echoes, never end it. Nothing on the client compares values or keeps a
// record of what it sent.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { store } from '../api/store.ts';
import { useMine } from '../api/mine.ts';
import type { Touch } from '../api/types.gen.ts';
import { useCommitted } from './committed.ts';
import { abandonEverywhere, abandonWithin } from './press.ts';
import { useSubjectIn } from './subject.ts';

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

/** Who says what a state message wrote (the store's; a test's or /kit's own stand-in). */
export interface Attribution {
  /** Tells fn of each state message's writes (and whether some could not be listed), before its topics are seen. */
  onTouched(fn: (touched: readonly Touch[], gap: boolean) => void): () => void;
  /** This screen's public name: a write it made is listed with it (Source.screen). */
  me(): string;
}

/** The store's attribution: the writes the server lists in each state message. */
export const storeAttribution: Attribution = {
  onTouched: (fn) => store.onTouched(fn),
  me: () => store.getSnapshot().screen,
};

/**
 * covers says whether a write of thing c touches thing f: the same thing, or anything of a look (or a group, a travel)
 * and all of it, as the marks' rule (internal/uiapi/marks.go, covers).
 */
export function covers(c: string, f: string): boolean {
  if (c === f) return true;
  const [cl = '', ck = ''] = [c.slice(0, c.indexOf('/') < 0 ? c.length : c.indexOf('/')), c.indexOf('/') < 0 ? '' : c.slice(c.indexOf('/') + 1)];
  const [fl = '', fk = ''] = [f.slice(0, f.indexOf('/') < 0 ? f.length : f.indexOf('/')), f.indexOf('/') < 0 ? '' : f.slice(f.indexOf('/') + 1)];
  return cl === fl && /^(look|group|travel):/.test(cl) && ((ck === '*' && fk !== '') || (fk === '*' && ck !== ''));
}

/** foreign says whether a state message's writes changed one of these things by another hand (or could not be listed). */
export function foreign(touched: readonly Touch[], gap: boolean, things: readonly string[], me: string): boolean {
  if (things.length === 0) return false;
  if (gap) return true;
  return touched.some((t) => t.by.screen !== me && (t.things ?? []).some((c) => things.some((f) => covers(c, f))));
}

/**
 * useListThings is what a list setting written whole is, as the server's writes name it: key's of the look the
 * editor's subject is (a look's, or the studio's edit of a look on the house), or of the house look a try-on item
 * edits; none for a new look's item, which only this screen's own commands change. top names a value of the look
 * itself (place) rather than one of its settings.
 */
export function useListThings(key: string, top = false): string[] {
  const at = useSubjectIn(['look', 'edit', 'item']);
  const mine = useMine();
  const look = at?.kind === 'item' ? (mine?.tryon?.looks ?? []).find((l) => l.item === at.id)?.edit : at?.id;
  return look ? [`look:${look}/${top ? key : `settings/${key}`}`] : [];
}

/**
 * useValueThings is what a setting's value is, as the server's writes name it (setting.ts's things, S50): key's of
 * the look on the house the subject is. Under any other subject the value is this screen's own, written only by its
 * commands (FX2 review 2, B1): a try-on's (an edit's or an item's), a show's draft (a cue's, an act's), a timed
 * look's form before it is saved; so none.
 */
export function useValueThings(key: string | readonly string[], top = false): string[] {
  const at = useSubjectIn(['look', 'edit', 'item', 'cue', 'act', 'show', 'timed']);
  const keys = typeof key === 'string' ? [key] : key;
  return at?.kind === 'look' ? keys.map((k) => `look:${at.id}/${top ? k : `settings/${k}`}`) : [];
}

export interface WholeList {
  /** What keys the whole editor (strip and rows): raised when another hand wrote the list. */
  readonly gen: number;
}

/**
 * useWholeList watches a list for another hand's write (decision 34), outside the editor's held value: things are
 * what the list is (useListThings); root is the editor's element; lapse lets what is held go. A state message that
 * lists a write of the list not made by this screen, or a gap, ends the presses inside root and what is held, and
 * raises gen, before the message's new list is drawn. It compares no values.
 */
export function useWholeList(things: readonly string[], root: RefObject<HTMLElement | null>, lapse: () => void = () => {}, from: Attribution = storeAttribution): WholeList {
  const [gen, setGen] = useState(0);
  const now = useCommitted({ things, lapse });
  useEffect(
    () =>
      from.onTouched((touched, gap) => {
        if (!foreign(touched, gap, now().things, from.me())) return;
        const el = root.current;
        if (el) abandonWithin(el);
        now().lapse();
        setGen((g) => g + 1);
      }),
    [from, root, now],
  );
  return { gen };
}
