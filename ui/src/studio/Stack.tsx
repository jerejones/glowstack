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
// Clicking a look's row, or its bar, chooses it: its settings open in the
// panel.
//
// Working a row (D3a, d-stack-menu): a click on a place's or a zone's
// name chooses that place, and the column takes a band from its name to
// the result row. The chosen row grows a third line with its brightness
// strip and its menu button, and its bar's two ends get handles (barEnd.ts,
// row.ts); a right-click on its bar chooses the row and that place and
// opens the menu. While a handle is dragged the cells it adds carry the
// cool outline, those it takes away are empty cool outlines, and a cool
// note under it says the place line as it will read. Someone else's
// change pulses its row once and tags it for a minute (app/useOthers.ts).
//
// The stack is one Tab stop for the keyboard: the place names, at the
// chosen place or else the first, Left and Right along them, Down to the
// rows and Up back (useKeys.ts's table, the doers in Studio.tsx). The
// chosen row's strip, menu button and handles are its own stops.
//
// The cells are pictures beside words: each row's button says the look,
// its brightness and its place; the cells are hidden from assistive
// technology.

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import type { Values } from '../api/sender.ts';
import { tagText } from '../app/others.ts';
import { useMark } from '../app/useOthers.ts';
import { Guarded, useGated } from '../kit/control.tsx';
import { IconButton } from '../kit/IconButton.tsx';
import { StackMenu } from './StackMenu.tsx';
import { useSetting, type Phase } from '../kit/useSetting.ts';
import { useEditSender, useTryEdit } from './useTryEdit.ts';
import { Subject, useSubjectOf } from '../kit/subject.ts';
import { act } from '../api/client.ts';
import type { Outcome } from '../api/commands.ts';
import { abandonEverywhere, pressesWithin } from '../kit/press.ts';
import { useKeepFocus, useListThings, useValueThings, useWholeList } from '../kit/members.ts';
import { endAdapter, type EndView } from './barEnd.ts';
import { type Lookup, type PlaceSet } from './placeSet.ts';
import { endSet, moved, startOf, stepEnd, stops, type End, type MenuItem, type RowMenu } from './row.ts';
import { loadSprite, restColors, thumbKey, type RGB, type ThumbOf } from '../api/thumbs.ts';
import { useTopic } from '../api/useTopic.ts';
import { percent } from '../app/tonight.ts';
import { Button } from '../kit/Button.tsx';
import { Sheet } from '../kit/Sheet.tsx';
import { Button as AriaButton } from 'react-aria-components';
import { Icon } from '../kit/Icon.tsx';
import { Ribbon } from '../kit/Ribbon.tsx';
import { LookRow } from './LookRow.tsx';
import { createPortal } from 'react-dom';
import { rowWords } from './rowWords.ts';
import { vars } from '../styles/vars.ts';
import { reducedMotion } from '../styles/motion.ts';
import type { Cell, Col, KeyMark, Model, Picture, ResultCell, Row } from './stack.ts';
import { parseLed, usesWhite } from '../kit/ledColor.ts';
import { cellForm, colorsOfOwn, cutName, hiddenRows, KEY_ORDER, keyRow, mostOf, SHY, dimmersSay, nextZoneStart, outputOf, pillCounts, swatchLevel, tryLine, whyLine } from './stack.ts';
import { Link } from '../app/Link.tsx';
import { pathTo } from '../app/routes.ts';
import { navigate, useLocation } from '../app/router.ts';
import { WORDS as ROOT } from '../words.ts';
import { WORDS } from './words.ts';
import styles from './Stack.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** A column's width and the room between columns and before a zone, in px (desk.css .sgrid). */
export const COL = 60;
const GAP = 3;
const ZONE_GAP = 7;
/** The end handle's note (SB39): the room it needs under the handle, and half its widest (Stack.module.css .endNote). */
const NOTE_ROOM = 48;
const NOTE_HALF = 210;
/** pressedIn: a live press claimed inside el (the chosen row's controls), which may give it no focus (the strip claims its press): the stack holds the row still while it lasts (FX2b review 1, M2). */
// A window hidden from assistive technology is out of the Tab order too (WP21): a window that scrolls and holds nothing
// focusable is a Tab stop of its own in Chrome, and there it would be a stop with no name inside hidden content. The
// pills and the names' arrows move the columns from the keyboard.
const HIDDEN_WIN = { 'aria-hidden': 'true', tabIndex: -1 } as const;

const pressedIn = (el: Element | null | undefined): boolean => !!el && pressesWithin(el);
/** A row's own controls held: the keyboard on its handles or its menu, or a press within its line, not on its button. */
const heldIn = (line: Element): boolean => {
  const a = document.activeElement;
  return (!!a && line.contains(a) && !a.hasAttribute('data-row') && a.closest('[data-handle], [data-row-menu]') !== null) || pressedIn(line.querySelector('[data-win]')) || pressedIn(line.querySelector('[data-row-menu]'));
};

/** The least room under the last row (Stack.module.css .filler). */
const FILLER_LEAST = 4;

/** What the stack needs, in px (Stack.onNeed): every row, and the chosen row alone (null with none chosen). */
export interface StackNeed {
  content: number;
  row: number | null;
  /** Its parts outside the rows' window (the title, the names, the result row): what it keeps while its rows scroll. */
  fixed: number;
}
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
export interface NameTip {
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

/** What the chosen row is worked with (Studio.tsx gives it): its bar, its place, its sends and its menu. */
export interface RowWork {
  rowKey: string;
  name: string;
  percent: number;
  /** The bar as drawn (an edit waiting, the edit's), by column, and its place set. */
  on: readonly boolean[];
  set: PlaceSet;
  look: Lookup;
  /** Why it cannot be changed now (a Put on or an end unanswered), or null. */
  disabled: string | null;
  /** A change of the row's that was not done: its line, shown by the studio. */
  onLine: (text: string | null) => void;
  placeLine: (set: PlaceSet) => string;
  /** The open menu (row.ts's), where it is anchored, or null. */
  menu: { menu: RowMenu; at: 'cell' | 'button' | 'row'; place: string | null } | null;
  onMenu: () => void;
  /** A take-off of the menu's answered: its line, and the row let go when the look is off the house (the screen's). */
  onTookOff: (look: string, place: string | null, out: Outcome) => void;
  onMenuClose: () => void;
  /** "Take off on one place…": the menu's second step, the look's places (S16). */
  onOnePlace: () => void;
}

/** A drag of a handle under way: which end and where it rests now. */
interface Drag {
  end: End;
  at: number;
}

/**
 * Handle is one end of the chosen row's bar: a stop of the keyboard (Left
 * and Right move it a column, each a change tried on at once) and a press
 * (barEnd.ts's adapter) whose release tries the change on. Its setting
 * goes to the house only on release, through the panel's sender.
 */
function Handle({ end, work, lockLine, send, cols, gridCol, colAt, draw, reveal, tip }: { end: End; work: RowWork; lockLine: string; send: (values: Values, phase: Phase) => void; cols: readonly Col[]; gridCol: (ci: number) => number; colAt: (x: number) => number | null; draw: (d: Drag | null, el: HTMLElement | null) => void; reveal: (ci: number) => void; tip: (t: NameTip | null) => void }) {
  const placeThings = useValueThings('place', true);
  const start = startOf(work.on, end);
  const list = stops(work.on, end);
  const setting = useSetting<PlaceSet>(work.set, { send: (v, phase) => send({ place: v }, phase), release: true, things: placeThings });
  const g = useGated({ changesLights: true, disabled: work.disabled });
  const complete = g.report('complete', (s: PlaceSet) => setting.complete(s));
  const ref = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<EndView | null>(null);
  // What the stack draws of the drag (the cells it adds and takes, the note) follows what the handle draws: drawing, not a
  // report of a change (the change goes through the setting).
  const shownAt = view?.dragging ? view.at : null;
  useEffect(() => draw(shownAt === null ? null : { end, at: shownAt }, ref.current), [shownAt]);
  // A handle drawn again (another hand's place) or gone mid-drag leaves no drawing of its drag.
  const drawn = useRef(draw);
  useLayoutEffect(() => {
    drawn.current = draw;
  });
  useEffect(() => () => drawn.current(null, null), []);
  if (start === null) return null;
  const at = view?.at ?? start;
  const setAt = (a: number) => endSet(work.set, cols, work.on, end, a, work.look);
  const key = (e: KeyboardEvent<HTMLSpanElement>) => {
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!dir || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const next = stepEnd(list, start, dir);
    const set = next === null ? null : setAt(next);
    if (set && !g.inert) complete(set);
  };
  const name = end === 'left' ? WORDS.leftEnd(work.name) : WORDS.rightEnd(work.name);
  return (
    <Guarded guard={g.guard}>
    <span
      ref={ref}
      role="slider"
      tabIndex={g.inert ? -1 : 0}
      aria-label={`${name}: ${WORDS.dragEnd}`}
      aria-valuemin={0}
      aria-valuemax={cols.length - 1}
      aria-valuenow={at}
      aria-valuetext={cols[at]?.name ?? ''}
      aria-disabled={g.inert || undefined}
      aria-describedby={work.disabled ? lockLine : undefined}
      className={cx(styles.handle, end === 'left' ? styles.handleLeft : styles.handleRight, view?.dragging && styles.dragging)}
      style={vars({ '--gc': String(gridCol(at)) })}
      data-handle={end}
      // What dragging it does: its title under the pointer, the stack's tip on focus, its description spoken (S28).
      title={work.disabled ? `${WORDS.dragEnd} ${work.disabled}` : WORDS.dragEnd}
      onFocus={() => {
        reveal(at);
        const r = ref.current?.getBoundingClientRect();
        if (r) tip({ name: WORDS.dragEnd, x: r.left + r.width / 2, y: r.top });
      }}
      onBlur={() => tip(null)}
      onKeyDown={key}
      onPointerDown={(e) =>
        g.claim(e, {
          adapter: endAdapter,
          ctx: { end, start, stops: list, colAt, setAt },
          settings: [setting],
          // The keyboard goes to the handle, so Left and Right go on from where the pointer left it, and Enter puts on.
          focus: () => ref.current?.focus({ preventScroll: true }),
          view: (v) => setView(v as EndView),
          ended: () => setView(null),
        })
      }
    >
      {/* A grip on the handle, and on hover or focus what dragging it does (S28). */}
      <span className={styles.grip} aria-hidden="true" />
    </span>
    </Guarded>
  );
}

/**
 * The chosen row's two handles: one instance for the row while it is chosen (decision 31), with one sender for its
 * place (both ends feed it), tried on first as the panel's changes are (useTryEdit.ts).
 *
 * The row's place is a list written whole (decision 31's addendum, item 3; kit/members.ts): a handle's setting is the
 * whole place made from the place it began on. So a write of the look's place by another hand, as the server lists it
 * (decision 34: by its source, never by comparing places), ends every interaction on the handles: a press is ended at
 * its source and nothing of it is sent, and the handles are drawn again on the new place, so a held arrow's repeats
 * are over too (kit/heldKey.ts: the focused handle is another element) and the keyboard is put back on the same end
 * (WP9 review 1, M1). The next press starts from the new place. The row stays chosen, and what else waits on this
 * screen is not touched.
 */
function Handles({ work, ...rest }: { work: RowWork; lockLine: string; cols: readonly Col[]; gridCol: (ci: number) => number; colAt: (x: number) => number | null; draw: (d: Drag | null, el: HTMLElement | null) => void; reveal: (ci: number) => void; tip: (t: NameTip | null) => void }) {
  // One sender for the instance's life: its line callback is stable, or each render would make a new sender and the
  // old one's leave() would revoke a drag's lease under it.
  const onLine = work.onLine;
  const line = useCallback((_k: string, text: string | null) => onLine(text), [onLine]);
  const send = useEditSender(line);
  const root = useRef<HTMLDivElement>(null);
  // The look's place, as the server's writes name it (its subject's look, or the house look a try-on item edits).
  const whole = useWholeList(useListThings('place', true), root);
  // The end the keyboard was on, put back on it when the handles are drawn again on another hand's place.
  const focused = useRef<End | null>(null);
  const to = useCallback(() => (focused.current ? root.current?.querySelector<HTMLElement>(`[data-handle="${focused.current}"]`) : null), []);
  useKeepFocus(root, String(whole.gen), to);
  return (
    <div
      ref={root}
      className={styles.handles}
      onFocus={(e) => (focused.current = ((e.target as HTMLElement).getAttribute('data-handle') as End | null))}
    >
      {(['left', 'right'] as const).map((end) => (
        <Handle key={`${whole.gen}:${end}`} end={end} work={work} send={send} {...rest} />
      ))}
    </div>
  );
}

/**
 * The chosen row's menu button, at the end of its last line (FX2b-room, item 2): the row has no line of tools while its
 * panel is open; its brightness and its Take off are the panel's. The menu stays, because "Take off here" is only there
 * for a person who does not right-click.
 */
function ChosenMenu({ work, buttonRef, over = false }: { work: RowWork; buttonRef: RefObject<HTMLButtonElement | null>; /** In the left column's head (menuAt), not at the row's end. */ over?: boolean }) {
  const [tip, setTip] = useState<DOMRect | null>(null);
  return (
    <span className={over ? styles.rowMenuOver : styles.rowMenu} data-row-menu={over ? 'over' : ''}>
      {/* The dots' name is a tip under the pointer and on keyboard focus (FX2b, SB26), drawn on the page's top layer at the
          button's place, fixed, never inside the rows' window: inside it, it changed what the window could scroll, the row
          moved under the pointer, the tip went, and the rows went back and forth without end (review 1, M3). */}
      <span className={styles.tipped} onPointerEnter={(e) => setTip(e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setTip(null)} onFocus={(e) => setTip(e.currentTarget.getBoundingClientRect())} onBlur={() => setTip(null)}>
        <IconButton icon="more" label={WORDS.menuFor(work.name)} className={over ? undefined : styles.menuBtn} buttonRef={buttonRef} onPress={work.onMenu} />
      </span>
      {tip &&
        createPortal(
          <span role="tooltip" className={cx(text.m, styles.menuTip)} style={vars({ '--tx': `${Math.round(tip.left)}px`, '--ty': `${Math.round(tip.top + tip.height / 2)}px` })} data-menu-tip>
            {WORDS.menuFor(work.name)}
          </span>,
          document.body,
        )}
    </span>
  );
}

/**
 * The chosen row's menu, open, under the row's subject (decision 31): its take-offs name the look of that subject, and
 * Put back here is the panel's own change of its place (useTryEdit), tried on first. Each closes the menu first.
 */
/** An item's action: its id, and its place where the menu's second step has several of one id (S16). */
// An item's id carries its place, always (FX2b, SB1; decision 34): the id a press names is the one drawn on the item
// pressed, so what it acts on is what the screen showed at the press, whatever the menu shows by the time it acts.
const actionOf = (_menu: RowMenu, i: RowMenu['items'][number]) => `${i.id}:${i.place ?? ''}`;

function RowMenuOpen({ work, menu, anchor, beside }: { work: RowWork; menu: RowMenu; anchor: RefObject<Element | null>; beside: RefObject<Element | null> | null }) {
  const { id } = useSubjectOf(['edit'], 'RowMenuOpen');
  const onLine = work.onLine;
  const line = useCallback((_k: string, text: string | null) => onLine(text), [onLine]);
  const edit = useTryEdit(line);
  const pick = (which: string) => {
    // The item pressed, by the id drawn on it: its kind and its place (decision 34). A take-off acts on the place the id
    // names; an item the menu no longer has (Put back's set is its own) does nothing.
    const kind = which.slice(0, which.indexOf(':'));
    const named = which.slice(which.indexOf(':') + 1) || null;
    const item = menu.items.find((i) => actionOf(menu, i) === which) ?? (kind === 'takeOffHere' || kind === 'takeOffOn' ? { id: kind, label: '', says: '', place: named ?? undefined } : null);
    if (!item) return;
    if (item.id === 'onePlace') {
      work.onOnePlace();
      return;
    }
    work.onMenuClose();
    if (item.id === 'why') {
      navigate(pathTo('why-look', { look: id }));
      return;
    }
    if (item.id === 'putBack') {
      if (item.set) edit.change({ place: item.set }, 'place');
      return;
    }
    const place = item.id === 'takeOff' ? null : (item.place ?? null);
    onLine(null);
    // A press that removes a member of the stack, or changes it, ends every press at its source first (decision 31).
    abandonEverywhere();
    void act('look.take_off', { look: id, ...(place ? { place } : {}) }).outcome.then((out) => work.onTookOff(id, place, out));
  };
  return <StackMenu anchor={anchor} beside={beside} label={WORDS.menuFor(work.name)} title={menu.title} items={menu.items.map((i) => ({ id: actionOf(menu, i), label: i.label, says: i.says }))} changesLights onAction={pick} onClose={work.onMenuClose} />;
}

export interface StackProps {
  model: Model;
  /** The chosen row (its look's id), or null. */
  chosen: string | null;
  onChoose: (row: Row) => void;
  /** The column under the pointer, here or on the house. */
  hot: number | null;
  onHot: (col: number | null, place: string | null) => void;
  /**
   * What is chosen: its places (a column's place, a zone's or a group's; several when Shift and a click built a set,
   * FX7), the columns it takes its band over, and choosing one (with Shift: added or taken out).
   */
  places: readonly string[];
  placeCols: readonly number[];
  onPlace: (place: string, shift: boolean) => void;
  /** A right-click on a row's bar at a column: that row and that place are chosen, and its menu opens. */
  onBarMenu: (row: Row, col: number) => void;
  /** The chosen row's working parts, or null. */
  work: RowWork | null;
  /** The Dimmers button, at the end of the stack's title (d-studio): it opens the popover. */
  /** Dimmers' button, saying words, its spoken name spoken (all its words, where words are only its first: keyRow). */
  dimmersButton: (words: string, spoken: string) => ReactNode;
  /** A dark or hatched place in the result row: its light path (S1). */
  onWhy: (place: string) => void;
  /**
   * The height the stack needs to show the chosen row whole (FX2b, SB2), with room for its first change counted (the
   * cool line, a heading): the studio gives it that, down to the house's floor. Null with no row chosen.
   */
  onNeed?: (need: StackNeed) => void;
  /** A panel or the command bar is open (FX2d, SC3): a row that is not the chosen one is its two lines, its amber sentence
      folded into its mark and its "Why?" on its last line, the sentence their tip and the row's description. */
  folded?: boolean;
  /** The left column is beside the stack (FX10; FX2d's settings column at its right end before): the title's row keeps the
      key's arrangement it had beside it, so the click that opened it moves nothing (the key's marks that no longer fit go under a fade). */
  column?: boolean;
  /**
   * The left column is laid over the stack's left (hidden, something open: FX10, point 3a): the names' column and the
   * pill beside it, under the column, are out of the Tab order and the arrows' way, and the rows' counts are drawn
   * right of it (Stack.module.css) (review 1, S1: the keyboard went to the menu button under the column, where its focus
   * could not be seen).
   */
  covered?: boolean;
  /** Where the chosen row's menu button is drawn while the column is laid over it: the column's head, where it is seen. */
  menuAt?: HTMLElement | null;
}

/** RowLine is one look's line: its name and its cells. Someone else's change pulses it once and tags it for a minute. */
function useRowMark(id: string | null) {
  const mark = useMark('look', id ?? '');
  return id ? mark : { tag: null, pulse: false };
}

function RowTag({ id, children }: { id: string | null; children: (m: { tag: string | null; pulse: boolean }) => ReactNode }) {
  return <>{children(useRowMark(id))}</>;
}

/**
 * ResultCell is one place in the result row. A place dark there (hatched, or at 0%) opens its light path (S1) by a
 * press of the cell, reported through the kit with the place as its offer, kept at the down (decision 34; review 2,
 * S1): a release opens the place pressed, never another drawn there since. The keyboard's way is the place's line.
 */
function ResultCell({ place, onWhy, className, gc, band, onHover, shows, out, resultPlace, children }: {
  place: string | null;
  onWhy: (place: string) => void;
  className: string;
  /** Its grid column. */
  gc: number;
  band: number | undefined;
  onHover: () => void;
  shows: string;
  out: number;
  resultPlace: string | undefined;
  children: ReactNode;
}) {
  const { report, guard } = useGated({});
  const open = report('why', (p: string) => p && onWhy(p), place ?? '');
  const hovered = report('hover', onHover);
  return (
    <Guarded guard={guard}>
      <div
        className={className}
        style={vars({ '--gc': String(gc) })}
        data-band={band}
        onPointerEnter={hovered}
        onClick={place ? open : undefined}
        title={place ? WORDS.whyDark : undefined}
        data-result={resultPlace}
        data-shows={shows}
        data-out={out}
      >
        {children}
      </div>
    </Guarded>
  );
}

/**
 * MineWords: a pill's "N more · this look on M", its second half in a box of its own, which the narrowest pills (the
 * settings column open under 1280 px) do not draw: the button's name and tip say it whole.
 */
function MineWords({ words }: { words: string }) {
  const at = words.indexOf(' · ');
  if (at < 0) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <span className={styles.pillMine}>{words.slice(at)}</span>
    </>
  );
}

/** textWidth is how wide a text is drawn on one line in an element's font and letter spacing (a canvas's measure). */
let pen: CanvasRenderingContext2D | null = null;
function textWidth(t: string, cs: CSSStyleDeclaration): number {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return 0;
  // From its parts: the computed shorthand is empty where a part of it cannot be said in one (and the canvas keeps 10 px).
  pen.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  pen.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  return pen.measureText(t).width;
}

export const Stack = memo(function Stack({ model, chosen, onChoose, hot, onHot, places, placeCols, onPlace, onBarMenu, work, dimmersButton, onWhy, onNeed, folded = false, column = false, covered = false, menuAt = null }: StackProps) {
  const { cols, zones, rows, result, key, trying } = model;
  // A new look tried on (not only an edit of a look that is on): the try-on's headings, its title and its line are its.
  const newTried = rows.some((r) => r.section === 'try');
  const lockLine = useId(); // the lock's reason for the chosen row's handles: said, and their tip, taking no height (FX2b-room)
  const dimmers = useTopic('dimmers');
  const houseTopic = useTopic('house');
  const houseLook = new Map((houseTopic?.looks ?? []).map((l) => [l.id, l]));
  const [edges, setEdges] = useState({ before: 0, after: 0, below: 0, belowAt: 0, part: '', up: 0, down: 0, upAt: 0, mine: 0 });
  // A cut place name's whole name, while it has the keyboard or the pointer (FitName).
  const tipId = useId();
  const [tip, setTip] = useState<NameTip | null>(null);
  // The key wraps to a line of its own under the title when it does not fit beside it; Dimmers stays on the first line.
  const titleRef = useRef<HTMLElement>(null);
  const [wrapKey, setWrapKey] = useState(false);
  // The wrap as the fit last set it (it keeps it while a column is open), read by the fit.
  const wrapNow = useRef(wrapKey);
  useLayoutEffect(() => {
    wrapNow.current = wrapKey;
  });
  // Whether the title's line fits whole saying its sentence, and saying the keys' line (the title's fit, below).
  const [lineFits, setLineFits] = useState({ plain: true, keys: true });
  // The title line's sentence as it is now (published at the commit, below) and the title's fit, run again when it changes.
  const plainRef = useRef('');
  const fitRef = useRef<() => void>(() => {});
  const colors = useColors(useMemo(() => [...rows.map((r) => r.picture), ...result.flatMap((r) => (r.picture ? [r.picture] : []))], [rows, result]));
  // A row's swatches at its look's own level (S22); the result row's at what each place puts out (S8).
  const ownOf = (r: Row): RGB[] | null => colorsOfOwn(r.color);
  const fullOfRow = new Map(rows.map((r) => [r.key, ownOf(r) ?? colorsOf(colors, r.picture)]));
  // A look whose own color uses the white LED says so on its cells, by the W (S46).
  const whiteOf = new Set(rows.filter((r) => { const c = r.color ? parseLed(r.color) : null; return c !== null && usesWhite(c); }).map((r) => r.key));
  const colorOfRow = new Map(rows.map((r) => [r.key, dimRGB(fullOfRow.get(r.key) ?? [WARM], swatchLevel(r.percent / 100))]));
  const percentOf = new Map(rows.map((r) => [r.key, r.percent / 100]));
  const outOf = (ci: number, row: string | null) => (row === null ? 1 : (percentOf.get(row) ?? 1) * (cols[ci] ? outputOf(cols[ci] as Col, dimmers) : 1));
  const anyDark = result.some((c, ci) => c.mark !== 'empty' && c.mark !== 'hatched' && outOf(ci, c.row) <= 0);
  const keyShown: KeyMark[] = anyDark ? [...key, 'dimmed'] : key;
  // While a row is chosen, the key keeps the places of the marks a first change can bring (Trying on; Below full, a
  // brightness stepped down; Dimmed, to 0%), unseen until they show, so the title wraps the same before and after the
  // first change and nothing under the hand moves (FX2b review 1, M2). It keeps too the place of every mark it has drawn
  // since the row was chosen, so one that goes (another hand's dimmer raised takes Covered and Dimmed away: T-main)
  // leaves its place, and the key wrapped on a row of its own keeps its lines.
  const [held, setHeld] = useState<readonly KeyMark[]>([]);
  const holding = chosen === null ? [] : KEY_ORDER.filter((k) => held.includes(k) || keyShown.includes(k));
  if (holding.join(',') !== held.join(',')) setHeld(holding);
  const keyReserved: KeyMark[] = chosen !== null ? KEY_ORDER.filter((k) => (k === 'tryingOn' || k === 'level' || k === 'dimmed' || holding.includes(k)) && !keyShown.includes(k)) : [];
  // The key on the title's one row while a column is open (keyOnOneLine): how many of its marks and reserved places are
  // drawn; null where every one is. And whether the whole key, behind its "N more", is open.
  const [keyFit, setKeyFit] = useState<{ marks: number; reserved: number; ownRow: boolean; words: number } | null>(null);
  // The whole key is open for one screen and one choice (M3): the address, the chosen row, and that row still drawn.
  // Any of them changed (a look taken off by another hand, a route within the studio) closes it, and the sheet gives the
  // keyboard back to "N more" where it is still there, else to the screen's heading (kit/dialog.ts followDialog).
  const keyAllHere = `${useLocation().path}|${chosen ?? ''}|${chosen !== null && rows.some((r) => r.id === chosen)}`;
  const [keyAllAt, setKeyAllAt] = useState<string | null>(null);
  if (keyAllAt !== null && keyAllAt !== keyAllHere) setKeyAllAt(null);
  const keyAll = keyAllAt === keyAllHere;
  const setKeyAll = (open: boolean) => setKeyAllAt(open ? keyAllHere : null);
  // The Dimmers button's words: all of them, its first two ("Dimmers · N%"), its level alone beside its icon; it says
  // fewer only where "N more" has no room beside more (keyRow, M1), and all of them are always its spoken name.
  const dimsFull = dimmersSay(dimmers, percent);
  const dimsParts = dimsFull.split(' · ');
  const dimsSaying = [dimsFull, dimsParts.slice(0, 2).join(' · '), dimsParts[1] ?? dimsFull];
  const dimsWords = useRef(dimsSaying);
  useLayoutEffect(() => {
    dimsWords.current = dimsSaying;
  });
  const keyDrawn = keyFit ? keyShown.slice(0, keyFit.marks) : keyShown;
  const keyRest = keyShown.length - keyDrawn.length;
  const reservedDrawn = keyFit ? keyReserved.slice(0, keyFit.reserved) : keyReserved;
  // The marks drawn and the reserved places drawn, in the key's order: a reserved place is where its mark comes, so a
  // mark's coming or going while a row is chosen moves no other entry, the key wrapped too (FX2b review 1, M2). With
  // marks behind "N more" (no reserved place is drawn then), the marks drawn are the first in that order.
  const keySlots = KEY_ORDER.filter((k) => keyDrawn.includes(k) || reservedDrawn.includes(k));
  const columnNow = useRef(column);
  useLayoutEffect(() => {
    columnNow.current = column;
  });
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const fit = () => {
      const key = el.querySelector('[data-stack-key]');
      const copy = el.querySelector('[data-stack-key-copy]');
      const gap = 12;
      // Each entry's width from its copy, every one drawn whole where nobody sees it (keyMeasure), so what is drawn now
      // never decides what fits (T-main: a refit came at its own moment and took a mark's name away).
      const widthsOf = (sel: string) => (copy ? [...copy.querySelectorAll<HTMLElement>(sel)].map((k) => k.getBoundingClientRect().width) : []);
      const marksW = widthsOf('[data-key-copy]');
      const reservedW = widthsOf('[data-key-reserved-copy]');
      const moreW = copy?.querySelector('[data-key-more-copy]')?.getBoundingClientRect().width ?? 0;
      const all = [...marksW, ...reservedW];
      const width = (ws: number[]) => ws.reduce((n, w) => n + w, 0) + 16 * Math.max(0, ws.length - 1);
      // The line beside the title is one line, drawn whole or not at all (SC24: it goes before it wraps; the sweep: never
      // cut to an ellipsis). It says one of two things: its sentence (drawn only from 1280 px with no column open) or,
      // with the keyboard on the place names, the keys' line. Its room is its sentence's; whether each of the two fits
      // whole in the room it would have is worked out here, each measured in its font, and kept, so the render that
      // changes its words draws it or not at once and nothing moves (the keyboard moves synchronously: the sweep's walk).
      const lineEl = el.querySelector<HTMLElement>('[data-stack-line]');
      const lineCs = lineEl ? getComputedStyle(lineEl) : null;
      const plainW = lineCs && innerWidth >= 1280 && !columnNow.current ? Math.ceil(textWidth(plainRef.current, lineCs)) + 2 : 0;
      const keysW = lineCs ? Math.ceil(textWidth(WORDS.namesKeys, lineCs)) + 2 : 0;
      // The title's other parts as drawn: a wrapper drawn as its contents (Dimmers' reason) counts as its children.
      const others = [...el.children]
        .flatMap((c) => (getComputedStyle(c).display === 'contents' ? [...c.children] : [c]))
        .filter((c) => c !== key && c !== copy && c !== lineEl && !c.hasAttribute('data-grow') && (c as HTMLElement).offsetParent !== null && getComputedStyle(c).display !== 'none');
      const rest = others.reduce((n, c) => n + (c as HTMLElement).offsetWidth, 0) + gap * others.length;
      const fixed = rest + (plainW > 0 ? plainW + gap : 0);
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      // Under 1280 px the stack's line is given up and the key stays beside the title, wrapping in its own column (FX2b-
      // room, the orchestrator's (ii): a row of its own under the title cost the settings 40 px at 1024).
      if (columnNow.current) {
        // The column open: the title's row as it was at rest, one line, and on it the key's marks in their own order (the
        // design's, the commonest first) for as many as fit whole, then "N more", which opens the whole key, for the rest
        // (keyOnOneLine): a mark is whole or behind "N more", never under a fade and never not named. By the widths alone,
        // so not by when the click came. The key on a row of its own (wrapped before the column opened) draws them all.
        if (wrapNow.current || !key) {
          setKeyFit(null);
          return;
        }
        // Its room: between the title (and its line, where drawn) and the Dimmers button, from the title's own right edge,
        // not where the button is drawn now (a key too long has already pushed it past the stack's edge: WP9).
        const h2 = el.querySelector('h2')?.getBoundingClientRect();
        const edge = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight);
        // The button's width saying all its words and saying only its first (keyRow), from the button as drawn less the
        // words it draws now, each measured in its font: so not by which it draws (M1).
        const dimsEl = [...el.querySelectorAll('button')].at(-1);
        const dimsCs = dimsEl ? getComputedStyle(dimsEl) : null;
        const chrome = dimsEl && dimsCs ? dimsEl.getBoundingClientRect().width - textWidth(dimsEl.textContent ?? '', dimsCs) : 0;
        const said = (w: string) => (dimsEl && dimsCs ? chrome + textWidth(w, dimsCs) : 0);
        // The line (here only the keys' line: its sentence is the column's) is not drawn beside the marks (render: column).
        const next = keyRow(marksW, reservedW, moreW, edge - (h2?.right ?? 0) - 2 * gap, dimsWords.current.map(said), 16);
        setKeyFit((f) => (f && f.marks === next.marks && f.reserved === next.reserved && f.ownRow === next.ownRow && f.words === next.words ? f : next));
        return;
      }
      setKeyFit(null);
      // From 1280 px the key takes a row of its own when it does not fit beside the whole line (FX2b-room). The line goes
      // where it does not fit whole on the title's row even so: beside the title and Dimmers, and under 1280 px beside the
      // key's widest mark too (the key wraps in its own column there).
      const wrap = innerWidth >= 1280 && width(all) + fixed > room;
      const widest = Math.max(0, ...all);
      // The room the line has beside the title, Dimmers and, on the same row, the key (its widest mark under 1280 px).
      const keyBeside = wrap ? 0 : innerWidth >= 1280 ? width(all) + gap : all.length ? widest + gap : 0;
      const lineRoom = room - rest - keyBeside - gap;
      const next = { plain: plainW <= lineRoom, keys: keysW <= lineRoom };
      setLineFits((f) => (f.plain === next.plain && f.keys === next.keys ? f : next));
      setWrapKey(wrap);
    };
    fit();
    fitRef.current = fit;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // The title's words, the text's size and the fonts change what the line and the title need and not the title's
    // width: fitted again then too (its sentence's words: the effect below).
    const h2 = el.querySelector('h2');
    if (h2) ro.observe(h2);
    // The entries' copy: its size follows the text's size and the fonts.
    const copyEl = el.querySelector('[data-stack-key-copy]');
    if (copyEl) ro.observe(copyEl);
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      fitRef.current = () => {};
      ro.disconnect();
    };
    // Run again whenever the key's marks, its reserved places or the column change (T-main): what is drawn goes by them and
  // the widths, never by when a refit came.
  }, [keyShown.join(','), keyReserved.join(','), column, dimsFull]);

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
    // The fade at the rows' foot (FX2b, SB25): over the lowest row in view only where that row is cut, as tall as the
    // cut part shows up to its own height, and never over the chosen row (which is brought in whole) or a row that ends
    // at the edge. Its height in px; 0 for none.
    let below = 0;
    let belowAt = 0;
    if (b && b.scrollTop + b.clientHeight < b.scrollHeight - 1) {
      const edge = b.getBoundingClientRect().bottom;
      const cut = [...b.querySelectorAll<HTMLElement>('[data-row-line]')].find((l) => {
        const r = l.getBoundingClientRect();
        return r.top < edge - 1 && r.bottom > edge + 1;
      });
      if (cut && !cut.querySelector('[data-row][aria-current="true"]')) below = Math.round(Math.min(32, edge - cut.getBoundingClientRect().top));
      belowAt = Math.round(f.getBoundingClientRect().bottom - edge); // the result row's height, at the text's size
    }
    // The columns wholly in the window: a name only partly in it is not shown (S12).
    const from = at.current;
    const to = at.current + win.clientWidth;
    const part = lefts.flatMap((l, i) => (l + COL > from + 0.5 && l < to - 0.5 && (l < from - 0.5 || l + COL > to + 0.5) ? [i] : [])).join(',');
    // The looks out of sight, counted at the edge they left (FX2d, SC3): every row whole in the window or counted.
    let up = 0;
    let down = 0;
    let upAt = 0;
    if (b) {
      const w = b.getBoundingClientRect();
      const n = hiddenRows([...b.querySelectorAll<HTMLElement>('[data-row-line]')].map((l) => l.getBoundingClientRect()), w);
      up = n.above;
      down = n.below;
      upAt = Math.round(w.top - f.getBoundingClientRect().top);
      if (down > 0) belowAt = Math.round(f.getBoundingClientRect().bottom - w.bottom);
    }
    // The chosen look's places past the window's right end (FX2d's column, point 3): the pill says how many.
    const chosenRow = chosen !== null ? rows.find((r) => r.id === chosen) : undefined;
    const mine = chosenRow ? chosenRow.cells.filter((c, ci) => c.mark !== 'empty' && c.mark !== 'gap' && (lefts[ci] ?? -1) >= to - 0.5).length : 0;
    setEdges((e) => (e.before === p.before && e.after === p.after && e.below === below && e.belowAt === belowAt && e.part === part && e.up === up && e.down === down && e.upAt === upAt && e.mine === mine ? e : { ...p, below, belowAt, part, up, down, upAt, mine }));
  }, [lefts, rows, chosen]);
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
  // A press on a count: the next look out of sight at that edge comes in whole, the rows moving only as far as that.
  const step = (dir: 'up' | 'down') => {
    const b = body.current;
    if (!b) return;
    const w = b.getBoundingClientRect();
    const lines = [...b.querySelectorAll<HTMLElement>('[data-row-line]')].map((l) => l.getBoundingClientRect());
    if (dir === 'up') {
      const next = lines.filter((r) => r.top < w.top - 0.5).at(-1);
      if (next) b.scrollTop -= w.top - next.top;
    } else {
      const next = lines.find((r) => r.bottom > w.bottom + 0.5);
      if (next) b.scrollTop += Math.min(next.bottom - w.bottom, next.top - w.top);
    }
  };
  // Each render may bring new rows: they take the scroll position too.
  useLayoutEffect(() => {
    scrollTo(at.current);
  });
  useLayoutEffect(() => {
    const f = frame.current;
    if (!f) return;
    const ro = new ResizeObserver(() => {
      keepRows.current();
      scrollTo(at.current);
      needRef.current();
      const k = brought.current;
      if (k && body.current) bringRef.current(k.key);
    });
    ro.observe(f);
    if (body.current?.firstElementChild) ro.observe(body.current.firstElementChild);
    if (body.current) ro.observe(body.current); // the rows' window grows as the studio settles: the brought row stays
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

  // The column under a point across the stack (a handle's drag): the nearest by its middle, in the windows' scroll.
  const colAt = useCallback(
    (x: number) => {
      const win = frame.current?.querySelector<HTMLElement>('[data-win]');
      if (!win || lefts.length === 0) return null;
      const rel = x - win.getBoundingClientRect().left + at.current;
      let best = 0;
      lefts.forEach((l, i) => {
        if (Math.abs(l + COL / 2 - rel) < Math.abs((lefts[best] ?? 0) + COL / 2 - rel)) best = i;
      });
      return best;
    },
    [lefts],
  );
  // A column the keyboard reaches (a name, a handle) or the chosen place comes into the columns' window.
  const reveal = useCallback(
    (ci: number) => {
      const win = frame.current?.querySelector<HTMLElement>('[data-win]');
      const l = lefts[ci];
      if (!win || l === undefined) return;
      if (l < at.current) scrollTo(l - 8);
      else if (l + COL > at.current + win.clientWidth) {
        // Scrolled on from the start, the window gives the pill at its left its room: count it now, or the column
        // comes in and goes out again under the narrower window.
        const f = frame.current;
        const room = edges.before === 0 && f ? parseFloat(getComputedStyle(f).getPropertyValue('--pill-room')) || 0 : 0;
        scrollTo(l + COL - (win.clientWidth - room) + 8);
      }
    },
    [lefts, scrollTo, edges.before],
  );
  // When the chosen place becomes another, or the columns move; not when the window leaves its start (the
  // left pill's room remakes reveal), which would pull a pill's press back to the place (FX2d's column).
  const firstPlaceCol = placeCols[0];
  const revealRef = useRef(reveal);
  useLayoutEffect(() => {
    revealRef.current = reveal; // published at the commit (decision 34)
  });
  useEffect(() => {
    if (firstPlaceCol !== undefined) revealRef.current(firstPlaceCol);
  }, [firstPlaceCol, lefts.join(',')]); // by its values: a model's update makes the same columns a new array
  // A handle's drag under way, and its note: the place line as it will read, under the handle.
  const [drag, setDrag] = useState<Drag | null>(null);
  const [note, setNote] = useState<(NameTip & { above?: boolean }) | null>(null);
  const drawDrag = useCallback(
    (d: Drag | null, el: HTMLElement | null) => {
      setDrag(d);
      if (!d || !el || !work) return setNote(null);
      const start = startOf(work.on, d.end);
      const set = d.at === start ? work.set : endSet(work.set, cols, work.on, d.end, d.at, work.look);
      const r = el.getBoundingClientRect();
      // One line, inside the window, under the handle (never over the place names or the Dimmers button above it),
      // or over it where the window has no room below (FX2b, SB39); kept from the window's sides by half its widest.
      const below = r.bottom + NOTE_ROOM <= innerHeight;
      const x = Math.min(Math.max(r.left + r.width / 2, NOTE_HALF + 16), innerWidth - NOTE_HALF - 16);
      setNote(set ? { name: work.placeLine(set), x, y: below ? r.bottom : r.top, above: !below } : null);
    },
    [work, cols],
  );
  // The roving stop of the names: the chosen place's, else the first (a zone's name, or the first column's).
  // One place chosen is the place the menu is about; a set's first chosen name is the stop.
  const place = places.length === 1 ? (places[0] as string) : null;
  const chosenZone = zones.find((z) => places.includes(z.place));
  const chosenCol = cols.find((c) => places.includes(c.place));
  const stop = chosenZone ? `z:${chosenZone.id}` : chosenCol ? chosenCol.key : zones[0] ? `z:${zones[0].id}` : (cols[0]?.key ?? null);
  // The open menu's anchor: the cell right-clicked, the menu button, or the chosen row (the menu key). Found after
  // the chosen row is drawn: a menu opened with the choice of its row waits a render for it.
  const menuButton = useRef<HTMLButtonElement>(null);
  const cellAnchor = useRef<Element | null>(null);
  const rowEl = work ? frame.current?.querySelector(`[data-row="${CSS.escape(work.rowKey)}"]`) ?? null : null;
  const anchorNow = !work?.menu ? null : work.menu.at === 'cell' && cellAnchor.current?.isConnected ? cellAnchor.current : work.menu.at === 'button' ? (menuButton.current ?? rowEl) : rowEl;
  // This render's anchor, given to the menu as a ref of its own (decision 34: a render writes no ref; a new anchor
  // is a new object, so the menu reads the one this render drew).
  const menuAnchor = useMemo<RefObject<Element | null>>(() => ({ current: anchorNow }), [anchorNow]);
  // The chosen place's cell in the chosen row, when the place is one column there: the menu opens beside it, never over
  // the chosen column's name (FX2b, SB1; the design's d-stack-menu).
  const besideNow = work?.menu && place && chosenCol ? (frame.current?.querySelector(`[data-cell="${CSS.escape(`${work.rowKey}:${place}`)}"]`) ?? null) : null;
  const menuBeside = useMemo<RefObject<Element | null> | null>(() => (besideNow ? { current: besideNow } : null), [besideNow]);
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    if (work?.menu && !anchorNow) redraw((n) => n + 1);
  });

  const move = (side: 'before' | 'after') => {
    const f = frame.current;
    const win = f?.querySelector<HTMLElement>('[data-win]');
    if (!win) return;
    // With a row chosen and a place of it past the right end (FX2d's column, point 3): the nearest such place comes in
    // whole against the window's right edge; then, as ever, a zone at a time.
    const chosenRow = chosen !== null ? rows.find((r) => r.id === chosen) : undefined;
    const end = at.current + win.clientWidth;
    const mineAt = side === 'after' && chosenRow ? chosenRow.cells.findIndex((c, ci) => c.mark !== 'empty' && c.mark !== 'gap' && (lefts[ci] ?? -1) + COL > end + 0.5) : -1;
    // Leaving the start brings the left pill, whose room (the same as the right pill's) narrows the window from the
    // left: the place is put whole against the edge of the window as it will be.
    const room = at.current < 1 && mineAt >= 0 ? ((win.nextElementSibling as HTMLElement | null)?.offsetWidth ?? 0) : 0;
    const target = mineAt >= 0 ? (lefts[mineAt] ?? 0) + COL - (win.clientWidth - room) : (nextZoneStart(zoneLefts, at.current, side) ?? width);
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
  // A row that starts waiting is the newest one (S5: everything Put on sends is in view, in the list beside it and here),
  // so a second look tried on with the first, or the command bar's look beside an edit, comes into view too; and its
  // bar comes into the columns' window when none of it shows there.
  // A waiting row is new while its place is: the command bar's one slot keeps its key as the reading moves on.
  const waitingKeys = rows.filter((r) => r.section === 'try' || r.edit).map((r) => `${r.key}\u0000${r.place}`);
  const seenWaiting = useRef<readonly string[]>([]);
  const newest = waitingKeys.filter((k) => !seenWaiting.current.includes(k)).at(-1)?.split('\u0000')[0] ?? null;
  const [lastNew, setLastNew] = useState<{ key: string; n: number } | null>(null);
  useLayoutEffect(() => {
    seenWaiting.current = waitingKeys;
    if (newest !== null) setLastNew((was) => ({ key: newest, n: (was?.n ?? 0) + 1 }));
  });
  // The row last brought in, kept at the top while the rows change size under it (a row's why arrives with the house,
  // the studio settles); let go with its choice, and at a scroll of the person's own (T-menu): a wheel, a key, a
  // count pressed. Kept past that, the next resize brought it back and moved the rows the person had just put in view
  // out from under the pointer.
  const brought = useRef<{ key: string; at: number } | null>(null);
  // Where the stack's own keeping last left the rows' scroll (bring, keepTop, the held row, a row gone): a scroll that
  // ends anywhere else is not the stack's.
  const ownTop = useRef<number | null>(null);
  const own = (b: HTMLElement, top: number) => {
    b.scrollTop = top;
    ownTop.current = b.scrollTop;
  };
  const [tail, setTail] = useState(0);
  const tailRef = useRef(0);
  const bringRef = useRef<(target: string | null) => void>(() => {});
  const bring = (target: string | null) => {
    const b = body.current;
    const row = target ? b?.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(target)}"]`) : null;
    if (!b || !row) return;
    // Never while its own controls are held (its handles, its menu): the stack holds the row still under the hand
    // instead (review 1, M2).
    if (heldIn(row)) return;
    // Brought in whole, so no row is left cut under the place names (S33); with the heading drawn just above it, the
    // heading too (SB31: a row being tried on has "Trying on · this screen only" in view above it).
    const head = row.previousElementSibling?.hasAttribute('data-section') ? (row.previousElementSibling as HTMLElement) : null;
    const top = (head ?? row).offsetTop - b.offsetTop;
    const tall = row.offsetTop - b.offsetTop + row.offsetHeight - top;
    // Only when it is not wholly in view: a row already in view stays where it is, and so do the rows around it (S19:
    // staging an edit scrolled the other looks out of sight). Brought in, it comes only as far as it must.
    const seen = top >= b.scrollTop - 1 && top + tall <= b.scrollTop + b.clientHeight + 1;
    if (!seen) {
      // Only as far as needed (FX2 review 1, S-F3): above the view, its top to the top; below it, its bottom to the
      // bottom, then on to the next row's top, so no row is left cut under the names (S33) and the rows that were in
      // view stay as many as can.
      let to = top;
      if (tall > b.clientHeight) {
        // Taller than the window (at the house's floor): its bottom at the window's bottom, so its last line, with its
        // menu button, and its bar stay whole and its first lines go under the names (the orchestrator's (a), the last
        // step of what gives way: FX2b-room).
        to = row.offsetTop - b.offsetTop + row.offsetHeight - b.clientHeight;
      } else if (top > b.scrollTop) {
        // Its bottom to the window's bottom, and no further (FX2d, SC3): the rows move the least that shows it whole; a
        // row left cut at the top is counted there ("2 newer above"), and no room stands empty under the last row.
        to = top + tall - b.clientHeight;
      }
      // Near the end the rows cannot scroll that far: they take the room they need under the last row (the chosen
      // place's band goes on through it), so no row above is left cut under the names.
      // In whole pixels (FX2b review 1, M3): a fractional position, rounded by the browser's scroll, gave a tail half a
      // pixel off each time, which resized the rows, which brought the row again: the rows alternated a pixel (and
      // with the tip inside them, its height) for as long as the page was open.
      to = Math.round(to);
      const max = b.scrollHeight - tailRef.current - b.clientHeight;
      const need = Math.max(0, Math.ceil(to - max));
      tailRef.current = need;
      setTail(need);
      (b.firstElementChild as HTMLElement | null)?.style.setProperty('--tail', `${need}px`); // this frame; the state keeps it
      own(b, to);
    }
    // Where it is now is the keeping's own, scrolled or not: a scroll already on its way to here is not the person's.
    ownTop.current = b.scrollTop;
    brought.current = target ? { key: target, at: b.scrollTop } : null;
    // Never sideways (FX2d's column, point 2): the stack does not scroll to follow the click that chose the row; a place
    // of it past the window's end is behind the pill, which says so, and one press brings it.
  };
  // Published at the commit, never written in a render (decision 34): the resize observer brings with this commit's rows.
  useLayoutEffect(() => {
    bringRef.current = bring;
  });
  // The rows' scroll as last seen before a commit (a commit that makes the rows shorter near their end has the browser
  // clamp it).
  const rowsTop = useRef(0);
  useLayoutEffect(() => {
    const b = body.current;
    if (!b) return undefined;
    const on = () => {
      rowsTop.current = b.scrollTop;
      // A scroll the stack did not make (T-menu): the person's own stands, so the brought row is let go.
      if (ownTop.current === null || Math.abs(b.scrollTop - ownTop.current) > 1) brought.current = null;
    };
    b.addEventListener('scroll', on, { passive: true });
    return () => b.removeEventListener('scroll', on);
  }, []);
  // A choice that makes the rows shorter (the chosen row gives its second line) with the rows scrolled to their end
  // would have the browser clamp the scroll and move every row above it, the clicked row too, under the pointer (FX2d's
  // column, reads 2 and 4): the room it gave is made up under the last row, in the same tail a brought row uses, and the
  // scroll stays where it was. Before the frame is drawn.
  // At every commit and every resize of the rows (the resize observer below; the window grows when the stack's need
  // does), and the tail is only what that takes: when the rows grow back (the row let go) it gives the room up.
  const keepRows = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    keepRows.current = keepTop;
    keepTop();
  });
  const keepTop = () => {
    const b = body.current;
    if (!b) return;
    const was = rowsTop.current;
    const max = b.scrollHeight - tailRef.current - b.clientHeight;
    const need = Math.max(0, Math.ceil(was - max));
    if (need !== tailRef.current && (b.scrollTop < was - 0.5 || need < tailRef.current)) {
      const give = (n: number) => {
        tailRef.current = n;
        (b.firstElementChild as HTMLElement | null)?.style.setProperty('--tail', `${n}px`); // this frame; the state keeps it
        own(b, was);
      };
      give(need);
      // The filler's own room under its least height is taken first: what is still short is added once.
      if (b.scrollTop < was - 0.5) give(need + Math.ceil(was - b.scrollTop));
      setTail(tailRef.current);
      if (brought.current) brought.current = { ...brought.current, at: b.scrollTop };
    }
    rowsTop.current = b.scrollTop;
  };
  // What the stack needs (FX2b, SB5 and SB2; FX2b-room, item 4), published at the commit and when anything resizes:
  // `content`, its parts outside the rows' window and every row as drawn, so the stack is as tall as what it draws; and
  // `row`, the same for the chosen row alone, which the studio gives it however many rows there are (SB2), down to the
  // house's floor. Nothing a first change brings takes height (the chosen row holds its values' line from the choice
  // on), and while something is tried on with the same rows both are what they were.
  const needAt = useRef<string>('');
  const needFor = useRef<string | null>(null);
  const needRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    needRef.current = () => {
      const b = body.current;
      const stack = frame.current?.closest<HTMLElement>('section[data-stack]');
      const key = chosen !== null ? rows.find((r) => r.id === chosen)?.key : undefined;
      // The picture keeps its size while the same looks are on (the orchestrator's rule, from T-house's hunt): the stack's
      // need is said again only when a row comes or goes (by its key), the chosen row changes, or the window's size, the
      // text's size or the fonts change. A row whose words change their line count later (the server's next sample says
      // why a look underneath is not showing; a controller starts or stops answering) grows inside the stack, which
      // scrolls and counts at its edges, and the band's edge stays.
      const latch = [key ?? '', rows.map((r) => r.key).join(','), `${innerWidth}x${innerHeight}`, getComputedStyle(document.documentElement).fontSize, document.fonts?.status ?? ''].join('|');
      if (latch === needFor.current || !b || !stack) return;
      needFor.current = latch;
      // Its parts outside the rows' window, as tall as they are whatever room the stack has now (its scroll height).
      const fixed = stack.scrollHeight - b.clientHeight;
      const line = key ? b.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(key)}"]`) : null;
      // What is drawn, and nothing unseen (FX2b-room, item 4): the rows and their headings, a few pixels under the last
      // row; the chosen row with the heading drawn over it, if one is.
      let all = 0;
      for (const c of b.firstElementChild?.children ?? []) if (!(c as HTMLElement).classList.contains(styles.filler ?? '')) all += (c as HTMLElement).offsetHeight;
      const head = line?.previousElementSibling?.hasAttribute('data-section') ? (line.previousElementSibling as HTMLElement).offsetHeight : 0;
      // As tall as it draws, exactly, as main's flex-basis auto took it (its border and its parts' rounding too), read
      // without changing anything (a change of its size here would clamp the rows' scroll): its parts outside the rows'
      // window, and all that is inside it, the filler at its least (no tail, nor the room it fills when the rows are few).
      // The filler's least: its own least height, or its empty parts' padding (the pill's), whichever is more.
      const filler = b.querySelector<HTMLElement>(`.${styles.filler}`);
      const pads = (e: Element) => { const c = getComputedStyle(e); return (parseFloat(c.paddingTop) || 0) + (parseFloat(c.paddingBottom) || 0) + (parseFloat(c.borderTopWidth) || 0) + (parseFloat(c.borderBottomWidth) || 0); };
      const fillerLeast = filler ? Math.max(FILLER_LEAST, ...[...filler.children].map(pads)) : 0;
      const drawn = stack.offsetHeight - b.clientHeight + b.scrollHeight - (filler ? filler.offsetHeight - fillerLeast : 0);
      const need = { content: Math.ceil(drawn), row: line ? Math.ceil(fixed + head + line.offsetHeight + FILLER_LEAST) : null, fixed: Math.ceil(fixed) };
      const said = JSON.stringify(need);
      if (said === needAt.current) return;
      needAt.current = said;
      onNeed?.(need);
    };
    needRef.current();
  });
  // A row gone (taken off, FX2b SB33): the rows' window shows the nearest remaining row whole, at its start, so none is
  // left partly under the place names. Only when the rows that are there change, never on a scroll of the person's.
  const rowKeys = rows.map((r) => r.key).join('\u0000');
  const keysWere = useRef(rowKeys);
  useLayoutEffect(() => {
    const gone = keysWere.current.split('\u0000').some((k) => k !== '' && !rowKeys.split('\u0000').includes(k));
    keysWere.current = rowKeys;
    const b = body.current;
    if (!gone || !b || b.scrollTop <= 0) return;
    const top = b.getBoundingClientRect().top;
    const cut = [...b.querySelectorAll<HTMLElement>('[data-row-line], [data-section]')].find((l) => {
      const r = l.getBoundingClientRect();
      return r.top < top - 1 && r.bottom > top + 1;
    });
    if (cut) own(b, b.scrollTop + cut.getBoundingClientRect().top - top);
  }, [rowKeys]);
  // The chosen row held where it is on the screen when a try-on begins or ends and while its handles or menu are held
  // (FX2b review 1, M2): a heading that comes or goes above it would move it under the hand.
  const heldAt = useRef<{ key: string; top: number; trying: boolean } | null>(null);
  useLayoutEffect(() => {
    const b = body.current;
    const key = chosen !== null ? rows.find((r) => r.id === chosen)?.key : undefined;
    const line = key && b ? b.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(key)}"]`) : null;
    const was = heldAt.current;
    // Held: the keyboard or a press on the row's own controls (its handles, its menu).
    const holding = !!line && heldIn(line);
    if (b && line && key && was && was.key === key && (was.trying !== trying || holding)) {
      const moved = line.getBoundingClientRect().top - was.top;
      if (Math.abs(moved) > 0.5) own(b, b.scrollTop + moved);
    }
    heldAt.current = b && line && key ? { key, top: line.getBoundingClientRect().top, trying } : null;
  });
  // And after every scroll of the rows' window (bring's included, which comes after the render): where the row is now.
  useEffect(() => {
    const b = body.current;
    if (!b) return undefined;
    const keep = () => {
      const was = heldAt.current;
      const line = was ? b.querySelector<HTMLElement>(`[data-row-line="${CSS.escape(was.key)}"]`) : null;
      if (was && line) heldAt.current = { ...was, top: line.getBoundingClientRect().top };
    };
    b.addEventListener('scroll', keep);
    return () => b.removeEventListener('scroll', keep);
  }, []);
  // Once each, when it becomes the one: the chosen row, and the newest row to start waiting.
  useEffect(() => bring(chosen), [chosen, rows.length > 0]);
  useEffect(() => bring(lastNew?.key ?? null), [lastNew]);

  // The columns' own grid, the same in every window: each column, with a little more room before each zone.
  const template = cols.map((c) => (c.first ? `${ZONE_GAP}px ${COL}px` : `${COL}px`)).join(' ');
  const gridCol = (ci: number) => {
    let n = 1;
    for (let i = 0; i <= ci; i++) n += cols[i]?.first ? 2 : 1;
    return n - 1;
  };
  const chosenName = chosen !== null ? (rows.find((r) => r.id === chosen)?.name ?? null) : null;
  const tops = rows.filter((r) => r.section === 'try');
  const onHouse = rows.filter((r) => r.section === 'house').length;
  // The title and its line say what waits whenever anything does, a new look or an edit of one that is on (FX2d, SC26;
  // choice 12): never "On the house" over a value that is not on the house. Its row's height and everything under it
  // stay where they were, its line being one line (SC24).
  const waitingHere = newTried || rows.some((r) => r.edit !== null);
  const title = waitingHere ? WORDS.theStack : WORDS.onTheHouse;
  // With the keyboard on the place names, the heading's line says how to reach the rows (S54: the stack is one Tab stop).
  const [onNames, setOnNames] = useState(false);
  const plainLine = waitingHere ? tryLine(rows, WORDS.tryLine) : WORDS.onHouseLine(onHouse, mostOf(rows.filter((r) => r.section === 'house').map((r) => ({ key: r.key, name: r.name, showing: r.id ? (houseLook.get(r.id)?.showing ?? null) : null })), result.map((c, ci) => ({ row: c.row, mark: c.mark, dark: c.row !== null && outOf(ci, c.row) <= 0 }))));
  const line = onNames ? WORDS.namesKeys : plainLine;
  useLayoutEffect(() => {
    if (plainRef.current === plainLine) return;
    plainRef.current = plainLine;
    fitRef.current();
  });
  const hover = (ci: number | null) => onHot(ci, ci === null ? null : (cols[ci]?.place ?? null));
  const hoverRow = (r: Row | null) => {
    const on = r ? rows.find((x) => x.key === r.key) : null;
    // A row lights its place on the house when it is one place.
    const one = on?.cells.filter((c) => c.mark !== 'empty' && c.mark !== 'gap').length === 1 ? cols[on.cells.findIndex((c) => c.mark !== 'empty' && c.mark !== 'gap')] : null;
    onHot(null, one?.place ?? null);
  };
  // The rows' headings while a new look is tried on (SB31): an edited row under "On the house now" carries its own mark
  // and both its values (SB4), so the heading never says a value not sent is the house's.
  let section: Row['section'] | null = null;

  return (
    <section className={styles.stack} aria-labelledby="stack-title" data-stack data-trying={trying || undefined}>
      <header ref={titleRef} className={styles.title} data-wrap-key={wrapKey || keyFit?.ownRow || undefined} data-column={column || undefined}>
        {/* At the size of the Looks panel's heading (SB23): what is on the house is not the quietest text on the screen. */}
        <h2 id="stack-title" className={cx(text.d2, styles.heading)}>
          {title}
        </h2>
        <p className={cx(text.m, styles.explain, onNames && styles.explainKeys)} data-stack-line data-shrinks data-out={column || !(onNames ? lineFits.keys : lineFits.plain) ? '' : undefined} data-names-keys={onNames || undefined} aria-live={onNames ? 'polite' : undefined} title={line}>
          {/* Its words in a box of their own, so the line, where it goes (data-out), clips them as a hidden label does. */}
          <span>{line}</span>
        </p>
        <span className={styles.grow} data-grow />
        {keyShown.length > 0 && (
          <ul className={styles.key} aria-label={WORDS.stackKey} data-stack-key data-key-rest={keyRest || undefined}>
            {keySlots.map((k) =>
              keyDrawn.includes(k) ? (
                <li key={k} className={cx(text.m, styles.keyEntry)} data-key={k}>
                  <KeySwatch mark={k} />
                  {KEY_WORDS[k]}
                </li>
              ) : (
                <li key={`reserved-${k}`} className={cx(text.m, styles.keyEntry, styles.keyReserved)} aria-hidden="true" data-key-reserved={k}>
                  <KeySwatch mark={k} />
                  {KEY_WORDS[k]}
                </li>
              ),
            )}
            {/* The marks that do not fit whole on the title's one row (keyOnOneLine): named behind "N more", which opens the whole key. */}
            {keyRest > 0 && (
              <li className={styles.keyMoreSlot}>
                <AriaButton className={cx(text.m, styles.keyMore)} onPress={() => setKeyAll(true)} aria-label={WORDS.stackKeyAll(keyRest)} aria-haspopup="dialog" data-key-more>
                  {ROOT.keyMore(keyRest)}
                </AriaButton>
              </li>
            )}
          </ul>
        )}
        {/* Every entry and the widest "N more", measured where nobody sees it: what the key draws comes from these. */}
        {keyShown.length > 0 && (
          <ul className={cx(styles.key, styles.keyMeasure)} aria-hidden="true" data-stack-key-copy>
            {keyShown.map((k) => (
              <li key={k} className={cx(text.m, styles.keyEntry)} data-key-copy={k}>
                <KeySwatch mark={k} />
                {KEY_WORDS[k]}
              </li>
            ))}
            {keyReserved.map((k) => (
              <li key={`reserved-${k}`} className={cx(text.m, styles.keyEntry)} data-key-reserved-copy={k}>
                <KeySwatch mark={k} />
                {KEY_WORDS[k]}
              </li>
            ))}
            <li className={cx(text.m, styles.keyMore)} data-key-more-copy>
              {ROOT.keyMore(keyShown.length)}
            </li>
          </ul>
        )}
        {dimmersButton(dimsSaying[keyFit?.words ?? 0] ?? dimsFull, dimsFull)}
      </header>
      {/* The whole key, from its "N more": every mark the stack draws, named (Escape or its Close gives the keyboard back to "N more"). */}
      {keyAll && (
        <Sheet title={WORDS.stackKey} onClose={() => setKeyAll(false)}>
          <ul className={styles.keyAll} aria-label={WORDS.stackKey} data-stack-key-all>
            {keyShown.map((k) => (
              <li key={k} className={cx(text.m, styles.keyEntry)} data-key-all={k}>
                <KeySwatch mark={k} />
                {KEY_WORDS[k]}
              </li>
            ))}
          </ul>
        </Sheet>
      )}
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
          <div className={styles.pill} inert={covered || undefined}>
            {edges.before > 0 && (
              <Button tone="pill" size="sm" icon="left" label={WORDS.morePlaces(edges.before, 'before')} onPress={() => move('before')}>
                {WORDS.moreN(edges.before)}
              </Button>
            )}
          </div>
          <div className={styles.win} data-win data-stack-scroller>
            {/* The stack's one Tab stop: the zones' and places' names, in their order, the arrows along them (D3a). */}
            <div
              className={cx(styles.cols, styles.head)}
              data-stack-names
              role="group"
              aria-label={WORDS.columnsOf}
              // The keys' line only for the keyboard (FX2b-room): a click on a name gave it focus, the line took the title a
              // line taller under 1280 px, and the name moved down under the pointer before the click ended.
              onFocus={(e) => setOnNames((e.target as Element).matches(':focus-visible'))}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOnNames(false);
              }}
            >
              {zones.map((z) => (
                <div key={z.id} className={cx(text.cap, styles.zone)} style={vars({ '--gc': `${gridCol(z.from)} / span ${z.span}` })}>
                  <button type="button" className={cx(text.cap, styles.zoneName, places.includes(z.place) && styles.chosenName)} tabIndex={stop === `z:${z.id}` ? 0 : -1} data-stop={z.from * 2} data-place={z.place} aria-current={places.includes(z.place) || undefined} onFocus={() => reveal(z.from)} onClick={(e) => onPlace(z.place, e.shiftKey)}>
                    {z.name}
                  </button>
                </div>
              ))}
              {cols.map((c, ci) => (
                <div key={c.key} className={cx(styles.colName, hot === ci && styles.hot, placeCols.includes(ci) && styles.band)} style={vars({ '--gc': String(gridCol(ci)) })} data-col={c.place} data-band={placeCols.includes(ci) ? ci : undefined} data-part={edges.part.split(',').includes(String(ci)) || undefined} onPointerEnter={() => hover(ci)}>
                  <button
                    type="button"
                    className={styles.nameButton}
                    tabIndex={stop === c.key ? 0 : -1}
                    data-stop={ci * 2 + 1}
                    data-place={c.place}
                    aria-label={c.name}
                    aria-current={places.includes(c.place) || undefined}
                    {...(tip ? { 'aria-describedby': tipId } : {})}
                    onClick={(e) => onPlace(c.place, e.shiftKey)}
                    onFocus={(e) => {
                      reveal(ci);
                      showTip(e.currentTarget, setTip);
                    }}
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
              <Button tone="pill" size="sm" trail="right" label={edges.mine > 0 && chosenName ? WORDS.morePlacesMine(edges.after, chosenName, edges.mine) : WORDS.morePlaces(edges.after, 'after')} onPress={() => move('after')}>
                {edges.mine > 0 && chosenName ? <MineWords words={WORDS.moreMine(edges.after, edges.mine)} /> : WORDS.moreN(edges.after)}
              </Button>
            )}
          </div>
        </div>
        {/* The lock's reason for the chosen row's handles, said and never drawn: the panel shows it where the person works
            (its lock line), and the handles carry it as their tip (FX2b-room; K2b, item 8). */}
        <span id={lockLine} className={styles.hideText}>
          {work?.disabled ?? ''}
        </span>
        <div ref={body} className={styles.body} onScroll={measure} data-stack-rows data-holding={chosen !== null || undefined}>
          <div className={styles.rows} style={vars({ '--tail': `${tail}px` })}>
            {rows.length === 0 && <p className={cx(text.b, styles.nothing)}>{WORDS.nothingOnStack}</p>}
            {rows.map((r) => {
              const sec: Row['section'] = r.section === 'try' ? 'try' : 'house';
              const isChosen = chosen !== null && chosen === r.id;
              // The headings are drawn while a new look is tried on (SB31): "Trying on" over the new looks, "On the house now"
              // over the rest. An edit of a look that is on is marked in its own row, with no heading over it (FX2b-room,
              // item 3), so a first change brings no heading.
              const head =
                newTried && sec !== section ? (
                  <div key={`sec-${sec}-${r.key}`} className={cx(text.cap, styles.section, sec === 'try' && styles.cool)} data-section={sec}>
                    {sec === 'try' ? WORDS.tryingOnHere : WORDS.onTheHouseNowCap}
                  </div>
                ) : null;
              section = sec;
              const tried = r.section === 'try' || r.edit !== null;
              const w = isChosen && work && work.rowKey === r.key ? work : null;
              // While a handle is dragged: the bar with that end moved, against the bar as it was.
              const preview = w && drag ? moved(w.on, drag.end, drag.at) : null;
              const bar = r.cells.map((c) => c.mark !== 'empty' && c.mark !== 'gap');
              const first = bar.indexOf(true);
              const last = bar.lastIndexOf(true);
              const colors = colorOfRow.get(r.key) ?? [WARM];
              // Folded (a panel or the bar open; FX2d, SC3): the row's why as its mark and "Why?" at its last line's end, the
              // sentence their tip; nothing a row did not already have takes height.
              const whyHere = (() => {
                const l = r.section === 'house' && r.id ? houseLook.get(r.id) : undefined;
                const why = l ? whyLine(l, { notShowing: ROOT.notShowing, notWired: WORDS.rowNotWired, partDark: WORDS.rowPartDark }) : null;
                return why && l ? { why, l } : null;
              })();
              const foldedWhy = whyHere ? (
                <span className={cx(text.m, styles.whyFolded, whyHere.why.tone === 'warn' && styles.rowWhyWarn)} data-row-why={r.key} data-folded title={whyHere.why.words}>
                  <Icon name="alert" size={14} className={styles.whyMark} />
                  <Link to={pathTo('why-look', { look: whyHere.l.id })} className={cx(styles.whyLink)} aria-label={`${WORDS.whyOf(r.name)}: ${whyHere.why.words}`}>
                    {WORDS.why}
                  </Link>
                </span>
              ) : null;
              return [
                head,
                <RowTag key={r.key} id={r.section === 'house' ? r.id : null}>
                  {(m) => (
                    <div className={cx(styles.line, isChosen && styles.chosenLine, m.pulse && styles.pulse)} data-row-line={r.key} data-pulse={m.pulse || undefined}>
                      <div className={styles.names} data-row-name={r.key} inert={covered || undefined}>
                        <div className={styles.rowWords}>
                          <LookRow
                            name={r.name}
                            words={rowWords(r.name, { percent: r.house?.percent ?? r.percent, place: r.house?.place ?? r.place, waiting: r.edit !== null ? { percent: r.percent, place: r.place } : null, sheer: r.sheer, chosen: w !== null })}
                            until={r.until}
                            sheer={r.sheer}
                            chosen={isChosen}
                            rowKey={r.key}
                            tag={m.tag ? tagText({ label: m.tag }) : null}
                            arrowStop
                            onPress={() => onChoose(r)}
                            onHover={(on) => hoverRow(on ? r : null)}
                            endRoom={!w && folded && whyHere !== null}
                          />
                          {/* The chosen row's menu button, at the end of its last line (FX2b-room, item 2). What an edit waiting
                              means ("This screen only · Enter puts it on the house · Esc drops it") is said once, in the panel's foot. */}
                          {w && !menuAt && <ChosenMenu work={w} buttonRef={menuButton} />}
                          {w && menuAt && createPortal(<ChosenMenu work={w} buttonRef={menuButton} over />, menuAt)}
                          {/* Its look does not show, some or all: why, a press away (S1). With its own panel open (the chosen row's
                              work), the panel says the same sentence beside it: one fact said once, where the person is working, so
                              the row draws none and the stack does not count it (FX2b, the orchestrator's choice (c) for SB2/SB5). */}
                          {!w && folded && foldedWhy}
                          {!w && !folded && (() => {
                            const l = r.section === 'house' && r.id ? houseLook.get(r.id) : undefined;
                            const why = l ? whyLine(l, { notShowing: ROOT.notShowing, notWired: WORDS.rowNotWired, partDark: WORDS.rowPartDark }) : null;
                            return why && l ? (
                              <p className={cx(text.m, styles.rowWhy, why.tone === 'warn' && styles.rowWhyWarn)} data-row-why={r.key}>
                                <span>{why.words}</span>{' '}
                                <Link to={pathTo('why-look', { look: l.id })} className={cx(styles.whyLink)} aria-label={WORDS.whyOf(r.name)}>
                                  {WORDS.why}
                                </Link>
                              </p>
                            ) : null;
                          })()}
                        </div>
                      </div>
                      <div className={styles.pill} />
                      <div className={styles.win} data-win {...(w ? {} : HIDDEN_WIN)}>
                        <div className={styles.cols}>
                          {r.cells.map((cell, ci) => {
                            const added = preview !== null && w !== null && preview[ci] && !w.on[ci];
                            const removed = preview !== null && w !== null && !preview[ci] && w.on[ci];
                            const inBar = first >= 0 && ci >= first && ci <= last;
                            return (
                              <div
                                key={ci}
                                className={cx(styles.slot, hot === ci && styles.hot, placeCols.includes(ci) && styles.band)}
                                style={vars({ '--gc': String(gridCol(ci)) })}
                                data-band={placeCols.includes(ci) ? ci : undefined}
                                aria-hidden="true"
                                onPointerEnter={() => hover(ci)}
                                onClick={() => r.section === 'house' && onChoose(r)}
                                onContextMenu={(e: ReactMouseEvent<HTMLDivElement>) => {
                                  // A cell outside the bar has no menu (the browser's own opens).
                                  if (r.section !== 'house' || !inBar) return;
                                  e.preventDefault();
                                  cellAnchor.current = e.currentTarget;
                                  onBarMenu(r, ci);
                                }}
                                data-cell={`${r.key}:${cols[ci]?.place}`}
                                data-change={added ? 'adds' : removed ? 'takes' : undefined}
                              >
                                {added ? (
                                  <span className={cx(styles.cell, styles.tryCell)} data-mark="adds">
                                    <Ribbon colors={colors} round={false} fill height={r.sheer ? 12 : 24} />
                                  </span>
                                ) : removed ? (
                                  <span className={styles.takes} data-mark="takes" />
                                ) : (
                                  <CellPic cell={cell} colors={colors} tried={tried && cell.mark !== 'empty' && cell.mark !== 'gap'} sheer={r.sheer} white={whiteOf.has(r.key)} percent={r.percent} />
                                )}
                              </div>
                            );
                          })}
                          {w && (
                            <Subject kind="edit" id={w.rowKey}>
                              <Handles work={w} lockLine={lockLine} cols={cols} gridCol={gridCol} colAt={colAt} draw={drawDrag} reveal={reveal} tip={setTip} />
                            </Subject>
                          )}
                        </div>
                      </div>
                      <div className={styles.pill} />
                    </div>
                  )}
                </RowTag>,
              ];
            })}
            {/* The chosen place's band from the last row down to the result row, one unbroken band (S65). */}
            <div className={cx(styles.line, styles.filler)} aria-hidden="true">
              <div className={styles.names} />
              <div className={styles.pill} />
              <div className={styles.win} data-win tabIndex={-1}>
                <div className={styles.cols}>
                  {placeCols.map((ci) => (
                    <div key={ci} className={cx(styles.slot, styles.band)} style={vars({ '--gc': String(gridCol(ci)) })} data-band={ci} />
                  ))}
                </div>
              </div>
              <div className={styles.pill} />
            </div>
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
                return (
                  // Keyed by its column: another place there is another cell (S-F4, review 2 S1), and a place in two zones is
                  // two columns (FX2d: keyed by its place, React found two children with one key).
                  <ResultCell
                    key={cols[ci]?.key ?? `#${ci}`}
                    place={dark ? (cols[ci]?.place ?? null) : null}
                    onWhy={onWhy}
                    className={cx(styles.resSlot, hot === ci && styles.hot, placeCols.includes(ci) && styles.band, dark && styles.resWhy)}
                    gc={gridCol(ci)}
                    band={placeCols.includes(ci) ? ci : undefined}
                    onHover={() => hover(ci)}
                    shows={cell.row ?? ''}
                    out={Math.round(out * 100)}
                    resultPlace={cols[ci]?.place}
                  >
                    <ResultPic cell={cell} colors={dimRGB(full, swatchLevel(out))} dark={out <= 0} />
                  </ResultCell>
                );
              })}
            </div>
          </div>
          <div className={styles.pill} />
        </div>
        {/* The fades at the windows' edges where there is more (over pictures only: the words are clipped by their windows). */}
        {edges.before > 0 && <div className={cx(styles.fade, styles.fadeBefore)} aria-hidden="true" />}
        {edges.after > 0 && <div className={cx(styles.fade, styles.fadeAfter)} aria-hidden="true" />}
        {edges.below > 0 && <div className={styles.below} style={vars({ '--below': `${edges.below}px`, '--below-at': `${edges.belowAt}px` })} aria-hidden="true" />}
        {/* The looks out of sight, counted at the edge they left, over the strips and never over a row's words; a press
            brings the next one whole (FX2d, SC3). */}
        {edges.up > 0 && (
          <span className={cx(styles.count, styles.countUp)} style={vars({ '--up-at': `${edges.upAt}px` })} data-rows-above={edges.up}>
            <Button tone="pill" size="sm" icon="up" label={WORDS.rowsAboveSay(edges.up)} onPress={() => step('up')}>
              {WORDS.rowsAbove(edges.up)}
            </Button>
          </span>
        )}
        {edges.down > 0 && (
          <span className={cx(styles.count, styles.countDown)} style={vars({ '--below-at': `${edges.belowAt}px` })} data-rows-below={edges.down}>
            <Button tone="pill" size="sm" icon="down" label={WORDS.rowsBelowSay(edges.down)} onPress={() => step('down')}>
              {WORDS.rowsBelow(edges.down)}
            </Button>
          </span>
        )}
      </div>
      {note && (
        <div className={cx(text.m, styles.endNote, note.above && styles.endNoteAbove)} style={vars({ '--tx': `${note.x}px`, '--ty': `${note.y}px` })} data-end-note role="status">
          {note.name}
        </div>
      )}
      {work?.menu && menuAnchor.current && (
        <Subject kind="edit" id={work.rowKey}>
          <RowMenuOpen work={work} menu={work.menu.menu} anchor={menuAnchor} beside={menuBeside} />
        </Subject>
      )}
      {tip && (
        <div role="tooltip" id={tipId} className={cx(text.m, styles.tip)} style={vars({ '--tx': `${tip.x}px`, '--ty': `${tip.y}px` })} data-name-tip>
          {tip.name}
        </div>
      )}
    </section>
  );
});
