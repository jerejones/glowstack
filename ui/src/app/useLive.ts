// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useLive is api/live.ts for a control: the value to show while it is
// dragged and until the server holds it, and the last answer that was not
// done, in words for the line under the control. While any control is
// dragged, `touching` says so, so nothing else on the screen moves under
// the thumb (a tag arriving waits for it).

import { useEffect, useMemo, useReducer } from 'react';
import { randomID, type Outcome, type Pressed } from '../api/commands.ts';
import { createLive } from '../api/live.ts';
import { store } from '../api/store.ts';
import { hold } from './touching.ts';
import { held, track, useHeld } from './inflight.ts';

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
  /** The value to show: the thumb's while it is down or not yet held by the server, else `server`. */
  value: number;
  error: string | null;
  /** Something else this screen sent is unanswered: the control waits (app/inflight.ts). */
  waiting: boolean;
  set(value: number): void;
  end(value: number): void;
}

/** useLive keeps a dragged value; press sends one value in an undo group. owner names the control for app/inflight.ts. */
export function useLive(server: number, press: (value: number, group: string) => Pressed, owner: string): LiveControl {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const pressRef = useMemo(() => ({ current: press }), []);
  pressRef.current = press;
  const ownerRef = useMemo(() => ({ current: owner }), []);
  ownerRef.current = owner;
  const waiting = useHeld(owner);
  const live = useMemo(
    () =>
      createLive({
        press: (v, g) => {
          const p = pressRef.current(v, g);
          return {
            id: p.id,
            fire() {
              const sent = p.fire();
              track(sent.outcome, ownerRef.current);
              return sent;
            },
          };
        },
        version: () => store.getSnapshot().v,
        newGroup: randomID,
        changed: tick,
      }),
    [],
  );
  useEffect(() => store.subscribe(() => live.check()), [live]);
  useEffect(
    () => () => {
      if (live.dragging()) hold(-1);
    },
    [live],
  );
  return {
    value: live.value() ?? server,
    error: failure(live.failed()),
    waiting,
    set(v) {
      // A new drag waits while something else this screen sent is unanswered.
      if (!live.dragging() && held(owner)) return;
      if (!live.dragging()) hold(1);
      live.set(v);
    },
    end(v) {
      if (!live.dragging() && held(owner)) return; // a key's step waits too
      if (live.dragging()) hold(-1);
      live.end(v);
    },
  };
}
