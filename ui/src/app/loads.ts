// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the picture of the house shows, decided in one place.
//
// Loading the picture waits on many things (the site document, the light
// table, the scene and its drawing, the model built from it), and a reload
// or a restart of the server can land during any of them. So no step of a
// load changes what is on screen. A load is started under a token (the
// generation and server boot it was asked for, and a number, newest
// highest); each of its outcomes, success or failure, is handed to
// `decide` with that token, and only `decide` changes what is shown: the
// picture, the list of places with why, and which frames are drawn. It
// ignores every outcome whose token is not the newest, so a late answer
// from an older load, whatever it carries, changes nothing.
//
// Loading builds the site off screen (the renderer's prepare: the model
// parsed and built, held by nothing the picture draws). Putting it on
// screen is commit, synchronous, and only the deciding function does it:
// the newest load's prepared site is committed and shown in the same step,
// and an older load's is released, never shown. While a newer load is on
// its way, the picture already on screen stays, but no frames are drawn
// into it until the newest load is in (they may be another generation's,
// or another server's). Whether a frame is taken is decided when it
// arrives; one taken before a newer load began may still be drawn once,
// on the picture it was taken for. Nothing from an older load survives
// the newer load's commit. Pure, so node --test runs it (loads.test.ts)
// over every order of outcomes.

import { WORDS } from '../words.ts';

/**
 * The generation and server boot a load was asked for, and its number.
 * Read only, at its type and frozen: what start gives is what the load
 * fetches (loads.test.ts holds HouseStage's load to reading it).
 */
export interface Token {
  readonly n: number;
  readonly gen: number;
  readonly boot: string | undefined;
}

/**
 * loadKey names what the site must be loaded for: a generation of one
 * running server. A restarted server starts its generations again at 0,
 * and its config may have changed at the same number: its boot says it is
 * another, so the same generation under a new boot is a new key.
 * HouseStage's load effect depends on this key alone (loads.test.ts reads
 * that it does), and reads the generation and boot back with fromKey.
 */
export function loadKey(gen: number, boot: string | undefined): string {
  return JSON.stringify([gen, boot ?? null]);
}

/** fromKey is the generation and boot a key names. */
export function fromKey(key: string): { gen: number; boot: string | undefined } {
  const [gen, boot] = JSON.parse(key) as [number, string | null];
  return { gen, boot: boot ?? undefined };
}

/**
 * Why the list of places stands in for the picture. slow: the load was not answered within LOAD_MS (HS): it stands in
 * until that load's answer comes (it is then drawn) or a newer load, asked again, replaces it.
 */
export type Why = 'webgl' | 'positions' | 'failed' | 'slow' | 'lights';

/** The line above the list of places, for each reason it stands in for the picture. */
export const WHY_WORDS: Record<Why, string> = { webgl: WORDS.needsWebGL, positions: WORDS.noPositions, failed: WORDS.houseFailed, slow: WORDS.houseSlow, lights: WORDS.houseNoLights };

/** The same line when no place is known to list (the site document itself not come). */
export const WHY_BARE: Record<Why, string> = { webgl: WORDS.needsWebGL, positions: WORDS.noPositions, failed: WORDS.houseFailedBare, slow: WORDS.houseSlowBare, lights: WORDS.houseNoLightsBare };

/** Whether asking again may mend it: a load that failed or was not answered in time; never the browser or the site. */
export function retryable(why: Why): boolean {
  return why === 'failed' || why === 'slow';
}

/** How long a load of the house may take before the picture says so and offers to ask again (HS). */
export const LOAD_MS = 20_000;

/** What a load can come to. S is the site document, P a site prepared off screen. */
export type Outcome<S, P> =
  /** Everything is fetched and prepared off screen: show it, if this is the newest load. */
  | { kind: 'prepared'; site: S; gen: number; prepared: P }
  /** The site's lights have no positions: list the places. */
  | { kind: 'none'; site: S }
  /** It could not be done: list the places (as far as they are known) and say why. */
  | { kind: 'failed'; why: Why; site: S | null }
  /** The server had moved on before it answered; the load the move started will show it. */
  | { kind: 'stale' };

export type View<S> =
  | { kind: 'loading' }
  /** The picture. frames: the generation whose frames are drawn into it, or null while a newer load is on its way. */
  | { kind: 'drawn'; site: S; frames: number | null }
  | { kind: 'fallback'; why: Why; site: S | null };

export interface Decision<S, P> {
  view: View<S>;
  /** Put this prepared site on screen now, in the same step (the renderer's commit). */
  commit: P | null;
  /** Free this prepared site: it will never be shown. */
  release: P | null;
}

/**
 * started is what is shown when a new load starts: the same, except that
 * the picture takes no frames until the new load is in.
 */
export function started<S>(view: View<S>): View<S> {
  return view.kind === 'drawn' && view.frames !== null ? { ...view, frames: null } : view;
}

/** decide applies one outcome of the load under token, where newest is the newest load's number. */
export function decide<S, P>(view: View<S>, newest: number, token: Token, outcome: Outcome<S, P>): Decision<S, P> {
  const none = { commit: null, release: null };
  if (token.n !== newest) return { view, ...none, release: outcome.kind === 'prepared' ? outcome.prepared : null };
  switch (outcome.kind) {
    case 'prepared':
      return { view: { kind: 'drawn', site: outcome.site, frames: outcome.gen }, commit: outcome.prepared, release: null };
    case 'none':
      return { view: { kind: 'fallback', why: 'positions', site: outcome.site }, ...none };
    case 'failed':
      return { view: { kind: 'fallback', why: outcome.why, site: outcome.site }, ...none };
    case 'stale':
      return { view, ...none };
  }
}

/** accepts says whether a frame of generation gen is drawn into what is shown. */
export function accepts<S>(view: View<S>, gen: number): boolean {
  return view.kind === 'drawn' && view.frames === gen;
}

/** What createLoads is given to act on the renderer. */
export interface Renderer<P> {
  /** Put a prepared site on screen, all at once. It may throw: then the load failed. */
  commit(prepared: P): void;
  release(prepared: P): void;
}

/**
 * createLoads keeps the newest token and what is shown. Its deliver is
 * the one place the stage changes what a person sees as a site loads: it
 * calls show with each new view, and commits or releases each prepared
 * site, in the same step.
 */
export function createLoads<S, P>(show: (view: View<S>) => void, renderer: Renderer<P>) {
  let newest = 0;
  let view: View<S> = { kind: 'loading' };
  const put = (next: View<S>) => {
    if (next !== view) {
      view = next;
      show(view);
    }
  };
  return {
    /** start begins a load at gen and boot, and returns its token. */
    start(gen: number, boot: string | undefined): Token {
      newest++;
      put(started(view));
      return Object.freeze({ n: newest, gen, boot });
    },
    /** deliver hands in one outcome of the load under token. */
    deliver(token: Token, outcome: Outcome<S, P>): void {
      const d = decide(view, newest, token, outcome);
      if (d.release !== null) renderer.release(d.release);
      if (d.commit !== null) {
        try {
          renderer.commit(d.commit);
        } catch {
          renderer.release(d.commit);
          put({ kind: 'fallback', why: 'failed', site: outcome.kind === 'prepared' ? outcome.site : null });
          return;
        }
      }
      put(d.view);
    },
    /** cancel makes every load so far old: none of their outcomes changes anything any more. */
    cancel(): void {
      newest++;
    },
    view: () => view,
    newest: () => newest,
  };
}
