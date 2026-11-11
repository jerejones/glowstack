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
import { useHeldValue, type Phase } from './useHeldValue.ts';
import { defined, demoAttrs, Guarded, Reasoned, useGated, type Demo, type Gated, type GuardProps, type Report } from './control.tsx';
import { inUnits, parse, spoken, UNITS, type Unit } from './units.ts';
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

/**
 * TravelTiles: `missing` are the ways this house has no travel for. Their
 * tiles are disabled, and one line under the grid says why (F6.1: disabled
 * is a reason), naming them.
 */
export function TravelTiles({ value, onChange, missing = [], demo, ...gate }: Gated & { value: IconName; onChange?: (travel: IconName) => void; missing?: readonly IconName[]; demo?: Demo | undefined }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const words = TRAVELS.filter((t) => missing.includes(t.icon)).map((t) => t.word);
  const none = words.length ? `This house has no travel for ${words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`} yet.` : null;
  return (
    <Reasoned reason={reason ?? none} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <ToggleButtonGroup
          className={cx(styles.tiles)}
          aria-label="Travels"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value]}
          isDisabled={isDisabled}
          onSelectionChange={single(report(onChange as (id: string) => void))}
          {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })}
        >
          {TRAVELS.map((t) => {
            const tile = (
              <ToggleButton key={t.icon} id={t.icon} className={cx(styles.tile)} isDisabled={isDisabled || missing.includes(t.icon)} {...defined({ 'aria-describedby': isDisabled || missing.includes(t.icon) ? describedBy : undefined })} {...demoAttrs(t.icon === value ? demo : undefined)}>
                <Icon name={t.icon} size={18} />
                <span>{t.word}</span>
                {t.icon === value && <Icon name="check" size={14} className={cx(styles.cornerCheck)} />}
              </ToggleButton>
            );
            // A way this house has no travel for is inert by the kit's one predicate: its own guard, with the reason.
            return missing.includes(t.icon) && none ? (
              <InertTile key={t.icon} reason={none}>
                {tile}
              </InertTile>
            ) : (
              tile
            );
          })}
        </ToggleButtonGroup>
      )}
    </Reasoned>
  );
}

/** InertTile holds a tile that cannot be chosen, with a guard that is inert for its reason (F6.11's walks). */
function InertTile({ reason, children }: { reason: string; children: ReactNode }) {
  const g = useGated({ disabled: reason });
  return <Guarded guard={g.guard}>{children}</Guarded>;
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
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <div className={cx(styles.swatchRow)}>
          <ToggleButtonGroup
            className={cx(styles.swatches)}
            aria-label="Color"
            selectionMode="single"
            selectedKeys={value === null ? [] : [value]}
            isDisabled={isDisabled}
            onSelectionChange={single(report(onChange))}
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
                {...demoAttrs(sw.id === value ? demo : undefined)}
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
          {onMore && <AriaButton className={cx(styles.swatch, styles.more)} aria-label="Any color: the wheel" isDisabled={isDisabled} onPress={report(onMore)} {...defined({ 'aria-describedby': describedBy })} />}
        </div>
      )}
    </Reasoned>
  );
}

/**
 * usePressRepeat: a press steps once, and holding it steps again and again,
 * faster than tapping ("Holding a button repeats", the design's Bands).
 *
 * A touch is an adjustment or a scroll, decided once (F6 reviews 4 and 5):
 *
 *   - A finger (or a pen) steps nothing when it lands: it may be the start
 *     of a scroll, which the browser decides when the finger moves. If the
 *     browser takes it for a scroll, the press ends (pointercancel), and
 *     nothing was reported.
 *   - A completed tap steps once.
 *   - A finger held still for 450 ms has claimed the hold. From then on the
 *     hold owns the touch until the finger lifts: a non-passive touchmove on
 *     the button prevents the browser's pan for the rest of that touch, even
 *     after the finger has left the button and the press has ended, so a
 *     claimed hold never becomes a scroll. It steps and repeats while the
 *     press lasts.
 *
 * A mouse cannot scroll the page by pressing, so it steps at once and
 * repeats while held. Keys step on each press, and a held key repeats by
 * itself. A hold also ends when the control is disabled: the button may
 * never see its press end then. Every step reports with the permit of the
 * press it belongs to, taken when the press starts (useGated's take): a
 * step never borrows a later gesture's permit.
 */
function usePressRepeat(step: (report: Report) => void, disabled: boolean, take: () => Report) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepped = useRef(false);
  const claimed = useRef(false);
  const latest = useRef(step);
  latest.current = step;
  // Every step of a press reports with that press's own permit, taken when it starts.
  const held = useRef<Report | null>(null);
  const go = () => {
    if (held.current) latest.current(held.current);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (disabled) stop();
  }, [disabled]);
  // Once a hold is claimed, the touch is the hold's until it lifts: the browser may not pan
  // it, even after the finger has left the button and React Aria has ended the press (the
  // button still receives that touch's moves and its end). A callback ref, since the button
  // comes and goes (the stepper draws the editor in its place).
  const button = useCallback((el: HTMLButtonElement | null) => {
    if (!el) return;
    const own = (e: TouchEvent) => {
      if (claimed.current && e.cancelable) e.preventDefault();
    };
    const lifted = () => {
      claimed.current = false;
    };
    el.addEventListener('touchmove', own, { passive: false });
    el.addEventListener('touchend', lifted);
    el.addEventListener('touchcancel', lifted);
    return () => {
      el.removeEventListener('touchmove', own);
      el.removeEventListener('touchend', lifted);
      el.removeEventListener('touchcancel', lifted);
    };
  }, []);
  const hold = (wait: number) => {
    timer.current = setTimeout(() => {
      claimed.current = true;
      stepped.current = true;
      go();
      hold(80);
    }, wait);
  };
  return {
    ref: button,
    onPressStart: (e: { pointerType: string }) => {
      stop();
      claimed.current = false;
      stepped.current = false;
      held.current = take();
      if (e.pointerType === 'keyboard' || e.pointerType === 'virtual') return; // keys step on press, and repeat by themselves
      if (e.pointerType === 'mouse') {
        stepped.current = true;
        go();
      }
      hold(450);
    },
    onPressEnd: stop,
    // A completed press: a key, or a tap that did not become a hold or a scroll.
    onPress: () => {
      if (!stepped.current) go();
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
 * is disabled with that reason. Applying is an action with a permit
 * (useGated): Apply's press, or the Enter that submits, must have begun
 * while the editor was enabled and not been voided since, so a press on a
 * disabled Apply never applies, even when the link comes back before it is
 * released or before React Aria's delayed click. Cancel and Escape stay
 * usable while disabled, and so is the field with the pending number (both
 * are `data-stays-live`); a refused number is
 * not kept to be applied later. `lineElsewhere`: its parent already draws
 * that reason (Length), so the editor draws no second line.
 */
export function NumberEditor({ label, initial, decimal, read, onApply, onCancel, disabled = null, lineElsewhere = false, autoFocus = true }: { label: string; initial: string; decimal: boolean; disabled?: string | null; lineElsewhere?: boolean; autoFocus?: boolean; read: (typed: string) => { value: number } | { error: string }; onApply: (value: number) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  const { report, guard } = useGated({ disabled });
  useEffect(() => {
    if (!autoFocus) return; // /kit draws one open without taking the page's focus
    field.current?.focus();
    field.current?.select();
  }, [autoFocus]);
  const got = read(typed);
  const error = 'error' in got ? got.error : null;
  // The editor's own guard judges its form's submit; Apply's clicks are judged by Apply's guard.
  const { onClickCapture: _clicks, ...submitGuard } = guard;
  // One line says what is wrong with the number, or why it cannot be applied now; it describes the field and Apply.
  return (
    <Reasoned reason={lineElsewhere ? null : disabled} error={disabled ? null : error} block guard={submitGuard as GuardProps}>
      {() => (
        <form
          className={cx(styles.typing)}
          onSubmit={(e) => {
            e.preventDefault();
            if ('value' in got) report(onApply)(got.value);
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

/** `demo` (/kit only) draws pointer-over and pressed on the one-more button, and focus on the number. */
export function Stepper({ label, value, min = 1, max = Infinity, words, minReason, maxReason, onChange, demo, ...gate }: Gated & { label: string; value: number; min?: number; max?: number; words: (n: number) => string; minReason?: string; maxReason?: string; onChange?: (n: number) => void; demo?: Demo | undefined }) {
  const { isDisabled, reason, why, report, guard } = useGated(gate);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const atMin = value <= min;
  const atMax = value >= max;
  // Each bound is a control of its own to the guard (F6 review 7, M13): inert at its limit as when the
  // stepper is, so a press begun on a minus at its least never steps, whatever the value becomes before it ends.
  const lessGate = useGated({ disabled: why ?? (atMin ? (minReason ?? 'At the least') : null) });
  const moreGate = useGated({ disabled: why ?? (atMax ? (maxReason ?? 'At the most') : null) });
  const less = usePressRepeat((r) => r(onChange)(Math.max(min, value - 1)), lessGate.inert, lessGate.take);
  const more = usePressRepeat((r) => r(onChange)(Math.min(max, value + 1)), moreGate.inert, moreGate.take);
  const line = reason ?? (atMin ? (minReason ?? null) : atMax ? (maxReason ?? null) : null);
  if (typing)
    return (
      <Guarded guard={guard}>
      <NumberEditor
        label={`${label}, typed`}
        initial={String(value)}
        decimal={false}
        disabled={why}
        read={(t) => {
          const n = Number(t.trim());
          if (!/^\d+$/.test(t.trim())) return { error: 'Type a whole number' };
          if (n < min || n > max) return { error: Number.isFinite(max) ? `From ${min} to ${max}` : `${min} or more` };
          return { value: n };
        }}
        onApply={report((n: number) => {
          onChange?.(n);
          setTyping(false);
        })}
        onCancel={() => setTyping(false)}
      />
      </Guarded>
    );
  return (
    <Reasoned reason={line} disabled={isDisabled} block guard={guard}>
      {(describedBy) => (
        <div className={cx(styles.stepper, isDisabled && styles.off)} role="group" aria-label={label} {...defined({ 'aria-describedby': describedBy })}>
          <Guarded guard={lessGate.guard}>
            <AriaButton className={cx(styles.step)} aria-label={`One less: ${words(value - 1)}`} isDisabled={isDisabled || atMin} {...defined({ 'aria-describedby': atMin || isDisabled ? describedBy : undefined })} {...less}>
              <Icon name="minus" />
            </AriaButton>
          </Guarded>
          <AriaButton ref={trigger} className={cx(styles.stepValue)} aria-label={`${words(value)}. Type a number`} data-opens="editor" isDisabled={isDisabled} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} {...demoAttrs(demo === 'focus' ? demo : undefined)} onPress={() => setTyping(true)}>
            {words(value)}
          </AriaButton>
          <Guarded guard={moreGate.guard}>
            <AriaButton className={cx(styles.step)} aria-label={`One more: ${words(value + 1)}`} isDisabled={isDisabled || atMax} {...defined({ 'aria-describedby': atMax || isDisabled ? describedBy : undefined })} {...demoAttrs(demo !== 'focus' ? demo : undefined)} {...more}>
              <Icon name="plus" />
            </AriaButton>
          </Guarded>
        </div>
      )}
    </Reasoned>
  );
}

/**
 * Seed: the number and Shuffle. What is typed is a gesture, held by
 * useHeldValue like every setting's (WP5 review 3, M2): the field shows the
 * typed number while the field is being typed in, and the server's value
 * otherwise. Each valid number is a step (`onChange(n, false)`); leaving the
 * field ends it, sending the last valid number (`true`), or abandoning it
 * when what is left is not a number (`'cancel'`, which reaches the consumer
 * even while the control is inert, since it sends nothing). Shuffle is a
 * gesture of one press. A refusal or the link closing returns the field to
 * the server's value when the typing ends.
 */
export function Seed({ value, onChange, ...gate }: Gated & { value: number; onChange?: (seed: number, phase?: Phase) => void }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const valid = (t: string) => /^\d{1,5}$/.test(t.trim()) && Number(t) <= 65535;
  const held = useHeldValue<string>(String(value), {
    pointer: false,
    inert: isDisabled,
    send: (t, phase) => {
      if (phase === 'cancel') onChange?.(valid(t) ? Number(t) : value, 'cancel');
      else if (valid(t)) report(onChange)(Number(t), phase);
    },
  });
  const typed = held.value;
  const error = held.active && !valid(typed) ? 'Use a number up to 65535' : null;
  // One line says why both are disabled, and describes both.
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {() => (
        <div className={cx(styles.seed)} onBlur={() => held.active && (valid(held.value) ? held.end() : held.cancel())}>
          <TextField label="Seed" showLabel numeric value={typed} error={error} disabled={reason} reasonElsewhere onChange={(t) => held.move(t)} />
          <Button size="md" icon="shuffle" block disabled={reason} reasonElsewhere onPress={() => report(onChange)(Math.floor(Math.random() * 65536), true)}>
            Shuffle
          </Button>
        </div>
      )}
    </Reasoned>
  );
}

const UNIT_WORD: Record<Unit, string> = { m: 'meters', ft: 'feet', lights: 'lights' };

/** `demo` (/kit only) draws a state on the slider. */
/** `onChangeEnd` is once at the end of each change: a drag let go, a key's step, a typed length applied. */
export function Length({ label, meters, min, max, perMeter, unit, onUnit, onChange, onChangeEnd, demo, ...gate }: Gated & { label: string; meters: number; min: number; max: number; perMeter: number; unit: Unit; onUnit?: (u: Unit) => void; onChange?: (m: number) => void; onChangeEnd?: ((m: number) => void) | undefined; demo?: Demo | undefined }) {
  const { isDisabled, reason, why, report, guard } = useGated(gate);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const all = inUnits(meters, perMeter);
  const asNumber = (u: Unit) => (u === 'm' ? String(Math.round(meters * 100) / 100) : u === 'ft' ? String(Math.round((meters / 0.3048) * 10) / 10) : String(Math.round(meters * perMeter)));
  const shared = { disabled: reason, reasonElsewhere: true };
  return (
    // One line under the whole setting says why it is disabled, and describes each part.
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {() => (
        <div className={cx(styles.length)}>
          <Slider label={label} valueText={`${all.m} · ${all.ft} · ${all.lights}`} spoken={spoken(meters, perMeter, unit)} value={meters} min={min} max={max} step={0.1} onChange={report(onChange)} onChangeEnd={report(onChangeEnd)} demo={demo} {...shared} />
          {typing ? (
            <NumberEditor
              label={`${label}, in ${UNIT_WORD[unit]}`}
              initial={asNumber(unit)}
              decimal={unit !== 'lights'}
              disabled={why}
              lineElsewhere
              read={(t) => {
                const m = parse(t, unit, perMeter);
                if (m === null) return { error: `Type a length in ${UNIT_WORD[unit]}` };
                if (m < min || m > max) return { error: `Between ${inUnits(min, perMeter)[unit]} and ${inUnits(max, perMeter)[unit]}` };
                return { value: m };
              }}
              onApply={report((m: number) => {
                onChange?.(m);
                onChangeEnd?.(m);
                setTyping(false);
              })}
              onCancel={() => setTyping(false)}
            />
          ) : (
            <Choice label={`${label}, typed in`} equal options={UNITS.map((u) => ({ id: u, label: all[u] }))} value={unit} onChange={report(onUnit)} {...shared} />
          )}
          {!typing && (
            <Button tone="quiet" size="sm" buttonRef={trigger} opens="editor" onPress={() => setTyping(true)} {...shared}>
              Type it in {UNIT_WORD[unit]}
            </Button>
          )}
        </div>
      )}
    </Reasoned>
  );
}

export function Token({ children, picture, onPress, demo, ...gate }: Gated & { children: ReactNode; picture?: ReactNode; onPress?: () => void; demo?: Demo | undefined }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <AriaButton className={cx(styles.token)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress: onPress && report(onPress) })} {...demoAttrs(demo)}>
          {picture}
          <span className={cx(styles.tokenWords)}>{children}</span>
          <Icon name="down" size={18} className={cx(styles.tokenArrow)} />
        </AriaButton>
      )}
    </Reasoned>
  );
}
