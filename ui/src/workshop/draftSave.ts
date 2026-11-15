// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A draft's save followed (FX5c review 3): what is known of it (api/known.ts) as the draft unit's events (draft.ts),
// on the draft that sent it. The one place a form's draft learns of its save; nothing here decides anything.

import { useSyncExternalStore } from 'react';
import { followSave } from '../api/client.ts';
import { store } from '../api/store.ts';
import type { Sent } from '../api/commands.ts';
import type { CommandReply } from '../api/types.gen.ts';
import { idOf } from '../api/known.ts';
import { noAnswer, notKnown, refused, saved, type At, type Draft } from './draft.ts';

/** How a form applies an event to its draft (by its token: none if the draft has gone), giving the draft after it. */
export type Apply<V, B> = (fn: (d: Draft<V, B>) => Draft<V, B>) => Draft<V, B> | null;

export interface DraftSave<V, B> {
  apply: Apply<V, B>;
  /** The kind of thing a new one's write names ("timed", "group"), for its id when the answer did not come. */
  kind: 'timed' | 'group' | null;
  /** The version the answer says it wrote (CommandReply.wrote), or null when it says none. */
  wrote: (reply: CommandReply) => B | null;
  /** Where a list holds the write the answer is to: a site generation, or a state version. */
  at: (reply: CommandReply) => At;
  /** Where the list is now, for a save found done with no answer (the screen is current then). */
  atNow: () => At;
  /** The draft was ended by its save: the form does what follows (a landing, closing the panel). */
  ended?: (thing: string) => void;
}

/** answerDraft follows a draft's sent save and tells its draft what is known, as the draft unit's events. */
export function answerDraft<V, B>(sent: Sent, h: DraftSave<V, B>): void {
  followSave(sent, (k) => {
    switch (k.kind) {
      case 'checking':
        h.apply(noAnswer);
        return;
      case 'done': {
        let thing: string | null = null;
        const d = h.apply((cur) => {
          thing = cur.thing ?? k.reply.ids?.[0] ?? null;
          return thing === null ? cur : saved(cur, thing, h.wrote(k.reply), h.at(k.reply));
        });
        if (d?.over && thing) h.ended?.(thing);
        return;
      }
      case 'saved': {
        let thing: string | null = null;
        const d = h.apply((cur) => {
          thing = cur.thing ?? (h.kind ? idOf(k.things, h.kind) : null);
          return thing === null ? cur : saved(cur, thing, null, h.atNow());
        });
        if (d?.over && thing) h.ended?.(thing);
        return;
      }
      case 'refused':
        h.apply((cur) => refused(cur, k.text, k.fix, k.code));
        return;
      case 'restarted':
        h.apply((cur) => notKnown(cur, true));
        return;
      case 'unconfirmed':
      case 'not_known':
        h.apply((cur) => notKnown(cur));
        return;
    }
  });
}

/** The state version the screen holds now: where the schedule's list is. */
export const stateNow = (): At => store.getSnapshot().v;

/**
 * A book of a page's drafts by key (a place's id, a timed look's, ':new'): read at once by the events that follow a
 * save (a draft's events come from the network, never from a render), and subscribed to by the page. A draft ended
 * (over) leaves the book.
 */
export class DraftBook<V, B> {
  private drafts: ReadonlyMap<string, Draft<V, B>> = new Map();
  private readonly told = new Set<() => void>();
  get(key: string): Draft<V, B> | null {
    return this.drafts.get(key) ?? null;
  }
  all(): ReadonlyMap<string, Draft<V, B>> {
    return this.drafts;
  }
  /** put sets a key's draft (null, or one over: none). */
  put(key: string, d: Draft<V, B> | null): void {
    const m = new Map(this.drafts);
    if (d && !d.over) m.set(key, d);
    else m.delete(key);
    this.drafts = m;
    for (const fn of this.told) fn();
  }
  /** apply applies an event to key's draft if it is still the draft token names, and gives the draft after it. */
  apply(key: string, token: string): Apply<V, B> {
    return (fn) => {
      const cur = this.drafts.get(key);
      if (!cur || cur.token !== token) return null;
      const next = fn(cur);
      if (next !== cur) this.put(key, next);
      return next;
    };
  }
  /** keyOf is the key a draft is kept under, by its token, or null when it is gone. */
  keyOf(token: string): string | null {
    for (const [k, d] of this.drafts) if (d.token === token) return k;
    return null;
  }
  /** move puts key's draft under another key (a new thing, once it has its id). */
  move(from: string, to: string): void {
    const d = this.drafts.get(from);
    if (!d) return;
    const m = new Map(this.drafts);
    m.delete(from);
    m.set(to, d);
    this.drafts = m;
    for (const fn of this.told) fn();
  }
  subscribe = (fn: () => void): (() => void) => {
    this.told.add(fn);
    return () => this.told.delete(fn);
  };
}

/** useDrafts is a book's drafts, drawn again when one changes. */
export function useDrafts<V, B>(book: DraftBook<V, B>): ReadonlyMap<string, Draft<V, B>> {
  return useSyncExternalStore(book.subscribe, () => book.all());
}
