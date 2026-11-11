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
// One step of a load does touch the renderer: putting the loaded site into
// it (house.setSite). `decide` asks for that as an action, and only for the
// newest load; its completion comes back as another outcome. While a newer
// load is on its way, the picture already on screen stays, but no frames
// are drawn into it until the newest load is in (they may be another
// generation's, or another server's). Pure, so node --test runs it
// (loads.test.ts) over every order of outcomes.

/** The generation and server boot a load was asked for, and its number. */
export interface Token {
  n: number;
  gen: number;
  boot: string | undefined;
}

/** Why the list of places stands in for the picture. */
export type Why = 'webgl' | 'positions' | 'failed';

/** What a load can come to. S is the site document, I what the renderer is given. */
export type Outcome<S, I> =
  /** Everything is fetched and built: give it to the renderer. */
  | { kind: 'inputs'; site: S; inputs: I }
  /** The renderer has it (house.setSite finished). */
  | { kind: 'set'; site: S; gen: number }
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

export interface Decision<S, I> {
  view: View<S>;
  /** Give these to the renderer now (house.setSite), then hand back its completion as 'set'. */
  set: { site: S; inputs: I } | null;
}

/**
 * started is what is shown when a new load starts: the same, except that
 * the picture takes no frames until the new load is in.
 */
export function started<S>(view: View<S>): View<S> {
  return view.kind === 'drawn' && view.frames !== null ? { ...view, frames: null } : view;
}

/** decide applies one outcome of the load under token, where newest is the newest load's number. */
export function decide<S, I>(view: View<S>, newest: number, token: Token, outcome: Outcome<S, I>): Decision<S, I> {
  const same: Decision<S, I> = { view, set: null };
  if (token.n !== newest) return same;
  switch (outcome.kind) {
    case 'inputs':
      return { view, set: { site: outcome.site, inputs: outcome.inputs } };
    case 'set':
      return { view: { kind: 'drawn', site: outcome.site, frames: outcome.gen }, set: null };
    case 'none':
      return { view: { kind: 'fallback', why: 'positions', site: outcome.site }, set: null };
    case 'failed':
      return { view: { kind: 'fallback', why: outcome.why, site: outcome.site }, set: null };
    case 'stale':
      return same;
  }
}

/** accepts says whether a frame of generation gen is drawn into what is shown. */
export function accepts<S>(view: View<S>, gen: number): boolean {
  return view.kind === 'drawn' && view.frames === gen;
}

/**
 * createLoads keeps the newest token and what is shown, and calls show
 * with each new view and set with each renderer action. It is the one
 * place the stage's loading path changes anything a person sees.
 */
export function createLoads<S, I>(show: (view: View<S>) => void, set: (token: Token, site: S, inputs: I) => void) {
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
      return { n: newest, gen, boot };
    },
    /** deliver hands in one outcome of the load under token. */
    deliver(token: Token, outcome: Outcome<S, I>): void {
      const d = decide(view, newest, token, outcome);
      put(d.view);
      if (d.set) set(token, d.set.site, d.set.inputs);
    },
    /** cancel makes every load so far old: none of their outcomes changes anything any more. */
    cancel(): void {
      newest++;
    },
    view: () => view,
    newest: () => newest,
  };
}
