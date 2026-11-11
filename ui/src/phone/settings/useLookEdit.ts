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
//   - The only local copy of server state is a value being changed: it is
//     shown until the house topic holds it (the reply's v), then the
//     house's value is shown. A refused or unconfirmed change drops it,
//     and the house's value shows again with a line saying why, at the
//     control that made it.
//
// Settings sent together (See-through's blend and opacity) are one value.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { newest, type Outcome } from '../../api/commands.ts';
import { visitGroup } from './visit.ts';
import { commands } from '../../api/client.ts';
import { paced, type Paced } from '../../api/paced.ts';
import { store } from '../../api/store.ts';
import type { HouseLook } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';

type Values = Record<string, unknown>;

interface Pending {
  values: Values;
  /** The state version that holds it, once the reply has come. */
  until: number | null;
}

export interface LookEdit {
  /** The look, as the house says it is; undefined while the house loads, null when it is not on. */
  look: HouseLook | null | undefined;
  /** Its settings as this screen shows them: the house's, with values being changed over them. */
  values: Values;
  /** The line for a change that did not take, by the setting it was for. */
  errors: Record<string, string>;
  set(values: Values, end: boolean): void;
}

const WORDS = {
  unconfirmed: "We couldn't confirm that change. The screen shows what the house has.",
  restarted: 'Glowstack restarted before it answered. The screen shows what the house has.',
};

export function useLookEdit(id: string): LookEdit {
  const house = useTopic('house');
  const v = useSyncExternalStore(store.subscribe, () => store.getSnapshot().v);
  const look = house === undefined ? undefined : (house.looks?.find((l) => l.id === id) ?? null);
  // One undo step for the whole visit to this look's settings, across its screens (visit.ts).
  const group = useMemo(() => visitGroup(id), [id]);
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const senders = useRef(new Map<string, Paced<Values>>());
  // The last value given to each sender, to know an end that repeats it.
  const given = useRef(new Map<string, string>());

  useEffect(() => {
    const all = senders.current;
    // Leaving with a gesture's value held: it goes now, never later (review 1, M7).
    return () => {
      for (const s of all.values()) s.flush();
      all.clear();
    };
  }, []);

  // A value the house now holds is the house's again.
  useEffect(() => {
    setPending((p) => {
      const keep = Object.entries(p).filter(([, x]) => x.until === null || x.until > v);
      return keep.length === Object.keys(p).length ? p : Object.fromEntries(keep);
    });
  }, [v]);

  const done = (key: string, sent: Values, out: Outcome) => {
    setPending((p) => {
      const now = p[key];
      if (!now || now.values !== sent) return p; // a newer value is on its way
      if (out.kind === 'done') return { ...p, [key]: { values: sent, until: out.reply.v } };
      const { [key]: _, ...rest } = p;
      return rest;
    });
    setErrors((e) => {
      const { [key]: _, ...rest } = e;
      if (out.kind === 'refused') return { ...rest, [key]: out.fix ? `${out.text} ${out.fix}` : out.text };
      if (out.kind === 'unconfirmed') return { ...rest, [key]: WORDS.unconfirmed };
      if (out.kind === 'restarted') return { ...rest, [key]: WORDS.restarted };
      return rest;
    });
  };

  const set = (values: Values, end: boolean) => {
    const c = commands();
    if (!c || !look) return;
    const key = Object.keys(values).sort().join('+');
    setPending((p) => ({ ...p, [key]: { values, until: null } }));
    let send = senders.current.get(key);
    if (!send) {
      const one = newest(
        (vals: Values) => c.press('look.change', { look: id, settings: vals }, { group }),
        (vals, out) => done(key, vals, out),
      );
      send = paced(one);
      senders.current.set(key, send);
    }
    // The end of a gesture goes at once, in place of any value held back
    // (paced.ts). An end that repeats the value just given (a key's step,
    // then its change event; a tap) is not sent again: a second copy could
    // land after an undo and put the value back. If that value is still
    // held, it goes now.
    const json = JSON.stringify(values);
    if (end && given.current.get(key) === json) {
      send.flush();
      return;
    }
    given.current.set(key, json);
    send(values, end);
  };

  const values = useMemo(() => {
    const out: Values = { ...(look?.values ?? {}) };
    for (const p of Object.values(pending)) Object.assign(out, p.values);
    return out;
  }, [look, pending]);

  return { look, values, errors, set };
}
