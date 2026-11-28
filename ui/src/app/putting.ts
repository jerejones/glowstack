// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Putting a try-on on the house: one state for the screen, kept here and
// not in the trying-on screen, so leaving that screen (Back) loses
// nothing and the cool bar above the tabs can say it too.
//
//   putting   pressed, no answer yet. The press named the try-on's version
//             on screen (decision 19), so the server puts on exactly what
//             was shown or nothing; and the sentence holds still: it shows
//             the try-on as it was at the press (held), whatever state
//             arrives meanwhile, until the answer (useShownTryOn).
//   checking  no answer within 5 s (or one that says nothing for sure):
//             "We couldn't confirm … Checking…", still frozen, until the
//             server has answered a ping sent after that moment. Then the
//             state is the truth: the try-on gone means it went on; still
//             there means it did not.
//   notOn     it did not go on: "Try again" sends the same id, once.
//   refused   the server said no, and why; the sentence is the server's.
//             On "changed" it says "That changed." at once, and "Here is
//             what it is now" only once the state that carries the change
//             has arrived (the try-on's version is no longer the one
//             pressed): never over the sentence that was pressed.
//   restarted Glowstack restarted before it answered: the restart's line.
//
// Done is settled (api/settle.ts): Tonight is entered once the store holds
// the state at the reply's version, never on the reply alone. The try-on
// gone from the state (while putting or checking) is the same proof.

import { useSyncExternalStore } from 'react';
import { abandonEverywhere } from '../kit/press.ts';
import { act, heardSince } from '../api/client.ts';
import { refusedText as refusedWords } from './edits.ts';
import { useMine } from '../api/mine.ts';
import { store } from '../api/store.ts';
import type { TryOn } from '../api/types.gen.ts';
import { navigate } from './router.ts';
import { WORDS } from '../words.ts';
import { tryOnName } from './tryName.ts';

export type Putting =
  | { kind: 'idle' }
  | { kind: 'putting'; id: string; only: boolean; name: string; expect: string; held: TryOn }
  | { kind: 'checking'; id: string; only: boolean; name: string; expect: string; held: TryOn; since: number }
  | { kind: 'notOn'; id: string; only: boolean; name: string; expect: string; held: TryOn }
  /** changed: the version the refused press named, when the refusal was "changed". */
  | { kind: 'refused'; text: string; changed?: string }
  | { kind: 'restarted' };

let state: Putting = { kind: 'idle' };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function set(next: Putting) {
  state = next;
  if (next.kind === 'checking' && !timer) timer = setInterval(check, 250);
  if (next.kind !== 'checking' && timer) {
    clearInterval(timer);
    timer = null;
  }
  for (const fn of listeners) fn();
}

/**
 * onTryOn is whether the screen shows the try-on now (it, or a sheet over it), and not a link asking for one:
 * a link opened while Put on was answered is the screen's to handle, never consumed by Put on's ending (FX1
 * review 1, M1).
 */
const onTryOn = () => /\/try(\/[^/]*)?$/.test(location.pathname) && !/[?&](look|pattern|edit)=/.test(location.search);

/** wentOn: the house has it. To Tonight, in the try-on's own history entry, if the try-on is what is on screen. */
function wentOn() {
  set({ kind: 'idle' });
  if (onTryOn()) navigate('', { replace: true });
}

function check() {
  if (state.kind !== 'checking') return;
  const s = store.getSnapshot();
  if (s.status.kind !== 'open' || !heardSince(state.since)) return;
  if (!s.topics.mine?.tryon) wentOn();
  else set({ kind: 'notOn', id: state.id, only: state.only, name: state.name, expect: state.expect, held: state.held });
}

// The try-on gone from the state, while it was going on: it went on.
store.subscribe(() => {
  if (state.kind !== 'putting' && state.kind !== 'checking') return;
  const mine = store.getSnapshot().topics.mine;
  if (mine && !mine.tryon) wentOn();
});

/** frozen says whether the sentence may not be changed now: from the press until the truth is known. */
export function frozen(p: Putting): p is Extract<Putting, { kind: 'putting' | 'checking' }> {
  return p.kind === 'putting' || p.kind === 'checking';
}

/**
 * putOn sends tryon.put_on naming the try-on the screen shows (held, the
 * one its sentence was drawn from): its version, read at the press
 * (decision 19). The server puts on exactly that try-on, or refuses with
 * "changed" and changes nothing; then the screen says so, and shows what
 * the try-on is now once that has arrived. "Try again" (id) sends the
 * same id with the same version.
 */
export function putOn(held: TryOn, only: boolean, id?: string): void {
  if (frozen(state)) return;
  // The sentence holds still from this press (app/lock.ts): every gesture under way ends here, at the hold's
  // source, and nothing of one is sent after the press (WP7 review 7, N3).
  abandonEverywhere();
  const expect = held.version;
  const name = tryOnName(held.looks);
  const sent = act('tryon.put_on', only ? { only: true, expect } : { expect }, id ? { id } : {});
  set({ kind: 'putting', id: sent.id, only, name, expect, held });
  void sent.outcome.then((out) => {
    if (state.kind !== 'putting' || state.id !== sent.id) return;
    if (out.kind === 'done') wentOn();
    else if (out.kind === 'refused' && out.code === 'changed') set({ kind: 'refused', text: WORDS.changed, changed: expect });
    else if (out.kind === 'refused') set({ kind: 'refused', text: refusedWords(out) });
    else if (out.kind === 'unconfirmed') set({ kind: 'checking', id: sent.id, only, name, expect, held, since: Date.now() });
    else set({ kind: 'restarted' });
  });
}

/**
 * refusedText is what a refusal says, given the try-on shown now: on
 * "changed", "That changed." until the try-on shown is another version
 * than the one pressed, then "That changed. Here is what it is now."
 */
export function refusedText(p: Extract<Putting, { kind: 'refused' }>, now: TryOn | null | undefined): string {
  if (p.changed === undefined) return p.text;
  return now && now.version !== p.changed ? WORDS.changedNow : WORDS.changed;
}

/**
 * useShownTryOn is the try-on the screen's sentence shows: from the press
 * of Put on until its answer, the one pressed (held), whatever state
 * arrives meanwhile; otherwise the server's (undefined while not yet
 * known, null when there is none).
 */
export function useShownTryOn(): TryOn | null | undefined {
  return shownTryOn(usePutting(), useMine());
}

/** shownTryOn is useShownTryOn's rule: the try-on pressed while Put on is unanswered, else the server's. */
export function shownTryOn(p: Putting, mine: { tryon?: TryOn | null } | null | undefined): TryOn | null | undefined {
  if (frozen(p)) return p.held;
  return mine === undefined ? undefined : (mine?.tryon ?? null);
}

/** forget clears a refusal or a restart's line once the person moves on (a new try-on, a change). */
export function forget(): void {
  if (state.kind === 'refused' || state.kind === 'restarted' || state.kind === 'notOn') set({ kind: 'idle' });
}

/** putting is where putting on is now, outside React. */
export function putting(): Putting {
  return state;
}

/** subscribePutting is told when putting on moves. */
export function subscribePutting(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** usePutting is where putting on is now. */
export function usePutting(): Putting {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}
