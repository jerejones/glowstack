// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// This screen's changes to the edit a row opened, counted: the panel's
// sender and its place and time note each one as it is sent (noteSent),
// and nothing else. The edit's owner (rowEdits.ts) reads the count as the
// row ends, and waits for the answers itself (whenAnswered): so a
// gesture's path reaches only this count, never the edit's start or its
// drop (decision 27; tools/senders.ts). A change answered done, or whose
// answer is unknown, keeps the edit (kept): it is the person's.

import type { Outcome } from '../api/commands.ts';

interface Work {
  inFlight: number;
  kept: boolean;
  waiters: (() => void)[];
}

const work = new Map<string, Work>();

const of = (look: string): Work => {
  let w = work.get(look);
  if (!w) {
    w = { inFlight: 0, kept: false, waiters: [] };
    work.set(look, w);
  }
  return w;
};

/** noteSent counts a change of this screen's to look's edit until it is answered. */
export function noteSent(look: string, outcome: Promise<Outcome>): void {
  const w = of(look);
  w.inFlight++;
  void outcome.then((out) => {
    w.inFlight--;
    if (out.kind !== 'refused') w.kept = true;
    if (w.inFlight === 0) for (const fn of w.waiters.splice(0)) fn();
  });
}

/** workOf is look's changes now: how many are in flight, and whether one was done or may have been. */
export function workOf(look: string): { work: number; kept: boolean } {
  const w = work.get(look);
  return { work: w?.inFlight ?? 0, kept: w?.kept ?? false };
}

/** whenAnswered resolves once none of look's changes is in flight. */
export function whenAnswered(look: string): Promise<void> {
  const w = of(look);
  return w.inFlight === 0 ? Promise.resolve() : new Promise((ok) => w.waiters.push(ok));
}

/** startedAfresh: look's edit is a new one (a fresh start): what was kept of an earlier one is not its. */
export function startedAfresh(look: string): void {
  const w = work.get(look);
  if (w && w.inFlight === 0) work.delete(look);
}
