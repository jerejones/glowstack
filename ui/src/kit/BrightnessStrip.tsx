// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The brightness strip: a strip of LEDs lit up to the level, in the look's
// own colors, with a round thumb, a sun at its left and the number at its
// right, the same everywhere (Night Glass, "Every picture of light is made
// of dots"). A dimmer's strip, with no look behind it, is drawn in
// --lit-warm.
//
// Like the slider it is React Aria's Slider with the track's own touch
// handling, and it feeds its setting the same way (Slider.tsx). Shift and
// an arrow step a tenth. `size`:
//
//   card  a look's card and a dimmer's row: a 20 px strip in a 44 px row
//         on the phone, 14 px in a 24 px row at a desk (d-states)
//   big   Adjust and the try-on sentence: a 44 px strip, the number large
//
// Disabled or last known, the picture loses its color (gray dots up to the
// level) and the thumb goes flat. `limited` puts the amber bolt before the
// number: the power supply is holding the lights back.

import { useEffect, useRef, type ReactNode } from 'react';
import { Slider as AriaSlider, SliderThumb, SliderTrack } from 'react-aria-components';
import { Icon } from './Icon.tsx';
import { useRange, useValueText, type RangeProps } from './Slider.tsx';
import { defined, Reasoned, useGate } from './reason.tsx';
import { fraction, shiftStep, spokenPercent } from './units.ts';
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

export function BrightnessStrip({ label, value, min = 0, max = 100, step = 1, colors, size = 'card', heading, limited = false, shows, lowered, noSun = false, noNumber = false, aside, setting, ...gate }: BrightnessStripProps) {
  const { isDisabled, reason } = useGate(gate);
  const pct = Math.round(value);
  const input = useValueText(spokenPercent(pct, limited, shows) + (lowered ? `; lowered by the dimmers: ${lowered}` : ''));
  // Shift and an arrow: a tenth (D3a's desk keys; review 1, S2), a committed step as the arrows are. A listener on the
  // input itself runs before React's (delegated at the root), so the slider's own arrow step never runs.
  const range = useRange({ value, min, max, step, setting }, isDisabled);
  const latest = useRef({ value, min, max, setting });
  latest.current = { value, min, max, setting };
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      const l = latest.current;
      const next = shiftStep(e, l.value, l.min, l.max);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (next !== l.value) l.setting?.commit(next);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [input]);
  const number = (
    <span className={cx(styles.pct)} aria-hidden="true">
      {limited && <Icon name="bolt" size={18} className={cx(styles.bolt)} />}
      {pct}%
    </span>
  );
  const sun = !noSun && <Icon name="sun" size={size === 'big' ? 22 : 18} className={cx(styles.sun)} />;
  const strip = (describedBy: string | undefined) => (
    <SliderTrack className={cx(styles.strip)} data-track="strip" {...range.track} style={{ ...vars({ '--at': fraction(value, min, max), ...(colors?.length ? { '--look': lookGradient(colors) } : {}) }), touchAction: 'pan-y' }}>
      <SliderThumb className={cx(styles.thumb)} inputRef={input} style={{ touchAction: 'pan-y' }} {...defined({ 'aria-describedby': describedBy })} />
    </SliderTrack>
  );
  return (
    <Reasoned reason={reason} disabled={isDisabled} block>
      {(describedBy) => (
        <AriaSlider
          className={cx(heading ? styles.stack : styles.row, styles[size], isDisabled && styles.off)}
          aria-label={label}
          value={value}
          minValue={min}
          maxValue={max}
          step={step}
          isDisabled={isDisabled}
          onChange={range.onChange}
          onChangeEnd={range.onChangeEnd}
        >
          {heading ? (
            // Adjust's form: the sun, the word and the number on one line, the strip the whole width under them.
            <>
              <div className={cx(styles.headLine)}>
                {sun}
                <span className={cx(styles.heading)}>{heading}</span>
                {aside}
                {number}
              </div>
              {strip(describedBy)}
            </>
          ) : (
            <>
              {sun}
              {strip(describedBy)}
              {!noNumber && number}
            </>
          )}
        </AriaSlider>
      )}
    </Reasoned>
  );
}
