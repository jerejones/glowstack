// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A list of colors or bands, edited directly (the design's Bands, p-bands):
// one repeat as a strip of dots, and below it the same list in words, one
// row per band, one row open at a time. bands.ts says what each action
// does; everything the strip does by dragging can be done by pressing.
//
//   BandsStrip  the repeat, drawn in dots, each band as wide as its lights.
//               Only the chosen band shows its two handles. A handle moves
//               the edge between two bands; its 44 px box reaches away from
//               the band (the first band's left handle and the last band's
//               right handle reach inward, or they would leave the screen).
//               A handle is a slider for the keyboard: the arrows move its
//               edge a light at a time. A tap on a band chooses it; a tap
//               on the chosen band opens its color; dragging the chosen
//               band's middle moves it past its neighbors. A dark band is
//               the gray dots of a light with nothing on. Disabled or last
//               known: gray, no frame, no handles.
//   BandRows    the list in words, with the open row's stepper, Change
//               color, Remove, Move left and Move right, and "Add a band".
//   Bands       the two together: "One repeat" and its length in all three
//               units, the strip, pinned while the rows scroll, the rows.
//
// With `widths` off it is a list of colors with no widths: the same screen
// without the stepper or the handles, each color drawn the same width.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { Button, ButtonRow } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { AddRow } from './Parts.tsx';
import { Stepper } from './Settings.tsx';
import { add, move, moveEdge, moveTo, MOST_BANDS, remove, setWidth, total, WORDS, type Band } from './bands.ts';
import { colorWords, onScreen, parseLed, type RGB } from './ledColor.ts';
import { lights as lightsWords, line, meters, feet } from './units.ts';
import { defined, demoAttrs, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import styles from './Bands.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** shown is what a screen draws for a band's color; null for a dark band, drawn as gray dots. */
export function shown(color: string): RGB | null {
  const c = parseLed(color);
  if (!c) return null;
  const rgb = onScreen(c);
  return Math.max(...rgb) < 24 ? null : rgb;
}

/** bandName says a band's color in words ("Orange", "Dark"). */
export const bandName = (color: string): string => {
  const c = parseLed(color);
  return c ? colorWords(c) : 'A color';
};

/** ColorDot: a band's color as a round dot, with an edge so a dark one shows. */
export function ColorDot({ color, size = 28 }: { color: string; size?: number }) {
  const rgb = shown(color);
  return <span className={cx(styles.dot, !rgb && styles.darkDot)} aria-hidden="true" style={vars({ '--d': `${size}px`, ...(rgb ? { '--c': cssColor(...rgb) } : {}) })} />;
}

interface StripProps extends Gated {
  bands: readonly Band[];
  /** The chosen band, or none. */
  chosen: number | null;
  /** Bands have widths (a handle on each side of the chosen one); a list of colors has none. */
  widths?: boolean;
  onChoose?: (i: number) => void;
  /** A tap on the band already chosen. */
  onOpen?: (i: number) => void;
  /** Every movement of a handle or a drag; `end` once when it is let go. */
  onChange?: (bands: Band[], chosen: number, end: boolean) => void;
  demo?: Demo | undefined;
}

export function BandsStrip({ bands, chosen, widths = true, onChoose, onOpen, onChange, demo, ...gate }: StripProps) {
  const { isDisabled, reason, report } = useGated(gate);
  const box = useRef<HTMLDivElement>(null);
  const n = bands.length;
  const sum = widths ? total(bands) : n;
  const w = (b: Band) => (widths ? b.width : 1);
  // Where each band starts, as a fraction of the strip.
  const starts: number[] = [];
  let acc = 0;
  for (const b of bands) {
    starts.push(acc / sum);
    acc += w(b);
  }
  const perLight = () => (box.current?.getBoundingClientRect().width ?? 1) / sum;

  // A drag: a handle (its edge) or the chosen band's middle (its place).
  const drag = useRef<{ kind: 'edge' | 'band'; side?: 'left' | 'right'; x: number; start: Band[]; i: number; moved: boolean; id: number } | null>(null);

  const handleDown = (side: 'left' | 'right') => (e: PointerEvent<HTMLSpanElement>) => {
    if (isDisabled || chosen === null || e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind: 'edge', side, x: e.clientX, start: [...bands], i: chosen, moved: false, id: e.pointerId };
  };
  const bandDown = (i: number) => (e: PointerEvent<HTMLSpanElement>) => {
    if (isDisabled || e.button !== 0) return;
    drag.current = { kind: 'band', x: e.clientX, start: [...bands], i, moved: false, id: e.pointerId };
  };
  const moveAt = (e: PointerEvent, end: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 6) return;
    if (d.kind === 'band' && d.i !== chosen) return; // only the chosen band is dragged; another is a tap
    if (!d.moved && d.kind === 'band') (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    d.moved = true;
    if (d.kind === 'edge') {
      // A move to the right grows the band on the edge's left, whichever side of the chosen band the edge is.
      report(onChange)(moveEdge(d.start, d.i, d.side as 'left' | 'right', Math.round(dx / perLight())), d.i, end);
      return;
    }
    // The chosen band's middle: it goes to the place under the pointer.
    const r = box.current!.getBoundingClientRect();
    const at = (e.clientX - r.left) / r.width;
    let to = 0;
    let a = 0;
    const others = d.start.filter((_, j) => j !== d.i);
    for (const b of others) {
      const mid = (a + w(b) / 2) / sum;
      if (at > mid) to++;
      a += w(b);
    }
    const next = moveTo(d.start, d.i, to);
    report(onChange)(next.bands, next.at, end);
  };
  const up = (i: number | null) => (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      moveAt(e, true);
      drag.current = null;
      return;
    }
    if (d.kind !== 'band' || i === null) return;
    if (i === chosen) report(onOpen)(i);
    else report(onChoose)(i);
  };
  const cancel = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) report(onChange)(d.start, d.i, true);
  };

  const key = (side: 'left' | 'right') => (e: KeyboardEvent) => {
    if (chosen === null) return;
    const step = e.shiftKey ? 5 : 1;
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0;
    if (!delta) return;
    e.preventDefault();
    report(onChange)(moveEdge(bands, chosen, side, delta), chosen, true);
  };

  const c = chosen !== null && !isDisabled ? chosen : null;
  const cb = c !== null ? bands[c] : undefined;
  return (
    <Reasoned reason={reason} disabled={isDisabled} block>
      {(describedBy) => (
        <div ref={box} className={cx(styles.strip, isDisabled && styles.off)} onPointerCancel={cancel} {...demoAttrs(demo)}>
          <div className={styles.bands} aria-hidden="true">
            {bands.map((b, i) => {
              const rgb = isDisabled ? null : shown(b.color);
              return (
                <span
                  key={i}
                  className={cx(styles.band, !rgb && styles.dark, i === c && styles.chosen)}
                  style={vars({ '--grow': w(b), ...(rgb ? { '--c': cssColor(...rgb) } : {}) })}
                  onPointerDown={bandDown(i)}
                  onPointerMove={(e) => moveAt(e, false)}
                  onPointerUp={up(i)}
                  data-band={i}
                />
              );
            })}
          </div>
          {c !== null && cb && widths && n > 1 &&
            (['left', 'right'] as const).map((side) => {
              const at = side === 'left' ? (starts[c] as number) : (starts[c] as number) + cb.width / sum;
              // Its box reaches away from the band, unless that would leave the strip.
              const outward = side === 'left' ? c !== 0 : c !== n - 1;
              const reach = side === 'left' ? (outward ? 'before' : 'after') : outward ? 'after' : 'before';
              const neighbor = bands[side === 'left' ? (c - 1 + n) % n : (c + 1) % n] as Band;
              return (
                <span
                  key={side}
                  role="slider"
                  tabIndex={0}
                  className={cx(styles.handle, styles[reach])}
                  style={vars({ '--at': at })}
                  aria-label={`${side === 'left' ? 'Left' : 'Right'} edge of band ${c + 1}`}
                  aria-valuemin={1}
                  aria-valuemax={cb.width + neighbor.width - 1}
                  aria-valuenow={cb.width}
                  aria-valuetext={`${lightsWords(cb.width)}; ${bandName(neighbor.color)} beside it, ${lightsWords(neighbor.width)}`}
                  aria-orientation="horizontal"
                  onKeyDown={key(side)}
                  onPointerDown={handleDown(side)}
                  onPointerMove={(e) => moveAt(e, false)}
                  onPointerUp={up(null)}
                  onLostPointerCapture={() => (drag.current = null)}
                  {...defined({ 'aria-describedby': describedBy })}
                  {...demoAttrs(side === 'right' ? demo : undefined)}
                >
                  <span className={styles.grip} />
                </span>
              );
            })}
        </div>
      )}
    </Reasoned>
  );
}

interface RowsProps extends Gated {
  bands: readonly Band[];
  open: number | null;
  widths?: boolean;
  perMeter: number;
  onOpen?: (i: number | null) => void;
  onChange?: (bands: Band[], open: number | null) => void;
  onRecolor?: ((i: number) => void) | undefined;
}

/** The list in words, left to right: one row per band, one open. */
export function BandRows({ bands, open, widths = true, perMeter, onOpen, onChange, onRecolor, ...gate }: RowsProps) {
  const { report } = useGated(gate);
  const n = bands.length;
  const noun = widths ? 'band' : 'color';
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  // A band chosen on the strip opens its row and scrolls to it.
  useEffect(() => {
    if (open === null) return;
    rows.current[open]?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [open]);
  return (
    <div className={styles.rows}>
      <h3 className={cx(text.cap, styles.count)}>
        {n} {n === 1 ? noun : `${noun}s`}, left to right
      </h3>
      {bands.map((b, i) => {
        const isOpen = i === open;
        const name = bandName(b.color);
        const sub = isOpen ? `${widths ? 'Band' : 'Color'} ${i + 1} of ${n}` : widths ? line(b.width / perMeter, perMeter, 'lights') : undefined;
        return (
          <div key={i} ref={(el) => void (rows.current[i] = el)} className={cx(styles.row, isOpen && styles.open)}>
            <AriaButton className={cx(styles.head)} aria-expanded={isOpen} onPress={() => onOpen?.(isOpen ? null : i)}>
              <ColorDot color={b.color} />
              <span className={styles.words}>
                <span className={cx(text.h, styles.name)}>{name}</span>
                {sub && <span className={cx(text.m, styles.sub)}>{sub}</span>}
              </span>
              <Icon name={isOpen ? 'up' : 'down'} className={styles.chev} />
            </AriaButton>
            {isOpen && (
              <div className={styles.body}>
                {widths && (
                  <>
                    <Stepper label={`Width of band ${i + 1}`} value={b.width} words={lightsWords} minReason={WORDS.oneLeast} onChange={(v) => report(onChange)(setWidth(bands, i, v), i)} {...gate} />
                    <p className={cx(text.b, styles.also)}>
                      {meters(b.width / perMeter)} · {feet(b.width / perMeter)}
                    </p>
                  </>
                )}
                <ButtonRow>
                  <Button size="md" tone="gray" onPress={() => onRecolor?.(i)} {...gate}>
                    <span className={styles.withDot}>
                      <ColorDot color={b.color} size={20} />
                      Change color
                    </span>
                  </Button>
                  <Button size="md" tone="quiet" disabled={n <= 1 ? WORDS.needsOne : null} changesLights={gate.changesLights} onPress={() => {
                    const r = remove(bands, i);
                    report(onChange)(r.bands, r.open);
                  }}>
                    Remove
                  </Button>
                </ButtonRow>
                <ButtonRow>
                  <Button size="md" icon="left" label={`Move ${name} left`} onPress={() => {
                    const r = move(bands, i, -1);
                    report(onChange)(r.bands, r.at);
                  }} {...gate}>
                    Move left
                  </Button>
                  <Button size="md" trail="right" label={`Move ${name} right`} onPress={() => {
                    const r = move(bands, i, 1);
                    report(onChange)(r.bands, r.at);
                  }} {...gate}>
                    Move right
                  </Button>
                </ButtonRow>
              </div>
            )}
          </div>
        );
      })}
      <AddRow
        disabled={n >= MOST_BANDS ? (widths ? WORDS.most : `${MOST_BANDS} colors is the most`) : (gate.disabled ?? null)}
        changesLights={gate.changesLights}
        onPress={() => {
          const r = add(bands, open);
          report(onChange)(r.bands, r.at);
        }}
      >
        {widths ? 'Add a band' : 'Add a color'}
      </AddRow>
    </div>
  );
}

export interface BandsProps extends Gated {
  bands: readonly Band[];
  widths?: boolean;
  perMeter: number;
  /** Every change; `end` false while a handle or a band is being dragged. */
  onChange?: (bands: Band[], end: boolean) => void;
  /** Change color: the screen opens Color for band i. */
  onRecolor?: (i: number) => void;
  /** Above the strip: the context line, pinned with it. */
  top?: ReactNode;
  /** The row open at first. */
  initialOpen?: number | null;
  demo?: Demo | undefined;
}

/** The bands screen's body: the repeat and the strip, pinned, then the rows. */
export function Bands({ bands, widths = true, perMeter, onChange, onRecolor, top, initialOpen = null, demo, ...gate }: BandsProps) {
  const [open, setOpen] = useState<number | null>(initialOpen);
  const n = bands.length;
  const o = open !== null && open < n ? open : null;
  const sum = total(bands);
  return (
    <div className={styles.editor}>
      <div className={styles.pinned}>
        {top}
        {widths && (
          <p className={styles.repeat}>
            <span className={text.h}>One repeat</span>
            <span className={cx(text.b, styles.length)}>{line(sum / perMeter, perMeter, 'lights')}</span>
          </p>
        )}
        <BandsStrip
          bands={bands}
          chosen={o}
          widths={widths}
          demo={demo}
          onChoose={setOpen}
          onOpen={(i) => onRecolor?.(i)}
          onChange={(b, at, end) => {
            setOpen(at);
            onChange?.(b, end);
          }}
          {...gate}
        />
      </div>
      <BandRows
        bands={bands}
        open={o}
        widths={widths}
        perMeter={perMeter}
        onOpen={setOpen}
        onRecolor={onRecolor}
        onChange={(b, at) => {
          setOpen(at);
          onChange?.(b, true);
        }}
        {...gate}
      />
    </div>
  );
}
