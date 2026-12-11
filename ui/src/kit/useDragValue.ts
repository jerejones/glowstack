// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A dragged value: the control shows its own value while a gesture holds
// one (so in-flight state frames never pull the thumb back), and the
// server's otherwise. A committed value stays shown until the server shows
// that value too, or SETTLE_MS passes, so the thumb does not jump back on
// release, nor to an earlier step's echo still on its way. The sender
// behind `send` gives each gesture one drag_id.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Phase } from '../api/drag.ts';

export type { Phase };

const SETTLE_MS = 2000;

export interface DragValue<T> {
  /** What to show. */
  readonly value: T;
  /** A gesture holds a value of its own. */
  readonly active: boolean;
  /** A step of the gesture (a drag's move, a valid value typed). */
  change(v: T): void;
  /** The gesture's end, or one whole change (a key's step, a value applied). */
  commit(v: T): void;
  /** The gesture abandoned: nothing more is sent, and the server's value shows. */
  cancel(): void;
}

/** What a control feeds: a gesture's steps and its end (and, where it has one, its abandoning). */
export type Feed<T> = Pick<DragValue<T>, 'change' | 'commit'> & Partial<Pick<DragValue<T>, 'cancel'>>;

/** A value a gesture holds: `done` once committed, until the server shows it. */
export interface Held<T> {
  readonly v: T;
  readonly done: boolean;
}

function same<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  return typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * dragger is useDragValue's state, kept outside React so a change and a cancel in one tick still see each other:
 * `show` is told each new held value; `echo` is each server value, `settle` the release's timeout.
 */
export function dragger<T>(out: () => { send?: ((v: T, phase: Phase) => void) | undefined; release?: boolean | undefined }, show: (h: Held<T> | null) => void) {
  let held: Held<T> | null = null;
  const set = (h: Held<T> | null) => {
    held = h;
    show(h);
  };
  return {
    change(v: T) {
      set({ v, done: false });
      const o = out();
      if (!o.release) o.send?.(v, false);
    },
    commit(v: T) {
      set({ v, done: true });
      out().send?.(v, true);
    },
    cancel() {
      if (!held) return;
      if (!held.done) out().send?.(held.v, 'cancel');
      set(null);
    },
    echo(server: T) {
      if (held?.done && same(server, held.v)) set(null);
    },
    settle() {
      if (held?.done) set(null);
    },
  };
}

export function useDragValue<T>(server: T, send?: (v: T, phase: Phase) => void, opts: { release?: boolean; inert?: boolean } = {}): DragValue<T> {
  const [held, setHeld] = useState<Held<T> | null>(null);
  const latest = useRef({ send, release: opts.release });
  useLayoutEffect(() => {
    latest.current = { send, release: opts.release };
  });
  const d = useRef<ReturnType<typeof dragger<T>> | null>(null);
  d.current ??= dragger<T>(() => latest.current, setHeld);
  const a = d.current;
  useEffect(() => a.echo(server), [a, server, held]);
  useEffect(() => {
    if (!held?.done) return;
    const t = setTimeout(a.settle, SETTLE_MS);
    return () => clearTimeout(t);
  }, [a, held]);
  useEffect(() => {
    if (opts.inert) a.cancel();
  }, [opts.inert, a]);
  useEffect(() => () => a.cancel(), [a]);
  return { change: a.change, commit: a.commit, cancel: a.cancel, value: held ? held.v : server, active: !!held && !held.done };
}

/** mapFeed feeds a part's value (a wheel's point, a percent) into the whole's feed, made whole by `whole`. */
export function mapFeed<A, B>(feed: Feed<A>, whole: (part: B) => A): Feed<B> {
  return {
    change: (b) => feed.change(whole(b)),
    commit: (b) => feed.commit(whole(b)),
    ...(feed.cancel ? { cancel: () => feed.cancel?.() } : {}),
  };
}

/** Dragged gives its children a drag value: for a control that is one branch of a larger component. */
export function Dragged<T>({ server, send, inert, children }: { server: T; send: (v: T, phase: Phase) => void; inert?: boolean; children: (h: DragValue<T>) => ReactNode }): ReactNode {
  return children(useDragValue(server, send, { inert: !!inert }));
}
