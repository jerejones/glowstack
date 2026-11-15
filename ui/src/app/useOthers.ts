// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Other hands, as the screens read them (app/others.ts says the rule):
// every change by someone else is kept for a minute; useMark gives a card
// or a dimmer's row its newest mark, which pulses it once and tags it
// until the minute is up. While a control on the screen is being dragged
// a new tag waits (the pulse does not move anything, so it plays): nothing
// moves under the thumb.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { store } from '../api/store.ts';
import { useTouching } from './touching.ts';
import { held, live, marks, tagOf, TAG_MS, type Mark } from './others.ts';

let kept: Mark[] = [];
const watchers = new Set<() => void>();
const changed = () => {
  for (const fn of watchers) fn();
};

store.onChanges((changes) => {
  const now = Date.now();
  const add = marks(changes, store.getSnapshot().screen, now);
  if (add.length === 0) return;
  kept = [...kept.filter((m) => now - m.at < TAG_MS), ...add];
  changed();
});

/** The pulse lasts --dur-pulse; its class stays on a little longer than that. */
const PULSE_MS = 700;

export interface Marked {
  /** Who changed it, for the tag: null while a drag holds it back, or after a minute. */
  tag: string | null;
  /** Pulse now (once). */
  pulse: boolean;
}

/** useMark is what someone else's change last did to one look or dimmer. */
export function useMark(kind: Mark['kind'], id: string): Marked {
  const all = useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    () => kept,
  );
  const [, setNow] = useState(0); // a wake-up redraws
  const mark = live(all, Date.now()).get(`${kind}:${id}`) ?? null;
  const touching = useTouching();
  // The tag a card is drawn with from its first render, so a card that arrives with its mark is laid out whole at once
  // (T-house: its tag came a render later, after the phone's fit had measured the card without it). A drag holds it
  // back as it holds a new one.
  const [shown, setShown] = useState<Mark | null>(() => held(null, mark, touching));
  // A new tag waits while a control is dragged; the old one stays meanwhile.
  useEffect(() => {
    setShown((was) => held(was, mark, touching));
  }, [mark, touching]);
  // Wake for the end of the pulse and of the minute.
  useEffect(() => {
    if (!mark) return;
    const left = [mark.at + PULSE_MS - Date.now(), mark.at + TAG_MS - Date.now()].filter((ms) => ms > 0);
    const timers = left.map((ms) => setTimeout(() => setNow(Date.now()), ms + 5));
    return () => timers.forEach(clearTimeout);
  }, [mark]);
  const t = Date.now();
  return {
    tag: tagOf(shown, t),
    pulse: mark !== null && t - mark.at < PULSE_MS,
  };
}
