// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether what Put on sends is in view (FX2 review 1, M2): Put on puts on
// everything waiting (decision 30), so a person sees all of it before it
// goes. The list (Sends.tsx) is beside every button that sends it, but a
// short window at a large text size can leave part of it out of view: cut
// by the panel, or scrolled out of the foot's own scroll. So each list
// on screen says whether it is wholly in view, every row inside every
// box that clips it and inside the window, read where that changes (a
// ResizeObserver on it and on what clips it, and a scroll of any of
// them); and a press of Put on by any route (its button, Enter, Ctrl
// Enter, the command bar's Enter) reads each list again where it is at
// that moment and asks whether one is (T-bar: a list moved inside a box
// of the same size is read by no observer). When none is, the
// press opens the list whole in a question of its own first (SendsAsk in
// Studio.tsx), and only its own Put on sends.

import { useLayoutEffect, type RefObject } from 'react';

/** The lists on screen now that were wholly in view when last read, for their marks (data-sends-whole). */
const whole = new Set<object>();

/**
 * Each list on screen, read where it is now. A press decides from these, never from the last observed read (T-bar):
 * the observers read a list when its rows change, a box that clips it is resized or scrolled, or the window is; a list
 * moved inside a box of the same size (the 0% line drawn above it, the reading over it growing) is read by none of them.
 */
const lists = new Map<object, () => boolean>();

/** What gives the settings' foot its room back while it is held under the control just used (FX2b, SB6), or null. */
let held: (() => void) | null = null;

/** holdFoot says how the held foot is let go (null: it is not held); the panel's, at its commit. */
export function holdFoot(release: (() => void) | null): void {
  held = release;
}

/**
 * afterFootRoom runs a press of Put on's decision (sendsInView, below) once the foot's list has its room: at once
 * when it is not held; else after letting it go, two frames on, when its own observer has read it (SB6 held it back
 * only while the control just used was near it; a press of Put on is past that use).
 */
export function afterFootRoom(then: () => void): void {
  const release = held;
  if (!release) return then();
  held = null;
  release();
  // Frame by frame, not by a clock: once a list reads wholly in view, or after FOOT_FRAMES frames as it then is.
  let n = 0;
  const step = () => (sendsInView() || ++n >= FOOT_FRAMES ? then() : requestAnimationFrame(step));
  requestAnimationFrame(step);
}

/** How many frames a press waits for the let-go foot's list to be read (its observer reads it within one or two). */
const FOOT_FRAMES = 6;

/** sendsInView says whether what Put on sends is wholly in view in some list now, read now: if not, a press asks first. */
export function sendsInView(): boolean {
  let any = false;
  for (const read of lists.values()) if (read()) any = true;
  return any;
}

/** A box: what clips, as rectangles read. */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * wholly says whether every row is inside every clip (the boxes of its ancestors that clip, and the window): pure,
 * so the rule is a table (sendsSeen.test.ts). A row is in view when all of it is: half a line is not read.
 */
export function wholly(rows: readonly Box[], clips: readonly Box[]): boolean {
  if (rows.length === 0) return false;
  // A row of no size is not drawn (its list hidden: FX10's left column keeps the settings, hidden, under the bar's
  // panel), so it is not seen, though its empty box lies inside every clip.
  if (rows.some((r) => r.bottom - r.top <= 0 && r.right - r.left <= 0)) return false;
  return rows.every((r) => clips.every((c) => r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5 && r.left >= c.left - 0.5 && r.right <= c.right + 0.5));
}

/** clipsOf is every ancestor of el that clips what overflows it, nearest first. */
function clipsOf(el: Element): Element[] {
  const out: Element[] = [];
  for (let a = el.parentElement; a; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.clipPath !== 'none') out.push(a);
  }
  return out;
}

const box = (r: DOMRect): Box => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });

/**
 * useSendsSeen keeps whether the list at ref is wholly in view, every row inside every box that clips it and the
 * window, for as long as it is on screen. key changes with what it lists, so a list that grows is read again.
 */
export function useSendsSeen(ref: RefObject<HTMLElement | null>, key: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const me = {};
    const clips = clipsOf(el);
    const read = (around: readonly Element[]) => {
      const rows = [...el.querySelectorAll('[data-sends-item], [data-sends-head]')].map((r) => box(r.getBoundingClientRect()));
      const view: Box = { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
      if (wholly(rows, [...around.map((c) => box(c.getBoundingClientRect())), view])) whole.add(me);
      else whole.delete(me);
      el.toggleAttribute('data-sends-whole', whole.has(me));
      return whole.has(me);
    };
    const observed = () => void read(clips);
    // At a press, the boxes that clip it now as well: a style that changed since (no resize) is read too.
    lists.set(me, () => read(clipsOf(el)));
    observed();
    const ro = new ResizeObserver(observed);
    ro.observe(el);
    for (const c of clips) ro.observe(c);
    // A scroll of what clips it moves its rows in or out of view without a change of size.
    for (const c of clips) c.addEventListener('scroll', observed, { passive: true });
    window.addEventListener('resize', observed);
    return () => {
      ro.disconnect();
      for (const c of clips) c.removeEventListener('scroll', observed);
      window.removeEventListener('resize', observed);
      whole.delete(me);
      lists.delete(me);
    };
  }, [ref, key]);
}

/** A scroll box as read: how far it is scrolled, how tall its window, how tall what it holds. */
export interface Scrolled {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

/**
 * seenToEnd is Put on's question's rule (FX2 review 2, B2): the list is acknowledged once all of it was in view at
 * once, or, for a list longer than the room, once it has been brought to its end (by scrolling, or End). That is a
 * deliberate act on the whole list, not proof that every row was drawn: End can pass over the middle (review 3, N1).
 * Sticky: acknowledged stays so while the list is the same (the question is keyed by it).
 */
export function seenToEnd(was: boolean, box: Scrolled): boolean {
  return was || box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
}
