// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A text field: a pill with an outline at 3 to 1, an icon at its left when
// it searches. The input is the pill, so the element with focus is the
// visible control and its ring is the warm outline 3 px out. An error turns
// the outline red and says what to do in the line under it; disabled, the
// fill goes and a hairline stays, with the reason under it.
//
// `label` is its spoken name, and shown above it when `showLabel` is set
// (a setting's field); a search field says what it searches in its
// placeholder and is named by the label alone. `numeric` opens the number
// keyboard on a phone. The field reports every keystroke (onChange) and
// holds no value of its own.

import { useId } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import styles from './TextField.module.css';
import { cx } from '../styles/cx.ts';

export interface TextFieldProps extends Gated {
  label: string;
  showLabel?: boolean;
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string | undefined;
  icon?: IconName | undefined;
  error?: string | null | undefined;
  numeric?: boolean;
  demo?: Demo | undefined;
}

export function TextField({ label, showLabel = false, value, onChange, placeholder, icon, error, numeric = false, demo, ...gate }: TextFieldProps) {
  const { isDisabled, reason } = useGated(gate);
  const id = useId();
  return (
    <Reasoned reason={reason} error={error} block>
      {(describedBy) => (
        <span className={cx(styles.field)}>
          {showLabel && (
            <label htmlFor={id} className={cx(styles.label)}>
              {label}
            </label>
          )}
          <span className={cx(styles.box)}>
            {icon && <Icon name={icon} size={18} className={cx(styles.icon)} />}
            <input
              id={id}
              className={cx(styles.input, icon && styles.withIcon, error && styles.bad)}
              value={value}
              disabled={isDisabled}
              onChange={(e) => onChange?.(e.currentTarget.value)}
              aria-invalid={error ? true : undefined}
              {...(showLabel ? {} : { 'aria-label': label })}
              {...(numeric ? { inputMode: 'numeric' as const } : {})}
              {...defined({ placeholder, 'aria-describedby': describedBy })}
              {...demoAttrs(demo)}
            />
          </span>
        </span>
      )}
    </Reasoned>
  );
}
