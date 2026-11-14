// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting: what a control shows and what it sends, for one value the
// house holds (decision 29). It is the value's side of a gesture, with no
// pointer in it: the press that drives it (press.ts) binds it when a
// control claims the press, gives it the values the control's adapter
// produces, and lapses it when the press ends. Nothing else can give it a
// pointer's value: the binding is reached only through FEED, which only
// press.ts uses (the source rule holds that).
//
// What it shows is heldValue.ts's rule: the server's value, except while a
// gesture holds one of its own; when the gesture ends, by any route, the
// server's value again at once.
//
// What it sends goes through the send its consumer gives (the one sender,
// api/sender.ts, behind it), with the phase of each value: a step (false;
// not sent for a setting that goes only on release), the end (true), or
// the gesture abandoned ('cancel': the sender retires what it has not
// sent). A lapse tells the send before it tells any subscriber, so nothing
// drawn in between can see a value the queue still holds.
//
// Three kinds of change reach it:
//
//   a press's     bound at the claim (bind), given values (give), lapsed
//                 by the press's one ending. One live binding at a time,
//                 on the setting and, through its claim, on the sender's
//                 key behind it (api/sender.ts: one gesture per key,
//                 whatever settings feed it); a binding that has ended is
//                 inert (its gives and lapses do nothing, and the sender
//                 takes nothing of it), so an old press cannot end a newer
//                 one's value
//   typed         a typed field's: each valid value a step (type), ended
//                 by leaving the field (typed(true)) or abandoned
//                 (typed('cancel')); the window's blur and the lost link
//                 abandon it too (press.ts's endings)
//   completed     one whole change with no gesture held (complete): a key's
//                 step on the native input, a value typed and applied, a
//                 choice
//
// A gesture's destination is fixed when it begins (WP7 review 7, M1): a
// press's binding, and typing, send to the send its consumer gave at the
// claim (at the first typed value), never to a later render's. And a
// setting has a destination identity (identify: for the studio's panel,
// the look's id, the same for a look on the house and for its edit). When
// the identity changes, whatever is held is the old destination's: the
// binding is void at once (identify is called in the render that shows
// the new subject, so the press's next event, and every step waiting in
// the sender behind it, finds it not live), the setting shows the new
// subject's server value in that same render, and settle(), at that
// render's commit, sends the old destination its cancel and tells the
// subscribers. Nothing later of that gesture feeds the new subject: the
// press ends at its next event (press.ts: a press whose binding is not
// live is not live), and the setting can be claimed afresh at once.
//
// Pure, so node --test runs it; useSetting.ts is the hook a screen makes
// one with.

import { IDLE, shown, step, type Held } from './heldValue.ts';
import { under, type Lease } from '../api/sender.ts';

/**
 * What a send is: a step of the gesture (false), its end (true), its abandonment ('cancel', nothing more is
 * sent), or its claim of the key it feeds ('claim', at the press's claim: nothing is sent; the sender
 * behind it binds the key, or refuses, api/sender.ts). Whatever passes a send on passes its phase on as
 * it is.
 */
export type Phase = boolean | 'cancel' | 'claim';

export interface SettingOptions<T> {
  send?: ((v: T, phase: Phase) => void) | undefined;
  /** The setting goes to the house only when the gesture ends. */
  release?: boolean | undefined;
}

/** The press side of a setting: what press.ts binds and gives. Not for controls. */
export interface Feed<T> {
  /**
   * Bind it to the press of generation gen, alive while that press lives: the binding, or null when the
   * setting has a live binding already, or the sender behind it refuses its key (another gesture holds it).
   */
  bind(gen: number, alive?: () => boolean): Binding<T> | null;
}

/** One press's binding of a setting. Inert once ended. */
export interface Binding<T> {
  readonly gen: number;
  /** A value of the press: a step (false) or its end (true). */
  give(v: T, end: boolean): void;
  /** Whether it still binds the setting: false once ended, or once the setting's identity changed under it. */
  live(): boolean;
  /**
   * The press ended: released (what it ended is sent already), or abandoned (what it holds is retired). Ends
   * the binding. later, when given, takes the telling of the subscribers, so a press feeding several settings
   * ends them all before any is told (press.ts's finish); without it they are told at once.
   */
  lapse(how: 'release' | 'abandon', later?: (tell: () => void) => void): void;
}

/** The key press.ts reaches a setting's feed by. Only press.ts imports it (tools/pointers.ts). */
export const FEED: unique symbol = Symbol('feed');

export interface Setting<T> {
  /** A gesture holds a value of its own (a press's, or a typed one). */
  readonly active: boolean;
  /** What to show, given the server's value. */
  shown(server: T): T;
  /** One whole change with no gesture held: sent as an end. */
  complete(v: T): void;
  /** A typed field's: a valid value typed (a step); typed(true) ends it with the last, typed('cancel') abandons it. */
  type(v: T): void;
  typed(how: true | 'cancel'): void;
  /** Told when what it shows may have changed (after the send is told). */
  subscribe(fn: () => void): () => void;
  /** A number that changes whenever it tells its subscribers (React's snapshot). */
  readonly version: number;
  /** Abandon whatever it holds (a press's binding, or typing): the window blurred, the link lost, it went inert or away. */
  lapse(): void;
  /**
   * The destination it shows and sends to now (any value, compared with Object.is). A different one voids
   * what is held at once, sending nothing (in the render that shows it); settle() then retires it (at commit).
   */
  identify(id: unknown): void;
  /** Send the cancel a change of identity left, and tell the subscribers; nothing when there is none. */
  settle(): void;
  readonly [FEED]: Feed<T>;
}

/** The settings that hold a value now: what the window's blur and the lost link abandon (press.ts). */
const holding = new Set<Setting<unknown>>();

/** lapseAll abandons every setting that holds a value: called by press.ts's endings for every press and every typed value. */
export function lapseAll(): void {
  for (const s of [...holding]) s.lapse();
}

let gens = 0;
/** A generation for a binding made outside press.ts (a typed gesture's own). */
const ownGen = () => --gens;

/**
 * createSetting makes a setting. opts is read at each call, so its owner
 * can hand its newest send.
 */
export function createSetting<T>(opts: () => SettingOptions<T>): Setting<T> {
  let h: Held<T> = IDLE;
  let bound: number | null = null; // the generation of the live binding, if any
  // The live press binding's send, under its Lease (api/sender.ts): its values are that gesture's.
  let gesture: ((v: T, phase: Phase) => void) | null = null;
  // The server's value as last shown: what the claim names its key with (any value names it).
  let known: T | undefined;
  // The destination identity (identify), and the retiring a change of it left for settle().
  const UNSET = {};
  let at: unknown = UNSET;
  let left: (() => void) | null = null;
  // Typing's send, fixed at its first value, as a press's is at its claim.
  let typing: ((v: T, phase: Phase) => void) | null = null;
  const subs = new Set<() => void>();
  let version = 0;
  const tell = () => {
    version++;
    for (const fn of [...subs]) fn();
  };
  const set = (next: Held<T>) => {
    h = next;
    if (h.active) holding.add(self as Setting<unknown>);
    else holding.delete(self as Setting<unknown>);
  };
  /**
   * abandon ends what is held: the send is told first ('cancel', as the gesture's own, while it still holds
   * its key), then the binding ends, then the subscribers are told.
   */
  const abandon = (later: (tell: () => void) => void = (t) => t()) => {
    const was = h;
    const send = gesture ?? typing ?? ((v: T, p: Phase) => opts().send?.(v, p));
    set(IDLE);
    if (was.active) send(was.local as T, 'cancel');
    bound = null;
    gesture = null;
    typing = null;
    later(tell);
  };
  const self: Setting<T> = {
    get active() {
      return h.active;
    },
    shown: (server) => {
      known = server;
      return shown(h, server);
    },
    complete(v) {
      opts().send?.(v, true);
      tell();
    },
    type(v) {
      if (bound !== null && bound > 0) return; // a press holds it: typing is not this gesture
      if (bound === null) {
        bound = ownGen();
        const dest = opts().send;
        typing = (x: T, p: Phase) => dest?.(x, p);
      }
      set(step(h, { type: 'move', value: v }));
      if (!opts().release) typing?.(v, false);
      tell();
    },
    typed(how) {
      if (bound === null || bound > 0) return;
      if (how === 'cancel') return abandon();
      const was = h;
      const send = typing;
      bound = null;
      typing = null;
      set(IDLE);
      if (was.active) send?.(was.local as T, true);
      tell();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    get version() {
      return version;
    },
    lapse() {
      if (bound !== null || h.active) abandon();
    },
    identify(id) {
      if (at === UNSET || Object.is(at, id)) {
        at = id;
        return;
      }
      at = id;
      if (bound === null && !h.active) return;
      // What is held is the old destination's: void now (nothing is sent in a render), retired at settle().
      const was = h;
      const value = (was.active ? was.local : known) as T; // a claim with no value yet names its key by the server's
      const send = gesture ?? typing;
      set(IDLE);
      bound = null;
      gesture = null;
      typing = null;
      const before = left;
      left = () => {
        before?.();
        if (send) send(value, 'cancel');
      };
    },
    settle() {
      const l = left;
      left = null;
      if (!l) return;
      l();
      tell();
    },
    [FEED]: {
      bind(gen, alive = () => true) {
        if (bound !== null) return null; // one live binding: a press, or typing
        bound = gen;
        const live = () => bound === gen;
        // The gesture's Lease of its key, in the sender behind this setting (decision 29, item 5); the sender
        // revokes it when its screen leaves (api/sender.ts, leave).
        const lease: Lease = { live: () => live() && alive() && !lease.revoked, refused: false, revoked: false };
        // Its destination, fixed now (review 7, M1): a later render's send is not this gesture's.
        const dest = opts().send;
        const send = (v: T, p: Phase) => under(lease, () => dest?.(v, p));
        send(known as T, 'claim');
        if (lease.refused) {
          bound = null; // another gesture holds the key: this press feeds nothing
          return null;
        }
        gesture = send;
        return {
          gen,
          live: () => live() && !lease.revoked,
          give(v, end) {
            if (!live()) return; // an ended binding is inert
            if (end) {
              set(IDLE);
              send(v, true);
            } else {
              set(step(h, { type: 'move', value: v }));
              if (!opts().release) send(v, false);
            }
            tell();
          },
          lapse(_how, later = (t) => t()) {
            if (!live()) return;
            // Abandoned, or released with a value still held and never ended: nothing of it is committed. A
            // release that ended its value holds nothing: it only ends the binding.
            abandon(later);
          },
        };
      },
    },
  };
  return self;
}

/**
 * derive is a setting of a part of another (the color wheel's point of a
 * color, the warm strip's percent of it): put makes the whole from the
 * part and the whole as it is now. Its press binds the whole: one press at
 * a time for all of its parts.
 */
export function derive<T, U>(whole: Setting<T>, put: (part: U) => T): Setting<U> {
  return {
    get active() {
      return whole.active;
    },
    shown: (server) => server,
    complete: (v) => whole.complete(put(v)),
    type: (v) => whole.type(put(v)),
    typed: (how) => whole.typed(how),
    subscribe: (fn) => whole.subscribe(fn),
    get version() {
      return whole.version;
    },
    lapse: () => whole.lapse(),
    identify: (id) => whole.identify(id),
    settle: () => whole.settle(),
    [FEED]: {
      bind(gen, alive) {
        const b = whole[FEED].bind(gen, alive);
        if (!b) return null;
        return { gen, live: b.live, give: (v, end) => b.give(put(v), end), lapse: b.lapse };
      },
    },
  };
}
