// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The settings panel's changes. At a desk an edit is tried on first (the
// design's "A drag is an edit, and at a desk an edit is tried on first"):
//
//   - The panel's look is either a look being tried on (a try-on item) or
//     a look that is on (a chosen row). A change to a look that is on
//     starts its edit in this screen's try-on (tryon.start, or tryon.add
//     when something is already being tried on); every change after it
//     changes that edit (tryon.change). Nothing reaches the house until
//     Put on.
//   - Changes go one at a time (editQueue.ts): the first starts the edit,
//     the ones made meanwhile wait, merged, and change it. So a drag sends
//     no faster than the server answers, and its last value always goes.
//     (A try-on reaches no lights, so the phone's pacing for the house,
//     paced.ts, is not needed here.) From the first change until every one
//     is answered the try-on's changes are pending, so Put on waits.
//   - Each change is tracked with the try-on's other changes
//     (app/edits.ts), so Put on waits until every one is answered and
//     then names the try-on's version as shown (decision 19). While a Put
//     on is unanswered nothing is sent (app/lock.ts), and the control
//     says why.
//   - It holds no copy of the values: a control shows its own gesture's
//     value while it lasts and the server's otherwise (kit/useHeldValue).
//     A change that was not done leaves its line at the control.

import { useMemo, useRef, useState } from 'react';
import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { store } from '../api/store.ts';
import type { HouseLook, TryOnLook } from '../api/types.gen.ts';
import { refuse, says, track } from '../app/edits.ts';
import { lockedFor } from '../app/lock.ts';
import { forget } from '../app/putting.ts';
import { WORDS } from '../app/tryWords.ts';
import { queue, type Change } from './editQueue.ts';
import type { Phase } from '../kit/useHeldValue.ts';

/** The look the panel shows: being tried on, or on the house (its edit not started yet). */
export type Subject = { kind: 'item'; item: TryOnLook } | { kind: 'house'; look: HouseLook };

/** itemFor is the try-on item that is the subject now, as the store holds it, or null when none is. */
function itemFor(lookID: string | null, item: string | null): string | null {
  const looks = store.getSnapshot().topics.mine?.tryon?.looks ?? [];
  if (item && looks.some((l) => l.item === item)) return item;
  if (lookID) return looks.find((l) => l.edit === lookID && !l.gone)?.item ?? null;
  return null;
}

/** send sends one change: to the item when there is one, else it starts the edit of the look that is on. */
function send(lookID: string | null, item: string | null, c: Change): Promise<Outcome> {
  const it = itemFor(lookID, item);
  if (it) return act('tryon.change', { item: it, ...c }).outcome;
  if (!lookID) return Promise.resolve({ kind: 'refused', code: 'gone', text: WORDS.tryOnGone } as Outcome);
  const open = (store.getSnapshot().topics.mine?.tryon?.looks?.length ?? 0) > 0;
  return act(open ? 'tryon.add' : 'tryon.start', { edit: lookID, ...c }).outcome;
}

export interface TryEdit {
  /** The values the panel shows: the server's (the try-on item's, or the look's on the house). */
  values: Record<string, unknown>;
  brightness: number;
  /** The line for a change that did not take, by what it was for ("blend+opacity", "brightness", "place", "time"). */
  errors: Record<string, string>;
  /** Settings, as a control gives them: `end` true once when its gesture ends, 'cancel' when it is abandoned. */
  set(values: Record<string, unknown>, end: Phase): void;
  /** The place or the time: one change, at once. */
  change(c: Omit<Change, 'settings'>, key: 'place' | 'time'): void;
}

/** keyOf names a change by what it changes, as SettingsColumn's errors are named. */
const keyOf = (values: Record<string, unknown>) => Object.keys(values).sort().join('+');

export function useTryEdit(subject: Subject | null): TryEdit {
  const lookID = subject?.kind === 'house' ? subject.look.id : subject?.kind === 'item' ? (subject.item.edit ?? null) : null;
  const item = subject?.kind === 'item' ? subject.item.item : null;
  const [errors, setErrors] = useState<Record<string, string>>({});
  // One queue for the subject: its first change starts the edit, the rest change it.
  const q = useMemo(
    () =>
      queue<Outcome>(
        (c) => track('settings', send(lookID, item, c)),
        (c, out) => {
          const keys = [...(c.settings ? [keyOf(c.settings)] : []), ...(c.place ? ['place'] : []), ...(c.lifetime ? ['time'] : [])];
          setErrors((e) => {
            const next = { ...e };
            for (const k of keys) {
              const line = says(out);
              if (line) next[k] = line;
              else delete next[k];
            }
            return next;
          });
        },
      ),
    // A new subject is a new queue; the item of a subject's edit is found at each send.
    [lookID ?? item],
  );
  // The value each gesture in progress last gave, by setting.
  const last = useRef(new Map<string, string>());

  const blocked = (key: string): boolean => {
    const why = lockedFor();
    if (!why) return false;
    refuse('settings', WORDS.notChanged(why));
    setErrors((e) => ({ ...e, [key]: WORDS.notChanged(why) }));
    return true;
  };

  const set = (values: Record<string, unknown>, end: Phase) => {
    if (!subject) return;
    const key = keyOf(values);
    if (end === 'cancel') {
      // An abandoned gesture sends nothing more: what of it still waits is dropped.
      last.current.delete(key);
      q.forget(Object.keys(values));
      return;
    }
    if (blocked(key)) return;
    forget();
    // A gesture's end that repeats the value it last gave is already on its way, or waiting: not sent twice.
    const json = JSON.stringify(values);
    if (end && last.current.get(key) === json) {
      last.current.delete(key);
      return;
    }
    if (end) last.current.delete(key);
    else last.current.set(key, json);
    q.push({ settings: values });
  };

  const change = (c: Omit<Change, 'settings'>, key: 'place' | 'time') => {
    if (!subject || blocked(key)) return;
    forget();
    q.push(c);
  };

  const values = subject?.kind === 'item' ? (subject.item.values ?? {}) : (subject?.look.values ?? {});
  const brightness = subject?.kind === 'item' ? subject.item.brightness : (subject?.look.brightness ?? 1);
  return { values, brightness, errors, set, change };
}
