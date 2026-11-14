// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A slider: one round thumb on a track, filled from its start to the
// thumb, with the setting's name at the left and its value in words at the
// right ("6 per meter, each second"). `signed` is the speed slider: a zero
// mark in the middle, filled from zero to the thumb, the ends named with
// real directions ("Toward the gate", "Stopped", "Toward the shed").
//
// It is a native <input type="range">, so the element that takes the
// keyboard is the visible control: the arrows step, Page Up and Down take
// bigger steps, Home and End go to the ends. A pointer moves it through
// the row around it (rangeInput.ts): a sideways drag or a tap, never a
// finger scrolling the page. The input is the whole row (44 px tall on the
// phone); its focus ring goes around the whole slider as painted, track
// and thumb together, 3 px out, never around the row (F6.5).
//
// Reporting: onChange runs on every movement, cheaply, with the new
// number; onChangeEnd once when a drag ends or a key's step does. The
// slider holds no value of its own: the screen passes `value` back. What a
// screen sends while a slider moves real lights (one command in flight, at
// most 30 a second, the last value on release) is F6.5's.

import { useId, type ReactNode } from 'react';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { filled } from './range.ts';
import { useRangeInput } from './rangeInput.ts';
import { vars } from '../styles/vars.ts';
import styles from './Slider.module.css';
import { cx } from '../styles/cx.ts';

export interface RangeProps extends Gated {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange?: (value: number) => void;
  onChangeEnd?: (value: number) => void;
  /** A system gesture took the drag: nothing it reached is committed (rangeInput.ts). */
  onChangeCancel?: (() => void) | undefined;
  demo?: Demo | undefined;
}

export interface SliderProps extends RangeProps {
  /** The setting's name, shown above the track. */
  label: string;
  /** The value as shown, at the right of the name ("0.6 m/s, toward the shed"). */
  valueText: string;
  /** The value as a person would say it, for assistive technology ("0.6 meters a second, toward the shed"); the shown words when they already are. */
  spoken?: string | undefined;
  /** Speed: a zero mark, filled from zero to the thumb. */
  signed?: boolean;
  /** Words under the ends (and the middle, for a signed slider). */
  ends?: readonly [string, string] | readonly [string, string, string] | undefined;
  /** Something beside the name: the W of the white LED, say. */
  aside?: ReactNode;
}

export function Slider({ label, valueText, spoken, value, min = 0, max = 100, step = 1, signed = false, ends, aside, onChange, onChangeEnd, onChangeCancel, demo, ...gate }: SliderProps) {
  const { isDisabled, reason, report, holds, guard } = useGated(gate);
  const id = useId();
  const { inputRef, gripProps, dragging } = useRangeInput({ min, max, step, report, holds, disabled: isDisabled, onChange, onChangeEnd, onChangeCancel });
  const fill = filled(value, min, max, signed);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <div className={cx(styles.field, isDisabled && styles.off)}>
          <div className={styles.labelLine}>
            <label htmlFor={id} className={styles.name}>
              {label}
              {aside}
            </label>
            <span className={styles.value} aria-hidden="true">
              {valueText}
            </span>
          </div>
          <span className={cx(styles.grip)} {...gripProps}>
          <input
            ref={inputRef}
            id={id}
            type="range"
            className={cx(styles.range, signed && styles.signed)}
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={isDisabled}
            aria-valuetext={spoken ?? valueText}
            data-track="slider"
            style={vars({ '--lo': fill.lo, '--hi': fill.hi, '--zero': fill.zero })}
            onChange={(e) => report(onChange)(Number(e.currentTarget.value))}
            {...defined({ 'aria-describedby': describedBy })}
            {...(dragging ? { 'data-dragging': '' } : {})}
            {...demoAttrs(demo)}
          />
          </span>
          {ends && (
            <div className={cx(styles.ends, ends.length === 3 && styles.three)} aria-hidden="true">
              {ends.map((e) => (
                <span key={e}>{e}</span>
              ))}
            </div>
          )}
        </div>
      )}
    </Reasoned>
  );
}

