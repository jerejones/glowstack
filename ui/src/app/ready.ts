// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether the screen is the route's own, not its loading shape (review 1,
// S5): the one signal the sweep and the shots wait for (e2e/sweep/
// inspect.mjs atRest; window.glowstack.ready, main.tsx). A screen is
// ready when its shell has arrived and drawn something, no loading shape
// is on screen (a lazy chunk, a topic not in yet: every Shape that is not
// a still picture counts itself, Shape.tsx), its gates are live (the first
// state in and a ping answered), and its house, where it has one, is
// drawn with a frame of the server's, or known to be absent; and no
// try-on's lock holds, or is still drawn (K2e: a held screen is not the
// route's own).

import { lockedFor } from './lock.ts';
import { WORDS } from './tryWords.ts';

let loading = 0;

/** shapeShown counts a loading shape on screen; the function it returns takes it off. */
export function shapeShown(): () => void {
  loading++;
  let done = false;
  return () => {
    if (!done) loading--;
    done = true;
  };
}

/** House is what the picture of the house says of itself (app/houseDiag.ts), as far as readiness needs. */
export interface HouseFacts {
  state?: 'loading' | 'drawn' | 'fallback';
  /** A Workshop view: it draws its answer, never a frame. */
  view?: boolean;
  stats?: () => { renders: number; framesApplied: number; framesSame: number; pending: boolean; lost?: boolean } | null;
}

/**
 * whyNotReady says what the screen still waits for, or null when it is
 * ready. houses are every picture of the house mounted (a desk's view has
 * two): each drawn one must be on screen, a house with a frame of the
 * server's, a view with its answer drawn; a lost context is not on screen
 * until it is restored and drawn again (review 1, S4).
 */
export function whyNotReady(doc: Document, houses: readonly HouseFacts[]): string | null {
  if (doc.fonts && doc.fonts.status !== 'loaded') return 'the fonts are loading';
  const root = doc.getElementById('root');
  if (!root || root.childElementCount === 0) return 'the app has not drawn';
  if (loading > 0) return `${loading} part${loading === 1 ? '' : 's'} still loading (a loading shape, or a lazy part with no shape)`;
  for (const g of doc.querySelectorAll('[data-gate]')) if (g.getAttribute('data-live') !== 'true') return 'a gate is not live';
  // The try-on's lock (app/lock.ts) holds: a start, a Put on or a discard unanswered, what waits for it drawn disabled
  // with the lock's reason. A held screen is not its route's own. And the render that draws it able comes after the lock
  // is let go, so a page still showing the lock's words is not at rest either: a read there met Put on and Raise in
  // their held words, and pixels taken a moment later met the enabled fill under them (K2e's landing run, the dark
  // sweep: "Raise 7 dimmers" 1.81 to 1, #968d82 on #ffb224). Its words are read for a start's or a discard's hold
  // (WORDS.waitForEnd, a seed's): "Wait for the house to answer." is also any busy control's, and /kit's demo of a
  // disabled row says it at rest.
  if (lockedFor() !== null) return "the try-on's lock holds (a start, a Put on or a discard unanswered)";
  if ((doc.body?.textContent ?? '').includes(WORDS.waitForEnd)) return "the try-on's lock is still drawn (its words on the page)";
  if (doc.querySelector('[data-house="loading"]')) return 'the house is loading';
  if (doc.querySelector('[data-house="drawn"]')) {
    const drawn = houses.filter((h) => h.state === 'drawn');
    if (drawn.length === 0) return 'the house has no frame of the server\'s on screen';
    for (const h of drawn) {
      const s = h.stats?.();
      if (!s || !s.renders || s.pending || s.lost) return h.view ? 'a view is not drawn yet' : 'the house has no frame of the server\'s on screen';
      if (!h.view && !(s.framesApplied || s.framesSame)) return 'the house has no frame of the server\'s on screen';
    }
  }
  return null;
}
