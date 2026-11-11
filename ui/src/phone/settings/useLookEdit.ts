// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Editing a look that is on, from a settings screen: changes go to the
// house as they are made (the warm context), with look.change.
//
//   - One undo step per visit: every change made on the look's settings
//     screens, from the first until the screen leaves them, shares one
//     group (plan 3.2, "Undo groups"; visit.ts).
//   - One command in flight per setting, the newest waiting (commands.ts's
//     newest), and no more than 30 a second while a control is dragged
//     (paced.ts); the end of a gesture is sent at once, and a value held
//     when the screen goes is sent as it goes, never later.
//   - It holds no copy of the house's values: `values` is the house's. A
//     control shows its own gesture's value only while that gesture is in
//     progress (kit/useHeldValue.ts; review 2). A refused or unconfirmed
//     change leaves a line saying why at the control that made it.
//   - An end that repeats the value its gesture just gave is not sent
//     again (a second copy could land after an undo); the memory of it
//     lasts until that end, so the same value pressed later is sent.
//
// Settings sent together (See-through's blend and opacity) are one value.

import { useEffect, useMemo, useRef, useState } from 'react';
import { newest, type Outcome } from '../../api/commands.ts';
import type { Phase } from '../../kit/useHeldValue.ts';
import { visitGroup } from './visit.ts';
import { commands } from '../../api/client.ts';
import { paced, type Paced } from '../../api/paced.ts';
import type { HouseLook } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';

type Values = Record<string, unknown>;


export interface LookEdit {
  /** The look, as the house says it is; undefined while the house loads, null when it is not on. */
  look: HouseLook | null | undefined;
  /** Its settings as this screen shows them: the house's, with values being changed over them. */
  values: Values;
  /** The line for a change that did not take, by the setting it was for. */
  errors: Record<string, string>;
  /** A step (false), the end of a gesture (true), or its abandonment ('cancel': nothing more is sent, and it is forgotten). */
  set(values: Values, end: Phase): void;
}

const WORDS = {
  unconfirmed: "We couldn't confirm that change. The screen shows what the house has.",
  restarted: 'Glowstack restarted before it answered. The screen shows what the house has.',
};

export function useLookEdit(id: string): LookEdit {
  const house = useTopic('house');
  const look = house === undefined ? undefined : (house.looks?.find((l) => l.id === id) ?? null);
  // One undo step for the whole visit to this look's settings, across its screens (visit.ts).
  const group = useMemo(() => visitGroup(id), [id]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const senders = useRef(new Map<string, Paced<Values>>());
  // The value the gesture in progress last gave each sender, to know an end that repeats it.
  const given = useRef(new Map<string, string>());

  useEffect(() => {
    const all = senders.current;
    // Leaving with a gesture's value held: it goes now, never later (review 1, M7).
    return () => {
      for (const s of all.values()) s.flush();
      all.clear();
    };
  }, []);

  const done = (key: string, out: Outcome) => {
    setErrors((e) => {
      const { [key]: _, ...rest } = e;
      if (out.kind === 'refused') return { ...rest, [key]: out.fix ? `${out.text} ${out.fix}` : out.text };
      if (out.kind === 'unconfirmed') return { ...rest, [key]: WORDS.unconfirmed };
      if (out.kind === 'restarted') return { ...rest, [key]: WORDS.restarted };
      return rest;
    });
  };

  const set = (values: Values, end: Phase) => {
    const key = Object.keys(values).sort().join('+');
    if (end === 'cancel') {
      // The gesture is over and sends nothing more: forget what it last
      // sent, and drop any value still held back (review 3, M1).
      given.current.delete(key);
      senders.current.get(key)?.stop();
      return;
    }
    const c = commands();
    if (!c || !look) return;
    let send = senders.current.get(key);
    if (!send) {
      const one = newest(
        (vals: Values) => c.press('look.change', { look: id, settings: vals }, { group }),
        (_vals, out) => done(key, out),
      );
      send = paced(one);
      senders.current.set(key, send);
    }
    const json = JSON.stringify(values);
    if (end) {
      // The end of a gesture goes at once, in place of any value held back
      // (paced.ts); an end that repeats what the gesture just gave goes only
      // if it is still held. Either way the gesture is over.
      const repeat = given.current.get(key) === json;
      given.current.delete(key);
      if (repeat) send.flush();
      else send(values, true);
      return;
    }
    given.current.set(key, json);
    send(values, false);
  };

  return { look, values: look?.values ?? {}, errors, set };
}
