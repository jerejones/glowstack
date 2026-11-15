// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a phone screen that fits its picture to the first screen (Tonight's useFitStage) needs beyond the arithmetic
// (app/tonight.ts: fitStage, barTopAtFirst), kept apart from any one screen so a shared fit can take it whole (T-frame):
//
//   watchFirstScreen  calls back when what the fit's bar coordinate depends on changes: the first screen's height (a
//                     window made shorter or taller, a phone turned) and the tab bar's size (its text size, the safe
//                     area). The fit reads its cards and parts itself; this adds what a content observer never sees.
//   holdEnd           keeps the page from getting shorter than what is on screen, so a change the person did not make
//                     (another hand taking off a look at the page's end) never makes the browser pull the page down
//                     under the hand: room is held at the screen's foot and given back as the person scrolls up.
//   askFit, fitDrawn  mark the screen with the fit asked for and the fit drawn, for a test to wait on the fit itself.
//
// The coordinate model: the window scrolls (scrollY), the tab bar is sticky at its foot, and the first screen is the
// small viewport (CSS 100svh: a phone's browser bars shown, no keyboard). A keyboard that changes only the visual
// viewport, and bars that come and go as the page scrolls, change neither 100svh nor the layout's boxes, so they change
// no fit: the picture does not move as the bars do. Desktop Chrome (the tests' browser, also emulating a phone) has no
// such bars: there 100svh is the window's height, and only a change of the window's height is read.

/** heldRoom is the min-height a screen keeps so the page never ends above what is on screen (holdEnd, T-frame). */
export function heldRoom(m: { scrollY: number; innerHeight: number; screenTop: number; after: number; docHeight: number }): number {
  // Past the end (a rubber-band overscroll) the page's end is what counts, never more.
  const y = Math.max(0, Math.min(m.scrollY, m.docHeight - m.innerHeight));
  return Math.max(0, Math.round(y + m.innerHeight - m.screenTop - m.after));
}

/** probe is an empty box 100svh tall, out of sight, whose height is the first screen's. */
function probe(): HTMLDivElement {
  const p = document.createElement('div');
  p.setAttribute('aria-hidden', 'true');
  p.dataset.firstScreen = '';
  for (const [k, v] of [['position', 'fixed'], ['top', '0'], ['left', '0'], ['width', '0'], ['height', '100svh'], ['visibility', 'hidden'], ['pointer-events', 'none']] as const) p.style.setProperty(k, v);
  return p;
}

/**
 * watchFirstScreen calls changed when the first screen's height or the tab bar's size changes (each once at the start,
 * as a ResizeObserver does), and gives the first screen's height to read. Its cleanup removes what it added.
 */
export function watchFirstScreen(changed: () => void): { height: () => number; stop: () => void } {
  if (typeof ResizeObserver === 'undefined') return { height: () => window.innerHeight, stop: () => undefined };
  const p = probe();
  document.body.append(p);
  const o = new ResizeObserver(changed);
  o.observe(p);
  const bar = document.querySelector('nav[data-tabs]');
  if (bar) o.observe(bar);
  return {
    height: () => p.getBoundingClientRect().height || window.innerHeight,
    stop: () => {
      o.disconnect();
      p.remove();
    },
  };
}

/**
 * holdEnd keeps el (a screen in the window's flow) at least as tall as the page needs to end where the window now
 * ends, set again on every scroll and resize: written on the screen's own style, no render. While nothing shrinks it is
 * under the screen's own height and changes nothing; when something does, the page keeps its length, the scroll stays,
 * and what is on screen stays put, with the room left at the screen's foot. Scrolling up gives the room back as it goes
 * out of sight; at the top it asks only that the page fill the window, as the phone's column does already. Marked data-hold-for with the scroll it was set for (for a test to wait on).
 */
export function holdEnd(el: HTMLElement): () => void {
  // Read with the room in place: what is above and below the screen does not depend on it, and taking it off to read
  // would lay the page out shorter, which pulls the scroll back at that very read.
  const set = () => {
    const r = el.getBoundingClientRect();
    const doc = document.documentElement.scrollHeight;
    const room = heldRoom({ scrollY: window.scrollY, innerHeight: window.innerHeight, screenTop: r.top + window.scrollY, after: doc - (r.bottom + window.scrollY), docHeight: doc });
    el.style.minHeight = room > 0 ? `${room}px` : '';
    el.dataset.holdFor = String(Math.round(window.scrollY));
  };
  set();
  window.addEventListener('scroll', set, { passive: true });
  window.addEventListener('resize', set);
  return () => {
    window.removeEventListener('scroll', set);
    window.removeEventListener('resize', set);
    el.style.minHeight = '';
    delete el.dataset.holdFor;
  };
}

/** askFit numbers the fit asked for on el now (data-fit-asked) and gives its number, for fitDrawn once it is drawn. */
export function askFit(el: HTMLElement): number {
  const rev = Number(el.dataset.fitAsked ?? 0) + 1;
  el.dataset.fitAsked = String(rev);
  return rev;
}

/** fitDrawn says which fit el's picture now has (data-fit) and the first screen it was made for (data-fit-screen). */
export function fitDrawn(el: HTMLElement, rev: number, screen: number): void {
  el.dataset.fit = String(rev);
  el.dataset.fitScreen = String(Math.round(screen));
}
