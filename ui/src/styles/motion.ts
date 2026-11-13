// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Reduced motion, as script reads it: the one place that asks. Whatever
// depends on it follows it as it changes, never only as it was when it
// started, so a screen opened under reduced motion and one that had it
// turned on while open are the same screen (the sweep measures one and
// not the other). tools/style.ts fails any other file that asks.

const QUERY = '(prefers-reduced-motion: reduce)';

/** reducedMotion says whether reduced motion is asked for now: for a decision made now (a press), never kept. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches;
}

/** onReducedMotion calls fn now, and again each time the setting changes, with whether it is on; it returns the way to stop. */
export function onReducedMotion(fn: (reduced: boolean) => void): () => void {
  if (typeof matchMedia !== 'function') {
    fn(false);
    return () => {};
  }
  const q = matchMedia(QUERY);
  const on = () => fn(q.matches);
  q.addEventListener('change', on);
  on();
  return () => q.removeEventListener('change', on);
}

/**
 * collapseMs is how long a card takes to collapse here: --dur-collapse as
 * computed now, so 0 under reduced motion, and nothing waits for a
 * transitionend that never comes (Card.tsx).
 */
export function collapseMs(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--dur-collapse').trim();
  return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000 || 0;
}
