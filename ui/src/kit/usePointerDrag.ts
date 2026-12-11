// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// usePointerDrag: the one hook for a control dragged by a pointer that is
// not a native range: the color wheel, the dial, a band's handles and the
// band itself. The element has touch-action: pan-y, so the browser decides
// whether a touch is its scroll: it sends no touchmove until a finger has
// left its slop, and on that first touchmove it either takes the touch
// (pointercancel) or leaves it to the page. So for a touch or a pen nothing
// is reported until the browser has decided; a lift with no touchmove is a
// tap. A mouse press is a click until it has moved more than SLACK pixels.
// A cancel after a drag started abandons it: nothing it reached is kept.

import { useRef, type PointerEvent } from 'react';
import { usePress, type Adapter, type Effect, type Fed, type Kind, type Point } from './pointer.ts';

export type { Point } from './pointer.ts';

/** What the control does with the pointer's position at this event. */
export type Action = 'start' | 'move' | 'end' | 'tap';

type Phase = 'pressing' | 'waiting' | 'moved' | 'dragging';

/** How far a mouse may move, pressed, and still be a click (CSS pixels). */
export const SLACK = 4;

interface DragState<D> {
  phase: Phase;
  kind: Kind;
  from: Point;
  data: D | undefined;
}

/** What an action at a point does: the values it gives (effects), and what it keeps for later (data). */
export type Act<D> = (a: Action, p: Point, from: Point, data: D | undefined) => { effects: Effect[]; data?: D | undefined };

/** The rule as a press's adapter: the wheel's, the dial's, the bands'. */
export function dragAdapter<D>(): Adapter<DragState<D>, { act: Act<D> }> {
  const act = (s: DragState<D>, a: Action, p: Point, ctx: { act: Act<D> }, phase: Phase): [DragState<D>, Effect[]] => {
    const r = ctx.act(a, p, s.from, s.data);
    const next = { ...s, phase, ...('data' in r ? { data: r.data } : {}) };
    return [next, a === 'start' ? [{ do: 'capture' }, ...r.effects] : r.effects];
  };
  return {
    down(d) {
      if (d.button !== 0) return null;
      const from = { x: d.x, y: d.y };
      const mouse = d.kind === 'mouse';
      return [{ phase: mouse ? 'pressing' : 'waiting', kind: d.kind, from, data: undefined }, mouse ? [{ do: 'prevent' }] : []];
    },
    on(s, e, ctx) {
      if (e.type === 'touchmove') return [s.phase === 'waiting' ? { ...s, phase: 'moved' } : s, []];
      const p = { x: e.x, y: e.y };
      if (e.type === 'up') {
        if (s.phase === 'dragging') return act(s, 'end', p, ctx, 'pressing');
        // A tap, where it was let go on the control: a release elsewhere is not the control's.
        if (e.inside && (s.phase === 'pressing' || s.phase === 'waiting')) return act(s, 'tap', p, ctx, 'pressing');
        return [s, []];
      }
      if (s.phase === 'dragging') return act(s, 'move', p, ctx, 'dragging');
      const far = Math.hypot(p.x - s.from.x, p.y - s.from.y) > SLACK;
      if ((s.phase === 'pressing' && far) || s.phase === 'moved') return act(s, 'start', p, ctx, 'dragging');
      return [s, []];
    },
  };
}

export interface PointerDragOptions<D> {
  /** No press starts while inert, and one under way is abandoned. */
  inert?: boolean | undefined;
  /** What an action at a point does (read when called). */
  act: Act<D>;
  /** The values it feeds, by an effect's `to`. */
  values: readonly Fed[];
  /** What a view effect draws. */
  view?: ((v: unknown) => void) | undefined;
  /** Told when the press has ended (to draw it ended). */
  ended?: (() => void) | undefined;
}

export function usePointerDrag<D = undefined>(o: PointerDragOptions<D>) {
  const opts = useRef(o);
  opts.current = o;
  const start = usePress(!!o.inert);
  const adapter = useRef(dragAdapter<D>()).current;
  const ctx = useRef({ act: ((a, p, from, data) => opts.current.act(a, p, from, data)) as Act<D> }).current;
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) =>
      void start(e, {
        adapter,
        ctx,
        values: opts.current.values,
        view: (v) => opts.current.view?.(v),
        ended: () => opts.current.ended?.(),
      }),
  };
}
