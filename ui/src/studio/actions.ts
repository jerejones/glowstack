// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's completed actions (decision 27): each is one press, never a
// gesture's value. The settings panel's changes go through the one
// sender instead (useTryEdit.ts).

import { act } from '../api/client.ts';
import { escapePress } from '../kit/pointer.ts';
import type { Outcome } from '../api/http.ts';
import type { TryOn } from '../api/model.ts';
import { putOn as sendPutOn } from '../app/saving.ts';
import { currentLocation, navigate } from '../app/router.ts';
import { openPanel } from './openPanel.ts';
import { backTo } from '../app/tryFrom.ts';
import { tryFrom } from '../app/tryOrigin.ts';
import { studio } from './state.ts';
import { forOf } from './choice.ts';

export { startTryOn } from './tryStart.ts';

/**
 * discardTryOn drops everything waiting (tryon.clear): Discard's press, or Escape (keys.ts). A
 * try-on begun on the shows goes back to Looks on the shows, from wherever its panels and the address have gone
 * meanwhile; any other leaves /try for the studio (FX2c, TB10; tryFrom.ts). Where is read at the press: the clear's
 * answer has ended the origin with the try-on. The open panel's unsent steps are retired first; a change on its way,
 * pressed before the clear, makes nothing when it lands (the clear's mark, decision 28).
 */
export function discardTryOn(): void {
  studio.setHolding(false);
  studio.setPut(false, null);
  openPanel.leave();
  const from = tryFrom();
  // Leaves the address it was pressed on, and no other: a link opened meanwhile is the screen's to handle.
  const at = currentLocation().path;
  void act('tryon.clear', {}).outcome.then((out) => {
    if (out.kind !== 'done' || currentLocation().path !== at) return;
    const to = backTo(from, currentLocation().parts, forOf(studio.get().places));
    if (to !== null) navigate(to, { replace: true });
  });
}


/**
 * takeOff takes a look off the house (D3a): everywhere, or from one place, a zone or a group ("Take off here", "Take
 * off on Shed": the server takes it off every place of it the look is on). One completed press: Delete on the
 * look's own chosen row, or an item of its menu.
 */
export function takeOff(look: string, place: string | null): Promise<Outcome> {
  // Taking a member off the stack ends every press under way first.
  escapePress();
  return act('look.take_off', { look, ...(place ? { place } : {}) }).outcome;
}

/** putOn puts the try-on shown on the house (saving.ts): busy from the press until its answer, then its line if any. */
export function putOn(shown: TryOn, only = false): void {
  if (studio.get().putting) return;
  studio.setPut(true, null);
  void sendPutOn(shown, only).then((line) => studio.setPut(false, line));
}
