// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { askFit, fitDrawn, holdEnd, watchFirstScreen } from '../app/firstScreen.ts';
import { barTopAtFirst, fitStage } from '../app/tonight.ts';
import { isPressed, onPressChange } from '../app/pressHold.ts';
import { useCommitted } from '../kit/committed.ts';

/** The room left between a control made whole and the pinned band's top edge (fitStage's gap). */
const GAP = 8;
/** The picture's most (fitStage's). */
const MOST = 260;

/**
 * useFitStage measures a phone screen as the cascade lays it out (a ResizeObserver on the screen and each of its
 * parts: its content, the text size, the window) and gives its picture fitStage's height, so what must be on the
 * first screen ends whole above the tab bar: on Tonight the newest card (FX1b, P8, P38), on a place its quick lights,
 * or "Choose a look" when nothing is on it (FX1c, PT3). `end` is a selector for that, the first match within the
 * screen; with none, the picture keeps its own height. `least` is the picture's floor (fitStage's, 120 px, unless
 * given); `pinned`, a selector for what is pinned above the tab bar, whose height the bar gives up too. A sheet that
 * slides up is measured again once it has arrived, and the page's end it holds worked out again there.
 *
 * T-frame's units (app/firstScreen.ts), taken whole: the bar's place on the first screen however far the page is
 * scrolled (barTopAtFirst, at the first screen's height), watched as that height and the bar change
 * (watchFirstScreen); the page's end held where the window ends while scrolled (holdEnd, the screen's
 * min-height: var(--held-room)); and the witness, one meaning for data-fit: each measure asks a fit (data-fit-asked),
 * and data-fit is the one the picture has, set in the layout effect after the commit that gives it.
 */
export function useFitStage(
  end: string,
  least?: number,
  pinned?: string,
  /**
   * drop: where the picture at its floor still leaves what the screen promises (data-fit-keep) short of whole above
   * everything pinned, the picture and its key line are not drawn at all (a place, FX1c, review 2, R2-M1, the
   * orchestrator's rule): one decision from the content's own height, measured from an anchor where the picture
   * starts (data-fit-anchor), so it cannot swing. cover: what else is pinned while it shows, found in the page (the
   * screen's dock for failures), whose height the bar gives up too. set: what is on the screen, by id (Tonight's
   * cards as drawn). Given, the fit runs when it changes, the window's size or the text size changes, a sheet comes
   * to rest, or a press that held a fit lifts; a change of a part's height alone (a card's words wrapping to another
   * line when the server says more) does not run it, so the picture, and what is above the part that grew, stay
   * where they are and what is under it moves down (T-house). Not given, every change of a part runs it.
   */
  opts?: { drop?: boolean; cover?: string; set?: string },
): { ref: (e: HTMLDivElement | null) => void; height: number | undefined; drop: boolean } {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<{ height: number | undefined; rev: number; screen: number; drop: boolean }>({ height: undefined, rev: 0, screen: 0, drop: false });
  const dropping = opts?.drop ?? false;
  const cover = opts?.cover;
  const set = opts?.set;
  // The set as committed, for the effect's measures; and the effect's measure, for a change of the set.
  const setNow = useCommitted(set);
  const measureNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    // The screen's own transform transition, running or held (where there is one: not under reduced motion). Its own
    // only: getAnimations without subtree leaves out a control's transition inside it.
    const sliding = () => typeof el.getAnimations === 'function' && typeof CSSTransition !== 'undefined' && el.getAnimations().some((a) => a instanceof CSSTransition && a.transitionProperty === 'transform' && a.playState !== 'finished');
    const first = watchFirstScreen(() => measure(true));
    let unhold = holdEnd(el);
    // How many times the fit has changed the picture's height (data-fits), so a read can say none did during a press.
    // While a pointer is down the fit does not run (FX1c, review 2, R2-M2): what would change a height waits for the
    // lift too (app/pressHold.ts), and at the lift both happen together, the fit measured once the press is
    // delivered. A measure asked meanwhile is kept for then.
    let waiting = false;
    let applied: number | undefined = undefined;
    let fits = 0;
    // What the cut step gave or took at the last measure with the page at its top.
    let shift = 0;
    const apply = (next: number | undefined, rev: number, screen: number, drop = false) => {
      if (next !== applied) el.dataset.fits = String(++fits);
      applied = next;
      el.dataset.fitDrop = String(drop);
      setFit({ height: next, rev, screen, drop });
    };
    // The key line's height under the picture, as last drawn (the drop decision counts it while the picture is gone),
    // and the width and text size it was drawn at: the key wraps by both.
    let keyLine = 44;
    let keyFor: string | null = null;
    const keyNow = () => `${window.innerWidth}|${getComputedStyle(document.documentElement).fontSize}`;
    // The edge what must be whole ends above: the tab bar on the first screen, however far the page is scrolled as it
    // is measured (T-frame), less what is pinned over it (a place's dock, Tonight's favorites; FX1c, PT8) and what
    // else is pinned while it shows (cover: the screen's dock for failures).
    const edgeAt = (y: number, screen: number) => {
      const bar = document.querySelector('nav[data-tabs]')?.getBoundingClientRect();
      const pin = pinned ? el.querySelector(pinned) : null;
      // What covers the screen above the bar: from the highest top of what is pinned to the bar's top, as drawn (both
      // stand at the window's foot), so a gap between them counts too (FX11: Tonight's failure dock stands 8 px above
      // the favorites, and a part in that gap was read as clear of both); never less than their heights.
      const pr = pin?.getBoundingClientRect();
      const cr = cover ? document.querySelector(cover)?.getBoundingClientRect() : undefined;
      const tops = [pr, cr].filter((r): r is DOMRect => !!r && r.height > 0).map((r) => r.top);
      const heights = (pr?.height ?? 0) + (cr?.height ?? 0);
      const over = bar && tops.length ? Math.max(heights, bar.top - Math.min(...tops)) : heights;
      return barTopAtFirst(bar ? { top: bar.top, height: bar.height } : null, y, screen) - over;
    };
    // What the fit last ran for (with a set given): the set, the window's size and the text size (T-house). A part
    // added or taken away (a card, the Undo row: the parts' list, watch) runs it whatever these are.
    let ran: string | null = null;
    const runsFor = () => `${setNow()}|${window.innerWidth}x${window.innerHeight}|${getComputedStyle(document.documentElement).fontSize}`;
    const measure = (force = false) => {
      if (setNow() !== undefined && !force && ran === runsFor()) {
        // The same set, window and text size: a part's height alone changed. The fit holds as it is for the page as it
        // stands now (data-fit-at, for a reader), and nothing moves above the part that grew.
        const stage = el.querySelector('section[data-house]');
        const last = el.querySelector(end);
        if (stage && last && el.dataset.fitAt) el.dataset.fitAt = `${Math.round(stage.getBoundingClientRect().top + window.scrollY)}|${Math.round(last.getBoundingClientRect().bottom + window.scrollY)}`;
        return;
      }
      if (isPressed()) {
        waiting = true;
        return;
      }
      // While the screen's own slide runs (a sheet arriving), its parts are drawn off where they lie, and a fit made
      // there reads every top off by what is left of the slide: under a pixel at the slide's tail, which a rounded
      // reading takes for rest (FX1d). None is made, so none is drawn or taken as done; the slide's end (rested) makes it.
      if (sliding()) return;
      waiting = false;
      ran = runsFor();
      const stage = el.querySelector('section[data-house]');
      const last = el.querySelector(end);
      const rev = askFit(el);
      const screen = first.height();
      const y = window.scrollY;
      // What is cut is the first screen's question, with the page at its top: scrolled, the last answer stands, so a
      // change below the end (another hand's) moves nothing under the thumb (T-frame).
      const atTop = y < 1;
      // A push given at the last measure is taken off first, before any answer, the picture dropped or not drawn
      // included: the layout is read as it stands without one, and none is left from a fit made at another size
      // (WP21: one given at 390 px with 130% text stayed at 320 px, where the picture is dropped, and "Choose a look"
      // ran under the dock).
      if (atTop) for (const x of el.querySelectorAll<HTMLElement>('[data-fit-push]')) x.style.removeProperty('--fit-push');
      // Whether the picture is drawn at all (drop): from the anchor where it starts, what the screen promises measured
      // under the picture's section (so the same whether the picture is drawn or not), the floor, and the key line.
      if (dropping) {
        const anchor = el.querySelector('[data-fit-anchor]');
        const keeps = [...el.querySelectorAll<HTMLElement>('[data-fit-keep]')].map((x) => (getComputedStyle(x).display === 'contents' ? (x.firstElementChild ?? x) : x));
        if (anchor && keeps.length > 0) {
          const from = anchor.getBoundingClientRect().bottom + y;
          const sec = stage?.getBoundingClientRect();
          const shown = stage?.firstElementChild?.getBoundingClientRect().height ?? 0;
          if (sec) {
            keyLine = Math.max(0, sec.height - shown);
            keyFor = keyNow();
          } else if (keyFor !== null && keyFor !== keyNow()) {
            // Not drawn, at another width or text size than its key line was: the picture is drawn again, so the
            // decision is made from the key line as it is drawn here, as on a page loaded here, never from one drawn at
            // another size (FX8's landing run: resized from 390 to 320 px, and from 130% to 100% text, the picture
            // stayed dropped where a page loaded there drew it). Its drawing is a change of the screen's parts, which
            // measures again (watch).
            delete el.dataset.fitAt;
            el.dataset.fitCut = 'none';
            apply(undefined, rev, screen, false);
            return;
          }
          const secEnd = sec ? sec.bottom + y : from;
          const under = Math.max(...keeps.map((k) => k.getBoundingClientRect().bottom + y)) - secEnd;
          const edge = edgeAt(y, screen) - GAP;
          const drop = from + (least ?? 120) + keyLine + under > edge + 0.5;
          if (drop) {
            delete el.dataset.fitAt;
            // The picture not drawn, a part the band's top edge crosses is put wholly under it where it may be (data-fit-push),
            // as uncut does with the picture drawn (WP21: at 320x568 with 130% text "Choose a look" ran under the dock, its
            // words in the dock's fade).
            el.dataset.fitCut = atTop ? pushUnder(edgeAt(y, screen)) : 'none';
            apply(undefined, rev, screen, true);
            return;
          }
        }
      }
      if (!stage || !last) {
        delete el.dataset.fitAt;
        apply(undefined, rev, screen);
        return;
      }
      const s = stage.getBoundingClientRect();
      const inner = stage.firstElementChild?.getBoundingClientRect();
      const now = inner?.height ?? s.height;
      const c = last.getBoundingClientRect();
      const pin = pinned ? el.querySelector(pinned) : null;
      const barTop = edgeAt(y, screen);
      // The band's edge this fit was made against, in the page (data-fit-edge): a reader takes a fit as made for what is
      // pinned now only while it is the same (a dock that has just come is not yet measured).
      el.dataset.fitEdge = String(Math.round(barTop));
      // Where the layout stood at this measure (data-fit-at): the picture's top and the end's bottom, in the page. A reader takes the fit as done only while the page still stands there, so a change laid out but not
      // yet measured (the key's marks arriving, say) is never read as fitted.
      el.dataset.fitAt = `${Math.round(s.top + y)}|${Math.round(c.bottom + y)}`;
      const fitted = fitStage({ stageTop: s.top + y, below: c.bottom - s.top - now, barTop }, least);
      // What the picture gives or takes so nothing is cut (uncut) reads only parts whose boxes a claim does not change:
      // the looks' rows hold their lines, and a line whose words come with a claim holds its room (data-fit-unit).
      if (atTop) shift = uncut(fitted, s.top + y, now, s.bottom, barTop, pin) - fitted;
      apply(Math.max(least ?? 120, Math.min(MOST, fitted + shift)), rev, screen);
    };

    // With the picture not drawn (drop), nothing above can give or take room: the first part the band's top edge (barTop,
    // in the page, read with the page at its top) crosses is put wholly under the band where it may be (data-fit-push),
    // by the room above it, as uncut does; any other is left as it is, what the screen promises being whole by the drop's
    // own rule. A unit counts by the room it holds, as in uncut.
    const pushUnder = (barTop: number): string => {
      const pin = pinned ? el.querySelector(pinned) : null;
      const parts = [...new Set([...el.querySelectorAll<HTMLElement>('button, a, input[type=range], [role="slider"], [data-fit-unit]')].filter((x) => !pin?.contains(x) && !x.closest('section[data-house]')).map((x) => x.closest<HTMLElement>('[data-fit-unit]') ?? x))]
        .map((x) => {
          const r = x.getBoundingClientRect();
          const bottom = x.hasAttribute('data-fit-unit') ? r.top + (parseFloat(getComputedStyle(x).minHeight) || r.height) : r.bottom;
          return { top: r.top, bottom, height: x.hasAttribute('data-fit-unit') ? 1 : r.height, push: x.closest<HTMLElement>('[data-fit-push]') };
        })
        .filter((r) => r.height > 0)
        .sort((a, b) => a.top - b.top);
      for (const r of parts) {
        if (r.top >= barTop) break;
        if (r.bottom <= barTop) continue;
        if (!r.push) return `cut:${Math.round(r.top)}-${Math.round(r.bottom)}/${Math.round(barTop)} dropped`;
        const room = Math.ceil(barTop - r.top);
        r.push.style.setProperty('--fit-push', `${room}px`);
        return `push:+${room}`;
      }
      return 'none';
    };

    // No control under the picture is cut at its middle by what is pinned (FX1c, M4): one the pinned band's top edge would
    // cross, with the picture as fitted, is made whole by the picture giving up that much more, where the floor allows,
    // or else put wholly under the band by the picture taking that much more, where what the screen promises
    // (data-fit-keep) stays whole.
    // From places measured apart from the picture's own height (each part's distance under the stage, less the
    // picture), so the answer is the same however tall the picture is as it is measured, and a refit never swings.
    const uncut = (h: number, stageTop: number, now: number, stageBottom: number, barTop: number, pin: Element | null) => {
      const y = window.scrollY;
      // Each control, or the part it is in that the screen marks as one (data-fit-unit: whole or wholly under, together).
      // A unit counts by its held box whether or not its control has come (a line's link arrives with its claim inside
      // it), so a claim never changes what the picture gives.
      const after = [...new Set([...el.querySelectorAll<HTMLElement>('button, a, input[type=range], [role="slider"], [data-fit-unit]')].filter((x) => !pin?.contains(x) && !x.closest('section[data-house]')).map((x) => x.closest<HTMLElement>('[data-fit-unit]') ?? x))]
        // A unit by the room it holds (its min-height), never by the words it has now: what a claim brings into it
        // changes nothing here, and its words past that room run on under the band's fade.
        .map((x) => {
          const r = x.getBoundingClientRect();
          const box = x.hasAttribute('data-fit-unit') ? { top: r.top, bottom: r.top + (parseFloat(getComputedStyle(x).minHeight) || r.height), height: 1 } : r;
          // A part that may be pushed wholly under the band by space above it (data-fit-push: "Choose a look" with looks
          // on, the place's line), or the part that holds it.
          return { ...{ top: box.top, bottom: box.bottom, height: box.height }, push: x.closest<HTMLElement>('[data-fit-push]') };
        })
        .filter((r) => r.height > 0 && r.top >= stageBottom - 0.5)
        .map((r) => ({ top: r.top + y - stageTop - now, bottom: r.bottom + y - stageTop - now, push: r.push }))
        .sort((a, b) => a.top - b.top);
      // What the screen promises whole (data-fit-keep), however the picture gives way.
      // One marked "wide" is kept where the screen is 360 px wide or more (Tonight's newest strip: at 320 px it may go
      // under the favorites, whole).
      const keep = [...el.querySelectorAll<HTMLElement>('[data-fit-keep]')].filter((x) => x.dataset.fitKeep !== 'wide' || window.innerWidth >= 360).map((x) => (getComputedStyle(x).display === 'contents' ? (x.firstElementChild ?? x) : x)).map((x) => x.getBoundingClientRect().bottom + y - stageTop - now);
      let at = h;
      // What it did, for a reader (data-fit-cut): each control it met crossing the band's edge, and its answer.
      const said: string[] = [];
      for (const r of after) {
        const top = stageTop + at + r.top;
        const bottom = stageTop + at + r.bottom;
        if (top >= barTop) break;
        if (bottom <= barTop) continue;
        // Under the band by the room above it, where the part allows: only the scrolling space grows, nothing above it
        // moves, and the picture keeps its height.
        if (r.push) {
          const room = Math.ceil(barTop - top);
          r.push.style.setProperty('--fit-push', `${room}px`);
          said.push(`push:+${room}`);
          break;
        }
        // Whole above the band, by the picture giving up the rest, where its floor allows; else wholly under the band,
        // by the picture taking the rest, where its cap allows and what is promised stays whole above the band.
        const less = Math.ceil(bottom - barTop + GAP);
        if (at - less >= (least ?? 120)) {
          at -= less;
          said.push(`whole:-${less}`);
          continue;
        }
        const more = Math.ceil(barTop - top);
        if (keep.length > 0 && at + more <= MOST && keep.every((k) => stageTop + at + more + k <= barTop)) {
          at += more;
          said.push(`under:+${more}`);
        } else said.push(`cut:${Math.round(top)}-${Math.round(bottom)}/${Math.round(barTop)} keep ${keep.length}`);
        break;
      }
      el.dataset.fitCut = said.join(' ') || 'none';
      return at;
    };
    // The screen fills the window, so its own box rarely resizes: what changes is its parts (the Undo row arriving,
    // a card added, the text size). Each part is watched, and the list of parts as it changes.
    // A part with no box of its own (display: contents, as a place's actions are) is never resized: its parts are watched.
    const o = new ResizeObserver(() => measure());
    // The bars above the screen, outside it (the practice bar, the reconnecting bar): one that changes its height
    // moves the picture's top, and everything under it, without any part of the screen resizing. That is no part
    // growing (T-house), so it runs the fit whatever the set (FX11: the practice bar settles a pixel shorter after the
    // first fit; with no Undo row arriving later to measure again, the next fit, for a card another hand took off
    // while the page was scrolled, moved the strip under the thumb).
    // Each bar's height as the fit last read it: a note that differs from it (the first note included, since a bar
    // can change between being watched and its first note) is a change.
    const aboveAt = new Map<Element, number>();
    const above = new ResizeObserver((notes) => {
      let changed = false;
      for (const n of notes) {
        const h = n.borderBoxSize?.[0]?.blockSize ?? n.target.getBoundingClientRect().height;
        if (Math.abs(h - (aboveAt.get(n.target) ?? h)) > 0.01) changed = true;
        aboveAt.set(n.target, h);
      }
      if (changed) measure(true);
    });
    const parts = new MutationObserver(() => watch());
    const watch = () => {
      o.disconnect();
      parts.disconnect();
      const walk = (e: Element) => {
        parts.observe(e, { childList: true });
        for (const c of e.children) {
          if (getComputedStyle(c).display === 'contents') walk(c);
          else {
            o.observe(c);
            // A part that fills the screen (a place's body, stretched to the sheet's foot) never resizes: its parts do.
            if (c.hasAttribute('data-fit-parts')) walk(c);
            // A unit holds its room: what arrives inside it (a link) is heard as it comes.
            if (c.hasAttribute('data-fit-unit')) parts.observe(c, { childList: true, subtree: true });
          }
        }
      };
      o.observe(el);
      walk(el);
      above.disconnect();
      aboveAt.clear();
      for (const b of document.querySelectorAll('[data-practice], [role="status"][data-shell]')) {
        if (el.contains(b)) continue;
        aboveAt.set(b, b.getBoundingClientRect().height);
        above.observe(b, { box: 'border-box' });
      }
      // What else is pinned while it shows (cover) lives outside the screen, as the bars above do: watched with them,
      // so its coming and going runs the fit whatever the set (FX11: on Tonight a failure's dock, the card the failure
      // grew pushing the one under it into the band's edge).
      const covering = cover ? document.querySelector(cover) : null;
      if (covering) {
        aboveAt.set(covering, covering.getBoundingClientRect().height);
        above.observe(covering, { box: 'border-box' });
      }
      measure(true);
    };
    // A sheet's slide moves it without resizing it: measured where it comes to rest.
    // The sheet's own slide only: a control's transition inside it (a press, a hover) moves nothing.
    // At rest the page's end it holds is worked out again: room set during the slide was read from a moving screen.
    const rested = (e: TransitionEvent) => {
      if (e.target !== el) return;
      unhold();
      unhold = holdEnd(el);
      measure(true);
    };
    el.addEventListener('transitionend', rested);
    // A slide cut short (taken over, or its screen's transition changed) ends as well: measured where it stopped.
    el.addEventListener('transitioncancel', rested);
    const lifted = onPressChange(() => {
      if (!isPressed() && waiting) measure(true);
    });
    measureNow.current = () => measure();
    el.dataset.fits = '0';
    watch();
    return () => {
      parts.disconnect();
      first.stop();
      unhold();
      o.disconnect();
      above.disconnect();
      el.removeEventListener('transitionend', rested);
      el.removeEventListener('transitioncancel', rested);
      lifted();
      measureNow.current = null;
    };
  }, [el, end, least, pinned, dropping, cover]);
  // The set changed (a card added or gone): the fit runs for the page as it now stands.
  useEffect(() => {
    measureNow.current?.();
  }, [set]);
  // The fit drawn: marked once the picture has its height (a layout effect runs after the commit that gives it).
  useLayoutEffect(() => {
    if (el && fit.rev > 0) fitDrawn(el, fit.rev, fit.screen);
  }, [el, fit]);
  return { ref: setEl, height: fit.height, drop: fit.drop };
}
