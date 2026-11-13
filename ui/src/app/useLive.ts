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
import { useLights } from './LightsGate.tsx';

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
  set(value: number): void;
  end(value: number): void;
  /** The drag was abandoned (a system gesture took the touch): nothing more is sent, and the server's value shows (WP6 review 2, M1). */
  cancel(): void;
}

/**
 * useLive keeps a dragged value; press sends one value in an undo group.
 * When the control stops being able to change the lights mid-drag (the
 * link lost: the lights gate), the drag is cut short (live.cancel):
 * nothing more is sent, the server's value shows at once, and other hands'
 * tags are no longer held back for it (WP4 review 1, M3).
 */
export function useLive(server: number, press: (value: number, group: string) => Pressed): LiveControl {
  const active = useLights().live;
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const pressRef = useMemo(() => ({ current: press }), []);
  pressRef.current = press;
  const live = useMemo(
    () =>
      createLive({
        press: (v, g) => pressRef.current(v, g),
        version: () => store.getSnapshot().v,
        newGroup: randomID,
        changed: tick,
      }),
    [],
  );
  useEffect(() => store.subscribe(() => live.check()), [live]);
  useEffect(() => {
    if (active || !live.dragging()) return;
    hold(-1);
    live.cancel();
  }, [active, live]);
  useEffect(
    () => () => {
      if (live.dragging()) hold(-1);
    },
    [live],
  );
  return {
    value: live.value() ?? server,
    error: failure(live.failed()),
    set(v) {
      if (!live.dragging()) hold(1);
      live.set(v);
    },
    end(v) {
      if (live.dragging()) hold(-1);
      live.end(v);
    },
    cancel() {
      if (live.dragging()) hold(-1);
      live.cancel();
    },
  };
}
