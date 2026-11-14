// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A link that starts a try-on (/try?look=…&on=…, plan decision 8): on the
// phone's try-on screen and in the studio alike. It is followed once, and
// only when this screen has no try-on; then the address becomes /try.

import { useEffect, useRef, useState } from 'react';
import { act } from '../api/client.ts';
import { useMine } from '../api/mine.ts';
import { useLights } from './LightsGate.tsx';
import { navigate } from './router.ts';
import { pathTo } from './routes.ts';
import { clearEdits, partOf } from './edits.ts';
import { addTryOn, changeTryOn, ending, lockedFor } from './lock.ts';
import { forget } from './putting.ts';
import { WORDS } from './tryWords.ts';

/** placeSet is a try-on's place as one place id. */
const onPlace = (id: string) => ({ targets: [id], except: [] });


/** useSeed starts the try-on a link asks for (?look=, ?pattern= or ?edit=, ?on=), only when this screen has none (plan decision 8). */
export function useSeed(query: Record<string, string>): { error: string | null; starting: boolean } {
  const mine = useMine();
  const lights = useLights();
  // Each link is followed once: a new link arriving while this screen is open is a new request.
  const key = JSON.stringify(query);
  const done = useRef<string | null>(null);
  const [state, setState] = useState<{ error: string | null; starting: boolean }>({ error: null, starting: false });
  const wants = Boolean(query.look || query.pattern || query.edit);
  useEffect(() => {
    // While an end is unanswered (lock.ts) the link's start waits: it is tried again as the state moves on.
    if (done.current === key || !wants || mine === undefined || !lights.live || lockedFor()) return;
    done.current = key;
    const items = mine.tryon?.looks ?? [];
    // ?edit= is a look on the house, tried on as a change to it (This phone's "Try changes on screen first").
    const what = query.look ? { look: query.look } : query.edit ? { edit: query.edit } : { pattern: query.pattern ?? '' };
    const place = query.on ? { place: onPlace(query.on) } : {};
    // A try-on is open: "Try another look with it" (?add=1) adds a sentence; a look chosen with
    // ?swap= (1 for the first sentence, or a sentence's item) takes the place of that sentence's look,
    // through the lock, which refuses it while anything is unresolved; any other link leaves the try-on as it is.
    if (items.length > 0) {
      const swap = query.swap;
      if (query.add === '1' || query.edit) addTryOn({ ...what, ...place });
      else if (swap) {
        const target = items.find((i) => i.item === swap) ?? items[0];
        if (target) changeTryOn(partOf('look', target.item), { item: target.item, ...what });
      }
      navigate(pathTo('try'), { replace: true });
      return;
    }
    setState({ error: null, starting: true });
    forget();
    clearEdits();
    // A replacing start: changes wait for its answer (lock.ts, ending).
    void ending(act('tryon.start', { ...what, ...place }).outcome).then((out) => {
      setState({ error: out.kind === 'refused' ? out.text : out.kind === 'done' ? null : WORDS.tryOnNotStarted, starting: false });
      if (out.kind === 'done') navigate(pathTo('try'), { replace: true });
    });
  }, [key, wants, mine, lights.live, query]);
  return { ...state, starting: state.starting || (wants && done.current !== key) };
}
