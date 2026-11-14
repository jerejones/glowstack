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
// drawn with a frame of the server's, or known to be absent.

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
