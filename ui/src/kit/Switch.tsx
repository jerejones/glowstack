// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// On or off: the setting's name, the word that says which ("Off"), and
// the switch. The word, the fill and the side the thumb is on each say it.
//
// It is React Aria's Button drawn through its render prop, which returns
// the <button> with role="switch" and aria-checked (Button drops both when
// they are passed as props). The button is the 44 px box; the switch drawn
// inside it is 52 × 32, inset 6 px on every side, so the ring, an outline
// at −3 px, sits 3 px outside the drawn switch and never around the box.

import { useId } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './Switch.module.css';
import { cx } from '../styles/cx.ts';

export interface SwitchProps extends Gated {
  /** The setting's name, at the left. */
  label: string;
  on: boolean;
  onChange?: (on: boolean) => void;
  /** The words for off and on, beside the switch. */
  words?: readonly [string, string];
  /** Named by an element drawn elsewhere (a list row's name): the switch alone is drawn, with no name or words of its own. */
  labelledBy?: string | undefined;
  demo?: Demo | undefined;
}

export function Switch({ label, on, onChange, words = ['Off', 'On'], labelledBy, demo, busy = false, ...gate }: SwitchProps) {
  const { isDisabled, reason, report, guard } = useGated({ ...gate, busy });
  const id = useId();
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <div className={cx(styles.row, isDisabled && styles.off)}>
          {!labelledBy && (
            <>
              <span id={id} className={cx(styles.name)}>
                {label}
              </span>
              <span className={cx(styles.word)} aria-hidden="true">
                {on ? words[1] : words[0]}
              </span>
            </>
          )}
          <AriaButton
            className={cx(styles.switch, on && styles.on)}
            isDisabled={isDisabled}
            // Waiting for what it asked (busy: inert, gestures.ts), said as the kit's Button says it: React Aria's
            // pending state (aria-disabled, data-pending, and its own announcement to a focused switch), and the
            // pending look below. A press on it then is refused visibly, not dropped by a switch that looks ready.
            isPending={busy}
            aria-labelledby={labelledBy ?? id}
            {...defined({ 'aria-describedby': describedBy })}
            {...demoAttrs(demo)}
            // Its offer is the state it shows it will go to (committed.ts, decision 34): a press does that, even if
            // another hand turned it while the press was down.
            onPress={report('change', (next: boolean) => onChange?.(next), !on)}
            render={(props) => <button {...props} role="switch" aria-checked={on} />}
          />
        </div>
      )}
    </Reasoned>
  );
}
