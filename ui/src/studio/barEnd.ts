// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The adapter of a bar's handle in the stack (D3a, "Dragging an end"): a
// pure reducer the pointer's owner (kit/press.ts, decision 29) delivers
// the pointer's events to. It keeps the column the handle rests on in the
// press's state; the context reads the stack's geometry when called.
//
//   down    a mouse's main button, a pen or a touch: the handle is the
//           control's (captured, the browser's own drag prevented); a
//           mouse's other buttons are not its gesture (the right button
//           opens the row's menu)
//   move    the column under the pointer, snapped to where the end may
//           rest (row.ts's stops and snap): a new rest is drawn (view) and
//           given as a step (the setting goes to the house only on its
//           release, so a step is drawn, not sent)
//   up      the end, if the handle rests anywhere but where it began; let
//           go where it began it gives nothing, and nothing is sent: a
//           handle moved out and back changes nothing
//
// A press that ends any other way (a cancel, the window's blur, the link
// lost, the row let go) is the owner's to end; the setting it fed lapses,
// and nothing of it is sent.

import type { Adapter, Effect } from '../kit/press.ts';
import type { PlaceSet } from '../app/placeSet.ts';
import { snap, type End } from './row.ts';

export interface EndCtx {
  end: End;
  /** Where the handle rests when the press begins. */
  start: number;
  /** Where it may rest (row.ts's stops). */
  stops: readonly number[];
  /** The column under a point across the stack, or null off the columns. */
  colAt(x: number): number | null;
  /** The bar's place with this end at a column (row.ts's endSet), or null when that changes nothing or cannot be said. */
  setAt(at: number): PlaceSet | null;
}

export interface EndState {
  at: number;
}

/** What the handle draws: where it rests now. */
export interface EndView {
  at: number;
  dragging: boolean;
}

export const endAdapter: Adapter<EndState, EndCtx> = {
  down(d, ctx) {
    if (d.kind === 'mouse' && d.button !== 0) return null;
    return [{ at: ctx.start }, [{ do: 'capture' }, { do: 'prevent' }, { do: 'focus' }, { do: 'view', view: { at: ctx.start, dragging: true } satisfies EndView }]];
  },
  on(s, e, ctx) {
    if (e.type === 'move') {
      const col = ctx.colAt(e.x);
      const at = col === null ? null : snap(ctx.stops, col, ctx.end);
      if (at === null || at === s.at) return [s, []];
      const set = at === ctx.start ? null : ctx.setAt(at);
      // Back where it began: drawn there, and nothing is waiting from it. A rest the set cannot say is not taken.
      if (at !== ctx.start && set === null) return [s, []];
      const effects: Effect[] = [{ do: 'view', view: { at, dragging: true } satisfies EndView }];
      if (set) effects.push({ do: 'give', value: set, end: false });
      return [{ at }, effects];
    }
    if (e.type === 'up') {
      const set = s.at === ctx.start ? null : ctx.setAt(s.at);
      const effects: Effect[] = [{ do: 'view', view: { at: s.at, dragging: false } satisfies EndView }];
      if (set) effects.push({ do: 'give', value: set, end: true });
      return [s, effects];
    }
    return [s, []];
  },
};
