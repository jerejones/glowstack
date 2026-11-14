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

import { useId, type KeyboardEvent, type Ref } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import { defined, demoAttrs, Reasoned, useGated, useSharedReason, type Demo, type Gated } from './control.tsx';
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
  /** Wrong, with the line that says so drawn for the group around it (a typed number's editor). */
  invalid?: boolean;
  numeric?: boolean;
  /** The phone's keyboard for a number with a decimal point (meters, feet); `numeric` is whole numbers. */
  decimal?: boolean;
  inputRef?: Ref<HTMLInputElement> | undefined;
  /** A time of day is the browser's own time field (plan 3.4: no date or time component of React Aria's). */
  type?: 'text' | 'time';
  /**
   * Enter in the field does this, as a press of the field (decision 34): judged by its guard (not while disabled or
   * inert), and given the offer drawn with it (enterOffer), kept at the key's down. In place of a form's submit,
   * which no control's record holds (FX2 review 1, M3). Without an offer, it is not offered.
   */
  onEnter?: ((offer: unknown) => void) | undefined;
  enterOffer?: unknown;
  demo?: Demo | undefined;
}

export function TextField({ label, showLabel = false, value, onChange, placeholder, icon, error, invalid = false, numeric = false, decimal = false, inputRef, type = 'text', onEnter, enterOffer, demo, ...gate }: TextFieldProps) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const change = report('change', onChange);
  const enter = onEnter && enterOffer !== undefined ? report('enter', onEnter, enterOffer) : null;
  const id = useId();
  const shared = useSharedReason();
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} error={error} block>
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
              className={cx(styles.input, icon && styles.withIcon, (error || invalid) && styles.bad)}
              type={type}
              value={value}
              disabled={isDisabled}
              onChange={(e) => change(e.currentTarget.value)}
              {...(enter
                ? {
                    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
                      if (e.key !== 'Enter' || e.repeat || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
                      e.preventDefault();
                      enter();
                    },
                  }
                : {})}
              aria-invalid={error || invalid ? true : undefined}
              {...(showLabel ? {} : { 'aria-label': label })}
              {...(decimal ? { inputMode: 'decimal' as const } : numeric ? { inputMode: 'numeric' as const } : {})}
              {...(inputRef ? { ref: inputRef } : {})}
              {...defined({ placeholder, 'aria-describedby': describedBy ?? (invalid ? shared : undefined) })}
              {...demoAttrs(demo)}
            />
          </span>
        </span>
      )}
    </Reasoned>
  );
}
