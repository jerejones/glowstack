// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The client's one store of server state. The server pushes whole topics
// over the socket and the store keeps the latest of each; nothing else in
// the client holds server state. React reads it with useTopic (through
// useSyncExternalStore); anything else subscribes.
//
// The store also says whether the connection is open. While it is not,
// every control that changes the lights is disabled (LightsGate): a change
// is never queued and sent late.

import type { Change, StateMessage, Topics, Touch, WorkshopTopics } from './types.gen.ts';

/** Every topic a state message can hold: the six a new socket watches, and the Workshop's, sent only to a screen that asks (decision E5.1). */
export type AllTopics = Topics & WorkshopTopics;

/** Where the connection is. */
export type Status =
  /** Before the first state arrives. */
  | { kind: 'connecting' }
  | { kind: 'open' }
  /**
   * Checking: the socket is open but has no answer to a ping sent since
   * its last uncertainty (a new socket, a resume, the page shown, a late
   * check, a clock jump), or the newest is 3 s old. Controls are off and
   * nothing may be sent; nothing else changes. At most 1.5 s, then Lost.
   */
  | { kind: 'checking' }
  /**
   * Lost: the screen freezes and says "Reconnecting…". since is the time
   * of day it was lost (ms since the Unix epoch, for display only), kept
   * across the tries. tooMany is set when the server is serving as many
   * screens as it can, with its words.
   */
  | { kind: 'lost'; since: number; tooMany?: string };

/** Everything the store holds. It is replaced, never changed, on each update. */
export interface Snapshot {
  status: Status;
  /** The state version: it only goes up while one socket is open. */
  v: number;
  /** The config generation the topics describe. */
  gen: number;
  /** The open socket's epoch; commands carry it. 0 before the first. */
  epoch: number;
  /** This screen's session (secret) and public name. */
  session: string;
  screen: string;
  topics: AllTopics;
  /**
   * Set when the server forgot this screen's session (it restarted):
   * its try-on and undo are gone, and the screen says so once.
   */
  sessionLost: boolean;
}

export interface Store {
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /**
   * onChanges is told of every change as it arrives, oldest first: this
   * screen's own too, which carry its public name in by.screen.
   */
  onChanges(listener: (changes: Change[]) => void): () => void;
  /**
   * onTouched is told of each state message's writes, oldest first, each with who made it and the things it touched
   * (decision 34), and whether some could not be listed (gap: a new socket's first message is one too). It is told
   * before any subscriber sees the message's topics, so what a write ends ends before its value is drawn.
   */
  onTouched(listener: (touched: readonly Touch[], gap: boolean) => void): () => void;
  /** apply takes one state message from the socket. */
  apply(msg: StateMessage): void;
  setStatus(status: Status): void;
  setSessionLost(lost: boolean): void;
  /**
   * onLinkDown: fn is called when the link stops being open (its status leaves 'open'), inside the change,
   * before any subscriber is told (decision 29: the lost link ends every press at its source). One slot:
   * the kit's (control.tsx); a second registration replaces it, and nothing can be told before it.
   */
  onLinkDown(fn: () => void): void;
  /**
   * drop forgets a topic the screen no longer watches (the Workshop's
   * health, when its last screen closes), so a later visit never shows its
   * old figures as now. It changes no version and tells the subscribers.
   */
  drop(name: keyof WorkshopTopics): void;
}

export function createStore(): Store {
  let snap: Snapshot = {
    status: { kind: 'connecting' }, v: 0, gen: 0, epoch: 0, session: '', screen: '', topics: {}, sessionLost: false,
  };
  const listeners = new Set<() => void>();
  const changeListeners = new Set<(changes: Change[]) => void>();
  const touchListeners = new Set<(touched: readonly Touch[], gap: boolean) => void>();
  const tell = (touched: readonly Touch[], gap: boolean) => {
    if (touched.length === 0 && !gap) return;
    for (const fn of [...touchListeners]) fn(touched, gap);
  };
  let linkDown: (() => void) | null = null;
  const set = (next: Snapshot) => {
    const wasOpen = snap.status.kind === 'open';
    snap = next;
    if (wasOpen && snap.status.kind !== 'open') linkDown?.();
    for (const fn of listeners) fn();
  };
  return {
    getSnapshot: () => snap,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onChanges(fn) {
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },
    onTouched(fn) {
      touchListeners.add(fn);
      return () => touchListeners.delete(fn);
    },
    apply(msg) {
      if (msg.first) {
        // A new socket: every watched topic, whole. What the old socket
        // left is dropped, so nothing stale survives a reconnect. It is
        // Checking until the socket counts a pong (api/socket.ts). What was written meanwhile is not listed: a gap.
        tell([], true);
        set({
          ...snap, status: { kind: 'checking' }, v: msg.v, gen: msg.gen, epoch: msg.epoch,
          session: msg.session ?? snap.session, screen: msg.screen ?? snap.screen, topics: { ...msg.topics },
        });
        return;
      }
      if (msg.epoch !== snap.epoch || msg.v < snap.v) return; // from a socket that is gone
      tell(msg.touched ?? [], msg.gap === true);
      set({ ...snap, v: msg.v, gen: msg.gen, topics: { ...snap.topics, ...msg.topics } });
      const changes = msg.changes ?? [];
      if (changes.length > 0) for (const fn of changeListeners) fn(changes);
    },
    setStatus(status) {
      if (status.kind !== snap.status.kind || status.kind === 'lost') set({ ...snap, status });
    },
    setSessionLost(lost) {
      if (lost !== snap.sessionLost) set({ ...snap, sessionLost: lost });
    },
    onLinkDown(fn) {
      linkDown = fn;
    },
    drop(name) {
      if (!(name in snap.topics)) return;
      const topics = { ...snap.topics };
      delete topics[name];
      set({ ...snap, topics });
    },
  };
}

/** The app's store. */
export const store: Store = createStore();
