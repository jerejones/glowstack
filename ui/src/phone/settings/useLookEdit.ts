// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Editing a look that is on, from a settings screen: changes go to the
// house as they are made (the warm context), with look.change.
//
//   - One undo step per visit: every change made on the look's settings
//     screens, from the first until the screen leaves them, shares one
//     group (plan 3.2, "Undo groups"; visit.ts).
//   - It sends through the one sender (api/sender.ts, decision 27): one
//     command in flight per setting, the newest waiting; pacing, ends,
//     abandoned gestures and leaving are the sender's, tested there.
//   - It holds no copy of the house's values: `values` is the house's. A
//     control shows its own gesture's value only while that gesture is in
//     progress (kit/setting.ts). A refused or unconfirmed change leaves a
//     line saying why at the control that made it.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Outcome } from '../../api/commands.ts';
import type { Phase } from '../../kit/setting.ts';
import { visitGroup } from './visit.ts';
import { press } from '../../api/client.ts';
import type { HouseLook } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';
import { createSender, type Sender, type Values } from '../../api/sender.ts';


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
  const sender = useRef<Sender | null>(null);

  // Leaving: the steps of a gesture not yet sent are retired; an end let go of still goes (api/sender.ts).
  useEffect(() => () => sender.current?.leave(), []);

  const done = (key: string, out: Outcome) => {
    setErrors((e) => {
      const { [key]: _, ...rest } = e;
      if (out.kind === 'refused') return { ...rest, [key]: out.fix ? `${out.text} ${out.fix}` : out.text };
      if (out.kind === 'unconfirmed') return { ...rest, [key]: WORDS.unconfirmed };
      if (out.kind === 'restarted') return { ...rest, [key]: WORDS.restarted };
      return rest;
    });
  };

  const set = (values: Values, phase: Phase) => {
    if (!look && phase !== 'cancel') return;
    sender.current ??= createSender((vals) => press('look.change', { look: id, settings: vals }, { group }), { outcome: (key, _vals, out) => done(key, out) });
    sender.current.set(values, phase);
  };

  return { look, values: look?.values ?? {}, errors, set };
}
