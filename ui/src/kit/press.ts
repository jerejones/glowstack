// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The one owner of a pointer (decision 29). The contract:
//
// A PRESS is one pointer from its pointerdown to its end, made by the
// document's capture pointerdown, one per pointer id, at module level and
// outside React. Its listeners (the document's capture pointerdown, move,
// up, cancel and lostpointercapture, and the window's blur) are installed
// once, before any control can take input. A press holds the pointer's
// identity (its id and a generation no other press shares), where it went
// down and where it is now, whether it is over, its claim, and its timers.
// Nothing else in the kit stores a pointer id.
//
// A CLAIM is a control taking a press, in its own onPointerDown (the
// browser has done the targeting): the control gives its adapter, the
// adapter's context (the control's geometry and mapping, read when called),
// and the settings it feeds. The owner refuses a claim on a press that is
// over or already claimed, on a control with no permit (the guard's,
// gestures.ts), on a control that already has a live claim, or when the
// adapter says the pointer is not its gesture. Each setting is BOUND at the
// claim, before any value: ending the press reaches the setting, and the
// sender behind it, whether or not a value has been given. The binding is
// held where the queue is: the setting asks the sender behind it for its
// key ('claim', api/sender.ts), and one gesture holds a sender's key at a
// time, whatever settings feed it; a claim whose key another live gesture
// holds is refused. A binding that has ended is inert: an old press can
// neither give nor retire anything of a newer one's, on the same setting or
// the same key. The claim holds the guard's PERMIT itself (a function, not
// a boolean taken once): a render that makes the claimant inert voids it
// there.
//
// DELIVERY: the owner's listeners look the press up and call its adapter,
// a pure reducer from (state, event) to (state, effects), whose state lives
// in the claim. Controls have no move, up, cancel or lost-capture handler.
// The owner carries out the effects: a value given to a setting, the
// pointer captured, the default prevented, focus, what the control draws,
// or the gesture abandoned. After each effect, which can run application
// code, it checks that the press is still live before the next. Live means
// not over and its permit holding: delivery, each effect, its timers and
// (through its settings' Leases) the sender's handing on and firing of its
// steps all ask it, and a delivery that finds the permit void ends the
// press there.
//
// The ONE ENDING is finish(press, how), idempotent. On the pointer's own
// release the adapter is given the up first (its last word, which may end
// the value); then, for every ending, the press is marked over, its timers
// stop, its adapter's state is dropped (its claim stays as a tombstone, so
// over is the one gate, until the next pointerdown sweeps it away), every
// setting it fed is lapsed (a value never ended is retired: the sender is
// told 'cancel'), and only once all have, their subscribers are told; last
// the control is told. It is called for:
//
//   the pointer's own pointerup           release
//   its pointercancel                     abandon
//   its lostpointercapture while it lives abandon (after its up, it is gone)
//   a mouse move with no button down      abandon (a release never seen)
//   a pointerdown with the same id        abandon, then a new press
//   the window's blur                     abandon, every press; and every
//                                         setting holding a typed value
//   the link lost                         abandon, every press; and every
//                                         setting holding a value: the
//                                         store's own transition calls it,
//                                         before any subscriber is told
//   the claimant's permit void            abandon, at its next delivery
//                                         (and nothing of it acts before)
//   the claimant inert or unmounted       abandon (useGated, at commit:
//                                         the tidy-up; the permit holds it
//                                         from the render on)
//
// Correctness never waits on a passive effect, a timer or a later pointer
// event. Keys and typed fields have no press: a key's step is a completed
// change (setting.ts's complete), a typed field holds its own value.

import { lapseAll, FEED, type Binding, type Setting } from './setting.ts';

export interface Point {
  x: number;
  y: number;
}

export type Kind = 'mouse' | 'touch' | 'pen';

/** What a claim's adapter starts from: the press's own pointerdown. */
export interface Down extends Point {
  kind: Kind;
  button: number;
}

/**
 * A pointer event of a claimed press, delivered by the owner. touchmove: the browser has decided whether
 * the touch is its scroll. An up's inside: it landed on the claimed element, or on the element the owner
 * captured the pointer on; a release elsewhere (a mouse let go off the control before any drag began) is
 * not the control's tap.
 */
export type PressEvent = { type: 'move'; x: number; y: number } | { type: 'up'; x: number; y: number; inside: boolean } | { type: 'touchmove' };

/** What an adapter asks the owner to do. */
export type Effect =
  /** A value for the claim's setting `to` (0 when absent): a step, or the end. */
  | { do: 'give'; to?: number; value: unknown; end: boolean }
  /** The gesture is given up (a scroll): finish(press, 'abandon'). */
  | { do: 'abandon' }
  | { do: 'capture' }
  | { do: 'prevent' }
  | { do: 'focus' }
  /** What the control draws (dragging, how far a card is drawn aside, a band chosen): the control's view callback. */
  | { do: 'view'; view: unknown };

/** An adapter: a pure reducer. down is null when the pointer is not its gesture (a mouse's right button, a part that owns its touches). */
export interface Adapter<S, C> {
  down(d: Down, ctx: C): [S, Effect[]] | null;
  on(state: S, e: PressEvent, ctx: C): [S, Effect[]];
}

/** What a control claims a press with. */
export interface ClaimSpec<S, C> {
  adapter: Adapter<S, C>;
  ctx: C;
  /** The settings it feeds: bound now, lapsed when the press ends. */
  settings?: readonly Setting<any>[] | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The element the pointer is captured on. */
  el?: Element | null | undefined;
  /** The control's own drawing of a view effect. */
  view?: ((v: unknown) => void) | undefined;
  focus?: (() => void) | undefined;
  /** Told last, when the press has ended (to draw it ended). */
  ended?: ((how: How) => void) | undefined;
}

export type How = 'release' | 'abandon';

interface Claim {
  token: object;
  adapter: Adapter<unknown, unknown>;
  ctx: unknown;
  state: unknown;
  bound: Binding<unknown>[];
  spec: ClaimSpec<unknown, unknown>;
}

interface Press {
  readonly id: number;
  readonly gen: number;
  readonly kind: Kind;
  readonly button: number;
  down: Point;
  last: Point;
  over: boolean;
  claim: Claim | null;
  /** The guard's permit for this press on its claimant, asked whenever the press acts (a render that makes the claimant inert voids it). */
  permitted: () => boolean;
  timers: Set<unknown>;
  /** The element the owner captured the pointer on, once it has (its loss, while the press lives, abandons it). */
  captured: EventTarget | null;
}

/** The page's events the owner hears, and its clock for a claim's timers. */
export interface PressSources {
  doc: EventTarget;
  win: EventTarget;
  clock?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(t: unknown): void } | undefined;
}

export interface Presses {
  /**
   * claim: the control (token) takes the press of pointerId for spec, if it may (permitted: the guard's
   * permit for this pointer on this control). dom: the pointerdown event, for an adapter's prevent.
   */
  claim<S, C>(pointerId: number, token: object, permitted: () => boolean, spec: ClaimSpec<S, C>, dom?: { preventDefault(): void }): boolean;
  /** A touchmove on the control's element (it has no pointer id): delivered to the control's live press. */
  touchmove(token: object): void;
  /** The control went inert, or away: its press ends, abandoned. */
  abandonOn(token: object): void;
  /** The link is lost: every press ends, abandoned, and every setting holding a value lapses. */
  abandonAll(): void;
  /** Escape: every claimed press still live ends, abandoned; whether there was one. A pointer down on nothing is not a gesture, and is left. */
  abandonClaimed(): boolean;
  /** A timer of the control's live press (a held stepper's): stopped when the press ends. Its own stop, or null when there is no live press. */
  timer(token: object, fn: () => void, ms: number): (() => void) | null;
  /** Whether the control has a live press (a hold's touch is its own until it lifts). */
  holding(token: object): boolean;
  /** Whether a live press is claimed on an element inside root (a list editor's strip, its rows' steppers). */
  within(root: { contains(n: Node): boolean }): boolean;
  /** End every press claimed on an element inside root, abandoned (another hand changed what they change). */
  abandonWithin(root: { contains(n: Node): boolean }): void;
  /** Stop listening (tests). */
  stop(): void;
}

type PtrEvent = Event & { pointerId?: number; pointerType?: string; button?: number; buttons?: number; clientX?: number; clientY?: number };
const kindOf = (t: string | undefined): Kind => (t === 'mouse' ? 'mouse' : t === 'pen' ? 'pen' : 'touch');

/** The page's owners (one, in the app; a test's each): what abandonEverywhere reaches. */
const owners = new Set<Presses>();

/** Who is told of each press claimed, by the element it was claimed on (onPressClaimed). */
const claimed = new Set<(el: Element | null) => void>();

/**
 * onPressClaimed tells fn of every press as it is claimed, with the element it was claimed on, before the press gives
 * anything: the beginning of an interaction there (a list editor's record of what it sent, kit/members.ts: K2c after
 * K2b review 1, M3). Its stop is returned.
 */
export function onPressClaimed(fn: (el: Element | null) => void): () => void {
  claimed.add(fn);
  return () => claimed.delete(fn);
}

/** pressesWithin says whether any owner has a live press claimed on an element inside root. */
export function pressesWithin(root: { contains(n: Node): boolean }): boolean {
  return [...owners].some((o) => o.within(root));
}

/** abandonWithin ends every press claimed on an element inside root, in every owner (decision 31's addendum, item 3). */
export function abandonWithin(root: { contains(n: Node): boolean }): void {
  for (const o of [...owners]) o.abandonWithin(root);
}

/**
 * abandonEverywhere ends every press and every setting holding a value, abandoned, as the link's loss does: called
 * at the source of a try-on's lock (app/lock.ts: an end of this screen's work, a Put on), so nothing of a gesture
 * begun before it is sent after, a step waiting in a queue included.
 */
export function abandonEverywhere(): void {
  for (const o of [...owners]) o.abandonAll();
  lapseAll();
}

/**
 * escapePress is the first rule of Escape at a desk, for every screen's key dispatcher (the studio's and the show
 * editor's): "Escape undoes one thing, the innermost first: a drag in progress". When a control's press is live, it
 * ends abandoned through its owner (what it holds is retired; its release, later, is no one's and sends nothing),
 * and the key does nothing else; true when it did. With no press live it does nothing, and Escape goes on to the
 * next innermost thing.
 */
export function escapePress(): boolean {
  let any = false;
  for (const o of [...owners]) any = o.abandonClaimed() || any;
  return any;
}

export function createPresses({ doc, win, clock = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) } }: PressSources): Presses {
  const byId = new Map<number, Press>();
  const byToken = new Map<object, Press>();
  let gens = 0;

  // over is the one gate: an ended press stays where it is found, its adapter's state dropped (until the
  // next pointerdown sweeps it away), and nothing reaches its adapter, its settings or its timers once it
  // is set.
  const finish = (p: Press, how: How) => {
    if (p.over) return;
    p.over = true;
    for (const t of p.timers) clock.clearTimeout(t);
    p.timers.clear();
    const c = p.claim;
    if (!c) return;
    // Its adapter's state is dropped; its claim stays, a tombstone, so over stays the one gate (until the
    // next pointerdown sweeps it away).
    c.state = undefined;
    // Every setting it fed first, each retiring what it has not sent; then, once all of them have, their
    // subscribers are told (a press feeding two settings, Eyes up's: none is told while another still holds a
    // value); then the control.
    const tells: (() => void)[] = [];
    for (const b of c.bound) b.lapse(how, (t) => tells.push(t));
    for (const t of tells) t();
    c.spec.ended?.(how);
  };

  // Live: not over, its permit still holds, and every setting it feeds is still bound to it (a setting lapsed
  // by its instance's unmount, or whose Lease its sender revoked as its screen left, has let it go). The one
  // test of everything a press does: delivery, each effect, its timers, and (through its settings' Leases) the
  // sender's firing of its steps.
  const live = (p: Press) => !p.over && p.permitted() && (p.claim?.bound.every((b) => b.live()) ?? true);

  const apply = (p: Press, effects: readonly Effect[], dom?: { preventDefault(): void }) => {
    for (const f of effects) {
      if (!live(p)) return; // an effect before this one ended the press: nothing more of it
      const c = p.claim;
      if (!c) return;
      switch (f.do) {
        case 'give':
          c.bound[f.to ?? 0]?.give(f.value, f.end);
          break;
        case 'abandon':
          finish(p, 'abandon');
          return;
        case 'capture':
          try {
            const el = c.spec.el as (Element & { setPointerCapture?: (id: number) => void }) | null | undefined;
            el?.setPointerCapture?.(p.id);
            if (el) p.captured = el;
          } catch {
            // A pointer the browser no longer has: its cancel or up follows.
          }
          break;
        case 'prevent':
          dom?.preventDefault();
          break;
        case 'focus':
          c.spec.focus?.();
          break;
        case 'view':
          c.spec.view?.(f.view);
          break;
      }
    }
  };

  const deliver = (p: Press, e: PressEvent, dom?: { preventDefault(): void }) => {
    const c = p.claim;
    if (!c || p.over) return;
    // Its permit void (the claimant went inert in a render React has not committed yet), or a setting it feeds
    // let go of it (its destination changed): it ends here, and its adapter hears nothing more.
    if (!live(p)) return finish(p, 'abandon');
    const [state, effects] = c.adapter.on(c.state, e, c.ctx);
    c.state = state;
    apply(p, effects, dom);
  };

  const at = (e: PtrEvent): Point => ({ x: e.clientX ?? 0, y: e.clientY ?? 0 });

  const down = (e: Event) => {
    const ev = e as PtrEvent;
    const id = ev.pointerId ?? 0;
    const old = byId.get(id);
    if (old) finish(old, 'abandon'); // the same pointer down again: its lift was never seen
    for (const [k, q] of byId) if (q.over) byId.delete(k);
    for (const [k, q] of byToken) if (q.over) byToken.delete(k);
    const p: Press = { id, gen: ++gens, kind: kindOf(ev.pointerType), button: ev.button ?? 0, down: at(ev), last: at(ev), over: false, claim: null, permitted: () => true, timers: new Set(), captured: null };
    byId.set(id, p);
  };
  const move = (e: Event) => {
    const ev = e as PtrEvent;
    const p = byId.get(ev.pointerId ?? 0);
    if (!p) return;
    if (p.kind === 'mouse' && ev.buttons === 0) return finish(p, 'abandon'); // a release the page never saw
    p.last = at(ev);
    deliver(p, { type: 'move', ...p.last }, ev);
  };
  const up = (e: Event) => {
    const ev = e as PtrEvent;
    const p = byId.get(ev.pointerId ?? 0);
    if (!p) return;
    p.last = at(ev);
    const el = p.claim?.spec.el as (Node & { contains?: (n: Node) => boolean }) | null | undefined;
    const target = e.target as Node | null;
    const inside = (p.captured !== null && target === p.captured) || (!!el && !!target && (el === target || !!el.contains?.(target)));
    deliver(p, { type: 'up', ...p.last, inside }, ev); // its last word
    finish(p, 'release');
  };
  const cancel = (e: Event) => {
    const p = byId.get((e as PtrEvent).pointerId ?? 0);
    if (p) finish(p, 'abandon');
  };
  // Only the capture the owner took, lost while the press lives: a browser's implicit capture of a touch,
  // moved to the control's element when the owner captures it there, is not an ending.
  const lost = (e: Event) => {
    const p = byId.get((e as PtrEvent).pointerId ?? 0);
    if (p && p.captured !== null && e.target === p.captured) finish(p, 'abandon');
  };
  const blur = () => {
    for (const p of [...byId.values()]) finish(p, 'abandon');
    lapseAll();
  };
  // Escape, on every shell (K2b, item 3): with a claimed press live, it ends that press (escapePress's rule) and
  // this keypress is consumed, before a sheet, a dialog or a control acts on it; with none it does nothing and the
  // key goes on. The document's capture, so the owner hears it before anything inside the page (a dispatcher on the
  // window's capture, the studio's, hears it before this and asks escapePress itself).
  const escape = (e: Event) => {
    if ((e as KeyboardEvent).key !== 'Escape') return;
    if (!self.abandonClaimed()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const capture = { capture: true };
  doc.addEventListener('keydown', escape, capture);
  doc.addEventListener('pointerdown', down, capture);
  doc.addEventListener('pointermove', move, capture);
  doc.addEventListener('pointerup', up, capture);
  doc.addEventListener('pointercancel', cancel, capture);
  doc.addEventListener('lostpointercapture', lost, capture);
  win.addEventListener('blur', blur);

  const self: Presses = {
    claim(pointerId, token, permitted, spec, dom) {
      const p = byId.get(pointerId);
      if (!p || p.over || p.claim || !permitted()) return false;
      const held = byToken.get(token);
      if (held && live(held)) return false; // a second pointer takes nothing from the first
      if (held) finish(held, 'abandon'); // a press no longer live (its settings let go of it) gives way
      const started = spec.adapter.down({ ...p.down, kind: p.kind, button: p.button }, spec.ctx);
      if (!started) return false;
      // Binding runs application code (each setting's claim of its key, the sender behind it), and an ending
      // can come from inside it (a blur): after each bind the press is asked again (review 7, S1). Refused, or
      // ended or without its permit now, everything bound is let go (nothing was given: a release ends each
      // binding and sends nothing), and the press is not claimed.
      const bound: Binding<unknown>[] = [];
      for (const s of spec.settings ?? []) {
        const b = s[FEED].bind(p.gen, () => live(p));
        if (b) bound.push(b as Binding<unknown>);
        if (b && !p.over && permitted()) continue;
        for (const x of bound) x.lapse('release');
        return false;
      }
      p.permitted = permitted;
      p.claim = { token, adapter: spec.adapter as Adapter<unknown, unknown>, ctx: spec.ctx, state: started[0], bound, spec: spec as ClaimSpec<unknown, unknown> };
      byToken.set(token, p);
      // An interaction begins on spec.el (onPressClaimed), before the press gives anything.
      for (const f of [...claimed]) f(spec.el ?? null);
      apply(p, started[1], dom);
      return true;
    },
    touchmove(token) {
      const p = byToken.get(token);
      if (p) deliver(p, { type: 'touchmove' });
    },
    abandonOn(token) {
      const p = byToken.get(token);
      if (p) finish(p, 'abandon');
    },
    abandonAll() {
      for (const p of [...byId.values()]) finish(p, 'abandon');
      lapseAll();
    },
    abandonClaimed() {
      let any = false;
      for (const p of [...byId.values()]) {
        if (p.over || !p.claim) continue;
        any = true;
        finish(p, 'abandon');
      }
      return any;
    },
    timer(token, fn, ms) {
      const p = byToken.get(token);
      if (!p || p.over) return null;
      const t = clock.setTimeout(() => {
        p.timers.delete(t);
        if (live(p)) fn();
      }, ms);
      p.timers.add(t);
      return () => {
        if (p.timers.delete(t)) clock.clearTimeout(t);
      };
    },
    holding(token) {
      const p = byToken.get(token);
      return !!p && !p.over;
    },
    within(root) {
      return [...byToken.values()].some((p) => !p.over && !!p.claim?.spec.el && root.contains(p.claim.spec.el as unknown as Node));
    },
    abandonWithin(root) {
      for (const p of [...byToken.values()]) if (!p.over && p.claim?.spec.el && root.contains(p.claim.spec.el as unknown as Node)) finish(p, 'abandon');
    },
    stop() {
      owners.delete(self);
      doc.removeEventListener('keydown', escape, capture);
      doc.removeEventListener('pointerdown', down, capture);
      doc.removeEventListener('pointermove', move, capture);
      doc.removeEventListener('pointerup', up, capture);
      doc.removeEventListener('pointercancel', cancel, capture);
      doc.removeEventListener('lostpointercapture', lost, capture);
      win.removeEventListener('blur', blur);
    },
  };
  owners.add(self);
  return self;
}
