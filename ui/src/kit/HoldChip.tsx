// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// "Hold to see what's on now": a chip on the picture of the house while a
// look is tried on. Held with the pointer, the house shows what is on it
// now; let go, the try-on again. It changes no lights. Its "Space" key cap
// shows only while holding Space does the same (the studio's rule 4);
// otherwise the hand.
//
// A hold begun is the chip's gesture: its start and end report through the
// kit's guard, so a press that starts while the chip is inert shows
// nothing. A hold the chip cannot end (it became inert while held) is
// ended by its screen (the studio ends a hold when the link is lost).

import { Button as AriaButton } from 'react-aria-components';
import { demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { Icon } from './Icon.tsx';
import styles from './HoldChip.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function HoldChip({ cap = false, onHold, demo, ...gate }: Gated & { cap?: boolean; onHold?: (held: boolean) => void; demo?: Demo | undefined }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <AriaButton
          className={cx(text.m, styles.hold)}
          isDisabled={isDisabled}
          data-hold
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          {...(onHold ? { onPressStart: report('holdStart', () => onHold(true)), onPressEnd: report('holdEnd', () => onHold(false)) } : {})}
          {...demoAttrs(demo)}
        >
          {cap ? (
            <kbd className={cx(text.m, styles.kbd)} data-cap="space">
              Space
            </kbd>
          ) : (
            <Icon name="hand" size={18} />
          )}
          Hold to see what's on now
        </AriaButton>
      )}
    </Reasoned>
  );
}
