// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Keeping a pressed control in view while what it did lengthens the screen
// above it (FX1b, P40: a place's quick light, whose look arrives as a new
// row above the button). The person always comes first (FX1b review 2,
// R2-S1): from the press on, a touch, a key, or any scroll the keeping did
// not make itself (a finger, a wheel, a drag on the scrollbar) ends it, and
// it never moves the page again.

/** How long the screen may go on settling after the row arrives (its picture lays itself out a moment later). */
export const SETTLE_MS = 1000;
/** How long, after the command is done, the row may take to arrive; with none by then, nothing is kept. */
export const ARRIVE_MS = 2000;

export interface Keeping {
  /** The row has arrived: keep the control in view while the screen settles (SETTLE_MS). */
  arrive(): void;
  /** The command is done: the row should follow (ARRIVE_MS); if it does not, the keeping ends. */
  done(): void;
  /** Ends it: refused, nothing put on, the screen gone, or the person took over. */
  end(): void;
}

/**
 * keepPressed starts keeping el in view, at its press. It marks el with data-keeping while it is alive (pending, then
 * keeping), so a reader can wait for the keeping to end before it measures (the end-to-end tests' P40 read).
 */
export function keepPressed(el: HTMLElement, win: Window = window): Keeping {
  let ended = false;
  let observer: ResizeObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // The page's scroll as this keeping left it: a scroll to anywhere else is the person's.
  let expected = win.scrollY;
  el.dataset.keeping = 'pending';
  const giveWay = () => end();
  const scrolled = () => {
    if (Math.abs(win.scrollY - expected) > 1) end();
  };
  const keep = () => {
    if (ended) return;
    el.scrollIntoView({ block: 'nearest' });
    expected = win.scrollY;
  };
  const later = (ms: number) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(end, ms);
  };
  function end() {
    if (ended) return;
    ended = true;
    observer?.disconnect();
    if (timer !== null) clearTimeout(timer);
    win.removeEventListener('touchstart', giveWay);
    win.removeEventListener('keydown', giveWay);
    win.removeEventListener('scroll', scrolled);
    delete el.dataset.keeping;
  }
  win.addEventListener('touchstart', giveWay, { passive: true });
  win.addEventListener('keydown', giveWay);
  win.addEventListener('scroll', scrolled, { passive: true });
  return {
    arrive() {
      if (ended || observer) return;
      el.dataset.keeping = 'keeping';
      keep();
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(keep);
        observer.observe(win.document.body);
      }
      later(SETTLE_MS);
    },
    done() {
      if (!ended && !observer) later(ARRIVE_MS);
    },
    end,
  };
}
