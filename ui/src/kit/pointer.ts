// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A pointer press on a control, with plain pointer events: the control's
// onPointerDown starts it with a pure adapter (a reducer from the pointer's
// events to effects: swipe.ts, barEnd.ts, tapHold.ts, usePointerDrag's
// rule), and the window's move, up and cancel drive it until it ends. A
// drag captures the pointer on its element (setPointerCapture). The window
// losing focus, Escape, or the control going inert or away ends it,
// abandoned: what it gave its values is cancelled.

import { useCallback, useEffect, useRef } from 'react';

export interface Point {
  x: number;
  y: number;
}

export type Kind = 'mouse' | 'touch' | 'pen';

/** What an adapter starts from: the pointer's own down. */
export interface Down extends Point {
  kind: Kind;
  button: number;
}

/**
 * A later event of the press. touchmove: the browser has decided whether the touch is its scroll. An up's inside:
 * it landed on the control's element (a release elsewhere, before any drag, is not the control's tap).
 */
export type PressEvent = { type: 'move'; x: number; y: number } | { type: 'up'; x: number; y: number; inside: boolean } | { type: 'touchmove' };

/** What an adapter asks for. */
export type Effect =
  /** A value for the press's value `to` (0 when absent): a step, or the end. */
  | { do: 'give'; to?: number; value: unknown; end: boolean }
  /** The gesture is given up (a scroll). */
  | { do: 'abandon' }
  | { do: 'capture' }
  | { do: 'prevent' }
  | { do: 'focus' }
  /** What the control draws (dragging, how far a card is drawn aside). */
  | { do: 'view'; view: unknown };

/** A pure reducer. down is null when the pointer is not its gesture (a mouse's right button). */
export interface Adapter<S, C> {
  down(d: Down, ctx: C): [S, Effect[]] | null;
  on(state: S, e: PressEvent, ctx: C): [S, Effect[]];
}

/** A value a press feeds (useDragValue's). */
export interface Fed {
  change(v: never): void;
  commit(v: never): void;
  cancel?(): void;
}

export type How = 'release' | 'abandon';

export interface PressSpec<S, C> {
  adapter: Adapter<S, C>;
  ctx: C;
  /** The values it feeds, by an effect's `to`. */
  values?: readonly Fed[] | undefined;
  /** The element the pointer is captured on (the event's currentTarget by default). */
  el?: Element | null | undefined;
  view?: ((v: unknown) => void) | undefined;
  focus?: (() => void) | undefined;
  /** Told last, when the press has ended. */
  ended?: ((how: How) => void) | undefined;
}

/** A press under way. */
export interface Press {
  abandon(): void;
  /** A timer stopped when the press ends (a hold's). */
  timer(fn: () => void, ms: number): void;
  readonly over: boolean;
}

interface Live extends Press {
  el: Element | null;
}

const presses = new Set<Live>();

/**
 * escapePress ends every press under way, abandoned; whether there was one (Escape's first rule at a desk, the
 * link lost, a screen's work put on).
 */
export function escapePress(): boolean {
  const any = presses.size > 0;
  for (const p of [...presses]) p.abandon();
  return any;
}

/** pressesWithin: a press under way on an element inside root. */
export function pressesWithin(root: { contains(n: Node): boolean }): boolean {
  return [...presses].some((p) => !!p.el && root.contains(p.el));
}

/** abandonWithin ends every press on an element inside root. */
export function abandonWithin(root: { contains(n: Node): boolean }): void {
  for (const p of [...presses]) if (p.el && root.contains(p.el)) p.abandon();
}

type DownEvent = { pointerId: number; pointerType: string; button: number; clientX: number; clientY: number; currentTarget: EventTarget | null; preventDefault(): void };

/** startPress starts a press from a pointerdown, or returns null when the adapter does not take it. */
export function startPress<S, C>(e: DownEvent, spec: PressSpec<S, C>): Press | null {
  const kind: Kind = e.pointerType === 'mouse' ? 'mouse' : e.pointerType === 'pen' ? 'pen' : 'touch';
  const started = spec.adapter.down({ x: e.clientX, y: e.clientY, kind, button: e.button }, spec.ctx);
  if (!started) return null;
  const el = spec.el ?? (e.currentTarget instanceof Element ? e.currentTarget : null);
  const id = e.pointerId;
  let state = started[0];
  let over = false;
  let captured = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const gave = new Set<Fed>();
  const win = typeof window === 'undefined' ? null : window;

  const finish = (how: How) => {
    if (over) return;
    over = true;
    presses.delete(press);
    for (const t of timers) clearTimeout(t);
    win?.removeEventListener('pointermove', move, true);
    win?.removeEventListener('pointerup', up, true);
    win?.removeEventListener('pointercancel', cancel, true);
    win?.removeEventListener('blur', blur);
    win?.removeEventListener('keydown', key, true);
    el?.removeEventListener('touchmove', touchmove);
    el?.removeEventListener('lostpointercapture', lost);
    if (how === 'abandon') for (const f of gave) f.cancel?.();
    spec.ended?.(how);
  };
  const apply = (effects: readonly Effect[], dom?: { preventDefault(): void }) => {
    for (const f of effects) {
      if (over) return;
      switch (f.do) {
        case 'give': {
          const v = spec.values?.[f.to ?? 0];
          if (!v) break;
          if (f.end) {
            gave.delete(v);
            v.commit(f.value as never);
          } else {
            gave.add(v);
            v.change(f.value as never);
          }
          break;
        }
        case 'abandon':
          return finish('abandon');
        case 'capture':
          try {
            (el as HTMLElement | null)?.setPointerCapture?.(id);
            captured = !!el;
          } catch {
            // A pointer the browser no longer has: its cancel or up follows.
          }
          break;
        case 'prevent':
          dom?.preventDefault();
          break;
        case 'focus':
          spec.focus?.();
          break;
        case 'view':
          spec.view?.(f.view);
          break;
      }
    }
  };
  const deliver = (ev: PressEvent, dom?: { preventDefault(): void }) => {
    if (over) return;
    const [s, effects] = spec.adapter.on(state, ev, spec.ctx);
    state = s;
    apply(effects, dom);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    if (ev.pointerType === 'mouse' && ev.buttons === 0) return finish('abandon'); // a release the page never saw
    deliver({ type: 'move', x: ev.clientX, y: ev.clientY }, ev);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    const t = ev.target as Node | null;
    const inside = !!el && !!t && (el === t || el.contains(t));
    deliver({ type: 'up', x: ev.clientX, y: ev.clientY, inside }, ev);
    finish('release');
  };
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === id) finish('abandon');
  };
  const lost = (ev: Event) => {
    if (captured && (ev as PointerEvent).pointerId === id) finish('abandon');
  };
  const blur = () => finish('abandon');
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    finish('abandon');
  };
  const touchmove = () => deliver({ type: 'touchmove' });

  const press: Live = {
    el,
    abandon: () => finish('abandon'),
    timer(fn, ms) {
      if (over) return;
      const t = setTimeout(() => {
        timers.delete(t);
        if (!over) fn();
      }, ms);
      timers.add(t);
    },
    get over() {
      return over;
    },
  };
  presses.add(press);
  win?.addEventListener('pointermove', move, true);
  win?.addEventListener('pointerup', up, true);
  win?.addEventListener('pointercancel', cancel, true);
  win?.addEventListener('blur', blur);
  win?.addEventListener('keydown', key, true);
  el?.addEventListener('touchmove', touchmove, { passive: true });
  el?.addEventListener('lostpointercapture', lost);
  apply(started[1], e);
  return over ? null : press;
}

/**
 * usePress: a control's starter of presses. One press at a time; it ends, abandoned, when the control goes inert
 * or away. A press is not started while inert.
 */
export function usePress(inert = false): <S, C>(e: DownEvent, spec: PressSpec<S, C>) => Press | null {
  const cur = useRef<Press | null>(null);
  const off = useRef(inert);
  off.current = inert;
  useEffect(() => {
    if (inert) cur.current?.abandon();
  }, [inert]);
  useEffect(() => () => cur.current?.abandon(), []);
  return useCallback((e, spec) => {
    if (off.current) return null;
    if (cur.current && !cur.current.over) return null; // a second pointer takes nothing from the first
    cur.current = startPress(e, spec);
    return cur.current;
  }, []);
}
