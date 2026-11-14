// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The studio's completed actions (decision 27): each is one press, never a
// gesture's value, listed in tools/senders.ts's COMPLETED_ACTIONS by the
// function it is in. The settings panel's changes go through the one
// sender instead (useTryEdit.ts).

import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { store } from '../api/store.ts';
import type { TryOnLookSet } from '../api/types.gen.ts';
import { putOn } from '../app/putting.ts';
import { pressUndo } from '../app/UndoButton.tsx';
import type { Send } from './bar.ts';
import { leave } from '../app/lock.ts';
import { currentLocation, navigate } from '../app/router.ts';
import { openPanel } from './openPanel.ts';
import { studio } from './state.ts';

/** startTryOn starts trying a look on: a look in Looks pressed (or its Enter), or dropped on the house at a place. */
export function startTryOn(look: string, place: string | null): Promise<Outcome> {
  return act('tryon.start', { look, ...(place ? { place: { targets: [place], except: [] } } : {}) }).outcome;
}

/**
 * discardTryOn drops everything waiting (app/lock.ts's leave: tryon.clear): Discard's press, or Escape (keys.ts); off
 * /try it goes back to the studio. The open panel's unsent steps are retired first; a change on its way, pressed
 * before the clear, makes nothing when it lands (the clear's mark, decision 28).
 */
export function discardTryOn(): void {
  studio.setHolding(false);
  openPanel.leave();
  leave(() => {
    const at = currentLocation().parts;
    if (at.length === 1 && at[0] === 'try') navigate('', { replace: true });
  });
}

/**
 * runCommand is the command bar's Enter, or a press of its button (D4): a
 * completed action, sent once, of a reading shown in full before it. A
 * look is tried on (added to what is being tried on, if anything is) and
 * then put on, naming the try-on's version the start answered with
 * (decision 19), so what goes on is what the bar said and what was already
 * waiting, one step for Undo; a refusal leaves it waiting, with its
 * reason, in the settings panel. Undo presses the Undo on screen, which
 * asks first when it must. Nothing is sent while typing (decision 27).
 */
export async function runCommand(send: Send, tryingOn: boolean): Promise<Outcome | 'none'> {
  switch (send.name) {
    case 'tryon': {
      const args: TryOnLookSet = {
        look: send.look,
        place: { targets: [send.place], except: [] },
        ...(send.lifetime ? { lifetime: 'for' in send.lifetime ? { for: send.lifetime.for } : { until: send.lifetime.until } } : {}),
        ...(send.brightness !== null ? { settings: { brightness: send.brightness } } : {}),
      };
      const out = await (tryingOn ? act('tryon.add', args) : act('tryon.start', args)).outcome;
      // Settled: the store holds the try-on the start made, at its version.
      const now = store.getSnapshot().topics.mine?.tryon;
      if (out.kind === 'done' && now) putOn(now, false);
      return out;
    }
    case 'quick_light':
      return act('quick_light', { place: send.place, color: send.color, ...(send.for ? { for: send.for } : {}) }).outcome;
    case 'look.take_off':
      return act('look.take_off', { look: send.look, ...(send.place ? { place: send.place } : {}) }).outcome;
    case 'dimmer.set':
      return act('dimmer.set', { zone: send.zone, level: send.level }).outcome;
    case 'undo':
      // The top bar's Undo, pressed as its button would be: it names its step, and asks when it must.
      pressUndo();
      return 'none';
  }
}
