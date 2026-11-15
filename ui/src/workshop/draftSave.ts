// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A draft's save followed (FX5c review 3): what is known of it (api/known.ts) as the draft unit's events (draft.ts),
// on the draft that sent it. The one place a form's draft learns of its save; nothing here decides anything.

import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { followSave, onRestart } from '../api/client.ts';
import { store } from '../api/store.ts';
import type { Sent } from '../api/commands.ts';
import type { CommandReply } from '../api/types.gen.ts';
import { idOf } from '../api/known.ts';
import { noAnswer, notKnown, refused, restart, saved, type At, type Draft } from './draft.ts';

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
  /** Whether its form still shows the draft that sent it (DraftBook.showing): only then is ended done. */
  showing?: () => boolean;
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
        if (d?.over && thing && (h.showing?.() ?? true)) h.ended?.(thing);
        return;
      }
      case 'saved': {
        let thing: string | null = null;
        const d = h.apply((cur) => {
          thing = cur.thing ?? (h.kind ? idOf(k.things, h.kind) : null);
          return thing === null ? cur : saved(cur, thing, null, h.atNow());
        });
        if (d?.over && thing && (h.showing?.() ?? true)) h.ended?.(thing);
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
 * A book of a form's drafts by key (a place's id, a timed look's, ':new'), for the form's life (review 4, M1): read at
 * once by the events that follow a save (a draft's events come from the network, never from a render), and
 * subscribed to by the form. A draft ended (over) leaves the book. When the form leaves (its page left, its panel
 * closed), the book is retired: its drafts end, and a save still on the way is still followed for its outcome, but
 * changes nothing here, and nothing it was to do on the page (close a panel, move to a new thing, a landing) is done.
 * While it lives, such a thing is done only when its form still shows the draft that sent it (showing). A restart of
 * Glowstack reaches every draft in it (draft.ts, restart). The book is opened by the setup that retires it in its
 * cleanup (useDraftBook; FX5c review 5): React, in a development build under StrictMode, mounts a form, unmounts it
 * and mounts it again, and that second mount must find the book live, with its drafts.
 */
export class DraftBook<V, B> {
  private drafts: ReadonlyMap<string, Draft<V, B>> = new Map();
  private readonly told = new Set<() => void>();
  private retired = false;
  /** The drafts set aside when retired, given back by open (a mount replayed); a real unmount never opens again. */
  private kept: ReadonlyMap<string, Draft<V, B>> | null = null;
  private shown: string | null = null;
  get(key: string): Draft<V, B> | null {
    return this.drafts.get(key) ?? null;
  }
  all(): ReadonlyMap<string, Draft<V, B>> {
    return this.drafts;
  }
  /** put sets a key's draft (null, or one over: none). A retired book takes none. */
  put(key: string, d: Draft<V, B> | null): void {
    if (this.retired) return;
    const m = new Map(this.drafts);
    if (d && !d.over) m.set(key, d);
    else m.delete(key);
    this.set(m);
  }
  /** apply applies an event to key's draft if it is still the draft token names, and gives the draft after it. */
  apply(key: string, token: string): Apply<V, B> {
    return (fn) => {
      if (this.retired) return null;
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
    if (!d || this.retired) return;
    const m = new Map(this.drafts);
    m.delete(from);
    m.set(to, d);
    this.set(m);
  }
  /** show says which draft the form draws now (its token, or null for none): a completion acts on the page only for it. */
  show(token: string | null): void {
    this.shown = token;
  }
  /** showing says whether the form still draws the draft token names, and lives. */
  showing(token: string): boolean {
    return !this.retired && this.shown === token;
  }
  /** restart: Glowstack restarted; every draft is put against the new process's lists (draft.ts, restart). */
  restart(): void {
    if (this.retired) return;
    const m = new Map<string, Draft<V, B>>();
    let changed = false;
    for (const [k, d] of this.drafts) {
      const n = restart(d);
      changed ||= n !== d;
      m.set(k, n);
    }
    if (changed) this.set(m);
  }
  /** open: the form is mounted (again: a development build's replayed mount gives back the drafts retire set aside). */
  open(): void {
    if (!this.retired) return;
    this.retired = false;
    const kept = this.kept ?? new Map();
    this.kept = null;
    this.set(kept);
  }
  /** retire: the form left. Its drafts end; nothing is taken or done from here (a save still on the way included). */
  retire(): void {
    if (this.retired) return;
    this.retired = true;
    this.shown = null;
    this.kept = this.drafts;
    this.set(new Map());
  }
  get live(): boolean {
    return !this.retired;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.told.add(fn);
    return () => this.told.delete(fn);
  };
  private set(m: ReadonlyMap<string, Draft<V, B>>): void {
    this.drafts = m;
    for (const fn of this.told) fn();
  }
}

/**
 * useDraftBook is a form's book for its life (review 4, M1): made with the form, retired when it leaves (its page
 * left, its panel closed), told of every restart of Glowstack (review 4, M2). The one place a form's drafts are kept.
 * Its setup opens what its cleanup retires (review 5: a development build replays a mount), and it is a layout effect,
 * called before the form's own effects, so a form's first draft put in a layout effect finds the book open.
 */
export function useDraftBook<V, B>(): DraftBook<V, B> {
  const [book] = useState(() => new DraftBook<V, B>());
  useLayoutEffect(() => {
    book.open();
    const off = onRestart(() => book.restart());
    return () => {
      off();
      book.retire();
    };
  }, [book]);
  return book;
}

/** useDrafts is a book's drafts, drawn again when one changes. */
export function useDrafts<V, B>(book: DraftBook<V, B>): ReadonlyMap<string, Draft<V, B>> {
  return useSyncExternalStore(book.subscribe, () => book.all());
}
