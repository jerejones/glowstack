// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { useEffect, useState } from 'react';
import { fitStage } from '../app/tonight.ts';

/**
 * useFitStage measures a phone screen as the cascade lays it out (a ResizeObserver on the screen and each of its
 * parts: its content, the text size, the window) and gives its picture fitStage's height, so what must be on the
 * first screen ends whole above the tab bar: on Tonight the newest card (FX1b, P8, P38), on a place its quick lights,
 * or "Choose a look" when nothing is on it (FX1c, PT3). `end` is a selector for that, the first match within the
 * screen; with none, the picture keeps its own height. `least` is the picture's floor (fitStage's, 120 px, unless
 * given); `pinned`, a selector for what is pinned above the tab bar, whose height the bar gives up too. A sheet that slides up is measured again once it has arrived.
 */
export function useFitStage(end: string, least?: number, pinned?: string): { ref: (e: HTMLDivElement | null) => void; height: number | undefined } {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Whether the fit is done (FX1c, review 1, M2): "settled" once a measure of the layout as it stands gives the height
    // already applied; "fitting" from a measure that changed it until the next. A reader waits for the state, not for
    // frames to pass. Only marked: the arithmetic is the measure's own.
    let applied: number | undefined = undefined;
    let confirm = 0;
    const apply = (next: number | undefined) => {
      const changed = next !== applied;
      el.dataset.fit = changed ? 'fitting' : 'settled';
      applied = next;
      setHeight(next);
      // A change is confirmed by a measure of the layout it makes (a height the stage already had resizes nothing).
      if (changed) {
        cancelAnimationFrame(confirm);
        confirm = requestAnimationFrame(() => measure());
      }
    };
    const measure = () => {
      const stage = el.querySelector('section[data-house]');
      const last = el.querySelector(end);
      const bar = document.querySelector('nav[data-tabs]');
      if (!stage || !last) {
        apply(undefined);
        return;
      }
      const y = window.scrollY;
      const s = stage.getBoundingClientRect();
      const inner = stage.firstElementChild?.getBoundingClientRect();
      const now = inner?.height ?? s.height;
      const c = last.getBoundingClientRect();
      // What is pinned above the tab bar (Tonight's favorites, FX1c, PT8) is the bar's top for what must be whole.
      const over = pinned ? (el.querySelector(pinned)?.getBoundingClientRect().height ?? 0) : 0;
      const barTop = (bar?.getBoundingClientRect().top ?? window.innerHeight) + y - over;
      apply(fitStage({ stageTop: s.top + y, below: c.bottom - s.top - now, barTop }, least));
    };
    // The screen fills the window, so its own box rarely resizes: what changes is its parts (the Undo row arriving,
    // a card added, the text size). Each part is watched, and the list of parts as it changes.
    // A part with no box of its own (display: contents, as a place's actions are) is never resized: its parts are watched.
    const o = new ResizeObserver(measure);
    const parts = new MutationObserver(() => watch());
    const watch = () => {
      o.disconnect();
      parts.disconnect();
      const walk = (e: Element) => {
        parts.observe(e, { childList: true });
        for (const c of e.children) {
          if (getComputedStyle(c).display === 'contents') walk(c);
          else o.observe(c);
        }
      };
      o.observe(el);
      walk(el);
      measure();
    };
    // A sheet's slide moves it without resizing it: measured where it comes to rest.
    el.addEventListener('transitionend', measure);
    watch();
    return () => {
      cancelAnimationFrame(confirm);
      parts.disconnect();
      o.disconnect();
      el.removeEventListener('transitionend', measure);
    };
  }, [el, end, least, pinned]);
  return { ref: setEl, height };
}
