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

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { loadSprite, restColors, thumbKey, type RGB, type ThumbOf } from '../api/thumbs.ts';
import { useTopic } from '../api/useTopic.ts';
import { percent } from '../app/tonight.ts';
import { Button } from '../kit/Button.tsx';
import { defined, Reasoned, useGated } from '../kit/control.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { Tag } from '../kit/Notes.tsx';
import { vars } from '../styles/vars.ts';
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

/** A look's row: its button chooses it (its settings open in the panel). */
function RowName({ row, chosen, onChoose, onHover }: { row: Row; chosen: boolean; onChoose: (r: Row) => void; onHover: (r: Row | null) => void }) {
  const { isDisabled, reason, report, guard } = useGated({});
  const editing = row.edit !== null;
  return (
    <Reasoned reason={reason} disabled={isDisabled} guard={guard} block>
      {(describedBy) => (
        <AriaButton
          className={cx(styles.name, chosen && styles.chosen)}
          isDisabled={isDisabled}
          data-row={row.key}
          aria-label={WORDS.rowSays(row.name, row.percent, row.place, row.sheer)}
          {...(chosen ? { 'aria-current': 'true' as const } : {})}
          {...defined({ 'aria-describedby': describedBy, onPress: report(() => onChoose(row)) })}
          onHoverStart={() => onHover(row)}
          onHoverEnd={() => onHover(null)}
        >
          <span className={styles.line1}>
            <span className={cx(text.m, styles.lookName)}>
              {row.name}
              {row.sheer && (
                <>
                  {' '}
                  <Tag>{WORDS.seeThrough}</Tag>
                </>
              )}
            </span>
            <span className={cx(text.m, styles.pct, editing && styles.cool)}>{row.percent}%</span>
          </span>
          <span className={cx(text.m, styles.place, editing && styles.cool)}>
            {row.place}
            {row.until && ` · ${row.until}`}
          </span>
          {editing && <span className={cx(text.m, styles.note)}>{WORDS.editWaiting}</span>}
        </AriaButton>
      )}
    </Reasoned>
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
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: 0, after: 0, below: false });
  const colors = useColors(useMemo(() => [...rows.map((r) => r.picture), ...result.flatMap((r) => (r.picture ? [r.picture] : []))], [rows, result]));
  const colorOfRow = new Map(rows.map((r) => [r.key, colorsOf(colors, r.picture)]));

  // Where each column and zone starts, in the scroller's content.
  const lefts = useMemo(() => {
    const out: number[] = [];
    let x = NAMES;
    cols.forEach((c, i) => {
      if (c.first) x += ZONE_GAP + GAP;
      out.push(x);
      if (i < cols.length - 1) x += COL + GAP;
    });
    return out;
  }, [cols]);
  const zoneLefts = useMemo(() => zones.map((z) => (lefts[z.from] ?? NAMES) - NAMES), [zones, lefts]);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const from = el.scrollLeft + NAMES;
    const to = el.scrollLeft + el.clientWidth;
    const p = pillCounts(lefts, COL, from, to);
    const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdges((e) => (e.before === p.before && e.after === p.after && e.below === below ? e : { ...p, below }));
  }, [lefts]);
  useLayoutEffect(() => {
    measure();
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [measure, rows.length]);

  const move = (side: 'before' | 'after') => {
    const el = scroller.current;
    if (!el) return;
    const at = nextZoneStart(zoneLefts, el.scrollLeft, side);
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: at ?? el.scrollWidth, behavior: smooth ? 'smooth' : 'auto' });
  };

  // A chosen row is scrolled into view, and a row being tried on.
  useEffect(() => {
    const el = scroller.current;
    const target = chosen ?? rows.find((r) => r.section === 'try' || r.edit)?.key ?? null;
    if (!el || !target) return;
    el.querySelector<HTMLElement>(`[data-row="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [chosen, rows]);

  // The grid's columns: the names, then each column, with a little more room before each zone.
  const template = [`${NAMES}px`, ...cols.flatMap((c) => (c.first ? [`${ZONE_GAP}px`, `${COL}px`] : [`${COL}px`]))].join(' ');
  const gridCol = (ci: number) => {
    let n = 2;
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
      <header className={styles.title}>
        <h2 id="stack-title" className={cx(text.cap, styles.heading)}>
          {title}
        </h2>
        <p className={cx(text.m, styles.explain)}>{line}</p>
        <span className={styles.grow} />
        {key.length > 0 && (
          <ul className={styles.key} aria-label={WORDS.key}>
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
      <div className={styles.frame}>
        <div ref={scroller} className={styles.scroller} onScroll={measure} data-stack-scroller>
          <div className={styles.grid} style={vars({ '--template': template })} onPointerLeave={() => hover(null)}>
            {/* The zones' names, then the places' names: both stay in view as the rows scroll. */}
            <div className={cx(styles.corner, styles.zoneRow)} />
            {zones.map((z) => (
              <div key={z.id} className={cx(text.cap, styles.zone)} style={vars({ '--gc': `${gridCol(z.from)} / span ${z.span}` })}>
                <span className={styles.zoneName}>{z.name}</span>
              </div>
            ))}
            <div className={cx(styles.corner, styles.colRow)} />
            {cols.map((c, ci) => (
              <div key={c.key} className={cx(styles.colName, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} data-col={c.place} onPointerEnter={() => hover(ci)} title={c.name}>
                <span className={cx(text.m, styles.colWords)}>{c.name}</span>
              </div>
            ))}
            {rows.length === 0 && <p className={cx(text.b, styles.nothing)}>{WORDS.nothingOnStack}</p>}
            {rows.map((r) => {
              const head =
                trying && r.section !== section ? (
                  <div key={`sec-${r.section}`} className={cx(text.cap, styles.section, r.section === 'try' && styles.cool)}>
                    <span className={styles.sectionWords}>{r.section === 'try' ? WORDS.tryingOnHere : WORDS.onTheHouseNowCap}</span>
                  </div>
                ) : null;
              section = r.section;
              const tried = r.section === 'try' || r.edit !== null;
              return [
                head,
                <div key={`n-${r.key}`} className={styles.nameCell} data-row-name={r.key}>
                  <RowName row={r} chosen={chosen !== null && chosen === r.id} onChoose={onChoose} onHover={hoverRow} />
                </div>,
                ...r.cells.map((cell, ci) => (
                  <div key={`${r.key}-${ci}`} className={cx(styles.slot, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} aria-hidden="true" onPointerEnter={() => hover(ci)} data-cell={`${r.key}:${cols[ci]?.place}`}>
                    <CellPic cell={cell} colors={colorOfRow.get(r.key) ?? [WARM]} tried={tried && cell.mark !== 'empty' && cell.mark !== 'gap'} sheer={r.sheer} />
                  </div>
                )),
              ];
            })}
            <div className={cx(styles.resName)}>
              <span className={styles.resWords}>{trying ? WORDS.afterPutOn : WORDS.houseShows}</span>
            </div>
            {result.map((cell, ci) => (
              <div key={`res-${ci}`} className={cx(styles.resSlot, hot === ci && styles.hot)} style={vars({ '--gc': String(gridCol(ci)) })} aria-hidden="true" onPointerEnter={() => hover(ci)} data-result={cols[ci]?.place} data-shows={cell.row ?? ''}>
                <ResultPic cell={cell} colors={cell.row ? (colorOfRow.get(cell.row) ?? colorsOf(colors, cell.picture)) : [WARM]} />
              </div>
            ))}
          </div>
        </div>
        {edges.before > 0 && (
          <div className={cx(styles.edge, styles.before)}>
            <Button tone="pill" size="sm" icon="left" label={WORDS.morePlaces(edges.before, 'before')} onPress={() => move('before')}>
              {WORDS.moreN(edges.before)}
            </Button>
          </div>
        )}
        {edges.after > 0 && (
          <div className={cx(styles.edge, styles.after)}>
            <Button tone="pill" size="sm" trail="right" label={WORDS.morePlaces(edges.after, 'after')} onPress={() => move('after')}>
              {WORDS.moreN(edges.after)}
            </Button>
          </div>
        )}
        {edges.below && <div className={styles.below} aria-hidden="true" />}
      </div>
    </section>
  );
});
