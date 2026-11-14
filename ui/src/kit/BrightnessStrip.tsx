// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The brightness strip: a strip of LEDs lit up to the level, in the look's
// own colors, with a round thumb, a sun at its left and the number at its
// right, the same everywhere (Night Glass, "Every picture of light is made
// of dots"). A dimmer's strip, with no look behind it, is drawn in
// --lit-warm.
//
// Like the slider it is a native <input type="range">, the whole row, with
// the ring 3 px outside the painted strip; it reports the same way
// (Slider.tsx says how a screen should throttle what it sends). `size`:
//
//   card  a look's card and a dimmer's row: a 20 px strip in a 44 px row
//         on the phone, 14 px in a 24 px row at a desk (d-states)
//   big   Adjust and the try-on sentence: a 44 px strip, the number large
//
// Disabled or last known, the picture loses its color (gray dots up to the
// level) and the thumb goes flat. `limited` puts the amber bolt before the
// number: the power supply is holding the lights back.

import type { ReactNode } from 'react';
import { Icon } from './Icon.tsx';
import type { RangeProps } from './Slider.tsx';
import { useRangeInput } from './rangeInput.ts';
import { demoAttrs, Reasoned, useGated } from './control.tsx';
import { fraction, shiftStep, spokenPercent } from './range.ts';
import { vars } from '../styles/vars.ts';
import styles from './BrightnessStrip.module.css';
import { cx } from '../styles/cx.ts';

export type { RGB } from './Ribbon.tsx';
import { lookGradient, type RGB } from './Ribbon.tsx';

export interface BrightnessStripProps extends RangeProps {
  /** The spoken name: "Brightness of Hearth glow". */
  label: string;
  /** The look's colors, left to right; none for a dimmer (warm white). */
  colors?: readonly RGB[] | undefined;
  size?: 'card' | 'big';
  /** Adjust's form: this word ("Brightness") with the sun and the number on a line of their own, the strip the whole width below. */
  heading?: string | undefined;
  /** The power supply is holding the lights back: the amber bolt beside the number. */
  limited?: boolean;
  /** With limited, what the house shows, said after it ("the house shows 66%"): a sample up to half a second old. */
  shows?: string | undefined;
  /** Leave out the sun (where the row's own label says brightness). */
  noSun?: boolean;
  /** Dimmers that lower it, said after its number to assistive technology ("Whole house at 61%": FX1b, P35). */
  lowered?: string | null | undefined;
  /** Leave out the number (where the row shows it above the strip: a dimmer's). */
  noNumber?: boolean;
  /** Adjust's form: a control on the heading's line, after the word (Adjust's "Eyes up"). */
  aside?: ReactNode;
}

export function BrightnessStrip({ label, value, min = 0, max = 100, step = 1, colors, size = 'card', heading, limited = false, shows, lowered, noSun = false, noNumber = false, aside, setting, demo, ...gate }: BrightnessStripProps) {
  const { isDisabled, reason, report, claim, touched, guard } = useGated(gate);
  const { inputRef, gripProps, dragging, onInput } = useRangeInput({ min, max, step, claim, touched, report, setting });
  const pct = Math.round(value);
  const spoken = spokenPercent(pct, limited, shows) + (lowered ? `; lowered by the dimmers: ${lowered}` : '');
  const number = (
    <span className={cx(styles.pct)} aria-hidden="true">
      {limited && <Icon name="bolt" size={18} className={cx(styles.bolt)} />}
      {pct}%
    </span>
  );
  const sun = !noSun && <Icon name="sun" size={size === 'big' ? 22 : 18} className={cx(styles.sun)} />;
  const strip = (describedBy: string | undefined) => (
    <span className={cx(styles.grip)} {...gripProps}>
      <input
        ref={inputRef}
        type="range"
        className={cx(styles.strip)}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={isDisabled}
        aria-label={label}
        aria-valuetext={spoken}
        data-track="strip"
        style={vars({ '--at': fraction(value, min, max), ...(colors?.length ? { '--look': lookGradient(colors) } : {}) })}
        onChange={(e) => onInput(Number(e.currentTarget.value))}
        // Shift and an arrow: a tenth (D3a's desk keys; review 1, S2), a completed step as the input's own arrows are.
        onKeyDown={(e) => {
          const next = shiftStep(e, value, min, max);
          if (next === null) return;
          e.preventDefault();
          if (next !== value) onInput(next);
        }}
        {...(describedBy ? { 'aria-describedby': describedBy } : {})}
        {...(dragging ? { 'data-dragging': '' } : {})}
        {...demoAttrs(demo)}
      />
    </span>
  );
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) =>
        heading ? (
          // Adjust's form: the sun, the word and the number on one line, the strip the whole width under them.
          <div className={cx(styles.stack, styles[size], isDisabled && styles.off)}>
            <div className={cx(styles.headLine)}>
              {sun}
              <span className={cx(styles.heading)}>{heading}</span>
              {aside}
              {number}
            </div>
            {strip(describedBy)}
          </div>
        ) : (
          <div className={cx(styles.row, styles[size], isDisabled && styles.off)}>
            {sun}
            {strip(describedBy)}
            {!noNumber && number}
          </div>
        )
      }
    </Reasoned>
  );
}
