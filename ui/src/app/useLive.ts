// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useLive is a dragged value on Tonight and the try-on (a card's
// brightness, a dimmer, the try-on's brightness): the control feeds its
// drag value (kit/useDragValue.ts), each gesture goes out as one undo group
// through the one sender (api/drag.ts), and the last answer that was not
// done shows as words under the control. While a thumb is down `touching`
// is set, so nothing else on the screen moves under it.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createSender, type Phase, type Sender } from '../api/drag.ts';
import { randomID, type Outcome, type Pressed } from '../api/http.ts';
import { useDragValue, type DragValue } from '../kit/useDragValue.ts';
import { useLights } from './LightsGate.tsx';
import { hold } from './touching.ts';

export { useTouching } from './touching.ts';

/** failure writes an answer that was not done, for the line under the control. */
export function failure(out: Outcome | null): string | null {
  if (!out) return null;
  switch (out.kind) {
    case 'refused':
      return out.fix ? `${out.text} ${out.fix}` : out.text;
    case 'unconfirmed':
      return "We couldn't confirm the change. This shows what is set now.";
    case 'restarted':
      return "Glowstack restarted before it answered. This shows what is set now.";
    default:
      return null;
  }
}

export interface LiveControl {
  /** The value to show: the gesture's while it lasts, the released one until the house holds it, else `server`. */
  value: number;
  error: string | null;
  /** What the control feeds. */
  setting: DragValue<number>;
}

/** useLive keeps a dragged value for one subject (`id`); press makes the command for one value in an undo group. */
export function useLive(id: string, server: number, press: (value: number, group: string, id: string) => Pressed, opts: { inert?: boolean | undefined } = {}): LiveControl {
  const [failed, setFailed] = useState<Outcome | null>(null);
  const latest = useRef({ press, id });
  useLayoutEffect(() => {
    latest.current = { press, id };
  });
  // Each value carries its gesture's undo group.
  const state = useRef<{ group: string | null; sender: Sender | null }>({ group: null, sender: null });
  state.current.sender ??= createSender((v) => latest.current.press(v.level as number, v.group as string, latest.current.id), {
    outcome: (_key, _v, out) => setFailed(out.kind === 'done' ? null : out),
  });
  const send = (v: number, phase: Phase) => {
    const st = state.current;
    if (phase === 'cancel') {
      st.sender?.set({ level: v, group: '' }, 'cancel');
      st.group = null;
      return;
    }
    st.group ??= randomID();
    st.sender?.set({ level: v, group: st.group }, phase);
    if (phase) st.group = null;
  };
  const { live } = useLights();
  const h = useDragValue(server, send, { inert: !!opts.inert || !live });
  useLayoutEffect(() => () => state.current.sender?.leave(), []);
  // A thumb down: counted while its gesture lasts, however it ends.
  useEffect(() => {
    if (!h.active) return;
    hold(1);
    return () => hold(-1);
  }, [h.active]);
  return { value: h.value, error: failure(failed), setting: h };
}
