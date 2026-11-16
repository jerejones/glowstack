// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A button that is only an icon: a 44 px circle (the sheet's down arrow, a
// task screen's X, the "more" menu, a favorite's star). It has no words on
// screen, so it must be given its spoken name. `filled` draws the gray disc;
// without it the icon sits on what is under it. `on` is a toggle that is on
// (a star that is a favorite): solid, in the primary color, and pressed for
// assistive technology.

import type { Ref } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Icon, type IconName } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './IconButton.module.css';
import { cx } from '../styles/cx.ts';

export interface IconButtonProps extends Gated {
  icon: IconName;
  /** The spoken name: what pressing it does ("Close", "Undo"). */
  label: string;
  filled?: boolean;
  /** For a toggle: whether it is on. */
  on?: boolean | undefined;
  /** A small amber dot: something behind it needs you. */
  dot?: boolean;
  onPress?: () => void;
  demo?: Demo | undefined;
  className?: string | undefined;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
  /** For a button that shows and hides a part of the screen: whether it is shown, and that part's id. */
  expanded?: boolean | undefined;
  controls?: string | undefined;
  /** Out of the Tab order (a row's control in a list whose rows are one stop, the keys moving in it). */
  tabStop?: boolean;
}

export function IconButton({ icon, label, filled = false, on, dot = false, onPress, demo, className, buttonRef, tabStop = true, expanded, controls, ...gate }: IconButtonProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.ib, filled && styles.filled, on && styles.on, className)}
          aria-label={label}
          {...defined({ ref: buttonRef, 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })}
          isDisabled={isDisabled}
          excludeFromTabOrder={!tabStop}
          {...(on !== undefined ? { 'aria-pressed': on } : {})}
          {...(expanded !== undefined ? { 'aria-expanded': expanded } : {})}
          {...(controls !== undefined ? { 'aria-controls': controls } : {})}
          {...demoAttrs(demo)}
        >
          <Icon name={icon} filled={on === true} />
          {dot && <span className={styles.dot} aria-hidden="true" />}
        </AriaButton>
      )}
    </Reasoned>
  );
}
