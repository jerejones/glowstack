// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A tap or a hold on the picture of the house (WP9 review 2, M2): a press
// of the kit's one owner (kit/press.ts, decision 29), whose adapter this
// is, a pure reducer. The hold's timer is the press's own (useGated's
// timer, HouseStage.tsx), so it stops with the press however the press
// ends: let go, cancelled, the window's blur, the link lost, the stage
// gone. The adapter tells the stage only what it saw:
//
//   down   a mouse's main button, a finger or a pen: the stage's; nothing
//          is captured or prevented, so the picture still turns under it
//   move   the press went past the tap's slop: it is a turn, not a tap or a
//          hold (told once)
//   up     let go: inside the picture or not, and whether it went far
//
// Whether a release is a tap (not far, not held, let go on the picture) is
// the stage's, since only it knows whether the hold already fired.

import type { Adapter } from '../kit/press.ts';
import { TAP_SLOP } from './pick.ts';

export interface TapHoldState {
  x: number;
  y: number;
  far: boolean;
}

/** What the stage is told: far once the press has gone past the slop; up at its release. */
export type TapHoldView = { far: true } | { up: true; inside: boolean; far: boolean };

export const tapHoldAdapter: Adapter<TapHoldState, null> = {
  down(d) {
    if (d.kind === 'mouse' && d.button !== 0) return null;
    return [{ x: d.x, y: d.y, far: false }, []];
  },
  on(s, e) {
    if (e.type === 'move') {
      if (s.far || Math.hypot(e.x - s.x, e.y - s.y) < TAP_SLOP) return [s, []];
      return [{ ...s, far: true }, [{ do: 'view', view: { far: true } satisfies TapHoldView }]];
    }
    if (e.type === 'up') return [s, [{ do: 'view', view: { up: true, inside: e.inside, far: s.far } satisfies TapHoldView }]];
    return [s, []];
  },
};

/**
 * tapHold is one press's record at the stage: view is the claim's view callback, held the press's hold timer's. A
 * release inside the picture that did not go far is a tap, unless the hold already fired: a hold is told once, and
 * its release tells nothing more. Whatever else ends the press tells nothing (its timer stops with it).
 */
export function tapHold(tell: (hold: boolean) => void): { view(v: unknown): void; held(): void } {
  let far = false;
  let held = false;
  return {
    view(v) {
      const w = v as TapHoldView;
      if (!('up' in w)) far = true;
      else if (w.inside && !w.far && !held) tell(false);
    },
    held() {
      if (far || held) return;
      held = true;
      tell(true);
    },
  };
}
