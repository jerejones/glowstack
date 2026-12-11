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

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Key } from 'react-aria-components';
import { Button as AriaButton, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Button, ButtonRow } from './Button.tsx';
import { Choice } from './Choice.tsx';
import { Icon, TRAVELS, type IconName } from './Icon.tsx';
import { Slider } from './Slider.tsx';
import { TextField } from './TextField.tsx';
import { useDragValue, type Feed } from './useDragValue.ts';
import { defined, Reasoned, useGate, type Gated } from './reason.tsx';
import { inUnit, others, readLength, readWhole, seedOf, spoken, stepLimits, typedDecimal, UNIT_LABEL, UNIT_WORD, UNITS_SHOWN, type Unit } from './units.ts';
import type { RGB } from './BrightnessStrip.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Settings.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

function single(onChange: ((id: string) => void) | undefined) {
  return (keys: Set<Key>) => {
    const [k] = keys;
    if (k !== undefined) onChange?.(String(k));
  };
}

/**
 * TravelTiles: `missing` are the ways this house has no travel for. Their
 * tiles are disabled, and one line under the grid says why (F6.1: disabled
 * is a reason), naming them.
 */
export function TravelTiles({ value, onChange, missing = [], ...gate }: Gated & { value: IconName; onChange?: (travel: IconName) => void; missing?: readonly IconName[] }) {
  const { isDisabled, reason } = useGate(gate);
  const words = TRAVELS.filter((t) => missing.includes(t.icon)).map((t) => t.word);
  const none = words.length ? `This house has no travel for ${words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`} yet.` : null;
  return (
    <Reasoned reason={reason ?? none} disabled={isDisabled} block>
      {(describedBy) => (
        <ToggleButtonGroup
          className={cx(styles.tiles)}
          aria-label="Travels"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value]}
          isDisabled={isDisabled}
          onSelectionChange={single(onChange as (id: string) => void)}
          {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })}
        >
          {TRAVELS.map((t) => (
              <ToggleButton key={t.icon} id={t.icon} className={cx(styles.tile)} isDisabled={isDisabled || missing.includes(t.icon)} {...defined({ 'aria-describedby': isDisabled || missing.includes(t.icon) ? describedBy : undefined })}>
                <Icon name={t.icon} size={18} />
                <span>{t.word}</span>
                {t.icon === value && <Icon name="check" size={14} className={cx(styles.cornerCheck)} />}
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

export function Swatches({ swatches, value, onChange, onMore, ...gate }: Gated & { swatches: readonly Swatch[]; value: string | null; onChange?: (id: string) => void; onMore?: () => void }) {
  const { isDisabled, reason } = useGate(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} block>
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
                {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })}
                style={vars({ '--c': cssColor(...sw.rgb) })}
              >
                {sw.id === value && (
                  <span className={cx(styles.disc)}>
                    <Icon name="check" size={14} />
                  </span>
                )}
                {sw.white && <WMark />}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          {onMore && <AriaButton className={cx(styles.swatch, styles.more)} aria-label="Any color: the wheel" isDisabled={isDisabled} onPress={onMore} {...defined({ 'aria-describedby': describedBy })} />}
        </div>
      )}
    </Reasoned>
  );
}

/** How long a press is held before it repeats, and how often it repeats then (ms). */
const REPEAT_AFTER = 450;
const REPEAT_EVERY = 80;

/**
 * useRepeat: a press steps once, and holding it steps again and again. A
 * touch steps at its release (so a finger that scrolls steps nothing) unless
 * it was held long enough to repeat. It stops when the press ends, and when
 * the button is disabled or gone.
 */
export function useRepeat(step: () => void, disabled: boolean) {
  const latest = useRef(step);
  latest.current = step;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const repeated = useRef(false);
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);
  useEffect(() => stop, [stop]);
  return {
    onPressStart: () => {
      stop();
      repeated.current = false;
      const tick = (ms: number) => {
        timer.current = setTimeout(() => {
          repeated.current = true;
          latest.current();
          tick(REPEAT_EVERY);
        }, ms);
      };
      tick(REPEAT_AFTER);
    },
    onPressEnd: stop,
    onPress: () => {
      if (!repeated.current) latest.current();
    },
  };
}

/**
 * NumberEditor types a number in place of a control (the stepper's
 * number, a length in one unit): the field takes focus with its number
 * selected, Apply (or Enter) sets it when it reads, Cancel (or Escape)
 * leaves it. Escape stops here, so it never also closes the sheet around
 * it. When it closes, focus goes back to what opened it.
 *
 * `disabled` is its parent's reason, gate included: while it is set, Apply
 * (and Enter) do nothing. Cancel and Escape stay usable while disabled, and
 * so is the field with the pending number (both are `data-stays-live`); a
 * refused number is not kept to be applied later. `lineElsewhere`: its parent already draws
 * that reason (Length), so the editor draws no second line.
 */
export function NumberEditor({ label, initial, decimal, read, onApply, onCancel, disabled = null, lineElsewhere = false, autoFocus = true }: { label: string; initial: string; decimal: boolean; disabled?: string | null; lineElsewhere?: boolean; autoFocus?: boolean; read: (typed: string) => { value: number } | { error: string }; onApply: (value: number) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return; // /kit draws one open without taking the page's focus
    field.current?.focus();
    field.current?.select();
  }, [autoFocus]);
  const got = read(typed);
  const error = 'error' in got ? got.error : null;
  // One line says what is wrong with the number, or why it cannot be applied now; it describes the field and Apply.
  return (
    <Reasoned reason={lineElsewhere ? null : disabled} error={disabled ? null : error} block>
      {() => (
        <form
          className={cx(styles.typing)}
          onSubmit={(e) => {
            e.preventDefault();
            if ('value' in got && !disabled) onApply(got.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault(); // not the sheet's close request too
            e.stopPropagation();
            onCancel();
          }}
        >
          {/* The pending number stays editable while the editor is disabled: only Apply waits. */}
          <span className={cx(styles.contents)} data-stays-live>
            <TextField label={label} value={typed} invalid={error !== null} numeric={!decimal} decimal={decimal} inputRef={field} onChange={setTyped} />
          </span>
          <ButtonRow>
            <span className={cx(styles.staysLive)} data-stays-live>
              <Button tone="quiet" size="md" block onPress={onCancel}>
                Cancel
              </Button>
            </span>
            <Button size="md" disabled={disabled ?? error} reasonElsewhere submit>
              Apply
            </Button>
          </ButtonRow>
        </form>
      )}
    </Reasoned>
  );
}

/** useReturnFocus puts focus back on a trigger after the editor it opened closes. */
function useReturnFocus(open: boolean) {
  const trigger = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open) trigger.current?.focus();
    was.current = open;
  }, [open]);
  return trigger;
}

export function Stepper({ label, value, min = 1, max = Infinity, words, minReason, maxReason, onChange, ...gate }: Gated & { label: string; value: number; min?: number; max?: number; words: (n: number) => string; minReason?: string; maxReason?: string; /** Each tap, hold step and typed number. */ onChange?: (n: number) => void }) {
  const { isDisabled, reason, why } = useGate(gate);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const { atMin, atMax, line } = stepLimits(value, min, max, reason, minReason, maxReason);
  // Each bound stops at its limit, as when the stepper is disabled.
  const less = useRepeat(() => onChange?.(Math.max(min, value - 1)), isDisabled || atMin);
  const more = useRepeat(() => onChange?.(Math.min(max, value + 1)), isDisabled || atMax);
  const rooted = (el: ReactNode) => <span className={styles.adjusting}>{el}</span>;
  if (typing)
    return rooted(
      <NumberEditor
        label={`${label}, typed`}
        initial={String(value)}
        decimal={false}
        disabled={why}
        read={(t) => readWhole(t, min, max)}
        onApply={(n: number) => {
          onChange?.(n);
          setTyping(false);
        }}
        onCancel={() => setTyping(false)}
      />,
    );
  return (
    <Reasoned reason={line} disabled={isDisabled} block>
      {(describedBy) => rooted(
        <div className={cx(styles.stepper, isDisabled && styles.off)} role="group" aria-label={label} {...defined({ 'aria-describedby': describedBy })}>
            <span className={styles.hold}>
              <AriaButton className={cx(styles.step)} aria-label={`One less: ${words(value - 1)}`} isDisabled={isDisabled || atMin} {...defined({ 'aria-describedby': atMin || isDisabled ? describedBy : undefined })} {...less}>
                <Icon name="minus" />
              </AriaButton>
            </span>
          <AriaButton ref={trigger} className={cx(styles.stepValue)} aria-label={`${words(value)}. Type a number`} data-opens="editor" isDisabled={isDisabled} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} onPress={() => setTyping(true)}>
            {words(value)}
          </AriaButton>
            <span className={styles.hold}>
              <AriaButton className={cx(styles.step)} aria-label={`One more: ${words(value + 1)}`} isDisabled={isDisabled || atMax} {...defined({ 'aria-describedby': atMax || isDisabled ? describedBy : undefined })} {...more}>
                <Icon name="plus" />
              </AriaButton>
            </span>
        </div>
      )}
    </Reasoned>
  );
}

/**
 * Seed: the number and Shuffle. What is typed is a gesture, held like a
 * drag (useDragValue): the field shows the
 * typed number while the field is being typed in, and the server's value
 * otherwise. Each valid number is a step (`onChange(n, false)`); leaving the
 * field ends it, sending the last valid number (`true`), or abandoning it
 * when what is left is not a number (`'cancel'`, which reaches the consumer
 * even while the control is inert, since it sends nothing). Shuffle is a
 * gesture of one press. A refusal or the link closing returns the field to
 * the server's value when the typing ends.
 */
export function Seed({ value, onChange, onCancel, ...gate }: Gated & { value: number; onChange?: (seed: number, end?: boolean) => void; onCancel?: (seed: number) => void }) {
  const { isDisabled, reason, why } = useGate(gate);
  const valid = (t: string) => seedOf(t) !== null;
  const held = useDragValue<string>(
    String(value),
    (t, phase) => {
      if (phase === 'cancel') onCancel?.(seedOf(t) ?? value);
      else {
        const v = seedOf(t);
        if (v !== null) onChange?.(v, phase);
      }
    },
    { inert: isDisabled },
  );
  const typed = held.value;
  const error = held.active && !valid(typed) ? 'Use a number up to 65535' : null;
  // One line says why both are disabled, and describes both.
  return (
    <Reasoned reason={reason} disabled={isDisabled} block>
      {() => (
        <div className={cx(styles.seed)} onBlur={() => held.active && (valid(held.value) ? held.commit(held.value) : held.cancel())}>
          <TextField label="Seed" showLabel numeric value={typed} error={error} disabled={why} reasonElsewhere onChange={(t) => held.change(t)} />
          <Button size="md" icon="shuffle" block disabled={why} reasonElsewhere onPress={() => onChange?.(Math.floor(Math.random() * 65536), true)}>
            Shuffle
          </Button>
        </div>
      )}
    </Reasoned>
  );
}

/** Its setting takes a drag's steps and end; a key's step and a typed length applied are whole changes. */
export function Length({ label, meters, min, max, perMeter, unit, onUnit, setting, density, ...gate }: Gated & { label: string; meters: number; min: number; max: number; perMeter: number; unit: Unit; onUnit?: (u: Unit) => void; setting?: Feed<number> | undefined; /** 'compact' (K-dense): at a desk, the units and "Type it in" on one line. */ density?: 'regular' | 'compact' | undefined }) {
  const { isDisabled, reason, why } = useGate(gate);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const asNumber = (u: Unit) => (u === 'm' ? String(Math.round(meters * 100) / 100) : u === 'ft' ? String(Math.round((meters / 0.3048) * 10) / 10) : String(Math.round(meters * perMeter)));
  const shared = { disabled: why, reasonElsewhere: true };
  // The units, or the number being typed in their place; and the button that types one.
  const units = typing ? (
    <NumberEditor
      label={`${label}, in ${UNIT_WORD[unit]}`}
      initial={asNumber(unit)}
      decimal={typedDecimal(unit)}
      disabled={why}
      lineElsewhere
      read={(t) => readLength(t, unit, perMeter, min, max)}
      onApply={(m: number) => {
        setting?.commit(m);
        setTyping(false);
      }}
      onCancel={() => setTyping(false)}
    />
  ) : (
    <Choice label={`${label}, typed in`} equal options={UNITS_SHOWN.map((u) => ({ id: u, label: UNIT_LABEL[u] }))} value={unit} {...defined({ onChange: onUnit })} {...shared} />
  );
  const typeIt = !typing && (
    <Button tone="quiet" size="sm" buttonRef={trigger} opens="editor" onPress={() => setTyping(true)} {...shared}>
      Type it in {UNIT_WORD[unit]}
    </Button>
  );
  return (
    // One line under the whole setting says why it is disabled, and describes each part.
    <Reasoned reason={reason} disabled={isDisabled} block>
      {() => (
        <div className={cx(styles.length)}>
          {/* The chosen unit's value is the one shown with the name; the other two smaller under it (FX1b, P26, P27). */}
          <Slider label={label} valueText={inUnit(meters, perMeter, unit)} spoken={spoken(meters, perMeter, unit)} value={meters} min={min} max={max} step={0.1} setting={setting} {...shared} />
          <p className={cx(text.m, styles.otherUnits)} aria-hidden="true">
            {others(meters, perMeter, unit)}
          </p>
          {density === 'compact' ? (
            // At a desk, one line (K-dense); on a phone this box is not drawn (display: contents) and its parts are the
            // length's own, as regular.
            <div className={cx(styles.unitLine)}>
              {units}
              {typeIt}
            </div>
          ) : (
            <>
              {units}
              {typeIt}
            </>
          )}
        </div>
      )}
    </Reasoned>
  );
}

export function Token({ children, picture, onPress, ...gate }: Gated & { children: ReactNode; picture?: ReactNode; onPress?: () => void }) {
  const { isDisabled, reason } = useGate(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled}>
      {(describedBy) => (
        <AriaButton className={cx(styles.token)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress })}>
          {picture}
          <span className={cx(styles.tokenWords)}>{children}</span>
          <Icon name="down" size={18} className={cx(styles.tokenArrow)} />
        </AriaButton>
      )}
    </Reasoned>
  );
}
