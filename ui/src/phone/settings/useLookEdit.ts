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

import { useLayoutEffect, useState } from 'react';
import type { Outcome } from '../../api/commands.ts';
import type { Phase } from '../../kit/setting.ts';
import { changedIn, visitGroup } from './visit.ts';
import { press } from '../../api/client.ts';
import type { HouseLook } from '../../api/types.gen.ts';
import { useTopic } from '../../api/useTopic.ts';
import { createSender, type Values } from '../../api/sender.ts';
import { useSubjectOf } from '../../kit/subject.ts';


export interface LookEdit {
  /** The look, as the house says it is; undefined while the house loads, null when it is not on. */
  look: HouseLook | null | undefined;
  /** Its settings as this screen shows them: the house's, with values being changed over them. */
  values: Values;
  /** The line for a change that did not take, by the setting it was for. */
  errors: Record<string, string>;
  /** A step (false), the end of a gesture (true), or its abandonment ('cancel': nothing more is sent, and it is forgotten). */
  set(values: Values, end: Phase): void;
  /**
   * How many of its changes have had their answer (done, refused, unconfirmed, restarted). A done answer comes once
   * its state is in (the client settles from state), so a screen waiting for its change's state counts these (Eyes
   * up's Undo row, FX1c, review 2, R2-M3).
   */
  answers: number;
}

const WORDS = {
  unconfirmed: "We couldn't confirm that change. The screen shows what the house has.",
  restarted: 'Glowstack restarted before it answered. The screen shows what the house has.',
};

/**
 * useLookEdit is the editing of the look open here (decision 31: its subject, kind look, kit/subject.ts): it
 * takes no id, so what a screen shows and what its changes name are one subject, by the one boundary that
 * opens it. Its sender is made once: another look is another instance.
 */
export function useLookEdit(): LookEdit {
  const { id } = useSubjectOf(['look'], 'useLookEdit');
  const house = useTopic('house');
  const look = house === undefined ? undefined : (house.looks?.find((l) => l.id === id) ?? null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState(0);
  const [sender] = useState(() => {
    // One undo step for the whole visit to this look's settings, across its screens (visit.ts).
    const group = visitGroup(id);
    return createSender((vals) => press('look.change', { look: id, settings: vals }, { group }), { outcome: (key, _vals, out) => done(key, out) });
  });

  // Leaving (the screen, or its look): the steps of a gesture not yet sent are retired and its leases revoked; an
  // end let go of still goes (api/sender.ts). At commit, in a layout cleanup (decision 29).
  useLayoutEffect(() => () => sender.leave(), [sender]);

  const done = (key: string, out: Outcome) => {
    setAnswers((n) => n + 1);
    // A change made in the visit: Adjust offers its Undo from now on (FX1c, PT18).
    if (out.kind === 'done') changedIn(id);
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
    sender.set(values, phase);
  };

  return { look, values: look?.values ?? {}, errors, set, answers };
}
