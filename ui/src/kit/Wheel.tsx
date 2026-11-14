// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The color wheel: a disc of dots (Night Glass draws every picture of light
// in dots). Around is the hue, red at the top going clockwise; toward the
// middle is paler. It has no brightness, which belongs to the look.
//
// It is one stop for the keyboard, its thumb: left and right go around,
// up goes out toward the rim and down in toward the middle, Page Up and
// Down take bigger steps around, Home goes to the middle (white). It is
// spoken as the color's name ("Red, a little pale"). The focus ring is on
// the thumb, 3 px out from its drawn circle.
//
// A pointer picks the color under it and drags it, by F6.5's rule for a
// touch (usePointerDrag): a tap picks, a finger that starts sideways drags,
// and a finger that starts up or down scrolls the sheet and changes
// nothing (review 1, M2). Up and down on the wheel are the keys' and the
// mouse's, or a drag begun sideways.
//
// Lazy: the phone's first load never carries it (ColorEditor imports it
// with lazy()). Disabled or last known, its dots are the gray of a light
// with nothing on, and the thumb goes flat.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { usePointerDrag, type Point } from './usePointerDrag.ts';
import { colorName, fromWheel, type RGB, type WheelPoint } from './ledColor.ts';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Wheel.module.css';
import { cx } from '../styles/cx.ts';

export interface WheelProps extends Gated {
  value: WheelPoint;
  /** Every movement of a drag, and every key's step. */
  onChange?: (p: WheelPoint, rgb: RGB) => void;
  /** Once, when a drag ends or a key's step is made. */
  onChangeEnd?: (p: WheelPoint, rgb: RGB) => void;
  /** The drag was abandoned (a system cancel): the gesture's owner drops what it held, and nothing is sent. */
  onChangeCancel?: (() => void) | undefined;
  /** The drawn size in px; the phone's is 264. */
  size?: number;
  demo?: Demo | undefined;
}

/** Dots across the disc. */
const ACROSS = 23;

/** token reads a color token for the canvas, which cannot use var(). */
function token(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** pointAt is the wheel point at an offset from the disc's center, as a fraction of its radius (clamped to the rim). */
export function pointAt(dx: number, dy: number): WheelPoint {
  const r = Math.min(1, Math.hypot(dx, dy));
  const hue = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
  return { hue: r === 0 ? 0 : hue, sat: r };
}

const wrap = (h: number) => ((h % 360) + 360) % 360;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function Wheel({ value, onChange, onChangeEnd, onChangeCancel, size = 264, demo, ...gate }: WheelProps) {
  const { isDisabled, reason, report, holds, guard } = useGated(gate);
  const canvas = useRef<HTMLCanvasElement>(null);
  const disc = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const latest = useRef(value);
  latest.current = value;

  // The dots, drawn once per size and state: in their colors, or gray.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(size * ratio);
    c.height = Math.round(size * ratio);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const pitch = size / ACROSS;
    const half = size / 2;
    const gray = token(c, '--off-dot');
    for (let i = 0; i < ACROSS; i++) {
      for (let j = 0; j < ACROSS; j++) {
        const x = (i + 0.5) * pitch;
        const y = (j + 0.5) * pitch;
        const dx = (x - half) / (half - pitch * 0.4);
        const dy = (y - half) / (half - pitch * 0.4);
        if (Math.hypot(dx, dy) > 1) continue;
        const paint = isDisabled ? gray : cssColor(...fromWheel(pointAt(dx, dy)));
        ctx.fillStyle = paint;
        ctx.beginPath();
        ctx.arc(x, y, pitch * 0.34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [size, isDisabled]);

  const rgb = fromWheel(value);
  const name = colorName(rgb);

  const set = (p: WheelPoint, end: boolean) => {
    const c = fromWheel(p);
    report(onChange)(p, c);
    if (end) report(onChangeEnd)(p, c);
  };

  const at = (p: Point): WheelPoint => {
    const box = disc.current!.getBoundingClientRect();
    const half = box.width / 2;
    return pointAt((p.x - box.left - half) / half, (p.y - box.top - half) / half);
  };
  // The browser decides a touch (usePointerDrag): a finger that starts up or
  // down scrolls the sheet and changes nothing; a tap picks the color under
  // it; a finger that starts sideways, or a mouse, drags the thumb.
  const drag = usePointerDrag({
    disabled: isDisabled,
    holds,
    onStart: (p) => {
      setDragging(true);
      set(at(p), false);
    },
    onMove: (p) => set(at(p), false),
    onEnd: (p) => {
      setDragging(false);
      set(at(p), true);
    },
    onTap: (p) => set(at(p), true),
    // Abandoned: nothing is committed; the gesture's owner drops what it held, in this task (decision 27).
    onCancel: () => {
      setDragging(false);
      onChangeCancel?.();
    },
  });

  const key = (e: KeyboardEvent) => {
    const v = latest.current;
    const big = e.shiftKey ? 3 : 1;
    let next: WheelPoint | null = null;
    switch (e.key) {
      case 'ArrowRight':
        next = { hue: wrap(v.hue + 5 * big), sat: v.sat };
        break;
      case 'ArrowLeft':
        next = { hue: wrap(v.hue - 5 * big), sat: v.sat };
        break;
      case 'ArrowUp':
        next = { hue: v.hue, sat: clamp01(Math.round((v.sat + 0.05 * big) * 100) / 100) };
        break;
      case 'ArrowDown':
        next = { hue: v.hue, sat: clamp01(Math.round((v.sat - 0.05 * big) * 100) / 100) };
        break;
      case 'PageUp':
        next = { hue: wrap(v.hue + 30), sat: v.sat };
        break;
      case 'PageDown':
        next = { hue: wrap(v.hue - 30), sat: v.sat };
        break;
      case 'Home':
        next = { hue: v.hue, sat: 0 };
        break;
      case 'End':
        next = { hue: v.hue, sat: 1 };
        break;
    }
    if (!next) return;
    e.preventDefault();
    set(next, true);
  };

  // Where the thumb sits, from the center, as a fraction of the radius.
  const rad = (value.hue * Math.PI) / 180;
  const tx = Math.sin(rad) * value.sat;
  const ty = -Math.cos(rad) * value.sat;
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard}>
      {(describedBy) => (
        <div
          ref={(node) => {
            disc.current = node;
            drag.ref(node);
          }}
          className={cx(styles.disc, isDisabled && styles.off)}
          data-drag
          style={vars({ '--size': `${size}px`, '--x': tx, '--y': ty, '--c': cssColor(...rgb) })}
          onPointerDown={drag.onPointerDown}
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
          <canvas ref={canvas} className={styles.dots} aria-hidden="true" />
          <div
            role="slider"
            tabIndex={isDisabled ? -1 : 0}
            className={styles.thumb}
            aria-label="Color wheel"
            aria-valuemin={0}
            aria-valuemax={359}
            aria-valuenow={Math.round(value.hue)}
            aria-valuetext={name}
            aria-disabled={isDisabled || undefined}
            aria-orientation="horizontal"
            onKeyDown={isDisabled ? undefined : key}
            {...defined({ 'aria-describedby': describedBy })}
            {...(dragging ? { 'data-dragging': '' } : {})}
            {...demoAttrs(demo)}
          />
        </div>
      )}
    </Reasoned>
  );
}

export default Wheel;
