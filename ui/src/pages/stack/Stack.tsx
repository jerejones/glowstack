// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The stack, beside the house on the desk: the looks on the house drawn
// the way the brief's diagram draws them. Each column is one place,
// grouped by zone, its name directly above it; each look is a row, newest
// on top, with its name, its brightness and its place; the bottom row is
// the result, the strongest row in the stack. What it shows is stack.ts's
// model.
//
// The names stay at the left and the columns scroll sideways under them,
// with a fade at an edge where there is more and on it a pill that says
// how many places are that way and moves one zone along. The looks' rows
// scroll between the place names and the result row.
//
// Hovering a column lights that place on the house. Clicking a look's
// row, or its bar, chooses it (Desk.tsx says where that goes); clicking a
// zone's or a place's name opens that place. Every name and row is an
// ordinary Tab stop.
//
// The cells are pictures beside words: each row's button says the look,
// its brightness and its place; the cells are hidden from assistive
// technology.

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadSprite, restColors, thumbKey, type RGB, type ThumbOf } from '../../api/thumbs.ts';
import { useTopic } from '../../api/useTopic.ts';
import { percent } from '../../app/tonight.ts';
import { Button } from '../../kit/Button.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { Ribbon } from '../../kit/Ribbon.tsx';
import { LookRow } from './LookRow.tsx';
import { rowWords } from './rowWords.ts';
import { vars } from '../../styles/vars.ts';
import { reducedMotion } from '../../styles/motion.ts';
import type { Cell, Col, KeyMark, Model, Picture, ResultCell, Row } from './stack.ts';
import { parseLed, usesWhite, WARM } from '../../kit/ledColor.ts';
import { cellForm, colorsOfOwn, cutName, mostOf, SHY, dimmersSay, nextZoneStart, outputOf, pillCounts, swatchLevel, tryLine, whyLine } from './stack.ts';
import { Link } from '../../app/Link.tsx';
import { pathTo } from '../../app/routes.ts';
import { WORDS as ROOT } from '../../words.ts';
import { WORDS } from '../../app/deskWords.ts';
import styles from './Stack.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';

/** A column's width and the room between columns and before a zone, in px. */
const COL = 60;
const GAP = 3;
const ZONE_GAP = 7;
// A window hidden from assistive technology is out of the Tab order too: a window that scrolls and holds nothing
// focusable is a Tab stop of its own in Chrome. The pills move the columns from the keyboard.
const HIDDEN_WIN = { 'aria-hidden': 'true', tabIndex: -1 } as const;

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
        <span className={cx(styles.swatch, styles.covered, styles.dotted)}>
          <Ribbon colors={[WARM, [255, 160, 60]]} width={22} height={12} round={false} />
        </span>
      );
    case 'level':
      return (
        <span className={cx(styles.swatch, styles.levelSwatch)}>
          <Ribbon colors={[WARM]} width={22} height={12} round={false} />
          <span className={styles.levelBar} style={vars({ '--level': '0.5' })} />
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
    case 'dimmed':
      return (
        <span className={cx(styles.swatch, styles.dimmedMark)}>
          <Icon name="dimmer" size={14} />
        </span>
      );
  }
}

const KEY_WORDS: Record<KeyMark, string> = {
  covered: WORDS.keyCovered,
  level: WORDS.keyLevel,
  notWired: WORDS.keyNotWired,
  tryingOn: WORDS.keyTrying,
  gap: WORDS.keyGap,
  dimmed: WORDS.keyDimmed,
};

/** dimRGB draws colors at a share of their strength (swatchLevel: never under its floor). */
const dimRGB = (cs: readonly RGB[], k: number): RGB[] => (k >= 1 ? [...cs] : cs.map(([r, g, b]) => [Math.round(r * k), Math.round(g * k), Math.round(b * k)] as const));

function CellPic({ cell, colors, tried, sheer, white = false, percent = 100 }: { cell: Cell; colors: RGB[]; tried: boolean; sheer: boolean; white?: boolean; percent?: number }) {
  if (cell.mark === 'empty') return <span className={styles.empty} />;
  if (cell.mark === 'gap') return <span className={styles.bridge} />;
  // Covered by its form, dimmed by its own (SB28; stack.ts cellForm): dotted, and a bar as long as its level.
  const form = cellForm(cell.mark, percent);
  return (
    <span className={cx(styles.cell, styles[cell.mark], form.dotted && styles.dotted, sheer && styles.sheer, cell.part && styles.part, tried && styles.tryCell)} data-mark={cell.mark} {...(form.level !== null ? { 'data-level': Math.round(form.level * 100) } : {})}>
      {cell.mark !== 'hatched' && <Ribbon colors={colors} round={false} fill height={sheer ? 12 : 24} />}
      {white && cell.mark !== 'hatched' && !sheer && <span className={styles.w} data-w>W</span>}
      {form.level !== null && <span className={styles.levelBar} style={vars({ '--level': String(form.level) })} />}
    </span>
  );
}

function ResultPic({ cell, colors, dark }: { cell: ResultCell; colors: RGB[]; dark: boolean }) {
  if (cell.mark === 'empty') return <span className={styles.resEmpty} />;
  // A place that puts out nothing (its dimmer, or the look's level, at 0%: S8) is dark, with the dimmer's mark, and
  // the key names it; the look that would show there is still in the cell's outline color, faintly.
  if (dark && cell.mark !== 'hatched')
    return (
      <span className={cx(styles.cell, styles.res, styles.dimmed)} data-mark="dimmed">
        <Icon name="dimmer" size={18} />
      </span>
    );
  return (
    <span className={cx(styles.cell, styles.res, cell.mark === 'hatched' && styles.hatched, cell.mark === 'ghost' && styles.ghost)} data-mark={cell.mark}>
      {cell.mark !== 'hatched' && <Ribbon colors={colors} round={false} fill height={36} />}
    </span>
  );
}

/** The whole name of a cut column name, shown above it while it has the keyboard or the pointer (Stack's tip). */
interface NameTip {
  name: string;
  /** Where its column's name is, on the screen: its center and its top. */
  x: number;
  y: number;
}

/** How many lines a place's name over its column may take (S12; the design's two left names cut to a few letters). */
const NAME_LINES = 3;

/**
 * FitName is a place's name over its column: whole when it fits in three
 * lines, else cut to what does, keeping its last word (stack.ts cutName). Its column's
 * name is a button (the stack's names, D3a), which assistive technology
 * reads whole; a cut name shows whole above it on focus or under the
 * pointer (tip; WP8 review 1, S1). It is cut here, not by an overflow, so
 * nothing is hidden under its box (standing difference 3: two lines, then
 * cut).
 */
function FitName({ name, onTip }: { name: string; onTip: (t: NameTip | null) => void }) {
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
      const lines = NAME_LINES * (parseFloat(getComputedStyle(el).lineHeight) || 18) + 1;
      const fits = (t: string) => {
        probe.textContent = t;
        return probe.scrollHeight <= lines && probe.scrollWidth <= probe.clientWidth + 1;
      };
      // Three lines, and a cut that keeps the last word, so neighbors differing at the end stay apart (S12).
      const out = cutName(name, fits);
      probe.remove();
      setShown(out);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [name]);
  // Broken with a hyphen is whole (SB10); only a name with letters left out is cut, with its tip.
  const cut = shown.replaceAll(SHY, '') !== name;
  const show = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    onTip({ name, x: r.left + r.width / 2, y: r.top });
  };
  // One element whether cut or whole, so what measures it (the observer above) keeps it. Its button says the name whole.
  return (
    <span ref={ref} className={cx(text.m, styles.colWords, cut && styles.cut)} aria-hidden="true" {...(cut ? { 'data-cut': name, onPointerEnter: show, onPointerLeave: () => onTip(null) } : {})}>
      {shown}
    </span>
  );
}

/** showTip is a cut name's tip while its button has the keyboard (FitName's cut span inside it). */
function showTip(el: HTMLElement, onTip: (t: NameTip | null) => void) {
  const cut = el.querySelector<HTMLElement>('[data-cut]');
  if (!cut) return;
  const r = cut.getBoundingClientRect();
  onTip({ name: cut.dataset.cut ?? '', x: r.left + r.width / 2, y: r.top });
}

export interface StackProps {
  model: Model;
  /** The chosen row (its look's id), or null. */
  chosen: string | null;
  onChoose: (row: Row) => void;
  /** The column under the pointer. */
  hot: number | null;
  onHot: (col: number | null) => void;
  /** A zone's or a place's name pressed. */
  onPlace: (place: string) => void;
  /** Dimmers' control at the end of the title: its words and its spoken name. */
  dimmersButton: (words: string, spoken: string) => ReactNode;
  /** A dark or hatched place in the result row: its light path. */
  onWhy: (place: string) => void;
}

export const Stack = memo(function Stack({ model, chosen, onChoose, hot, onHot, onPlace, dimmersButton, onWhy }: StackProps) {
  const { cols, zones, rows, result, key, trying } = model;
  // A new look tried on (not only an edit of a look that is on): the try-on's headings are its.
  const newTried = rows.some((r) => r.section === 'try');
  const dimmers = useTopic('dimmers');
  const houseTopic = useTopic('house');
  const houseLook = new Map((houseTopic?.looks ?? []).map((l) => [l.id, l]));
  const [edges, setEdges] = useState({ before: 0, after: 0, part: '' });
  // A cut place name's whole name, while it has the keyboard or the pointer (FitName).
  const tipId = useId();
  const [tip, setTip] = useState<NameTip | null>(null);
  const colors = useColors(useMemo(() => [...rows.map((r) => r.picture), ...result.flatMap((r) => (r.picture ? [r.picture] : []))], [rows, result]));
  // A row's swatches at its look's own level; the result row's at what each place puts out.
  const fullOfRow = new Map(rows.map((r) => [r.key, colorsOfOwn(r.color) ?? colorsOf(colors, r.picture)]));
  // A look whose own color uses the white LED says so on its cells, by the W.
  const whiteOf = new Set(rows.filter((r) => { const c = r.color ? parseLed(r.color) : null; return c !== null && usesWhite(c); }).map((r) => r.key));
  const colorOfRow = new Map(rows.map((r) => [r.key, dimRGB(fullOfRow.get(r.key) ?? [WARM], swatchLevel(r.percent / 100))]));
  const percentOf = new Map(rows.map((r) => [r.key, r.percent / 100]));
  const outOf = (ci: number, row: string | null) => (row === null ? 1 : (percentOf.get(row) ?? 1) * (cols[ci] ? outputOf(cols[ci] as Col, dimmers) : 1));
  const anyDark = result.some((c, ci) => c.mark !== 'empty' && c.mark !== 'hatched' && outOf(ci, c.row) <= 0);
  const keyShown: KeyMark[] = anyDark ? [...key, 'dimmed'] : key;
  const dims = dimmersSay(dimmers, percent);

  // Where each column starts in the columns' window, and where each zone starts.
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

  // The columns scroll sideways together: the place names, every row and the result row are each a window onto the
  // same columns (data-win), all at one scroll position.
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const measure = useCallback(() => {
    const win = frame.current?.querySelector<HTMLElement>('[data-win]');
    if (!win) return;
    const p = pillCounts(lefts, COL, at.current, at.current + win.clientWidth);
    // The columns partly in the window: their names are not shown.
    const from = at.current;
    const to = at.current + win.clientWidth;
    const part = lefts.flatMap((l, i) => (l + COL > from + 0.5 && l < to - 0.5 && (l < from - 0.5 || l + COL > to + 0.5) ? [i] : [])).join(',');
    setEdges((e) => (e.before === p.before && e.after === p.after && e.part === part ? e : { ...p, part }));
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
    // A window scrolled by the browser itself (a wheel, a trackpad, a scrollbar, a focused name) takes the others with it.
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
  }, [scrollTo]);

  // A pill: a zone along, with a short glide so the eye follows the columns.
  const move = (side: 'before' | 'after') => {
    const target = nextZoneStart(zoneLefts, at.current, side) ?? width;
    const from = at.current;
    if (reducedMotion()) {
      scrollTo(target);
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 200);
      scrollTo(from + (target - from) * (1 - (1 - t) * (1 - t)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // The chosen row, and the newest row to start waiting, come into view within the rows (the page never moves for it).
  const waiting = rows.filter((r) => r.section === 'try' || r.edit).map((r) => r.key);
  const seenWaiting = useRef<readonly string[]>([]);
  const newest = waiting.filter((k) => !seenWaiting.current.includes(k)).at(-1) ?? null;
  const chosenKey = chosen !== null ? (rows.find((r) => r.id === chosen)?.key ?? null) : null;
  useEffect(() => {
    seenWaiting.current = waiting;
    const k = newest ?? chosenKey;
    const b = body.current;
    const row = k && b ? b.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(k)}"]`) : null;
    if (!b || !row) return;
    const top = row.offsetTop - b.offsetTop;
    if (top < b.scrollTop) b.scrollTop = top;
    else if (top + row.offsetHeight > b.scrollTop + b.clientHeight) b.scrollTop = top + row.offsetHeight - b.clientHeight;
  }, [newest, chosenKey]);

  // The columns' own grid, the same in every window: each column, with a little more room before each zone.
  const template = cols.map((c) => (c.first ? `${ZONE_GAP}px ${COL}px` : `${COL}px`)).join(' ');
  const gridCol = (ci: number) => {
    let n = 1;
    for (let i = 0; i <= ci; i++) n += cols[i]?.first ? 2 : 1;
    return n - 1;
  };
  const houseRows = rows.filter((r) => r.section === 'house');
  // The title and its line say what waits whenever anything does, a new look or an edit of one that is on.
  const waitingHere = newTried || rows.some((r) => r.edit !== null);
  const title = waitingHere ? WORDS.theStack : WORDS.onTheHouse;
  const line = waitingHere ? tryLine(rows, WORDS.tryLine) : WORDS.onHouseLine(houseRows.length, mostOf(houseRows.map((r) => ({ key: r.key, name: r.name, showing: r.id ? (houseLook.get(r.id)?.showing ?? null) : null })), result.map((c, ci) => ({ row: c.row, mark: c.mark, dark: c.row !== null && outOf(ci, c.row) <= 0 }))));
  const hover = (ci: number | null) => onHot(ci);
  // The rows' headings while a new look is tried on: "Trying on" over the new looks, "On the house now" over the rest.
  let section: Row['section'] | null = null;

  return (
    <section className={styles.stack} aria-labelledby="stack-title" data-stack data-trying={trying || undefined}>
      <header className={styles.title}>
        <h2 id="stack-title" className={cx(text.d2, styles.heading)}>
          {title}
        </h2>
        <p className={cx(text.m, styles.explain)} data-stack-line title={line}>
          {line}
        </p>
        {keyShown.length > 0 && (
          <ul className={styles.key} aria-label={WORDS.stackKey} data-stack-key>
            {keyShown.map((k) => (
              <li key={k} className={cx(text.m, styles.keyEntry)} data-key={k}>
                <KeySwatch mark={k} />
                {KEY_WORDS[k]}
              </li>
            ))}
          </ul>
        )}
        {dimmersButton(dims, dims)}
      </header>
      <div
        ref={frame}
        className={styles.frame}
        style={vars({ '--template': template, '--pb': edges.before > 0 ? 'var(--pill-room)' : '0px', '--pa': edges.after > 0 ? 'var(--pill-room)' : '0px' })}
        onPointerLeave={() => hover(null)}
        data-stack-frame
      >
        {/* The zones' names, then the places' names, over their columns; the pills beside them are buttons. */}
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
            <div className={cx(styles.cols, styles.head)} data-stack-names role="group" aria-label={WORDS.columnsOf}>
              {zones.map((z) => (
                <div key={z.id} className={cx(text.cap, styles.zone)} style={vars({ '--gc': `${gridCol(z.from)} / span ${z.span}` })}>
                  <button type="button" className={cx(text.cap, styles.zoneName)} data-place={z.place} onClick={() => onPlace(z.place)}>
                    {z.name}
                  </button>
                </div>
              ))}
              {cols.map((c, ci) => (
                <div key={c.key} className={cx(styles.colName, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} data-col={c.place} data-part={edges.part.split(',').includes(String(ci)) || undefined} onPointerEnter={() => hover(ci)}>
                  <button
                    type="button"
                    className={styles.nameButton}
                    data-place={c.place}
                    aria-label={c.name}
                    {...(tip ? { 'aria-describedby': tipId } : {})}
                    onClick={() => onPlace(c.place)}
                    onFocus={(e) => showTip(e.currentTarget, setTip)}
                    onBlur={() => setTip(null)}
                  >
                    <FitName name={c.name} onTip={setTip} />
                  </button>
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
              const sec: Row['section'] = r.section === 'try' ? 'try' : 'house';
              const head =
                newTried && sec !== section ? (
                  <div key={`sec-${sec}-${r.key}`} className={cx(text.cap, styles.section, sec === 'try' && styles.cool)} data-section={sec}>
                    {sec === 'try' ? WORDS.tryingOnHere : WORDS.onTheHouseNowCap}
                  </div>
                ) : null;
              section = sec;
              const tried = r.section === 'try' || r.edit !== null;
              const rowColors = colorOfRow.get(r.key) ?? [WARM];
              const l = r.section === 'house' && r.id ? houseLook.get(r.id) : undefined;
              const why = l ? whyLine(l, { notShowing: ROOT.notShowing, notWired: WORDS.rowNotWired, partDark: WORDS.rowPartDark }) : null;
              return [
                head,
                <div key={r.key} className={styles.line} data-row-line={r.key}>
                  <div className={styles.names} data-row-name={r.key}>
                    <div className={styles.rowWords}>
                      <LookRow
                        name={r.name}
                        words={rowWords(r.name, { percent: r.house?.percent ?? r.percent, place: r.house?.place ?? r.place, waiting: r.edit !== null ? { percent: r.percent, place: r.place } : null, sheer: r.sheer, chosen: false })}
                        until={r.until}
                        sheer={r.sheer}
                        chosen={chosen !== null && chosen === r.id}
                        rowKey={r.key}
                        onPress={() => onChoose(r)}
                      />
                      {/* Its look does not show, some or all: why, a press away. */}
                      {why && l && (
                        <p className={cx(text.m, styles.rowWhy, why.tone === 'warn' && styles.rowWhyWarn)} data-row-why={r.key}>
                          <span>{why.words}</span>{' '}
                          <Link to={pathTo('why-look', { look: l.id })} className={cx(styles.whyLink)} aria-label={WORDS.whyOf(r.name)}>
                            {WORDS.why}
                          </Link>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className={styles.pill} />
                  <div className={styles.win} data-win {...HIDDEN_WIN}>
                    <div className={styles.cols}>
                      {r.cells.map((cell, ci) => (
                        <div
                          key={ci}
                          className={cx(styles.slot, hot === ci && styles.hot)}
                          style={vars({ '--gc': String(gridCol(ci)) })}
                          onPointerEnter={() => hover(ci)}
                          onClick={() => onChoose(r)}
                          data-cell={`${r.key}:${cols[ci]?.place}`}
                        >
                          <CellPic cell={cell} colors={rowColors} tried={tried && cell.mark !== 'empty' && cell.mark !== 'gap'} sheer={r.sheer} white={whiteOf.has(r.key)} percent={r.percent} />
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
          <div className={styles.win} data-win {...HIDDEN_WIN}>
            <div className={styles.cols}>
              {result.map((cell, ci) => {
                const out = outOf(ci, cell.row);
                const full = cell.row ? (fullOfRow.get(cell.row) ?? colorsOf(colors, cell.picture)) : [WARM];
                const dark = cell.mark === 'hatched' || (cell.mark !== 'empty' && out <= 0);
                const place = dark ? (cols[ci]?.place ?? null) : null;
                return (
                  // Keyed by its column: a place in two zones is two columns.
                  <div
                    key={cols[ci]?.key ?? `#${ci}`}
                    className={cx(styles.resSlot, hot === ci && styles.hot, dark && styles.resWhy)}
                    style={vars({ '--gc': String(gridCol(ci)) })}
                    onPointerEnter={() => hover(ci)}
                    onClick={place ? () => onWhy(place) : undefined}
                    title={place ? WORDS.whyDark : undefined}
                    data-result={cols[ci]?.place}
                    data-shows={cell.row ?? ''}
                    data-out={Math.round(out * 100)}
                  >
                    <ResultPic cell={cell} colors={dimRGB(full, swatchLevel(out))} dark={out <= 0} />
                  </div>
                );
              })}
            </div>
          </div>
          <div className={styles.pill} />
        </div>
        {/* The fades at the windows' edges where there is more (over pictures only: the words are clipped by their windows). */}
        {edges.before > 0 && <div className={cx(styles.fade, styles.fadeBefore)} aria-hidden="true" />}
        {edges.after > 0 && <div className={cx(styles.fade, styles.fadeAfter)} aria-hidden="true" />}
      </div>
      {tip && (
        <div role="tooltip" id={tipId} className={cx(text.m, styles.tip)} style={vars({ '--tx': `${tip.x}px`, '--ty': `${tip.y}px` })} data-name-tip>
          {tip.name}
        </div>
      )}
    </section>
  );
});
