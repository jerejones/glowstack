// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A link that starts a try-on (/try?look=…&on=…, plan decision 8): on the
// phone's try-on screen and in the studio alike. It is followed once; then
// the address becomes /try.
//
// The rule (FX1, D3): a screen never shows a destination or a look other
// than the one its address asked for without saying so. With no try-on,
// the link starts one. With a try-on open, what happens is linkMeets's:
// the link is met already; or the try-on is one untouched sentence of the
// same look (nothing would be lost), and the link wins by the command that
// changes that sentence's place (tryon.change); or work is waiting, and the
// screen says so and offers both, losing nothing whichever is chosen:
// "Try it with these" adds the link's look as a sentence (the design's
// "Try another look with it": work waiting is added to, never discarded),
// "Keep these" leaves the try-on as it is and the address becomes /try.

import { useEffect, useRef, useState } from 'react';
import { act } from '../api/client.ts';
import { useMine } from '../api/client.ts';
import { linkMeets } from './seedRule.ts';
import { choiceOf } from './placeAddress.ts';
import { useLights } from './LightsGate.tsx';
import { currentLocation, navigate } from './router.ts';
import { pathTo } from './routes.ts';
import { clearEdits, partOf } from './edits.ts';
import { addTryOn, changeTryOn, ending, lockedFor, useLock } from './lock.ts';
import { outcomeText } from './edits.ts';
import { beginTry, settleTry } from './tryOrigin.ts';
import { forget } from './putting.ts';
import { WORDS } from './tryWords.ts';

/** onPlace is a try-on's place from a link's ?on=: one place, or a set made at a desk with its exceptions (placeAddress.ts). */
const onPlace = (on: string) => choiceOf(on) ?? { targets: [on], except: [] };


/** What a link asks for while work is waiting: the look and the place it names, and the two ways on. */
export interface SeedAsk {
  look: string;
  pattern: string;
  on: string | null;
  /** Adds the link's look as a sentence of the try-on: nothing is lost. */
  add: () => void;
  /** Leaves the try-on as it is: the address becomes /try. */
  keep: () => void;
}

/** useSeed starts the try-on a link asks for (?look=, ?pattern= or ?edit=, ?on=), by linkMeets's rule when this screen has one (FX1, D3). */
export function useSeed(query: Record<string, string>): { error: string | null; starting: boolean; ask: SeedAsk | null } {
  const mine = useMine();
  const lights = useLights();
  // A link waiting behind an end is handled when the end is answered: the lock's state is one of its inputs.
  const lock = useLock();
  // Each link is followed once: a new link arriving while this screen is open is a new request.
  const key = JSON.stringify(query);
  const done = useRef<string | null>(null);
  const [state, setState] = useState<{ error: string | null; starting: boolean; ask: SeedAsk | null }>({ error: null, starting: false, ask: null });
  const wants = Boolean(query.look || query.pattern || query.edit);
  useEffect(() => {
    // While an end is unanswered (lock.ts) the link's start waits: it is tried again as the state moves on.
    // Once the address asks for nothing, the link it asked for is forgotten: the same link arriving again is a new
    // request, never taken as already followed (FX1 review 1, M1).
    if (!wants) {
      done.current = null;
      return;
    }
    // A question asked of this address whose try-on has since ended is asked again of nothing: the link starts, kept
    // and resolved, never dropped with the question (FX1 review 1, M1).
    const askedOfNothing = state.ask !== null && done.current === key && (mine?.tryon?.looks ?? []).length === 0;
    if ((done.current === key && !askedOfNothing) || !wants || mine === undefined || !lights.live || lockedFor()) return;
    done.current = key;
    const items = mine.tryon?.looks ?? [];
    // ?edit= is a look on the house, tried on as a change to it (This phone's "Try changes on screen first").
    const what = query.look ? { look: query.look } : query.edit ? { edit: query.edit } : { pattern: query.pattern ?? '' };
    const place = query.on ? { place: onPlace(query.on) } : {};
    // A try-on is open: "Try another look with it" (?add=1) adds a sentence; a look chosen with
    // ?swap= (1 for the first sentence, or a sentence's item) takes the place of that sentence's look,
    // through the lock, which refuses it while anything is unresolved; any other link by linkMeets.
    const meets = items.length > 0 && query.add !== '1' && !query.edit && !query.swap ? linkMeets(items, query) : null;
    if (meets === 'wins' && query.on && items[0]) {
      // The open sentence is an untouched copy of the link's look on another place: the link wins by the one
      // command that changes the sentence's place (decision 28), nothing replaced and no end to wait on.
      changeTryOn(partOf('place', items[0].item), { item: items[0].item, place: onPlace(query.on) });
      navigate(pathTo('try'), { replace: true });
      return;
    }
    if (items.length > 0 && meets !== 'wins') {
      const swap = query.swap;
      if (query.add === '1' || query.edit) addTryOn({ ...what, ...place });
      else if (swap) {
        const target = items.find((i) => i.item === swap) ?? items[0];
        if (target) changeTryOn(partOf('look', target.item), { item: target.item, ...what });
      } else if (meets === 'ask') {
        // Work is waiting: the address stays what it asked, and the screen says so until a choice is made.
        const done = () => {
          setState((x) => ({ ...x, ask: null }));
          navigate(pathTo('try'), { replace: true });
        };
        const add = () => {
          if (addTryOn({ ...what, ...place })) done();
        };
        setState({ error: null, starting: false, ask: { look: query.look ?? '', pattern: query.pattern ?? '', on: query.on ?? null, add, keep: done } });
        return;
      }
      navigate(pathTo('try'), { replace: true });
      return;
    }
    setState({ error: null, starting: true, ask: null });
    forget();
    clearEdits();
    // The address this start answers: its answer takes the address to /try only while it is still that one. A newer
    // link opened meanwhile waits behind the lock and is handled when the state moves on (FX1 review 1, M1).
    const at = currentLocation().path;
    // A replacing start: changes wait for its answer (lock.ts, ending). It is from nowhere Discard goes back to: its
    // mark says so, so an earlier start's mark not yet settled never labels it (studio/tryOrigin.ts, FX2c review 2).
    const mark = beginTry(null);
    void ending(act('tryon.start', { ...what, ...place }).outcome).then((out) => {
      settleTry(mark, out);
      if (currentLocation().path !== at) {
        setState((x) => ({ ...x, starting: false }));
        return;
      }
      setState({ error: outcomeText(out, WORDS.tryOnNotStarted, WORDS.tryOnNotStarted), starting: false, ask: null });
      if (out.kind === 'done') navigate(pathTo('try'), { replace: true });
    });
  }, [key, wants, mine, lights.live, query, state.ask, lock]);
  // A question asked for an earlier address is not this one's.
  const ask = state.ask && done.current === key ? state.ask : null;
  return { ...state, ask, starting: state.starting || (wants && done.current !== key) };
}
