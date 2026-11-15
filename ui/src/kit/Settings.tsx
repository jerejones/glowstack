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

import { useAdjustment, type StepMeta } from './useAdjustment.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useSubject } from './subject.ts';
import type { Key } from 'react-aria-components';
import { Button as AriaButton, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { Button, ButtonRow } from './Button.tsx';
import { Choice } from './Choice.tsx';
import { Icon, TRAVELS, type IconName } from './Icon.tsx';
import { Slider } from './Slider.tsx';
import { TextField } from './TextField.tsx';
import { useValueThings } from './members.ts';
import { useSetting } from './useSetting.ts';
import type { Setting } from './setting.ts';
import { defined, demoAttrs, Guarded, Reasoned, useGated, type Claim, type Demo, type Gated, type GuardProps, type Taken } from './control.tsx';
import { inUnit, others, readLength, readWhole, seedOf, spoken, stepLimits, typedDecimal, UNIT_LABEL, UNIT_WORD, UNITS_SHOWN, type Unit } from './units.ts';
import type { RGB } from './BrightnessStrip.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Settings.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { createPressRepeat, type PressRepeat } from './pressRepeat.ts';
import { holdAdapter } from './hold.ts';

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
          onSelectionChange={single(report('change', onChange as (id: string) => void))}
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
            onSelectionChange={single(report('change', onChange))}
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
          {onMore && <AriaButton className={cx(styles.swatch, styles.more)} aria-label="Any color: the wheel" isDisabled={isDisabled} onPress={report('more', onMore)} {...defined({ 'aria-describedby': describedBy })} />}
        </div>
      )}
    </Reasoned>
  );
}

/**
 * usePressRepeat: a press steps once, and holding it steps again and
 * again. The rule is pressRepeat.ts's; this hands it React Aria's press
 * events and the button's own touch events. A pointer's press is the
 * press owner's (press.ts, decision 29): the button's guard claims it as
 * it goes down, before React Aria sees it, and the hold's timer is that
 * press's, so whatever ends the press (the window blurred, the system
 * cancelled it, the link lost, the button inert or gone) stops the hold.
 * A key's press has no pointer and no timer: keys repeat by themselves.
 */
export function usePressRepeat(step: (report: Taken) => void, disabled: boolean, take: () => Taken, gate: { claim: Claim; timer: (fn: () => void, ms: number) => (() => void) | null }) {
  // Its subject (decision 31): one for the instance's whole life, so the latest step it calls always steps what
  // the control names; another (a band removed, another look) is another instance, whose unmount ends the hold.
  useSubject('usePressRepeat');
  const latest = useRef(step);
  useLayoutEffect(() => {
    latest.current = step;
  });
  const machine = useRef<PressRepeat<Taken> | null>(null);
  machine.current ??= createPressRepeat<Taken>((r) => latest.current(r), take, {
    setTimeout: (fn, ms) => gate.timer(fn, ms),
    clearTimeout: (t) => (t as (() => void) | null)?.(),
  });
  const m = machine.current;
  // Gone (its subject with it): no tick after, at commit (decision 29).
  useLayoutEffect(() => () => m.disabled(), [m]);
  useEffect(() => {
    if (disabled) m.disabled();
  }, [disabled, m]);
  // Once a hold is claimed, the touch is the hold's until it lifts: the browser may not pan
  // it, even after the finger has left the button and React Aria has ended the press (the
  // button still receives that touch's moves and its end). A callback ref, since the button
  // comes and goes (the stepper draws the editor in its place).
  const button = useCallback(
    (el: HTMLButtonElement | null) => {
      if (!el) return;
      const own = (e: TouchEvent) => {
        if (m.touchMove() && e.cancelable) e.preventDefault();
      };
      const lifted = () => m.lifted();
      el.addEventListener('touchmove', own, { passive: false });
      el.addEventListener('touchend', lifted);
      el.addEventListener('touchcancel', lifted);
      return () => {
        el.removeEventListener('touchmove', own);
        el.removeEventListener('touchend', lifted);
        el.removeEventListener('touchcancel', lifted);
      };
    },
    [m],
  );
  return {
    ref: button,
    /** The guard's capture handler, with the claim: the button's press is the owner's from its pointerdown. */
    hold: (e: PointerEvent<HTMLElement>) =>
      gate.claim(e, {
        adapter: holdAdapter,
        ctx: null,
        // Every ending but its own lift (the window blurred, the system cancelled it, the link lost, the button
        // inert or gone) abandons the hold: no more steps, and the press's own late end steps nothing.
        ended: (how) => {
          if (how === 'abandon') m.disabled();
        },
      }),
    onPressStart: (e: { pointerType: string }) => m.pressStart(e.pointerType),
    onPressEnd: () => m.pressEnd(),
    // A completed press: a key, or a tap that did not become a hold or a scroll.
    onPress: () => m.press(),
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
  const apply = report('apply', onApply);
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
            if ('value' in got) apply(got.value);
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
/**
 * A stepper's keys (decision 36): Enter and Space on its minus and plus (a tap), Tab between its own parts, and any key
 * typing its number but Escape. Any other key on it ends its adjustment; focus leaving it does too.
 */
const stepperKey = (e: { key: string; target: EventTarget }) =>
  e.key === 'Enter' || e.key === ' ' || e.key === 'Tab' || (e.target instanceof HTMLInputElement && e.key !== 'Escape');

export function Stepper({ label, value, min = 1, max = Infinity, words, minReason, maxReason, onChange, things = [], demo, ...gate }: Gated & { label: string; value: number; min?: number; max?: number; words: (n: number) => string; minReason?: string; maxReason?: string; /** Each tap, hold step and typed number, with its adjustment (decision 36: one visit is one undo step). */ onChange?: (n: number, meta?: StepMeta) => void; /** What its value is, as the server names its writes: another hand's write of one ends its adjustment. */ things?: readonly string[]; demo?: Demo | undefined }) {
  const { isDisabled, reason, why, report, guard } = useGated(gate);
  // One visit's taps, holds and typed number are one undo step (decision 36): its root holds the steps and the typing.
  const adjust = useAdjustment(things, stepperKey);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const { atMin, atMax, lessWhy, moreWhy, line } = stepLimits(value, min, max, reason, minReason, maxReason);
  // Each bound is a control of its own to the guard (F6 review 7, M13): inert at its limit as when the
  // stepper is, so a press begun on a minus at its least never steps, whatever the value becomes before it ends.
  const lessGate = useGated({ disabled: why ?? lessWhy });
  const moreGate = useGated({ disabled: why ?? moreWhy });
  const { hold: lessHold, ...less } = usePressRepeat((r) => r(onChange)(Math.max(min, value - 1), adjust.step()), lessGate.inert, lessGate.take, lessGate);
  const { hold: moreHold, ...more } = usePressRepeat((r) => r(onChange)(Math.min(max, value + 1), adjust.step()), moreGate.inert, moreGate.take, moreGate);
  // Its root in each of its shapes (the steps, the typed number), inside the guard: the switch between them takes the
  // old root out of the page, which ends nothing (useAdjustment: a removed element's blur is not focus leaving).
  const rooted = (el: ReactNode) => (
    <span className={styles.adjusting} {...adjust.root}>
      {el}
    </span>
  );
  if (typing)
    return (
      <Guarded guard={guard}>
      {rooted(<NumberEditor
        label={`${label}, typed`}
        initial={String(value)}
        decimal={false}
        disabled={why}
        read={(t) => readWhole(t, min, max)}
        onApply={report('typed', (n: number) => {
          onChange?.(n, adjust.step());
          setTyping(false);
        })}
        onCancel={() => setTyping(false)}
      />)}
      </Guarded>
    );
  return (
    <Reasoned reason={line} disabled={isDisabled} block guard={guard}>
      {(describedBy) => rooted(
        <div className={cx(styles.stepper, isDisabled && styles.off)} role="group" aria-label={label} {...defined({ 'aria-describedby': describedBy })}>
          <Guarded guard={lessGate.guard}>
            <span className={styles.hold} onPointerDownCapture={lessHold}>
              <AriaButton className={cx(styles.step)} aria-label={`One less: ${words(value - 1)}`} isDisabled={isDisabled || atMin} {...defined({ 'aria-describedby': atMin || isDisabled ? describedBy : undefined })} {...less}>
                <Icon name="minus" />
              </AriaButton>
            </span>
          </Guarded>
          <AriaButton ref={trigger} className={cx(styles.stepValue)} aria-label={`${words(value)}. Type a number`} data-opens="editor" isDisabled={isDisabled} {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })} {...demoAttrs(demo === 'focus' ? demo : undefined)} onPress={() => setTyping(true)}>
            {words(value)}
          </AriaButton>
          <Guarded guard={moreGate.guard}>
            <span className={styles.hold} onPointerDownCapture={moreHold}>
              <AriaButton className={cx(styles.step)} aria-label={`One more: ${words(value + 1)}`} isDisabled={isDisabled || atMax} {...defined({ 'aria-describedby': atMax || isDisabled ? describedBy : undefined })} {...demoAttrs(demo !== 'focus' ? demo : undefined)} {...more}>
                <Icon name="plus" />
              </AriaButton>
            </span>
          </Guarded>
        </div>
      )}
    </Reasoned>
  );
}

/**
 * Seed: the number and Shuffle. What is typed is a gesture, held by
 * its setting like every setting's (useSetting; WP5 review 3, M2): the field shows the
 * typed number while the field is being typed in, and the server's value
 * otherwise. Each valid number is a step (`onChange(n, false)`); leaving the
 * field ends it, sending the last valid number (`true`), or abandoning it
 * when what is left is not a number (`'cancel'`, which reaches the consumer
 * even while the control is inert, since it sends nothing). Shuffle is a
 * gesture of one press. A refusal or the link closing returns the field to
 * the server's value when the typing ends.
 */
export function Seed({ value, onChange, onCancel, ...gate }: Gated & { value: number; onChange?: (seed: number, end?: boolean) => void; onCancel?: (seed: number) => void }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  const change = report('change', onChange);
  const valid = (t: string) => seedOf(t) !== null;
  const seedThings = useValueThings('seed');
  const held = useSetting<string>(String(value), {
    things: seedThings,
    inert: isDisabled,
    send: (t, phase) => {
      // The ended gesture's own cancel sends nothing, so it reaches the sender inert too (review 3, M2).
      if (phase === 'claim') return; // typing claims no key (a typed field is not a press)
      if (phase === 'cancel') onCancel?.(seedOf(t) ?? value);
      else {
        const v = seedOf(t);
        if (v !== null) change(v, phase);
      }
    },
  });
  const typed = held.value;
  const error = held.active && !valid(typed) ? 'Use a number up to 65535' : null;
  // One line says why both are disabled, and describes both.
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {() => (
        <div className={cx(styles.seed)} onBlur={() => held.active && held.typed(valid(held.value) ? true : 'cancel')}>
          <TextField label="Seed" showLabel numeric value={typed} error={error} disabled={reason} reasonElsewhere onChange={(t) => held.type(t)} />
          <Button size="md" icon="shuffle" block disabled={reason} reasonElsewhere onPress={() => change(Math.floor(Math.random() * 65536), true)}>
            Shuffle
          </Button>
        </div>
      )}
    </Reasoned>
  );
}

/** `demo` (/kit only) draws a state on the slider. */
/** Its setting takes a press's steps and end, a key's step and a typed length applied, each a completed change. */
export function Length({ label, meters, min, max, perMeter, unit, onUnit, setting, demo, density, ...gate }: Gated & { label: string; meters: number; min: number; max: number; perMeter: number; unit: Unit; onUnit?: (u: Unit) => void; setting?: Setting<number> | undefined; demo?: Demo | undefined; /** 'compact' (K-dense): at a desk, the units and "Type it in" on one line. */ density?: 'regular' | 'compact' | undefined }) {
  const { isDisabled, reason, why, report, guard } = useGated(gate);
  const [typing, setTyping] = useState(false);
  const trigger = useReturnFocus(typing);
  const asNumber = (u: Unit) => (u === 'm' ? String(Math.round(meters * 100) / 100) : u === 'ft' ? String(Math.round((meters / 0.3048) * 10) / 10) : String(Math.round(meters * perMeter)));
  const shared = { disabled: reason, reasonElsewhere: true };
  // The units, or the number being typed in their place; and the button that types one.
  const units = typing ? (
    <NumberEditor
      label={`${label}, in ${UNIT_WORD[unit]}`}
      initial={asNumber(unit)}
      decimal={typedDecimal(unit)}
      disabled={why}
      lineElsewhere
      read={(t) => readLength(t, unit, perMeter, min, max)}
      onApply={report('typed', (m: number) => {
        setting?.complete(m);
        setTyping(false);
      })}
      onCancel={() => setTyping(false)}
    />
  ) : (
    <Choice label={`${label}, typed in`} equal options={UNITS_SHOWN.map((u) => ({ id: u, label: UNIT_LABEL[u] }))} value={unit} onChange={report('unit', onUnit)} {...shared} />
  );
  const typeIt = !typing && (
    <Button tone="quiet" size="sm" buttonRef={trigger} opens="editor" onPress={() => setTyping(true)} {...shared}>
      Type it in {UNIT_WORD[unit]}
    </Button>
  );
  return (
    // One line under the whole setting says why it is disabled, and describes each part.
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {() => (
        <div className={cx(styles.length)}>
          {/* The chosen unit's value is the one shown with the name; the other two smaller under it (FX1b, P26, P27). */}
          <Slider label={label} valueText={inUnit(meters, perMeter, unit)} spoken={spoken(meters, perMeter, unit)} value={meters} min={min} max={max} step={0.1} setting={setting} demo={demo} {...shared} />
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

export function Token({ children, picture, onPress, demo, ...gate }: Gated & { children: ReactNode; picture?: ReactNode; onPress?: () => void; demo?: Demo | undefined }) {
  const { isDisabled, reason, report, guard } = useGated(gate);
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <AriaButton className={cx(styles.token)} isDisabled={isDisabled} {...defined({ 'aria-describedby': describedBy, onPress: onPress && report('press', onPress) })} {...demoAttrs(demo)}>
          {picture}
          <span className={cx(styles.tokenWords)}>{children}</span>
          <Icon name="down" size={18} className={cx(styles.tokenArrow)} />
        </AriaButton>
      )}
    </Reasoned>
  );
}
