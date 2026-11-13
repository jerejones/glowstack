// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house's setSite (house.ts): a site is built on the side (prepare)
// and put on screen (commit) only if nothing newer came first: a later
// setSite, a site committed directly, or dispose. One overtaken is
// released, so it leaves nothing behind. Pure, so newest.test.ts can run
// every order of preparations finishing.

export interface Sites<I, P> {
  /** set prepares input and commits it, unless something newer came first; then it releases it. */
  set(input: I): Promise<void>;
  /** superseded says a site went on screen another way (a direct commit): every set still preparing is older. */
  superseded(): void;
}

/** createSites makes setSite's rule over the renderer's prepare, commit and release; gone says it was disposed. */
export function createSites<I, P>(r: { prepare(input: I): Promise<P>; commit(p: P): void; release(p: P): void; gone(): boolean }): Sites<I, P> {
  let calls = 0;
  return {
    async set(input) {
      const mine = ++calls;
      const p = await r.prepare(input);
      if (r.gone() || mine !== calls) r.release(p);
      else r.commit(p);
    },
    superseded() {
      calls++;
    },
  };
}
