// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the screens know: the topics the socket last sent, the site
// document, and this screen's own drafts (api/drafts.ts), with the topics
// the screens read derived from them (api/adapt.ts) on each change.

import { topicsOf, type Wire } from './adapt.ts';
import type { Mine, Site, Topics, WorkshopTopics } from './model.ts';

export type AllTopics = Topics & WorkshopTopics;

/** Where the connection is. lost: the screen says "Reconnecting…"; since is the time of day, for display. */
export type Status = { kind: 'connecting' } | { kind: 'open' } | { kind: 'lost'; since: number };

/** Everything the store holds. It is replaced, never changed, on each update. */
export interface Snapshot {
  status: Status;
  /** Goes up on every change. */
  v: number;
  /** The site generation. */
  gen: number;
  /** How many times the socket has opened; 0 before the first. */
  epoch: number;
  topics: AllTopics;
  wire: Wire;
}

/** The drafts part of Mine; the undo fields come from the house topic. */
export type Drafts = Pick<Mine, 'tryon' | 'editing' | 'paths' | 'rehearsal'>;

export interface Store {
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** setWire takes one topic from the socket. */
  setWire<K extends keyof Wire>(name: K, data: Wire[K]): void;
  setSite(site: Site | null, practice: boolean): void;
  /** The site the topics were derived with, or null before it loads. */
  site(): Site | null;
  setDrafts(drafts: Drafts): void;
  setStatus(status: Status): void;
  /** fn is called when the link stops being open, before any subscriber is told. One slot. */
  onLinkDown(fn: () => void): void;
  /** drop forgets a Workshop topic. */
  drop(name: keyof WorkshopTopics): void;
}

function mineOf(d: Drafts, w: Wire): Mine {
  const u = w.house?.undo;
  return {
    tryon: d.tryon, ...(d.editing ? { editing: d.editing } : {}), ...(d.paths ? { paths: d.paths } : {}),
    ...(d.rehearsal ? { rehearsal: d.rehearsal } : {}),
    undo: u?.can_undo ? (u.label ?? 'Undo') : null, undo_step: u?.can_undo ? 'latest' : null,
    redo: u?.can_redo ? 'Redo' : null, redo_step: u?.can_redo ? 'latest' : null,
    undo_label: u?.can_undo ? (u.label ?? null) : null, undo_full: u?.can_undo ? (u.label ?? null) : null,
    redo_label: null, redo_full: null, undo_of: null,
  };
}

export function createStore(): Store {
  let site: Site | null = null;
  let practice = false;
  let drafts: Drafts = { tryon: null };
  let snap: Snapshot = {
    status: { kind: 'connecting' }, v: 0, gen: 0, epoch: 0, topics: {}, wire: {},
  };
  const dropped = new Set<keyof WorkshopTopics>();
  const listeners = new Set<() => void>();
  let linkDown: (() => void) | null = null;
  const derive = (wire: Wire): AllTopics => {
    const t = topicsOf(wire, site, practice, mineOf(drafts, wire));
    for (const k of dropped) delete t[k];
    return t;
  };
  const set = (next: Snapshot) => {
    const wasOpen = snap.status.kind === 'open';
    snap = next;
    if (wasOpen && snap.status.kind !== 'open') linkDown?.();
    for (const fn of [...listeners]) fn();
  };
  const redo = (wire: Wire, extra: Partial<Snapshot> = {}) =>
    set({ ...snap, ...extra, v: snap.v + 1, gen: wire.site_gen ?? snap.gen, wire, topics: derive(wire) });
  return {
    getSnapshot: () => snap,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setWire(name, data) {
      if (name === 'health' || name === 'calibration' || name === 'schedule' || name === 'shows') dropped.delete(name);
      redo({ ...snap.wire, [name]: data });
    },
    setSite(s, p) {
      site = s;
      practice = p;
      redo(snap.wire);
    },
    site: () => site,
    setDrafts(d) {
      drafts = d;
      redo(snap.wire);
    },
    setStatus(status) {
      if (status.kind === snap.status.kind && status.kind !== 'lost') return;
      set({ ...snap, status, epoch: status.kind === 'open' ? snap.epoch + 1 : snap.epoch });
    },
    onLinkDown(fn) {
      linkDown = fn;
    },
    drop(name) {
      dropped.add(name);
      redo(snap.wire);
    },
  };
}

/** The app's store. */
export const store: Store = createStore();
