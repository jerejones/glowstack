// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useLive is a dragged value on Tonight and the try-on (a card's
// brightness, a dimmer, the try-on's brightness), on the one path every
// gesture takes (decision 27): the control reports move, end and cancel to
// the gesture's owner (kit/useHeldValue.ts), which delivers every ending
// (a system cancel, the link lost, the window blurred, the control gone)
// to the one sender (api/sender.ts) through api/live.ts, and the screen
// going retires what was not sent. What Tonight needs beside it stays
// here: the value to show until the house holds it, the last answer that
// was not done, in words for the line under the control, the undo group
// (live.ts), and `touching` while a thumb is down, so nothing else on the
// screen moves under it (a tag arriving waits for it).

import { useEffect, useMemo, useReducer, useRef } from 'react';
import { randomID, type Outcome, type Pressed } from '../api/commands.ts';
import { createLive } from '../api/live.ts';
import { store } from '../api/store.ts';
import { useHeldValue } from '../kit/useHeldValue.ts';
import { hold } from './touching.ts';

export { useTouching } from './touching.ts';

/** failure writes an answer that was not done, for the line under the control. */
export function failure(out: Outcome | null): string | null {
  if (!out) return null;
  switch (out.kind) {
    case 'refused':
      return out.fix ? `${out.text} ${out.fix}` : out.text;
    case 'unconfirmed':
      return "We couldn't confirm the change. This shows what is set now.";
    case 'restarted':
      return "Glowstack restarted before it answered. This shows what is set now.";
    default:
      return null;
  }
}

export interface LiveControl {
  /** The value to show: the gesture's while it lasts, then the released value until the house holds it, else `server`. */
  value: number;
  error: string | null;
  /** A step of the gesture. */
  set(value: number): void;
  /** The gesture ends at this value. */
  end(value: number): void;
  /** The gesture is abandoned: nothing more of it is sent, and the server's value shows. */
  cancel(): void;
}

export interface LiveOptions {
  /** The control is inert now (beside the link, which the owner reads itself): the gesture lapses. */
  inert?: boolean | undefined;
  /** Asked before each step and end: false abandons the gesture instead (the try-on's lock). */
  allow?: (() => boolean) | undefined;
}

/**
 * useLive keeps a dragged value; press makes the command for one value in
 * an undo group (the sender presses it, and fires it in its turn).
 */
export function useLive(server: number, press: (value: number, group: string) => Pressed, opts: LiveOptions = {}): LiveControl {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const latest = useRef({ press, allow: opts.allow });
  latest.current = { press, allow: opts.allow };
  const live = useMemo(
    () =>
      createLive({
        press: (v, g) => latest.current.press(v, g),
        version: () => store.getSnapshot().v,
        newGroup: randomID,
        changed: tick,
      }),
    [],
  );
  useEffect(() => store.subscribe(() => live.check()), [live]);
  // The screen goes: the steps not yet sent are retired; an end let go of still goes.
  useEffect(() => () => live.leave(), [live]);
  const h = useHeldValue<number>(server, {
    inert: opts.inert,
    send(v, phase) {
      const allow = latest.current.allow;
      live.send(v, phase !== 'cancel' && allow && !allow() ? 'cancel' : phase);
    },
  });
  // A thumb down: counted while its gesture lasts, however it ends.
  useEffect(() => {
    if (!h.active) return;
    hold(1);
    return () => hold(-1);
  }, [h.active]);
  return {
    value: h.active ? h.value : (live.value() ?? server),
    error: failure(live.failed()),
    set: h.move,
    end: h.end,
    cancel: h.cancel,
  };
}
