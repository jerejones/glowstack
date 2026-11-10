// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The kinds of setting beyond the slider, the switch and the choices
// (the design's table under "Adjusting a look that is on"), one component
// each:
//
//   TravelTiles  how a pattern travels: the six pictograms with their
//                words in one grid, nothing off the edge; chosen carries
//                its check in the tile's corner
//   Swatches     a color: round swatches, the chosen one ringed inside its
//                edge with a check on a dark disc (so it reads on yellow
//                and on white); a W on a color that uses the white LED;
//                the last swatch opens the wheel. No swatch is ringed when
//                the color matches none. The color's name in words is the
//                screen's ("Red + 10% warm white").
//   Stepper      one less, the number, one more; holding a button repeats.
//                At its least the minus is disabled with the reason.
//   Seed         the number, and Shuffle for a new one.
//   Length       a slider and the length in all three units at once; the
//                chosen unit is filled, and choosing it again types the
//                number in that unit.
//   Token        a word of the try-on sentence that opens a list ("Put
//                [Plum dusk] on [Porch]"): an outlined button in display
//                type with an arrow.
//   WMark        the W: this color uses the white LED, which a screen can
//                only approximate.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Key } from 'react-aria-components';
import { Button as AriaButton, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Button } from './Button.tsx';
import { Choice } from './Choice.tsx';
import { Icon, TRAVELS, type IconName } from './Icon.tsx';
import { Slider } from './Slider.tsx';
import { TextField } from './TextField.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { inUnits, parse, UNITS, type Unit } from './units.ts';
import type { RGB } from './BrightnessStrip.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Settings.module.css';
import { cx } from '../styles/cx.ts';

function single(onChange: ((id: string) => void) | undefined) {
  return (keys: Set<Key>) => {
    const [k] = keys;
    if (k !== undefined) onChange?.(String(k));
  };
}

export function TravelTiles({ value, onChange, demo, ...gate }: Gated & { value: IconName; onChange?: (travel: IconName) => void; demo?: Demo | undefined }) {
  const { isDisabled, reason } = useGated(gate);
  return (
    <Reasoned reason={reason} block>
      {(describedBy) => (
        <ToggleButtonGroup
          className={cx(styles.tiles)}
          aria-label="Travels"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value]}
          isDisabled={isDisabled}
          onSelectionChange={single(onChange as (id: string) => void)}
          {...defined({ 'aria-describedby': describedBy })}
        >
          {TRAVELS.map((t) => (
            <ToggleButton key={t.icon} id={t.icon} className={cx(styles.tile)} {...demoAttrs(t.icon === value ? demo : undefined)}>
              <Icon name={t.icon} size={18} />
              <span>{t.word}</span>
              {t.icon === value && <Icon name="check" size={18} className={cx(styles.cornerCheck)} />}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
    </Reasoned>
  );
}

export function WMark() {
  return (
    <span className={cx(styles.w)} aria-hidden="true">
      W
    </span>
  );
}

export interface Swatch {
  id: string;
  /** Its spoken name: "Red". */
  name: string;
  rgb: RGB;
  /** It uses the white LED: the W. */
  white?: boolean;
}

export function Swatches({ swatches, value, onChange, onMore, demo, ...gate }: Gated & { swatches: readonly Swatch[]; value: string | null; onChange?: (id: string) => void; onMore?: () => void; demo?: Demo | undefined }) {
  const { isDisabled, reason } = useGated(gate);
  return (
    <Reasoned reason={reason} block>
      {(describedBy) => (
        <div className={cx(styles.swatchRow)}>
          <ToggleButtonGroup
            className={cx(styles.swatches)}
            aria-label="Color"
            selectionMode="single"
            selectedKeys={value === null ? [] : [value]}
            isDisabled={isDisabled}
            onSelectionChange={single(onChange)}
            {...defined({ 'aria-describedby': describedBy })}
          >
            {swatches.map((sw) => (
              <ToggleButton
                key={sw.id}
                id={sw.id}
                className={cx(styles.swatch)}
                aria-label={sw.white ? `${sw.name}, with the white LED` : sw.name}
                style={vars({ '--c': cssColor(...sw.rgb) })}
                {...demoAttrs(sw.id === value ? demo : undefined)}
              >
                {sw.id === value && (
                  <span className={cx(styles.disc)}>
                    <Icon name="check" size={18} />
                  </span>
                )}
                {sw.white && <WMark />}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          {onMore && <AriaButton className={cx(styles.swatch, styles.more)} aria-label="Any color: the wheel" isDisabled={isDisabled} onPress={onMore} />}
        </div>
      )}
    </Reasoned>
  );
}

/** usePressRepeat: a press steps once, and holding it steps again and again, faster than tapping. */
function usePressRepeat(step: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(step);
  latest.current = step;
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return {
    onPressStart: (e: { pointerType: string }) => {
      if (e.pointerType === 'keyboard' || e.pointerType === 'virtual') return; // keys repeat by themselves
      latest.current();
      const again = (wait: number) => {
        timer.current = setTimeout(() => {
          latest.current();
          again(80);
        }, wait);
      };
      again(450);
    },
    onPressEnd: stop,
    onPress: (e: { pointerType: string }) => {
      if (e.pointerType === 'keyboard' || e.pointerType === 'virtual') latest.current();
    },
  };
}

export function Stepper({ label, value, min = 1, max = Infinity, words, minReason, onChange, ...gate }: Gated & { label: string; value: number; min?: number; max?: number; words: (n: number) => string; minReason?: string; onChange?: (n: number) => void }) {
  const { isDisabled, reason } = useGated(gate);
  const less = usePressRepeat(() => onChange?.(Math.max(min, value - 1)));
  const more = usePressRepeat(() => onChange?.(Math.min(max, value + 1)));
  const atMin = value <= min;
  return (
    <Reasoned reason={reason ?? (atMin ? (minReason ?? null) : null)} block>
      {(describedBy) => (
        <div className={cx(styles.stepper, isDisabled && styles.off)} role="group" aria-label={label} {...defined({ 'aria-describedby': describedBy })}>
          <AriaButton className={cx(styles.step)} aria-label={`One less: ${words(value - 1)}`} isDisabled={isDisabled || atMin} {...less}>
            <Icon name="minus" />
          </AriaButton>
          <output className={cx(styles.stepValue)} aria-live="polite">
            {words(value)}
          </output>
          <AriaButton className={cx(styles.step)} aria-label={`One more: ${words(value + 1)}`} isDisabled={isDisabled || value >= max} {...more}>
            <Icon name="plus" />
          </AriaButton>
        </div>
      )}
    </Reasoned>
  );
}

export function Seed({ value, onChange, ...gate }: Gated & { value: number; onChange?: (seed: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  useEffect(() => setTyped(String(value)), [value]);
  const n = Number(typed);
  const error = /^\d{1,5}$/.test(typed.trim()) && n <= 65535 ? null : 'Use a number up to 65535';
  return (
    <div className={cx(styles.seed)}>
      <TextField
        label="Seed"
        showLabel
        numeric
        value={typed}
        error={error}
        onChange={(t) => {
          setTyped(t);
          const v = Number(t);
          if (/^\d{1,5}$/.test(t.trim()) && v <= 65535) onChange?.(v);
        }}
        {...gate}
      />
      <Button size="md" icon="shuffle" block onPress={() => onChange?.(Math.floor(Math.random() * 65536))} {...gate} reasonElsewhere>
        Shuffle
      </Button>
    </div>
  );
}

export function Length({ label, meters, min, max, perMeter, unit, onUnit, onChange, ...gate }: Gated & { label: string; meters: number; min: number; max: number; perMeter: number; unit: Unit; onUnit?: (u: Unit) => void; onChange?: (m: number) => void }) {
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const all = inUnits(meters, perMeter);
  const asNumber = (u: Unit) => (u === 'm' ? String(Math.round(meters * 100) / 100) : u === 'ft' ? String(Math.round((meters / 0.3048) * 10) / 10) : String(Math.round(meters * perMeter)));
  const got = parse(typed, unit, perMeter);
  const error = typing && got === null ? `Type a length in ${unit === 'lights' ? 'lights' : unit === 'm' ? 'meters' : 'feet'}` : got !== null && (got < min || got > max) ? `Between ${inUnits(min, perMeter)[unit]} and ${inUnits(max, perMeter)[unit]}` : null;
  return (
    <div className={cx(styles.length)}>
      <Slider label={label} valueText={`${all.m} · ${all.ft} · ${all.lights}`} value={meters} min={min} max={max} step={0.1} onChange={(v) => onChange?.(v)} {...gate} />
      {typing ? (
        <form
          className={cx(styles.typing)}
          onSubmit={(e) => {
            e.preventDefault();
            if (got !== null && !error) {
              onChange?.(got);
              setTyping(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setTyping(false);
          }}
        >
          <TextField label={`${label}, in ${unit === 'lights' ? 'lights' : unit === 'm' ? 'meters' : 'feet'}`} numeric value={typed} error={error} onChange={setTyped} {...gate} />
          <Button size="md" onPress={() => setTyping(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <Choice
          label={`${label}, typed in`}
          equal
          options={UNITS.map((u) => ({ id: u, label: all[u] }))}
          value={unit}
          onChange={(u) => onUnit?.(u)}
          {...gate}
          reasonElsewhere
        />
      )}
      {!typing && (
        <Button tone="quiet" size="sm" onPress={() => { setTyped(asNumber(unit)); setTyping(true); }} {...gate} reasonElsewhere>
          Type it in {unit === 'lights' ? 'lights' : unit === 'm' ? 'meters' : 'feet'}
        </Button>
      )}
    </div>
  );
}

export function Token({ children, picture, onPress, demo, ...gate }: Gated & { children: ReactNode; picture?: ReactNode; onPress?: () => void; demo?: Demo | undefined }) {
  const { isDisabled, reason } = useGated(gate);
  return (
    <Reasoned reason={reason}>
      {(describedBy) => (
        <AriaButton className={cx(styles.token)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress })} {...demoAttrs(demo)}>
          {picture}
          <span className={cx(styles.tokenWords)}>{children}</span>
          <Icon name="down" size={18} className={cx(styles.tokenArrow)} />
        </AriaButton>
      )}
    </Reasoned>
  );
}
