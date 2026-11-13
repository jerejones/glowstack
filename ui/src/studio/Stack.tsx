// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The stack, along the bottom of the studio (d-studio, d-studio-1024): the
// looks on the house drawn the way the brief's diagram draws them. Each
// column is one place, grouped by zone, its name directly above it; each
// look is a row, newest on top, with its name, its brightness and its
// place; the bottom row is the result, the strongest row in the stack.
// What it shows is studio/stack.ts's model.
//
// It keeps its column width: the names stay at the left and the columns
// scroll sideways under them, with a fade at an edge where there is more
// and on it a pill that says how many places are that way and moves one
// zone along. The fade reaches the background 8 px before the pill, so no
// part of a name shows beside it. Past the room it has, the looks' rows
// scroll between the place names and the result row, which both stay in
// view, under a fade over the lowest row in view.
//
// Hovering a column lights that place on the house and marks which look
// shows there; hovering a strip on the house marks its column here.
// Clicking a look's row chooses it: its settings open in the panel.
//
// The cells are pictures beside words: each row's button says the look,
// its brightness and its place; the cells are hidden from assistive
// technology.

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { loadSprite, restColors, thumbKey, type RGB, type ThumbOf } from '../api/thumbs.ts';
import { useTopic } from '../api/useTopic.ts';
import { percent } from '../app/tonight.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { StackRow } from '../kit/StackRow.tsx';
import { vars } from '../styles/vars.ts';
import { reducedMotion } from '../styles/motion.ts';
import type { Cell, KeyMark, Model, Picture, ResultCell, Row } from './stack.ts';
import { nextZoneStart, pillCounts } from './stack.ts';
import { WORDS } from './words.ts';
import styles from './Stack.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** A column's width and the room between columns and before a zone, in px (desk.css .sgrid). */
export const COL = 60;
const GAP = 3;
const ZONE_GAP = 7;
/** The name column's width (the design's 250 px). */
export const NAMES = 250;

const WARM: RGB = [255, 217, 168];

/** useColors loads each picture's colors at rest, by its key: a row's sprite once, however many cells it has. */
function useColors(pictures: readonly Picture[]): Map<string, RGB[]> {
  const [got, setGot] = useState<Map<string, RGB[]>>(new Map());
  const keys = pictures.map((p) => thumbKey(p as ThumbOf)).join('|');
  useEffect(() => {
    let live = true;
    for (const p of pictures) {
      const k = thumbKey(p as ThumbOf);
      if (got.has(k)) continue;
      void loadSprite(p as ThumbOf).then((s) => {
        if (!live) return;
        setGot((m) => (m.has(k) ? m : new Map(m).set(k, s ? restColors(s, 6) : [WARM])));
      });
    }
    return () => {
      live = false;
    };
    // `keys` names the pictures exactly.
  }, [keys]);
  return got;
}

const colorsOf = (m: Map<string, RGB[]>, p: Picture | null): RGB[] => (p ? (m.get(thumbKey(p as ThumbOf)) ?? [WARM]) : [WARM]);

/** The marks the key draws, each as its cell is drawn. */
function KeySwatch({ mark }: { mark: KeyMark }) {
  switch (mark) {
    case 'covered':
      return (
        <span className={cx(styles.swatch, styles.covered)}>
          <Ribbon colors={[WARM, [255, 160, 60]]} width={22} height={12} round={false} />
        </span>
      );
    case 'notWired':
      return <span className={cx(styles.swatch, styles.hatch)} />;
    case 'tryingOn':
      return (
        <span className={cx(styles.swatch, styles.tried)}>
          <Ribbon colors={[WARM]} width={22} height={12} round={false} />
        </span>
      );
    case 'gap':
      return <span className={cx(styles.swatch, styles.bridgeMark)} />;
  }
}

const KEY_WORDS: Record<KeyMark, string> = {
  covered: WORDS.keyCovered,
  notWired: WORDS.keyNotWired,
  tryingOn: WORDS.keyTrying,
  gap: WORDS.keyGap,
};

function CellPic({ cell, colors, tried, sheer }: { cell: Cell; colors: RGB[]; tried: boolean; sheer: boolean }) {
  if (cell.mark === 'empty') return <span className={styles.empty} />;
  if (cell.mark === 'gap') return <span className={styles.bridge} />;
  return (
    <span className={cx(styles.cell, styles[cell.mark], sheer && styles.sheer, cell.part && styles.part, tried && styles.tryCell)} data-mark={cell.mark}>
      {cell.mark !== 'hatched' && <Ribbon colors={colors} round={false} fill height={sheer ? 12 : 24} />}
    </span>
  );
}

function ResultPic({ cell, colors }: { cell: ResultCell; colors: RGB[] }) {
  if (cell.mark === 'empty') return <span className={styles.resEmpty} />;
  return (
    <span className={cx(styles.cell, styles.res, cell.mark === 'hatched' && styles.hatched, cell.mark === 'ghost' && styles.ghost)} data-mark={cell.mark}>
      {cell.mark !== 'hatched' && <Ribbon colors={colors} round={false} fill height={36} />}
    </span>
  );
}

/** The whole name of a cut column name, shown above it while it has the keyboard or the pointer (Stack's tip). */
export interface NameTip {
  name: string;
  /** Where its column's name is, on the screen: its center and its top. */
  x: number;
  y: number;
}

/**
 * FitName is a place's name over its column: whole when it fits in two
 * lines, else cut to what does, with "…" (never inside a word). A cut name
 * is a stop of the keyboard: assistive technology reads it whole, and on
 * focus or under the pointer the stack shows it whole above it (tip;
 * review 1, S1). It is cut here, not by an overflow, so nothing is hidden
 * under its box (standing difference 3: two lines, then cut).
 */
function FitName({ name, tipId, onTip }: { name: string; tipId: string; onTip: (t: NameTip | null) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(name);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Measured on a copy beside it, so what is shown never flickers.
      const probe = el.cloneNode() as HTMLSpanElement;
      probe.classList.add(styles.probe ?? '');
      probe.style.setProperty('--probe-w', `${el.clientWidth}px`);
      el.parentElement?.appendChild(probe);
      const lines = 2 * (parseFloat(getComputedStyle(el).lineHeight) || 18) + 1;
      const fits = (t: string) => {
        probe.textContent = t;
        return probe.scrollHeight <= lines && probe.scrollWidth <= probe.clientWidth + 1;
      };
      let out = name;
      if (!fits(name)) {
        let lo = 0;
        let hi = name.length;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (fits(name.slice(0, mid).trimEnd() + '…')) lo = mid;
          else hi = mid - 1;
        }
        out = name.slice(0, lo).trimEnd() + '…';
      }
      probe.remove();
      setShown(out);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [name]);
  const cut = shown !== name;
  const show = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    onTip({ name, x: r.left + r.width / 2, y: r.top });
  };
  // One element whether cut or whole, so what measures it (the observer above) keeps it.
  return (
    <span
      ref={ref}
      className={cx(text.m, styles.colWords, cut && styles.cut)}
      {...(cut
        ? { tabIndex: 0, 'aria-describedby': tipId, 'data-cut': name, onFocus: show, onBlur: () => onTip(null), onPointerEnter: show, onPointerLeave: () => onTip(null) }
        : {})}
    >
      {cut ? (
        <>
          <span aria-hidden="true">{shown}</span>
          <span className={styles.hide}>{name}</span>
        </>
      ) : (
        shown
      )}
    </span>
  );
}

export interface StackProps {
  model: Model;
  /** The chosen row (its look's id), or null. */
  chosen: string | null;
  onChoose: (row: Row) => void;
  /** The column under the pointer, here or on the house. */
  hot: number | null;
  onHot: (col: number | null, place: string | null) => void;
}

export const Stack = memo(function Stack({ model, chosen, onChoose, hot, onHot }: StackProps) {
  const { cols, zones, rows, result, key, trying } = model;
  const dimmers = useTopic('dimmers');
  const [edges, setEdges] = useState({ before: 0, after: 0, below: false });
  // A cut place name's whole name, while it has the keyboard or the pointer (FitName).
  const tipId = useId();
  const [tip, setTip] = useState<NameTip | null>(null);
  // The key wraps to a line of its own under the title when it does not fit beside it; Dimmers stays on the first line.
  const titleRef = useRef<HTMLElement>(null);
  const [wrapKey, setWrapKey] = useState(false);
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const fit = () => {
      const key = el.querySelector('[data-stack-key]');
      const gap = 12;
      const entries = key ? [...key.children].reduce((n, c) => n + (c as HTMLElement).offsetWidth, 0) + 16 * Math.max(0, key.children.length - 1) : 0;
      const others = [...el.children].filter((c) => c !== key && !c.hasAttribute('data-grow') && (c as HTMLElement).offsetParent !== null && getComputedStyle(c).display !== 'none');
      const fixed = others.reduce((n, c) => n + (c.hasAttribute('data-shrinks') ? 220 : (c as HTMLElement).offsetWidth), 0) + gap * others.length;
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setWrapKey(entries + fixed > room);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key.join(',')]);
  const colors = useColors(useMemo(() => [...rows.map((r) => r.picture), ...result.flatMap((r) => (r.picture ? [r.picture] : []))], [rows, result]));
  const colorOfRow = new Map(rows.map((r) => [r.key, colorsOf(colors, r.picture)]));

  // Where each column and zone starts in the columns' window, its width, and where each zone starts.
  const lefts = useMemo(() => {
    const out: number[] = [];
    let x = 0;
    cols.forEach((c) => {
      if (c.first) x += ZONE_GAP + GAP;
      out.push(x);
      x += COL + GAP;
    });
    return out;
  }, [cols]);
  const width = cols.length ? (lefts[lefts.length - 1] ?? 0) + COL : 0;
  const zoneLefts = useMemo(() => zones.map((z) => lefts[z.from] ?? 0), [zones, lefts]);

  // The columns scroll sideways together: the place names, every row and
  // the result row are each a window onto the same columns (data-win), all
  // at one scroll position. Nothing is drawn over the words in them: each
  // window clips what is outside it, and the pills sit beside the windows.
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const measure = useCallback(() => {
    const f = frame.current;
    const win = f?.querySelector<HTMLElement>('[data-win]');
    const b = body.current;
    if (!f || !win) return;
    const p = pillCounts(lefts, COL, at.current, at.current + win.clientWidth);
    const below = b ? b.scrollTop + b.clientHeight < b.scrollHeight - 1 : false;
    setEdges((e) => (e.before === p.before && e.after === p.after && e.below === below ? e : { ...p, below }));
  }, [lefts]);
  const scrollTo = useCallback(
    (x: number) => {
      const f = frame.current;
      const win = f?.querySelector<HTMLElement>('[data-win]');
      if (!f || !win) return;
      const next = Math.max(0, Math.min(x, width - win.clientWidth));
      at.current = next;
      for (const w of f.querySelectorAll<HTMLElement>('[data-win]')) w.scrollLeft = next;
      measure();
    },
    [width, measure],
  );
  // Each render may bring new rows: they take the scroll position too.
  useLayoutEffect(() => {
    scrollTo(at.current);
  });
  useLayoutEffect(() => {
    const f = frame.current;
    if (!f) return;
    const ro = new ResizeObserver(() => scrollTo(at.current));
    ro.observe(f);
    if (body.current?.firstElementChild) ro.observe(body.current.firstElementChild);
    // A window scrolled by the browser itself (a wheel, a trackpad, a scrollbar) takes the others with it.
    const scrolled = (e: Event) => {
      const w = e.target as HTMLElement;
      if (w.hasAttribute?.('data-win') && w.scrollLeft !== at.current) {
        setTip(null); // the name it was over moved
        scrollTo(w.scrollLeft);
      }
    };
    f.addEventListener('scroll', scrolled, true);
    return () => {
      ro.disconnect();
      f.removeEventListener('scroll', scrolled, true);
    };
  }, [scrollTo, rows.length]);

  const move = (side: 'before' | 'after') => {
    const f = frame.current;
    const win = f?.querySelector<HTMLElement>('[data-win]');
    if (!win) return;
    const target = nextZoneStart(zoneLefts, at.current, side) ?? width;
    const from = at.current;
    if (reducedMotion()) {
      scrollTo(target);
      return;
    }
    // A short glide, so the eye follows the columns.
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 200);
      scrollTo(from + (target - from) * (1 - (1 - t) * (1 - t)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // A chosen row is scrolled into view, and a row being tried on: once,
  // when it becomes the one, and within the rows only (the page and the
  // studio never move for it).
  const target = chosen ?? rows.find((r) => r.section === 'try' || r.edit)?.key ?? null;
  useEffect(() => {
    const b = body.current;
    const row = target ? b?.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(target)}"]`) : null;
    if (!b || !row) return;
    const top = row.offsetTop - b.offsetTop;
    if (top < b.scrollTop) b.scrollTop = top;
    else if (top + row.offsetHeight > b.scrollTop + b.clientHeight) b.scrollTop = Math.min(top, top + row.offsetHeight - b.clientHeight);
  }, [target]);

  // The columns' own grid, the same in every window: each column, with a little more room before each zone.
  const template = cols.map((c) => (c.first ? `${ZONE_GAP}px ${COL}px` : `${COL}px`)).join(' ');
  const gridCol = (ci: number) => {
    let n = 1;
    for (let i = 0; i <= ci; i++) n += cols[i]?.first ? 2 : 1;
    return n - 1;
  };
  const tops = rows.filter((r) => r.section === 'try');
  const title = trying ? WORDS.theStack : WORDS.onTheHouseCount(rows.filter((r) => r.section === 'house').length);
  const line = trying
    ? tops.length > 0
      ? WORDS.willGoOnTop(tops.map((r) => r.name).join(', '))
      : WORDS.willChange(rows.filter((r) => r.edit).map((r) => r.name).join(', '))
    : WORDS.stackLine;
  const hover = (ci: number | null) => onHot(ci, ci === null ? null : (cols[ci]?.place ?? null));
  const hoverRow = (r: Row | null) => {
    const on = r ? rows.find((x) => x.key === r.key) : null;
    // A row lights its place on the house when it is one place.
    const one = on?.cells.filter((c) => c.mark !== 'empty' && c.mark !== 'gap').length === 1 ? cols[on.cells.findIndex((c) => c.mark !== 'empty' && c.mark !== 'gap')] : null;
    onHot(null, one?.place ?? null);
  };
  let section: Row['section'] | null = null;

  return (
    <section className={styles.stack} aria-labelledby="stack-title" data-stack data-trying={trying || undefined}>
      <header ref={titleRef} className={styles.title} data-wrap-key={wrapKey || undefined}>
        <h2 id="stack-title" className={cx(text.cap, styles.heading)}>
          {title}
        </h2>
        <p className={cx(text.m, styles.explain)} data-shrinks>
          {line}
        </p>
        <span className={styles.grow} data-grow />
        {key.length > 0 && (
          <ul className={styles.key} aria-label={WORDS.stackKey} data-stack-key>
            {key.map((k) => (
              <li key={k} className={cx(text.m, styles.keyEntry)} data-key={k}>
                <KeySwatch mark={k} />
                {KEY_WORDS[k]}
              </li>
            ))}
          </ul>
        )}
        <p className={cx(text.m, styles.dimmers)}>
          <Icon name="sun" size={18} />
          {WORDS.dimmersLevel(percent(dimmers?.house.level ?? 1))}
        </p>
      </header>
      <div
        ref={frame}
        className={styles.frame}
        style={vars({ '--template': template, '--pb': edges.before > 0 ? 'var(--pill-room)' : '0px', '--pa': edges.after > 0 ? 'var(--pill-room)' : '0px' })}
        onPointerLeave={() => hover(null)}
        data-stack-frame
      >
        {/* The zones' names, then the places' names, over their columns, read by everyone (a cut one whole); the pills beside them are buttons. */}
        <div className={styles.line}>
          <div className={styles.names} />
          <div className={styles.pill}>
            {edges.before > 0 && (
              <Button tone="pill" size="sm" icon="left" label={WORDS.morePlaces(edges.before, 'before')} onPress={() => move('before')}>
                {WORDS.moreN(edges.before)}
              </Button>
            )}
          </div>
          <div className={styles.win} data-win data-stack-scroller>
            <div className={cx(styles.cols, styles.head)}>
              {zones.map((z) => (
                <div key={z.id} className={cx(text.cap, styles.zone)} style={vars({ '--gc': `${gridCol(z.from)} / span ${z.span}` })}>
                  <span className={styles.zoneName}>{z.name}</span>
                </div>
              ))}
              {cols.map((c, ci) => (
                <div key={c.key} className={cx(styles.colName, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} data-col={c.place} onPointerEnter={() => hover(ci)}>
                  <FitName name={c.name} tipId={tipId} onTip={setTip} />
                </div>
              ))}
            </div>
          </div>
          <div className={styles.pill}>
            {edges.after > 0 && (
              <Button tone="pill" size="sm" trail="right" label={WORDS.morePlaces(edges.after, 'after')} onPress={() => move('after')}>
                {WORDS.moreN(edges.after)}
              </Button>
            )}
          </div>
        </div>
        <div ref={body} className={styles.body} onScroll={measure} data-stack-rows>
          <div className={styles.rows}>
            {rows.length === 0 && <p className={cx(text.b, styles.nothing)}>{WORDS.nothingOnStack}</p>}
            {rows.map((r) => {
              const head =
                trying && r.section !== section ? (
                  <div key={`sec-${r.section}`} className={cx(text.cap, styles.section, r.section === 'try' && styles.cool)}>
                    {r.section === 'try' ? WORDS.tryingOnHere : WORDS.onTheHouseNowCap}
                  </div>
                ) : null;
              section = r.section;
              const tried = r.section === 'try' || r.edit !== null;
              return [
                head,
                <div key={r.key} className={styles.line} data-row-line={r.key}>
                  <div className={styles.names} data-row-name={r.key}>
                    <StackRow
                      name={r.name}
                      percent={r.percent}
                      place={r.until ? `${r.place} · ${r.until}` : r.place}
                      sheer={r.sheer}
                      editing={r.edit !== null}
                      chosen={chosen !== null && chosen === r.id}
                      label={WORDS.rowSays(r.name, r.percent, r.place, r.sheer)}
                      rowKey={r.key}
                      onPress={() => onChoose(r)}
                      onHover={(on) => hoverRow(on ? r : null)}
                    />
                  </div>
                  <div className={styles.pill} />
                  <div className={styles.win} data-win aria-hidden="true">
                    <div className={styles.cols}>
                      {r.cells.map((cell, ci) => (
                        <div key={ci} className={cx(styles.slot, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} onPointerEnter={() => hover(ci)} data-cell={`${r.key}:${cols[ci]?.place}`}>
                          <CellPic cell={cell} colors={colorOfRow.get(r.key) ?? [WARM]} tried={tried && cell.mark !== 'empty' && cell.mark !== 'gap'} sheer={r.sheer} />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className={styles.pill} />
                </div>,
              ];
            })}
          </div>
        </div>
        <div className={cx(styles.line, styles.result)}>
          <div className={cx(styles.names, styles.resName)}>
            <span className={styles.resWords}>{trying ? WORDS.afterPutOn : WORDS.houseShows}</span>
          </div>
          <div className={styles.pill} />
          <div className={styles.win} data-win aria-hidden="true">
            <div className={styles.cols}>
              {result.map((cell, ci) => (
                <div key={ci} className={cx(styles.resSlot, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} onPointerEnter={() => hover(ci)} data-result={cols[ci]?.place} data-shows={cell.row ?? ''}>
                  <ResultPic cell={cell} colors={cell.row ? (colorOfRow.get(cell.row) ?? colorsOf(colors, cell.picture)) : [WARM]} />
                </div>
              ))}
            </div>
          </div>
          <div className={styles.pill} />
        </div>
        {/* The fades at the windows' edges where there is more (over pictures only: the words are clipped by their windows). */}
        {edges.before > 0 && <div className={cx(styles.fade, styles.fadeBefore)} aria-hidden="true" />}
        {edges.after > 0 && <div className={cx(styles.fade, styles.fadeAfter)} aria-hidden="true" />}
        {edges.below && <div className={styles.below} aria-hidden="true" />}
      </div>
      {tip && (
        <div role="tooltip" id={tipId} className={cx(text.m, styles.tip)} style={vars({ '--tx': `${tip.x}px`, '--ty': `${tip.y}px` })} data-name-tip>
          {tip.name}
        </div>
      )}
    </section>
  );
});
