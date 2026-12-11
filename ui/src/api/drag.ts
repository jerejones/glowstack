// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Dragged values, latest wins: one drag_id per gesture (the server makes
// its requests one undo step), at most one request in flight, only the
// newest value waiting behind it, and the last one sent on release.

import { type Outcome, type Pressed, randomID } from './http.ts';

/** A gesture's sender: set while dragging, end on release. */
export interface Drag<T> {
  set(value: T): void;
  /** The release: sends value (or the last one set, if it was not sent yet) and ends the gesture. */
  end(value?: T): void;
  /** Drops what waits, sending nothing more for this gesture. */
  cancel(): void;
}

/** createDrag sends each gesture's values through send with the gesture's drag_id. */
export function createDrag<T>(send: (value: T, dragId: string) => Promise<unknown>): Drag<T> {
  let id: string | null = null;
  let busy = false;
  let pending: { value: T; id: string } | null = null;
  const pump = () => {
    if (busy || !pending) return;
    const p = pending;
    pending = null;
    busy = true;
    void send(p.value, p.id).finally(() => {
      busy = false;
      pump();
    });
  };
  return {
    set(value) {
      id ??= randomID();
      pending = { value, id };
      pump();
    },
    end(value) {
      if (value !== undefined) pending = { value, id: id ?? randomID() };
      id = null;
      pump();
    },
    cancel() {
      pending = null;
      id = null;
    },
  };
}

/** A step (false), a gesture's end (true), its abandonment ('cancel'), or its claim of the key ('claim'). */
export type Phase = boolean | 'cancel' | 'claim';

/** What a stepped value is sent with: its adjustment's identity, so one visit is one undo step. */
export interface SendMeta {
  group: string;
}

export type Values = Record<string, unknown>;

/** A gesture's hold on a key: one gesture at a time per key. */
export interface Lease {
  live(): boolean;
  refused: boolean;
  revoked?: boolean;
}

let giving: Lease | null = null;

/** under gives fn's values to the sender as lease's gesture's. */
export function under<T>(lease: Lease | null, fn: () => T): T {
  const was = giving;
  giving = lease;
  try {
    return fn();
  } finally {
    giving = was;
  }
}

export interface Sender {
  set(values: Values, phase: Phase): void;
  /** The screen goes: a waiting step is dropped; a waiting release still goes. */
  leave(): void;
  idle(): boolean;
}

/**
 * createSender sends values per key (the settings' names, sorted, joined by +): one request in flight per key, the
 * newest value waiting behind it.
 */
export function createSender(
  press: (values: Values, key: string) => Pressed,
  o: { outcome?: ((key: string, values: Values, out: Outcome) => void) | undefined } = {},
): Sender {
  const holders = new Map<string, Lease>();
  const queues = new Map<string, { busy: boolean; pending: Values | null; end: boolean; lease: Lease | null; last: string | null }>();
  const q = (key: string) => {
    let s = queues.get(key);
    if (!s) queues.set(key, (s = { busy: false, pending: null, end: false, lease: null, last: null }));
    return s;
  };
  const pump = (key: string) => {
    const s = q(key);
    if (s.busy || !s.pending) return;
    const v = s.pending;
    s.pending = null;
    // A waiting step whose gesture is no longer live is never sent.
    if (!s.end && s.lease && !s.lease.live()) return;
    s.busy = true;
    s.last = JSON.stringify(v);
    void press(v, key)
      .fire()
      .outcome.then((out) => {
        s.busy = false;
        o.outcome?.(key, v, out);
        pump(key);
      });
  };
  return {
    set(values, phase) {
      const key = Object.keys(values).sort().join('+');
      const lease = giving;
      const holder = holders.get(key);
      const other = !!holder && holder !== lease && holder.live();
      if (phase === 'claim') {
        if (!lease) return;
        if (other || lease.revoked) lease.refused = true;
        else holders.set(key, lease);
        return;
      }
      if (phase === 'cancel') {
        if (lease && holder !== lease) return;
        if (lease) holders.delete(key);
        // An abandoned gesture retires its own steps, never an end.
        if (!q(key).end) q(key).pending = null;
        return;
      }
      if (lease && (holder !== lease || other || lease.refused || lease.revoked)) return;
      const s = q(key);
      if (phase === true) {
        if (lease) holders.delete(key);
        // A release that repeats the value just sent is not sent again.
        const repeat = !s.pending && s.last === JSON.stringify(values);
        s.last = null;
        if (repeat) return;
      }
      s.pending = values;
      s.end = phase === true;
      s.lease = lease;
      pump(key);
    },
    leave() {
      // A released value still goes: the person let go of it.
      for (const s of queues.values()) if (!s.end) s.pending = null;
      for (const l of holders.values()) l.revoked = true;
      holders.clear();
    },
    idle: () => [...queues.values()].every((s) => !s.busy && !s.pending),
  };
}
