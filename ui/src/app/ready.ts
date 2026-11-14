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
  stats?: () => { renders: number; framesApplied: number; framesSame: number; pending: boolean } | null;
}

/** whyNotReady says what the screen still waits for, or null when it is ready. */
export function whyNotReady(doc: Document, house: HouseFacts | null): string | null {
  if (doc.fonts && doc.fonts.status !== 'loaded') return 'the fonts are loading';
  const root = doc.getElementById('root');
  if (!root || root.childElementCount === 0) return 'the app has not drawn';
  if (loading > 0) return `${loading} part${loading === 1 ? '' : 's'} still loading (a loading shape, or a lazy part with no shape)`;
  for (const g of doc.querySelectorAll('[data-gate]')) if (g.getAttribute('data-live') !== 'true') return 'a gate is not live';
  if (doc.querySelector('[data-house="loading"]')) return 'the house is loading';
  if (doc.querySelector('[data-house="drawn"]')) {
    const s = house?.stats?.();
    // A Workshop view draws no frame (W2a): it is on screen once it has drawn its answer.
    const views = [...doc.querySelectorAll('[data-house="drawn"]')].every((h) => h.getAttribute('data-show') === 'view');
    if (views) {
      if (!s || !s.renders || s.pending) return 'the view is not drawn yet';
    } else if (!s || !s.renders || !(s.framesApplied || s.framesSame) || s.pending) return 'the house has no frame of the server\'s on screen';
  }
  return null;
}
