// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// "Hold to see what's on now": a chip on the picture of the house while a
// look is tried on. Held with the pointer, the house shows what is on it
// now; let go, the try-on again. It changes no lights. Its "Space" key cap
// shows only while holding Space does the same (the studio's rule 4);
// otherwise the hand.
//
// A hold begun is the chip's gesture: a disabled chip takes no press. A
// hold the chip cannot end (it became inert while held) is
// ended by its screen (the studio ends a hold when the link is lost).

import { Button as AriaButton } from 'react-aria-components';
import { Reasoned, useGate, type Gated } from './reason.tsx';
import { Icon } from './Icon.tsx';
import styles from './HoldChip.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export function HoldChip({ cap = false, onHold, ...gate }: Gated & { cap?: boolean; onHold?: (held: boolean) => void }) {
  const { isDisabled, reason } = useGate(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled}>
      {(describedBy) => (
        <AriaButton
          className={cx(text.m, styles.hold)}
          isDisabled={isDisabled}
          data-hold
          {...(describedBy ? { 'aria-describedby': describedBy } : {})}
          {...(onHold ? { onPressStart: () => onHold(true), onPressEnd: () => onHold(false) } : {})}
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
