// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// An angle (the design's Angle): a dial with the number in the middle, and
// one line under it saying what 0° points at on this house. 0° is at the
// top and the angle goes clockwise.
//
// Its thumb is the stop for the keyboard: the arrows step by 1°, Page Up
// and Down by 15°, Home goes to 0°. A finger cannot set one degree on it,
// so tapping the number types it (the stepper's NumberEditor). A tap on
// the dial turns it to the tap; a finger that starts sideways, or a mouse,
// turns it as it moves; a finger that starts up or down scrolls the
// screen and turns nothing (usePointerDrag; review 1, M2). The focus ring is on
// the thumb, 3 px out from its drawn circle.
//
// Disabled, the thumb goes flat and the number steps down; last known
// (the link lost) is the same, with the gate's reason.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { usePointerDrag, type Point } from './usePointerDrag.ts';
import { Button as AriaButton } from 'react-aria-components';
import { NumberEditor } from './Settings.tsx';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { vars } from '../styles/vars.ts';
import styles from './Dial.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

export interface DialProps extends Gated {
  label: string;
  /** Degrees, 0 to 359. */
  value: number;
  onChange?: (deg: number) => void;
  onChangeEnd?: (deg: number) => void;
  /** The drag was abandoned (a system cancel): the gesture's owner drops what it held, and nothing is sent. */
  onChangeCancel?: (() => void) | undefined;
  /** What 0° points at on this house: "0° points at the back yard". */
  zero?: string | undefined;
  demo?: Demo | undefined;
}

const wrap = (d: number) => ((Math.round(d) % 360) + 360) % 360;

/** angleAt is the angle of a point from the dial's center: 0 at the top, clockwise. */
export function angleAt(dx: number, dy: number): number {
  return wrap((Math.atan2(dx, -dy) * 180) / Math.PI);
}

const TICKS = Array.from({ length: 12 }, (_, i) => i * 30);

export function Dial({ label, value, onChange, onChangeEnd, onChangeCancel, zero, demo, ...gate }: DialProps) {
  const { isDisabled, reason, why, report, holds, guard } = useGated(gate);
  const [typing, setTyping] = useState(false);
  const [dragging, setDragging] = useState(false);
  const face = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const was = useRef(typing);
  useEffect(() => {
    if (was.current && !typing) trigger.current?.focus();
    was.current = typing;
  }, [typing]);
  const deg = wrap(value);

  const at = (p: Point) => {
    const r = face.current!.getBoundingClientRect();
    return angleAt(p.x - r.left - r.width / 2, p.y - r.top - r.height / 2);
  };
  // The browser decides a touch (usePointerDrag): a finger that starts up or
  // down scrolls and turns nothing; a tap turns the dial to it; a finger
  // that starts sideways, or a mouse, turns it as it goes.
  const drag = usePointerDrag({
    disabled: isDisabled,
    holds,
    onStart: (p) => {
      setDragging(true);
      report(onChange)(at(p));
    },
    onMove: (p) => report(onChange)(at(p)),
    onEnd: (p) => {
      setDragging(false);
      const a = at(p);
      report(onChange)(a);
      report(onChangeEnd)(a);
    },
    onTap: (p) => {
      const a = at(p);
      report(onChange)(a);
      report(onChangeEnd)(a);
    },
    // Abandoned: nothing is committed; the gesture's owner drops what it held, in this task (decision 27).
    onCancel: () => {
      setDragging(false);
      onChangeCancel?.();
    },
  });

  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 15, PageDown: -15 }[e.key];
    const next = e.key === 'Home' ? 0 : step !== undefined ? wrap(deg + step) : null;
    if (next === null) return;
    e.preventDefault();
    report(onChange)(next);
    report(onChangeEnd)(next);
  };

  if (typing)
    return (
      <NumberEditor
        label={`${label}, in degrees`}
        initial={String(deg)}
        decimal={false}
        disabled={why}
        read={(t) => {
          const n = Number(t.trim());
          if (!/^-?\d+$/.test(t.trim())) return { error: 'Type a whole number of degrees' };
          if (n < 0 || n > 359) return { error: 'From 0 to 359' };
          return { value: n };
        }}
        onApply={report((n: number) => {
          onChange?.(n);
          onChangeEnd?.(n);
          setTyping(false);
        })}
        onCancel={() => setTyping(false)}
      />
    );

  const rad = (deg * Math.PI) / 180;
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <div className={cx(styles.field, isDisabled && styles.off)}>
          <div
            ref={(node) => {
              face.current = node;
              drag.ref(node);
            }}
            className={styles.dial}
            data-drag
            style={vars({ '--x': Math.sin(rad), '--y': -Math.cos(rad), '--deg': `${deg}deg` })}
            onPointerDown={(e) => {
              if ((e.target as Element).closest('button')) return; // the number types it
              drag.onPointerDown(e);
            }}
            onPointerMove={drag.onPointerMove}
            onPointerUp={(e) => {
              drag.onPointerUp(e);
              setDragging(false);
            }}
            onLostPointerCapture={(e) => {
            drag.onLostPointerCapture(e);
            setDragging(false);
          }}
            onPointerCancel={(e) => {
              drag.onPointerCancel(e);
              setDragging(false);
            }}
          >
            <svg className={styles.face} viewBox="0 0 100 100" aria-hidden="true">
              <circle className={styles.ring} cx="50" cy="50" r="45" />
              {TICKS.map((t) => (
                <line key={t} className={styles.tick} x1="50" y1={t % 90 === 0 ? 11 : 13} x2="50" y2="18" transform={`rotate(${t} 50 50)`} />
              ))}
            </svg>
            <span className={styles.arc} aria-hidden="true" />
            <AriaButton
              ref={trigger}
              className={cx(text.d1, styles.number)}
              aria-label={`${deg} degrees. Type a number`}
              isDisabled={isDisabled}
              onPress={() => setTyping(true)}
              {...defined({ 'aria-describedby': isDisabled ? describedBy : undefined })}
            >
              {deg}°
            </AriaButton>
            <div
              role="slider"
              tabIndex={isDisabled ? -1 : 0}
              className={styles.thumb}
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={359}
              aria-valuenow={deg}
              aria-valuetext={`${deg} degrees`}
              aria-disabled={isDisabled || undefined}
              onKeyDown={isDisabled ? undefined : key}
              {...defined({ 'aria-describedby': describedBy })}
              {...(dragging ? { 'data-dragging': '' } : {})}
              {...demoAttrs(demo)}
            />
          </div>
          {zero && <p className={cx(text.m, styles.zero)}>{zero}</p>}
        </div>
      )}
    </Reasoned>
  );
}
