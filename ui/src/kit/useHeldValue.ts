// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useHeldValue is where every setting control takes the value it shows
// (heldValue.ts says the rule): the server's, except while its own gesture
// is in progress. `move` is each step of the gesture, `end` its end (what
// it reached has been sent), `cancel` its abandonment; the link closing
// cancels it too. After any of them the control shows the server's value,
// at once, and a change from elsewhere shows as it comes.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLights } from '../app/LightsGate.tsx';
import { IDLE, shown, step, type Held } from './heldValue.ts';

export interface HeldValue<T> {
  value: T;
  /** A gesture is in progress on this control. */
  active: boolean;
  move: (v: T) => void;
  end: () => void;
  cancel: () => void;
}

export function useHeldValue<T>(server: T): HeldValue<T> {
  const { live } = useLights();
  const [h, setH] = useState<Held<T>>(IDLE);
  const ref = useRef(h);
  ref.current = h;
  // The link closing ends any gesture in progress: nothing more is sent, and the server's value shows.
  useEffect(() => {
    if (!live && ref.current.active) setH((x) => step(x, { type: 'closed' }));
  }, [live]);
  return {
    value: shown(h, server),
    active: h.active,
    move: (v) => {
      ref.current = step(ref.current, { type: 'move', value: v });
      setH(ref.current);
    },
    end: () => {
      ref.current = IDLE;
      setH(IDLE);
    },
    cancel: () => {
      ref.current = IDLE;
      setH(IDLE);
    },
  };
}

/** HeldValue gives a part of a screen that is not its own component the same hook, as a render prop. */
export function HeldValue<T>({ server, children }: { server: T; children: (h: HeldValue<T>) => ReactNode }): ReactNode {
  return children(useHeldValue(server));
}
