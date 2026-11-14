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
//               band's middle moves it past its neighbors. A finger that
//               starts up or down scrolls and changes nothing; the browser
//               decides (usePointerDrag; review 1, M2). A dark band is
//               the gray dots of a light with nothing on. Disabled or last
//               known: gray, no frame, no handles.
//   BandRows    the list in words, with the open row's stepper, Change
//               color, Remove, Move left and Move right, and "Add a band".
//   Bands       the two together: "One repeat" and its length in all three
//               units, the strip, pinned while the rows scroll, the rows.
//
// With `widths` off it is a list of colors with no widths: the same screen
// without the stepper or the handles, each color drawn the same width.

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { usePointerDrag, type Point } from './usePointerDrag.ts';
import { Button as AriaButton } from 'react-aria-components';
import { Button, ButtonRow } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { AddRow } from './Parts.tsx';
import { Stepper } from './Settings.tsx';
import { add, move, moveEdge, moveTo, MOST_BANDS, remove, setWidth, total, WORDS, type Band } from './bands.ts';
import { colorWords, onScreen, parseLed, type RGB } from './ledColor.ts';
import { lights as lightsWords, line, meters, feet } from './units.ts';
import { defined, demoAttrs, Guarded, Reasoned, useGated, type Demo, type Gated } from './control.tsx';
import { cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import { reducedMotion } from '../styles/motion.ts';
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
  /** A drag abandoned (a system cancel): the gesture's owner drops what it held, and nothing is sent. */
  onChangeCancel?: (() => void) | undefined;
  demo?: Demo | undefined;
}

export function BandsStrip({ bands, chosen, widths = true, onChoose, onOpen, onChange, onChangeCancel, demo, ...gate }: StripProps) {
  const { isDisabled, reason, report, holds, guard } = useGated(gate);
  const box = useRef<HTMLDivElement | null>(null);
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
  const fractionAt = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return (x - r.left) / r.width;
  };
  const bandAt = (x: number) => {
    const f = fractionAt(x);
    let i = 0;
    while (i + 1 < n && (starts[i + 1] as number) <= f) i++;
    return i;
  };
  const c = chosen !== null && !isDisabled ? chosen : null;

  // A gesture's start: the bands as they were, where the pointer began, the band it moves.
  const start = useRef<{ bands: Band[]; x: number; i: number; moved?: boolean } | null>(null);

  // The bands: a tap chooses a band, or opens the color of the one chosen;
  // a sideways drag of the chosen band moves it past its neighbors. A
  // finger that starts up or down scrolls (usePointerDrag).
  const strip = usePointerDrag({
    disabled: isDisabled,
    holds,
    onTap: (p) => {
      const i = bandAt(p.x);
      if (i === chosen) report(onOpen)(i);
      else report(onChoose)(i);
    },
    onStart: (_p, from) => {
      // From where the pointer went down, so the click's slack is not lost from the drag.
      const i = bandAt(from.x);
      start.current = i === chosen ? { bands: [...bands], x: from.x, i, moved: false } : null;
    },
    onMove: (p) => {
      const d = start.current;
      if (!d) return;
      const [b, at] = placed(d, p.x);
      if (at === d.i && !d.moved) return; // not past a neighbor yet: no new order
      d.moved = true;
      report(onChange)(b, at, false);
    },
    onEnd: (p) => {
      const d = start.current;
      start.current = null;
      if (!d || !d.moved) return; // it never left its place: nothing to write
      report(onChange)(...placed(d, p.x), true);
    },
    // Abandoned: nothing is written; the gesture's owner drops what it held, in this task (decision 27).
    onCancel: () => {
      start.current = null;
      onChangeCancel?.();
    },
  });
  /**
   * placed gives the bands with the dragged one moved by how far the pointer
   * has gone from where it grabbed the band, and its new place: it passes a
   * neighbor when its own middle passes the neighbor's, so a click that does
   * not move, or a small movement, leaves the order as it was (review 2, R2).
   */
  const placed = (d: { bands: Band[]; x: number; i: number }, x: number): [Band[], number] => {
    const width = box.current!.getBoundingClientRect().width;
    const mids: number[] = [];
    let a = 0;
    for (const b of d.bands) {
      mids.push((a + w(b) / 2) / sum);
      a += w(b);
    }
    const mine = (mids[d.i] as number) + (x - d.x) / width;
    const to = mids.filter((m, j) => j !== d.i && m < mine).length;
    if (to === d.i) return [d.bands, d.i];
    const next = moveTo(d.bands, d.i, to);
    return [next.bands, next.at];
  };

  // A handle moves the edge on its side of the chosen band, by whole lights.
  const handle = (side: 'left' | 'right') => ({
    disabled: isDisabled,
    holds,
    onStart: (_p: Point, from: Point) => {
      start.current = chosen === null ? null : { bands: [...bands], x: from.x, i: chosen };
    },
    onMove: (p: Point) => {
      const d = start.current;
      if (d) report(onChange)(moveEdge(d.bands, d.i, side, Math.round((p.x - d.x) / perLight())), d.i, false);
    },
    onEnd: (p: Point) => {
      const d = start.current;
      start.current = null;
      if (d) report(onChange)(moveEdge(d.bands, d.i, side, Math.round((p.x - d.x) / perLight())), d.i, true);
    },
    onCancel: () => {
      start.current = null;
      onChangeCancel?.();
    },
  });
  const left = usePointerDrag(handle('left'));
  const right = usePointerDrag(handle('right'));

  const key = (side: 'left' | 'right') => (e: KeyboardEvent) => {
    if (chosen === null) return;
    const step = e.shiftKey ? 5 : 1;
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0;
    if (!delta) return;
    e.preventDefault();
    report(onChange)(moveEdge(bands, chosen, side, delta), chosen, true);
  };

  // The handles stay in the page while the strip is disabled (last known), unseen and out of reach,
  // so the strip's values do not come and go with the link (F6.11's walks read them).
  const h = chosen !== null && chosen < n ? chosen : null;
  const cb = h !== null ? bands[h] : undefined;
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <div ref={box} className={cx(styles.strip, isDisabled && styles.off)} data-drag {...demoAttrs(demo)}>
          <div
            ref={strip.ref}
            className={styles.bands}
            aria-hidden="true"
            onPointerDown={strip.onPointerDown}
            onPointerMove={strip.onPointerMove}
            onPointerUp={strip.onPointerUp}
            onPointerCancel={strip.onPointerCancel}
            onLostPointerCapture={strip.onLostPointerCapture}
          >
            {bands.map((b, i) => {
              const rgb = isDisabled ? null : shown(b.color);
              return <span key={i} className={cx(styles.band, !rgb && styles.dark, i === c && styles.chosen)} style={vars({ '--grow': w(b), ...(rgb ? { '--c': cssColor(...rgb) } : {}) })} data-band={i} />;
            })}
          </div>
          {h !== null &&
            cb &&
            widths &&
            n > 1 &&
            (['left', 'right'] as const).map((side) => {
              const at = side === 'left' ? (starts[h] as number) : (starts[h] as number) + cb.width / sum;
              // Its box reaches away from the band, unless that would leave the strip.
              const outward = side === 'left' ? h !== 0 : h !== n - 1;
              const reach = side === 'left' ? (outward ? 'before' : 'after') : outward ? 'after' : 'before';
              const neighbor = bands[side === 'left' ? (h - 1 + n) % n : (h + 1) % n] as Band;
              const d = side === 'left' ? left : right;
              return (
                <span
                  key={side}
                  ref={d.ref}
                  role="slider"
                  tabIndex={isDisabled ? -1 : 0}
                  className={cx(styles.handle, styles[reach], isDisabled && styles.away)}
                  data-drag
                  {...(isDisabled ? { 'aria-hidden': true, 'aria-disabled': true } : {})}
                  style={vars({ '--at': at })}
                  aria-label={`${side === 'left' ? 'Left' : 'Right'} edge of band ${h + 1}`}
                  aria-valuemin={1}
                  aria-valuemax={cb.width + neighbor.width - 1}
                  aria-valuenow={cb.width}
                  aria-valuetext={`${lightsWords(cb.width)}; ${bandName(neighbor.color)} beside it, ${lightsWords(neighbor.width)}`}
                  aria-orientation="horizontal"
                  onKeyDown={key(side)}
                  onPointerDown={d.onPointerDown}
                  onPointerMove={d.onPointerMove}
                  onPointerUp={d.onPointerUp}
                  onPointerCancel={d.onPointerCancel}
                  onLostPointerCapture={d.onLostPointerCapture}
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
  /** Change color opens a dialog here (a sheet over the list, as on /kit), not a screen of its own. */
  recolorOpens?: 'dialog' | undefined;
}

/** The list in words, left to right: one row per band, one open. */
export function BandRows({ bands, open, widths = true, perMeter, onOpen, onChange, onRecolor, recolorOpens, ...gate }: RowsProps) {
  const { reason, report, guard } = useGated(gate);
  const n = bands.length;
  const noun = widths ? 'band' : 'color';
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  // A band chosen on the strip opens its row and scrolls to it. Not when
  // the rows are first drawn: a screen never scrolls by itself as it
  // loads, under a finger or a reader (review 1's walks found the page
  // moving under a touch). Smooth only where motion is wanted.
  const shown = useRef(open);
  useEffect(() => {
    if (open === shown.current) return;
    shown.current = open;
    if (open === null) return;
    const still = reducedMotion();
    rows.current[open]?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [open]);
  return (
    <Guarded guard={guard}>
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
            <AriaButton className={cx(styles.head)} data-stays-live aria-expanded={isOpen} onPress={() => onOpen?.(isOpen ? null : i)}>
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
                    <Stepper label={`Width of band ${i + 1}`} value={b.width} words={lightsWords} minReason={WORDS.oneLeast} onChange={(v) => report(onChange)(setWidth(bands, i, v), i)} disabled={reason} />
                    <p className={cx(text.b, styles.also)}>
                      {meters(b.width / perMeter)} · {feet(b.width / perMeter)}
                    </p>
                  </>
                )}
                <ButtonRow>
                  <Button size="md" tone="gray" opens={recolorOpens} onPress={() => report(onRecolor)(i)} disabled={reason}>
                    <span className={styles.withDot}>
                      <ColorDot color={b.color} size={20} />
                      Change color
                    </span>
                  </Button>
                  <Button size="md" tone="quiet" disabled={n <= 1 ? WORDS.needsOne : reason} onPress={() => {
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
                  }} disabled={reason}>
                    Move left
                  </Button>
                  <Button size="md" trail="right" label={`Move ${name} right`} onPress={() => {
                    const r = move(bands, i, 1);
                    report(onChange)(r.bands, r.at);
                  }} disabled={reason}>
                    Move right
                  </Button>
                </ButtonRow>
              </div>
            )}
          </div>
        );
      })}
      <AddRow
        disabled={n >= MOST_BANDS ? (widths ? WORDS.most : `${MOST_BANDS} colors is the most`) : reason}
        onPress={() => {
          const r = add(bands, open);
          report(onChange)(r.bands, r.at);
        }}
      >
        {widths ? 'Add a band' : 'Add a color'}
      </AddRow>
    </div>
    </Guarded>
  );
}

export interface BandsProps extends Gated {
  bands: readonly Band[];
  widths?: boolean;
  perMeter: number;
  /** Every change; `end` false while a handle or a band is being dragged. */
  onChange?: (bands: Band[], end: boolean) => void;
  /** A drag abandoned: the gesture's owner drops what it held, and nothing is sent. */
  onChangeCancel?: (() => void) | undefined;
  /** Change color: the screen opens Color for band i. */
  onRecolor?: (i: number) => void;
  /** Change color opens a dialog (on /kit), not a screen. */
  recolorOpens?: 'dialog' | undefined;
  /** Above the strip: the context line, pinned with it. */
  top?: ReactNode;
  /** The row open at first. */
  initialOpen?: number | null;
  demo?: Demo | undefined;
}

/** The bands screen's body: the repeat and the strip, pinned, then the rows. */
export function Bands({ bands, widths = true, perMeter, onChange, onChangeCancel, onRecolor, recolorOpens, top, initialOpen = null, demo, ...gate }: BandsProps) {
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
          onChangeCancel={onChangeCancel}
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
        recolorOpens={recolorOpens}
        onChange={(b, at) => {
          setOpen(at);
          onChange?.(b, true);
        }}
        {...gate}
      />
    </div>
  );
}
