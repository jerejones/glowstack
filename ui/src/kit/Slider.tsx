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
// bigger steps, Home and End go to the ends, and a drag anywhere on its row
// moves the thumb. The input is the whole row (44 px tall on the phone);
// its focus ring is drawn 3 px outside what is painted (the track and the
// thumb at either end), never around the row.
//
// Reporting: onChange runs on every movement (the input event), cheaply,
// with the new number; onChangeEnd once when the thumb is let go or a key
// is released (the change event). The slider holds no value of its own:
// the screen passes `value` back. A screen whose slider moves real lights
// keeps at most one command in flight for the setting and sends the newest
// value when the reply comes back (plan 3.2, "Order"), so a drag sends no
// more than the link can carry; onChangeEnd sends the last value for sure.

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { filled } from './range.ts';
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
  demo?: Demo | undefined;
}

/** useChangeEnd calls fn with the value when a drag or a key press ends: the native change event. */
export function useChangeEnd(fn: ((value: number) => void) | undefined) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const end = () => latest.current?.(Number(el.value));
    el.addEventListener('change', end);
    return () => el.removeEventListener('change', end);
  }, []);
  return ref;
}

export interface SliderProps extends RangeProps {
  /** The setting's name, shown above the track. */
  label: string;
  /** The value in words, at the right of the name and spoken as the value ("2 seconds"). */
  valueText: string;
  /** Speed: a zero mark, filled from zero to the thumb. */
  signed?: boolean;
  /** Words under the ends (and the middle, for a signed slider). */
  ends?: readonly [string, string] | readonly [string, string, string] | undefined;
  /** Something beside the name: the W of the white LED, say. */
  aside?: ReactNode;
}

export function Slider({ label, valueText, value, min = 0, max = 100, step = 1, signed = false, ends, aside, onChange, onChangeEnd, demo, ...gate }: SliderProps) {
  const { isDisabled, reason } = useGated(gate);
  const id = useId();
  const ref = useChangeEnd(onChangeEnd);
  const fill = filled(value, min, max, signed);
  return (
    <Reasoned reason={reason} block>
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
          <input
            ref={ref}
            id={id}
            type="range"
            className={cx(styles.range, signed && styles.signed)}
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={isDisabled}
            aria-valuetext={valueText}
            data-track="slider"
            style={vars({ '--lo': fill.lo, '--hi': fill.hi, '--zero': fill.zero })}
            onChange={(e) => onChange?.(Number(e.currentTarget.value))}
            {...defined({ 'aria-describedby': describedBy })}
            {...demoAttrs(demo)}
          />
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

