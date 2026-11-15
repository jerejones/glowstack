// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's completed actions (decision 27): each is one press, never a
// gesture's value, listed in tools/senders.ts's COMPLETED_ACTIONS by the
// function it is in. The settings panel's changes go through the one
// sender instead (useTryEdit.ts).

import { act } from '../api/client.ts';
import { abandonEverywhere } from '../kit/press.ts';
import type { Outcome } from '../api/commands.ts';
import { pressUndo } from '../app/UndoButton.tsx';
import type { Send } from './bar.ts';
import { ending, leave, lockedFor } from '../app/lock.ts';
import { currentLocation, navigate } from '../app/router.ts';
import { openPanel } from './openPanel.ts';
import { backTo } from './tryFrom.ts';
import { tryFrom } from './tryOrigin.ts';
import { studio } from './state.ts';

/** startTryOn starts trying a look on: a look in Looks pressed (or its Enter), or dropped on the house at a place. */
export function startTryOn(look: { look: string } | { pattern: string }, place: string | null): Promise<Outcome> {
  // While an end is unanswered (a Discard, another start, a Put on) a start waits too: the older end arriving after
  // it would empty it (app/lock.ts). A replacing start ends the try-on's work: changes wait for its answer.
  const why = lockedFor();
  if (why) return Promise.resolve({ kind: 'refused', code: 'locked', text: why });
  return ending(act('tryon.start', { ...look, ...(place ? { place: { targets: [place], except: [] } } : {}) }).outcome);
}

/**
 * discardTryOn drops everything waiting (app/lock.ts's leave: tryon.clear): Discard's press, or Escape (keys.ts). A
 * try-on begun on the shows goes back to Looks on the shows, from wherever its panels and the address have gone
 * meanwhile; any other leaves /try for the studio (FX2c, TB10; tryFrom.ts). Where is read at the press: the clear's
 * answer has ended the origin with the try-on. The open panel's unsent steps are retired first; a change on its way,
 * pressed before the clear, makes nothing when it lands (the clear's mark, decision 28).
 */
export function discardTryOn(): void {
  studio.setHolding(false);
  openPanel.leave();
  const from = tryFrom();
  leave(() => {
    const to = backTo(from, currentLocation().parts, studio.get().place);
    if (to !== null) navigate(to, { replace: true });
  });
}


/**
 * runCommand is the command bar's Enter, or a press of its button, for an
 * act that is not a look to put on (D4): Take off, Dim, Undo. One
 * completed action, sent once, stamped at the press, of a reading shown in
 * full before it. Undo presses the Undo on screen, which asks first when it
 * must. A look, or a quick light, is tried on as the bar reads it and put
 * on by the studio's ordinary Put on (decision 30; studio/barTry.ts).
 */
export function runCommand(send: Send): Promise<Outcome | 'none'> {
  switch (send.name) {
    case 'look.take_off':
      return act('look.take_off', { look: send.look, ...(send.place ? { place: send.place } : {}) }).outcome;
    case 'dimmer.set':
      return act('dimmer.set', { zone: send.zone, level: send.level }).outcome;
    case 'undo':
      // The top bar's Undo, pressed as its button would be: it names its step, and asks when it must.
      pressUndo();
      return Promise.resolve('none');
  }
}

/**
 * dropBarLook takes the command bar's look out of this screen's try-on, and only it: the remove of a look the bar
 * left behind (a "none" lost, a reload; WP10 review 2, S1). One completed press, tryon.drop of the bar's item, held
 * like the other ends (app/lock.ts, ending), and not sent while one is unanswered.
 */
export function dropBarLook(): void {
  if (lockedFor()) return;
  void ending(act('tryon.drop', { item: BAR_ITEM }).outcome);
}

/**
 * takeOff takes a look off the house (D3a): everywhere, or from one place, a zone or a group ("Take off here", "Take
 * off on Shed": the server takes it off every place of it the look is on). One completed press: Delete on the
 * look's own chosen row, or an item of its menu. A house command, not private work: it is not held by the
 * try-on's lock, and an edit of the look waiting here keeps what it changes (the server's, decision 28's edit).
 */
export function takeOff(look: string, place: string | null): Promise<Outcome> {
  // A press that removes a member of the stack, or changes it, ends every press at its source first (decision 31).
  abandonEverywhere();
  return act('look.take_off', { look, ...(place ? { place } : {}) }).outcome;
}

/** BAR_ITEM is the command bar's look in a try-on (decision 30; the server's barKey). */
export const BAR_ITEM = 'b';
