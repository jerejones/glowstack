// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Putting a try-on on the house: one state for the screen, kept here and
// not in the trying-on screen, so leaving that screen (Back) loses
// nothing and the cool bar above the tabs can say it too.
//
//   putting   pressed, no answer yet. The press named the try-on's version
//             on screen (decision 19), so the server puts on exactly what
//             was shown or nothing; and the sentence holds still, so it
//             does not change under the press.
//   checking  no answer within 5 s (or one that says nothing for sure):
//             "We couldn't confirm … Checking…", still frozen, until the
//             server has answered a ping sent after that moment. Then the
//             state is the truth: the try-on gone means it went on; still
//             there means it did not.
//   notOn     it did not go on: "Try again" sends the same id, once.
//   refused   the server said no, and why; the sentence is the server's.
//   restarted Glowstack restarted before it answered: the restart's line.
//
// Done is settled (api/settle.ts): Tonight is entered once the store holds
// the state at the reply's version, never on the reply alone. The try-on
// gone from the state (while putting or checking) is the same proof.

import { useSyncExternalStore } from 'react';
import { act, heardSince } from '../api/client.ts';
import { store } from '../api/store.ts';
import { navigate } from '../app/router.ts';
import { WORDS } from '../words.ts';

export type Putting =
  | { kind: 'idle' }
  | { kind: 'putting'; id: string; only: boolean; name: string; expect: number }
  | { kind: 'checking'; id: string; only: boolean; name: string; expect: number; since: number }
  | { kind: 'notOn'; id: string; only: boolean; name: string; expect: number }
  | { kind: 'refused'; text: string }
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

/** onTryOn is whether the screen shows the try-on now (it, or a sheet over it). */
const onTryOn = () => /\/try(\/[^/]*)?$/.test(location.pathname);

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
  else set({ kind: 'notOn', id: state.id, only: state.only, name: state.name, expect: state.expect });
}

// The try-on gone from the state, while it was going on: it went on.
store.subscribe(() => {
  if (state.kind !== 'putting' && state.kind !== 'checking') return;
  const mine = store.getSnapshot().topics.mine;
  if (mine && !mine.tryon) wentOn();
});

/** frozen says whether the sentence may not be changed now: from the press until the truth is known. */
export function frozen(p: Putting): boolean {
  return p.kind === 'putting' || p.kind === 'checking';
}

/**
 * putOn sends tryon.put_on naming the try-on the screen shows: its version,
 * read at the press (decision 19). The server puts on exactly that try-on,
 * or refuses with "changed" and changes nothing; then the screen says so
 * and shows what the try-on is now. "Try again" (id) sends the same id with
 * the same version.
 */
export function putOn(name: string, only: boolean, expect: number, id?: string): void {
  if (frozen(state)) return;
  const sent = act('tryon.put_on', only ? { only: true, expect } : { expect }, id ? { id } : {});
  set({ kind: 'putting', id: sent.id, only, name, expect });
  void sent.outcome.then((out) => {
    if (state.kind !== 'putting' || state.id !== sent.id) return;
    if (out.kind === 'done') wentOn();
    else if (out.kind === 'refused') set({ kind: 'refused', text: out.code === 'changed' ? WORDS.changedNow : out.fix ? `${out.text} ${out.fix}` : out.text });
    else if (out.kind === 'unconfirmed') set({ kind: 'checking', id: sent.id, only, name, expect, since: Date.now() });
    else set({ kind: 'restarted' });
  });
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
