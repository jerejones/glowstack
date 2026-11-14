// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The color control (the design's Color sheet, p-color): the color in
// words with its W, the swatches, the wheel, and warm white, an amount of
// the white LED added to the color, as its own strip.
//
//   - The chosen swatch is the one with the color's red, green and blue
//     (warm white is the one with none and the white LED on); when the
//     color matches no swatch, none is ringed. Choosing a swatch keeps
//     the warm white; choosing Warm white is the white LED alone.
//   - The wheel sets the red, green and blue at full value and keeps the
//     warm white. It is never in the phone's first load: the screens that
//     draw this editor (the settings screens, /kit) are lazy themselves, and
//     it is drawn with them, so nothing moves when it arrives.
//   - A W marks every color that uses the white LED: the swatch, the name,
//     the strip; one line says what it means. At 0% both the W by the name
//     and that line are gone.
//
// The value is the engine's ("#ff0000/1a", ledColor.ts). It feeds one
// setting (setting.ts): a press on the wheel or the strip gives each
// movement and then the end, each through a setting of its part made whole;
// a press of a swatch is one completed change.

import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Wheel } from './Wheel.tsx';
import { BrightnessStrip } from './BrightnessStrip.tsx';
import { Swatches, WMark, type Swatch } from './Settings.tsx';
import { colorWords, formatLed, fromWheel, onScreen, parseLed, toWheel, usesWhite, WARM, warmPercent, withWarm, type LedColor, type RGB, type WheelPoint, led } from './ledColor.ts';
import type { Demo, Gated } from './control.tsx';
import { derive, type Setting } from './setting.ts';
import styles from './ColorEditor.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';


/** A swatch, with the engine's value for it. */
export interface ColorSwatch extends Swatch {
  value: string;
}

/** The swatches every color control offers, in the design's order. */
export const SWATCHES: readonly ColorSwatch[] = [
  { id: 'red', name: 'Red', value: led(255, 0, 0), rgb: [255, 59, 48] },
  { id: 'orange', name: 'Orange', value: led(255, 96, 0), rgb: [255, 128, 26] },
  { id: 'yellow', name: 'Yellow', value: led(255, 200, 0), rgb: [255, 214, 79] },
  { id: 'green', name: 'Green', value: led(0, 255, 64), rgb: [61, 220, 132] },
  { id: 'blue', name: 'Blue', value: led(0, 128, 255), rgb: [25, 168, 255] },
  { id: 'purple', name: 'Purple', value: led(112, 0, 255), rgb: [139, 92, 246] },
  { id: 'warm', name: 'Warm white', value: led(0, 0, 0, 255), rgb: WARM, white: true },
];

const sameRGB = (a: RGB, b: RGB) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** chosenSwatch is the swatch a color is, or null: by its red, green and blue, and warm white by the white LED alone. */
export function chosenSwatch(c: LedColor, swatches: readonly ColorSwatch[] = SWATCHES): string | null {
  const dark = c.rgb.every((x) => x === 0);
  for (const s of swatches) {
    const v = parseLed(s.value);
    if (!v) continue;
    const swDark = v.rgb.every((x) => x === 0);
    if (swDark ? dark && usesWhite(c) : sameRGB(v.rgb, c.rgb)) return s.id;
  }
  return null;
}

/** wordsFor says a color as the sheet writes it ("Red + 10% warm white"), calling a swatch's red, green and blue by the swatch's name. */
export function wordsFor(c: LedColor, swatches: readonly ColorSwatch[] = SWATCHES): string {
  const id = chosenSwatch(c, swatches);
  const sw = swatches.find((s) => s.id === id);
  if (sw && sw.id !== 'warm') {
    const pct = warmPercent(c);
    return pct ? `${sw.name} + ${pct}% warm white` : sw.name;
  }
  return colorWords(c);
}

export interface ColorEditorProps extends Gated {
  value: string;
  /**
   * What it feeds (setting.ts): the wheel's and the warm-white strip's presses give the whole color, each
   * through a setting of its own part; a swatch, a key's step and a typed color are completed changes.
   */
  setting?: Setting<string> | undefined;
  /** Above the words: the look playing in this color (the screen's). */
  strip?: ReactNode;
  /** The wheel's drawn size. */
  wheelSize?: number;
  /** /kit: a state drawn on the wheel. */
  demo?: Demo | undefined;
}

export function ColorEditor({ value, setting, strip, wheelSize = 264, demo, ...gate }: ColorEditorProps) {
  const c = parseLed(value) ?? { rgb: [0, 0, 0] as RGB, w: null };
  // The wheel's point is the value's, never a copy of its own (WP5 review 3): it shows what
  // `value` says, which is the server's except while a gesture holds it. The one thing kept is
  // the last hue, for the white middle, where a color has none.
  const hue = useRef(0);
  const at = toWheel(c.rgb);
  const point: WheelPoint = at.sat > 0 ? at : { hue: hue.current, sat: 0 };
  useLayoutEffect(() => {
    if (at.sat > 0) hue.current = at.hue; // the last hue drawn, kept from its commit
  });
  // The color as drawn now, which a part's value is put into (its white channel, its hue).
  const now = useRef(c);
  useLayoutEffect(() => {
    now.current = c;
  });
  // The parts' settings: a point of the wheel, and the warm white's percent, each made whole.
  const parts = useMemo(
    () =>
      setting
        ? {
            wheel: derive<string, WheelPoint>(setting, (p) => {
              if (p.sat > 0) hue.current = p.hue;
              return formatLed({ rgb: fromWheel(p), w: now.current.w });
            }),
            warm: derive<string, number>(setting, (n) => formatLed(withWarm(now.current, n))),
          }
        : null,
    [setting],
  );
  const pct = warmPercent(c);
  const words = wordsFor(c);
  const white = usesWhite(c);
  return (
    <div className={styles.editor}>
      {strip}
      <p className={cx(text.d2, styles.words)} aria-live="polite">
        {words}
        {white && <WMark />}
      </p>
      <Swatches
        swatches={SWATCHES}
        value={chosenSwatch(c)}
        onChange={(id) => {
          const sw = SWATCHES.find((s) => s.id === id);
          const v = sw && parseLed(sw.value);
          if (!v) return;
          setting?.complete(formatLed(sw.id === 'warm' ? v : { rgb: v.rgb, w: c.w }));
        }}
        {...gate}
      />
        <Wheel
        size={wheelSize}
        value={point}
        demo={demo}
        setting={parts?.wheel}
        {...gate}
      />
      <div className={styles.warm}>
        <div className={styles.warmHead}>
          <h3 className={cx(text.h, styles.warmName)}>Warm white</h3>
          <p className={cx(text.m, styles.warmSays)}>From the white LED, added to the color</p>
        </div>
        <div className={styles.warmRow}>
          <WMark />
<div className={styles.warmStrip}>
          <BrightnessStrip
            label="Warm white"
            value={pct}
            colors={[WARM]}
            noSun
            setting={parts?.warm}
            {...gate}
          />
          </div>
        </div>
      </div>
      {white && (
        <p className={cx(text.b, styles.wLine)}>
          <WMark /> This color uses the white LED. On the house it is warmer and softer than a screen can show.
        </p>
      )}
    </div>
  );
}

/** onScreenColor is what a screen draws for a written color (the strip at the top uses it). */
export function onScreenColor(value: string): RGB {
  const c = parseLed(value);
  return c ? onScreen(c) : [0, 0, 0];
}
