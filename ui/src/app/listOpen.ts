// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a list of places opens (phone/PlacePicker.tsx). Pure, so node --test runs it.

/** A row's box, in the page's own coordinates (as if it were not scrolled). */
export interface RowBox {
  top: number;
  bottom: number;
}

/**
 * openScroll is how far a list of places is scrolled as it opens (FX1c, PT10, PT12): with the chosen row in view at
 * the list's top, not at all, and its picture is whole. Otherwise a whole row starts exactly at the pinned head's
 * lower edge, so no line of text is sliced by it and the picture above the rows is gone: the topmost of the places
 * that contain the chosen one (`above`, its index; the chosen row's own when none) while the chosen row still ends
 * in view under it, or the next one down that lets it. `head` is the pinned head's height; `view`, where the screen
 * stops showing (the tab bar's top, or the window's bottom); `most`, how far the page scrolls with no room added
 * under the list.
 */
export function openScroll(m: { head: number; view: number; rows: readonly RowBox[]; chosen: number; above: number; most?: number }): number {
  const c = m.rows[m.chosen];
  if (!c || c.bottom <= m.view) return 0;
  const room = m.view - m.head;
  let y = c.top - m.head;
  for (let k = Math.max(0, Math.min(m.above, m.chosen)); k <= m.chosen; k++) {
    const r = m.rows[k] as RowBox;
    if (c.bottom - r.top <= room) {
      y = r.top - m.head;
      break;
    }
  }
  // Near the list's end, a row at the edge would leave the screen under the list empty: the first row from which the
  // page can scroll instead (`most`, as far as it scrolls with no room added), so the screen stays full of rows to
  // within one, the chosen one among them.
  if (m.most !== undefined && y > m.most) {
    const k = m.rows.findIndex((r) => r.top - m.head >= m.most!);
    if (k >= 0) y = Math.min(y, (m.rows[k] as RowBox).top - m.head);
  }
  return y;
}

/** The most a scroll of the page's own (not the person's) moves it while the list settles. */
const PAGE_SHIFT = 8;

/** How long the screen may go on settling (the picture's chunk arriving, the head's fonts) with the place held. */
export const OPEN_SETTLE_MS = 1000;

/**
 * holdOpen scrolls the page to `at()` and keeps it there while the screen settles (FX1c, PT10): each resize of
 * `watch` scrolls it again, until OPEN_SETTLE_MS pass with none. The person always comes first, as keepInView has it
 * (FX1b, R2-S1): a touch, a key, or a scroll it did not make itself (a wheel, a drag on the scrollbar) ends it at once. `mark` carries
 * data-opening while it holds, so a reader can wait for the list to come to rest, and data-opened, why it ended.
 * Returns its end.
 */
export function holdOpen(at: () => number, watch: readonly Element[], mark: HTMLElement, win: Window = window): () => void {
  let ended = false;
  let expected = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => go());
  const later = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => end('settled'), OPEN_SETTLE_MS);
  };
  const touched = () => end('touch');
  const keyed = () => end('key');
  function go() {
    if (ended) return;
    expected = Math.round(at());
    win.scrollTo({ top: expected, behavior: 'instant' });
    expected = Math.round(win.scrollY);
    later();
  }
  const scrolled = () => {
    if (Math.abs(win.scrollY - expected) <= 1) return;
    // The page's own doing, not the person's, is placed again: the page shrank under a scroll at its end and the
    // browser drew the scroll back to the new end, or the pinned head settled a few px shorter and the browser
    // shifted the scroll with it (FX1c: 4 px, seen with anchoring off). A person's scroll on a phone starts with a
    // touch, which has ended the hold already; a wheel's or a scrollbar's step is tens of px.
    const most = (win.document.scrollingElement?.scrollHeight ?? 0) - win.innerHeight;
    if ((win.scrollY < expected && Math.abs(win.scrollY - most) <= 1) || Math.abs(win.scrollY - expected) <= PAGE_SHIFT) go();
    else end('scrolled');
  };
  function end(why: 'settled' | 'scrolled' | 'touch' | 'key' | 'closed' = 'closed') {
    if (ended) return;
    ended = true;
    // Why it ended, for a reader that finds the list not where it opened.
    mark.dataset.opened = why;
    observer?.disconnect();
    if (timer !== null) clearTimeout(timer);
    win.removeEventListener('touchstart', touched);
    win.removeEventListener('keydown', keyed);
    win.removeEventListener('scroll', scrolled);
    delete root.dataset.holding;
    delete mark.dataset.opening;
  }
  // The browser's own scroll anchoring would move the page as the picture arrives above the rows: while held, the
  // hold places it instead, and any other scroll is the person's.
  const root = win.document.documentElement;
  root.dataset.holding = '';
  mark.dataset.opening = '';
  win.addEventListener('touchstart', touched, { passive: true });
  win.addEventListener('keydown', keyed);
  win.addEventListener('scroll', scrolled, { passive: true });
  for (const w of watch) observer?.observe(w);
  go();
  return () => end('closed');
}
