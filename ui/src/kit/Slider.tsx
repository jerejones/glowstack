// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A slider: one round thumb on a track, filled from its start to the
// thumb, with the setting's name at the left and its value in words at the
// right ("6 per meter, each second"). `signed` is the speed slider: a zero
// mark in the middle, filled from zero to the thumb, the ends named with
// real directions ("Toward the gate", "Stopped", "Toward the shed").
//
// It is React Aria's Slider for keys, focus and the mouse: the arrows step,
// Page Up and Down take bigger steps, Home and End go to the ends. A finger
// is the track's own (sliderTouch.ts): a sideways drag or a tap moves it,
// up and down scroll the page (touch-action: pan-y), and nothing is sent
// until the finger has shown which.
//
// Its values go to `setting` (useDragValue.ts): each step of a drag, then
// its end; a key's step is a step and an end. A release that changed
// nothing sends nothing. The slider holds no value of its own: the screen
// passes `value` back.

import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Label, Slider as AriaSlider, SliderThumb, SliderTrack } from 'react-aria-components';
import { defined, Reasoned, useGate, type Gated } from './reason.tsx';
import { filled } from './units.ts';
import type { Feed } from './useDragValue.ts';
import { touchTrack, valueAt } from './sliderTouch.ts';
import { vars } from '../styles/vars.ts';
import styles from './Slider.module.css';
import { cx } from '../styles/cx.ts';

export interface RangeProps extends Gated {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** What it feeds (useDragValue.ts): a drag's steps and end, a key's step. */
  setting?: Feed<number> | undefined;
}

export interface SliderProps extends RangeProps {
  /** The setting's name, shown above the track. */
  label: string;
  /** The value as shown, at the right of the name ("0.6 m/s, toward the shed"). */
  valueText: string;
  /** The value as a person would say it, for assistive technology; the shown words when they already are. */
  spoken?: string | undefined;
  /** Speed: a zero mark, filled from zero to the thumb. */
  signed?: boolean;
  /** Words under the ends (and the middle, for a signed slider). */
  ends?: readonly [string, string] | readonly [string, string, string] | undefined;
  /** Something beside the name: the W of the white LED, say. */
  aside?: ReactNode;
}

/** useValueText gives the thumb's input its spoken value (React Aria's is only a formatted number). */
export function useValueText(text: string) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.setAttribute('aria-valuetext', text);
  });
  return ref;
}

/**
 * useRange wires a range control (Slider, BrightnessStrip) to its setting: React Aria's onChange and onChangeEnd,
 * which skip a release that changed nothing, and `track`, the track's props: a finger is handled here, not by React
 * Aria, which would jump to the finger on touch-down and hold the page still.
 */
export function useRange({ value, min, max, step, setting }: { value: number; min: number; max: number; step: number; setting: Feed<number> | undefined }, isDisabled: boolean) {
  const l = useRef({
    value,
    min,
    max,
    step,
    setting,
    isDisabled,
    changed: false,
    activeTouch: null as number | null,
    stopTouch: null as (() => void) | null,
  });
  Object.assign(l.current, { value, min, max, step, setting, isDisabled });
  useEffect(() => {
    if (!isDisabled) return;
    l.current.stopTouch?.();
    if (l.current.changed) {
      l.current.changed = false;
      l.current.setting?.cancel?.();
    }
  }, [isDisabled]);
  useEffect(() => () => l.current.stopTouch?.(), []);
  return {
    onChange(v: number) {
      l.current.changed = true;
      l.current.setting?.change(v);
    },
    onChangeEnd(v: number) {
      const { changed, value: now } = l.current;
      l.current.changed = false;
      if (changed || v !== now) l.current.setting?.commit(v);
    },
    track: {
      onTouchStartCapture: (e: { stopPropagation(): void }) => e.stopPropagation(),
      onPointerDownCapture(e: ReactPointerEvent<HTMLDivElement>) {
        if (e.pointerType !== 'touch') return;
        e.stopPropagation();
        if (l.current.isDisabled || l.current.activeTouch !== null) return;
        l.current.activeTouch = e.pointerId;
        const el = e.currentTarget;
        const at = (x: number) => {
          const r = el.getBoundingClientRect();
          return valueAt(x, r.left, r.width, l.current.min, l.current.max, l.current.step);
        };
        const g = touchTrack(at, () => l.current.setting, () => l.current.value);
        g.down(e.pointerId, e.clientX, e.clientY);
        const cleanup = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', end);
          window.removeEventListener('pointercancel', end);
          if (l.current.activeTouch === e.pointerId) l.current.activeTouch = null;
          if (l.current.stopTouch === abort) l.current.stopTouch = null;
        };
        const abort = () => {
          cleanup();
          g.cancel(e.pointerId);
        };
        const move = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId) return;
          if (l.current.isDisabled) {
            abort();
            return;
          }
          if (g.move(ev.pointerId, ev.clientX, ev.clientY)) {
            try {
              el.setPointerCapture(ev.pointerId);
            } catch {
              // Pointer may already be released or outside capture rules.
            }
          }
        };
        const end = (ev: PointerEvent) => {
          if (ev.pointerId !== e.pointerId) return;
          cleanup();
          if (ev.type === 'pointerup' && !l.current.isDisabled) g.up(ev.pointerId, ev.clientX);
          else g.cancel(ev.pointerId);
        };
        l.current.stopTouch = abort;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
      },
    },
  };
}

export function Slider({ label, valueText, spoken, value, min = 0, max = 100, step = 1, signed = false, ends, aside, setting, ...gate }: SliderProps) {
  const { isDisabled, reason } = useGate(gate);
  const input = useValueText(spoken ?? valueText);
  const fill = filled(value, min, max, signed);
  const range = useRange({ value, min, max, step, setting }, isDisabled);
  return (
    <Reasoned reason={reason} disabled={isDisabled} block>
      {(describedBy) => (
        <AriaSlider
          className={cx(styles.field, isDisabled && styles.off)}
          value={value}
          minValue={min}
          maxValue={max}
          step={step}
          isDisabled={isDisabled}
          onChange={range.onChange}
          onChangeEnd={range.onChangeEnd}
        >
          <div className={styles.labelLine}>
            <Label className={styles.name}>
              {label}
              {aside}
            </Label>
            <span className={styles.value} aria-hidden="true">
              {valueText}
            </span>
          </div>
          <SliderTrack className={cx(styles.track, signed && styles.signed)} data-track="slider" {...range.track} style={{ ...vars({ ...(signed ? { '--lo': fill.lo } : {}), '--hi': fill.hi, '--zero': fill.zero }), touchAction: 'pan-y' }}>
            <SliderThumb className={cx(styles.thumb)} inputRef={input} style={{ touchAction: 'pan-y' }} {...defined({ 'aria-describedby': describedBy })} />
          </SliderTrack>
          {ends && (
            <div className={cx(styles.ends, ends.length === 3 && styles.three)} aria-hidden="true">
              {ends.map((e) => (
                <span key={e}>{e}</span>
              ))}
            </div>
          )}
        </AriaSlider>
      )}
    </Reasoned>
  );
}
