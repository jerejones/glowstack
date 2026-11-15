// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar (D4, d-command): a field in the top bar, Ctrl K from
// anywhere, and, while it is open, its panel where Looks was, so nothing
// is drawn over the house. What was typed is read on every key (reader.ts)
// and the panel says the whole action, or what is missing, or which name
// is meant, or what word fits nothing. The look it reads is tried on as
// it is typed (decision 30; the studio's useBarTry.ts), and Enter, or the
// panel's button, is the studio's Put on of what is shown (barTry.ts's
// gate); Take off, Dim and Undo are one command at Enter (actions.ts).
//
// Keys in the field are the field's (keys.ts, rule 1): Enter and Ctrl
// Enter do what the button says (with nothing typed, what Escape does),
// Escape closes the bar, Up and Down move the list's highlight, Tab writes
// the highlighted name in (a name so written is fixed, and Backspace at
// its end takes the whole name), Ctrl Z takes back typing. The panel is
// the bar's own (whereOf: 'menu'): its rows keep the caret in the field.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ThumbOf } from '../api/thumbs.ts';
import type { RaisedDimmer } from '../api/types.gen.ts';
import { raise } from '../app/lock.ts';
import { LookRibbon } from '../app/Thumb.tsx';
import { darkLine, raiseList, raiseWords } from '../app/tryon.ts';
import { Button } from '../kit/Button.tsx';
import { Icon } from '../kit/Icon.tsx';
import { Notice } from '../kit/Notes.tsx';
import { hintFor, movePins, pinEndingAt, sentence, writeIn, type Item, type Model } from './bar.ts';
import type { Reading } from './reader.ts';
import { studio, type Bar } from './state.ts';
import { WORDS } from './words.ts';
import styles from './CommandBar.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

const LIST_ID = 'command-list';
const optionId = (i: number) => `command-option-${i}`;

/** Where the keyboard was when the bar opened: it goes back there when the bar closes without acting. */
let returnTo: HTMLElement | null = null;

/** focusBar puts the caret in the bar with its words chosen (Ctrl K, keys.ts 'openBar'). */
export function focusBar(): void {
  const input = document.querySelector<HTMLInputElement>('[data-command-bar] input');
  if (!input) return;
  const was = document.activeElement;
  if (was instanceof HTMLElement && was !== document.body && !was.closest('[data-command-bar], [data-command-panel]')) returnTo = was;
  input.focus();
  input.select();
}

/** What closing the bar does to its try-on (the studio's, useBarTry.ts): cancel its unsent steps, and send "none" unless told not to. */
let closer: ((sendNone: boolean) => void) | null = null;

/** setBarCloser is the studio giving the bar's try-on its close, or taking it back. */
export function setBarCloser(fn: ((sendNone: boolean) => void) | null): void {
  closer = fn;
}

/**
 * closeBar empties and closes the bar, and gives the keyboard back to where it was. Its try-on goes in the same
 * task (decision 30): the unsent steps cancelled and one "none" sent, except after a Put on (sendNone false), which
 * took the look.
 */
export function closeBar(giveBack: boolean, sendNone = true): void {
  if (studio.get().bar.open) closer?.(sendNone);
  studio.closeBar();
  const to = returnTo;
  returnTo = null;
  if (giveBack) {
    // The keyboard leaves the bar now; it goes back to where it was once that is drawn again (the settings panel steps
    // aside while the bar is open, so it is shown only after this close is drawn).
    const now = document.activeElement;
    if (now instanceof HTMLElement && now.closest('[data-command-bar], [data-command-panel]')) now.blur();
    if (to && !to.closest('[data-command-bar], [data-command-panel]')) {
      to.focus();
      if (document.activeElement !== to) requestAnimationFrame(() => to.isConnected && document.activeElement === document.body && to.focus());
    }
  }
}

export interface BarFieldProps {
  bar: Bar;
  model: Model;
  /** Enter: the button's press, when it can be pressed. */
  onEnter: () => void;
}

/** BarField is the field in the top bar. */
export function BarField({ bar, model, onEnter }: BarFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  // The caret where the field's own edit put it (Tab, Backspace over a name): set after React writes the value.
  const caretTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (el && caretTo.current !== null) {
      el.setSelectionRange(caretTo.current, caretTo.current);
      caretTo.current = null;
    }
  });

  // A click or the keyboard leaving the bar and its panel closes it (D4: "a click outside the bar and its panel").
  // Put on's question, opened by the bar's Enter, is the bar's own (FX2 review 2, B3): the look the bar reads is in
  // its list, so moving into it closes nothing and sends no "none"; its Put on and Cancel say what becomes of it.
  useEffect(() => {
    if (!bar.open) return;
    // While the question is open its modal covers the page, so every pointer and focus is the question's (FX2 review 3,
    // R3-B3): its backdrop dismisses it as Cancel does, and the bar keeps its look. A later click outside closes the bar.
    const inside = (t: EventTarget | null) =>
      t instanceof Element && (t.closest('[data-command-bar], [data-command-panel]') !== null || document.querySelector('[data-sends-ask]') !== null);
    const away = (e: Event) => {
      if (!inside(e.target)) closeBar(false);
    };
    document.addEventListener('focusin', away);
    document.addEventListener('pointerdown', away, true);
    return () => {
      document.removeEventListener('focusin', away);
      document.removeEventListener('pointerdown', away, true);
    };
  }, [bar.open]);

  const composing = useRef(false);
  const caretOf = (el: HTMLInputElement) => el.selectionStart ?? el.value.length;
  const write = (item: Item) => {
    if (!model.list) return;
    const w = writeIn(bar.text, bar.pins, model.list, item);
    caretTo.current = w.caret;
    studio.setBar({ text: w.text, pins: w.pins, caret: w.caret, pick: null });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    // While a text composition is open (an input method, a dead key), every key is the composition's: the Enter
    // that confirms it is not the bar's Enter, and the arrows and Tab are its own (review 1, M5). keyCode 229 is
    // the confirming key some browsers send just after the composition ends.
    if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
    switch (e.key) {
      case 'Enter':
        e.preventDefault();
        if (bar.text.trim() === '') closeBar(true);
        else onEnter();
        return;
      case 'Escape':
        e.preventDefault();
        closeBar(true);
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        if (model.items.length === 0) return;
        e.preventDefault();
        const n = model.items.length;
        const at = model.hi < 0 ? 0 : model.hi;
        studio.setBar({ pick: (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return;
      }
      case 'Tab': {
        const item = model.items[model.hi];
        if (e.shiftKey || !item) return;
        e.preventDefault();
        write(item);
        return;
      }
      case 'Backspace': {
        if (el.selectionStart !== el.selectionEnd) return;
        const pin = pinEndingAt(bar.pins, caretOf(el));
        if (!pin) return;
        // A name written by Tab or a click is one unit for the caret.
        e.preventDefault();
        const next = bar.text.slice(0, pin.start) + bar.text.slice(pin.end);
        caretTo.current = pin.start;
        studio.setBar({ text: next, pins: movePins(bar.text, next, bar.pins.filter((p) => p !== pin)), caret: pin.start, pick: null });
        return;
      }
    }
  };

  // The hint whole in the field's room, by the field's own font (FX2d, SC4): the long one where it fits, else the short.
  const [hint, setHint] = useState<string>(WORDS.barHint);
  useLayoutEffect(() => {
    const el = input.current;
    const pen = el ? document.createElement('canvas').getContext('2d') : null;
    if (!el || !pen || typeof ResizeObserver === 'undefined') return undefined;
    const fit = () => {
      const cs = getComputedStyle(el);
      pen.font = cs.font;
      const room = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      setHint(hintFor(room, pen.measureText(WORDS.barHint).width, WORDS.barHint, WORDS.barLabel));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The rest of the highlighted name after the caret, in the quietest text, while the caret is at the end of what was typed.
  const item = model.items[model.hi];
  const typed = model.list ? bar.text.slice(model.list.start, model.list.end).toLowerCase() : '';
  const rest = item && model.list && model.list.end === bar.text.length && bar.caret === bar.text.length && item.name.toLowerCase().startsWith(typed) ? item.name.slice(typed.length) : '';

  return (
    // The key cap at the field's right end is the field's own drawing (data-cap), not a box laid over the input:
    // the input is the whole pill and has the ring; the shortcut is said by aria-keyshortcuts.
    <div className={styles.field} data-command-bar data-open={bar.open || undefined} data-cap={bar.open ? WORDS.esc : WORDS.ctrlK}>
      <Icon name="search" size={18} className={styles.glass} />
        <input
          ref={input}
          className={cx(text.m, styles.input)}
          type="text"
          role="combobox"
          aria-label={WORDS.barLabel}
          aria-expanded={bar.open && model.items.length > 0}
          aria-controls={LIST_ID}
          aria-autocomplete="list"
          aria-keyshortcuts="Control+K"
          {...(bar.open && model.hi >= 0 ? { 'aria-activedescendant': optionId(model.hi) } : {})}
          autoComplete="off"
          spellCheck={false}
          placeholder={hint}
          value={bar.text}
          onFocus={(e) => studio.setBar({ open: true, caret: caretOf(e.currentTarget) })}
          onChange={(e) => {
            const next = e.currentTarget.value;
            studio.setBar({ open: true, text: next, pins: movePins(bar.text, next, bar.pins), caret: caretOf(e.currentTarget), pick: null });
          }}
          onSelect={(e) => {
            const c = caretOf(e.currentTarget);
            if (c !== bar.caret) studio.setBar({ caret: c });
          }}
          onScroll={(e) => {
            if (ghost.current) ghost.current.hidden = e.currentTarget.scrollLeft > 0;
          }}
          onKeyDown={onKeyDown}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
        />
        {rest && (
          <span ref={ghost} className={cx(text.m, styles.mirror)} aria-hidden="true">
            <span className={styles.typed}>{bar.text}</span>
            <span className={styles.ghost} data-ghost>
              {rest}
            </span>
          </span>
        )}
    </div>
  );
}

export interface BarPanelProps {
  bar: Bar;
  model: Model;
  /** What the button says (bar.ts, buttonWords), or null with nothing to do. */
  words: string | null;
  /** Why the button cannot be pressed, or null. */
  why: string | null;
  /** It puts a look on: the warm button, with the 0% line above it. */
  warm: boolean;
  busy: boolean;
  /** Disabled with no line of its own: the reading is on its way to this screen's picture (decision 30). */
  quiet: boolean;
  error: string | null;
  /** Lines under the reading: what it goes on top of, what is waiting with it. */
  notes: readonly string[];
  /** How many times Enter was pressed on a tie (S17): each says again what to press. */
  nudge?: number;
  /** What Put on sends (studio/Sends.tsx), shown above the warm button, scrolling in its own box where the panel is short. */
  sends?: ReactNode;
  /** The dimmers at 0% that keep the reading's place dark (O2). */
  dark: readonly RaisedDimmer[];
  /** Each look's picture, by id. */
  thumb: (id: string) => string | null;
  /** Each place's line in the list ("A group · 2,345 lights"). */
  placeLine: (id: string) => string;
  /** What shows on each place now: its row's dots (a look's picture, or hatched when it is not wired yet). */
  placeDots: (id: string) => { picture: ThumbOf | null; hatched: boolean };
  /** Each look's line in the list. */
  lookLine: (item: Item) => string;
  onPress: () => void;
  /** What the panel needs, in px, for what it holds now (FX2d, R2-S2): the band above the stack is that, and no taller. */
  onNeed?: (px: number) => void;
}

/** A place's dots in the list: what shows there now, hatched when it is not wired yet, off when nothing is on it. */
function PlaceDots({ shows }: { shows: { picture: ThumbOf | null; hatched: boolean } }) {
  return (
    <span className={styles.pic} data-dots={shows.hatched ? 'hatched' : shows.picture ? 'lit' : 'off'}>
      {shows.hatched ? <span className={styles.hatch} /> : <LookRibbon of={shows.picture} width={48} height={30} round={false} off={!shows.picture} />}
    </span>
  );
}

function Words({ parts }: { parts: ReturnType<typeof sentence> }): ReactNode {
  return parts.map((p, i) =>
    p.gap ? (
      <span key={i} className={styles.gap}>
        {p.text}
      </span>
    ) : p.strong ? (
      <b key={i}>{p.text}</b>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

/** BarPanel is the bar's panel: the reading, the list for the caret's word, and the button that says what Enter does. */
export function BarPanel({ bar, model, words, why, warm, busy, quiet, error, notes, nudge = 0, sends, dark, thumb, placeLine, placeDots, lookLine, onPress, onNeed }: BarPanelProps) {
  const r = model.result;
  const reading: Reading | null = 'reading' in r ? r.reading : null;
  const list = model.list;
  const can = words !== null && why === null && !busy;
  const row = (item: Item, i: number) => (
    <li
      key={`${item.kind}:${item.id}:${i}`}
      id={optionId(i)}
      role="option"
      aria-selected={i === model.hi}
      className={cx(styles.option, i === model.hi && styles.hi)}
      data-option={item.name}
      // The caret stays in the field: a row is chosen with a click, never focused.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!list) return;
        const w = writeIn(bar.text, bar.pins, list, item);
        studio.setBar({ text: w.text, pins: w.pins, caret: w.caret, pick: null });
        const input = document.querySelector<HTMLInputElement>('[data-command-bar] input');
        input?.focus();
        requestAnimationFrame(() => input?.setSelectionRange(w.caret, w.caret));
      }}
    >
      {item.kind !== 'place' ? (
        <span className={styles.pic}>
          <LookRibbon of={thumb(item.id) ? { url: thumb(item.id) as string } : null} width={48} height={30} round={false} />
        </span>
      ) : (
        <PlaceDots shows={placeDots(item.id)} />
      )}
      <span className={styles.words}>
        <span className={cx(text.m, styles.name)}>{item.name}</span>
        <span className={cx(text.m, styles.sub)}>{item.kind === 'place' ? placeLine(item.id) : lookLine(item)}</span>
      </span>
      {/* On a tie, the highlighted row is the one Tab takes, and says so (S17). */}
      {r.kind === 'ambiguous' && i === model.hi && (
        <kbd className={cx(text.m, styles.kbd, styles.takes)} data-tab-takes>
          Tab
        </kbd>
      )}
    </li>
  );
  const looksN = list?.looks.length ?? 0;
  // The reading's own height, the box's least (FX2b, SB15): from its top to where its notes start (they give way, in
  // their own scroll, to their first line), that line, and its padding under them; read where it changes (a ResizeObserver on the box).
  const topRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const top = topRef.current;
    if (!top) return undefined;
    const least = () => {
      const notes = top.querySelector<HTMLElement>('[data-notes]');
      const pad = parseFloat(getComputedStyle(top).paddingBottom) || 0;
      // The notes' first line counts: they give way down to it, never to nothing.
      const line = notes ? parseFloat(getComputedStyle(notes).minHeight) || 0 : 0;
      const h = notes ? notes.getBoundingClientRect().top - top.getBoundingClientRect().top + line + pad : top.scrollHeight;
      top.style.setProperty('--top-least', `${Math.ceil(h)}px`);
    };
    least();
    const ro = new ResizeObserver(least);
    for (const c of top.children) ro.observe(c);
    return () => ro.disconnect();
  });
  // What the panel needs for what it holds (FX2d, R2-S2; choice 2): the reading whole, its notes, the list's rows as
  // many as there are (its fade's room under them), and the foot; the studio makes the band that, and no taller.
  const panelRef = useRef<HTMLElement>(null);
  const needSaid = useRef(0);
  const needRef = useRef(onNeed);
  useLayoutEffect(() => {
    needRef.current = onNeed;
  });
  useLayoutEffect(() => {
    const p = panelRef.current;
    if (!p) return undefined;
    // A box's content, from its children's own boxes: never its own height, which follows the band (a list that fills
    // a taller band would ask for a taller one).
    const content = (el: HTMLElement | null) => {
      if (!el) return 0;
      const last = [...el.children].reduce((m, c) => Math.max(m, c.getBoundingClientRect().bottom), el.getBoundingClientRect().top);
      const cs = getComputedStyle(el);
      return last - el.getBoundingClientRect().top + el.scrollTop + (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    };
    const measureNeed = () => {
      const top = p.querySelector<HTMLElement>(`.${styles.top}`);
      const ul = p.querySelector<HTMLElement>('[role="listbox"]');
      const foot = p.querySelector<HTMLElement>(`.${styles.foot}`);
      const border = p.offsetHeight - p.clientHeight;
      // The notes give way in their own scroll: what they hide counts too, so the reading is whole where there is room.
      const notes = top?.querySelector<HTMLElement>('[data-notes]') ?? null;
      const hidden = notes ? notes.scrollHeight - notes.clientHeight : 0;
      // The list: its rows, up to its three rows' room (the design: "the list has room for three rows"; past that it
      // scrolls, as it always has), never more.
      const three = ul?.parentElement ? parseFloat(getComputedStyle(ul.parentElement).flexBasis) || Infinity : Infinity;
      // The foot whole: its sends list counted at its full height where it scrolls in its box.
      const box = foot?.querySelector<HTMLElement>('[data-bar-sends]') ?? null;
      const footWhole = (foot?.offsetHeight ?? 0) + (box ? box.scrollHeight - box.clientHeight : 0);
      // The foot's least: all of it but the sends list, and of the list its first two lines (FX2d review, M1).
      if (foot) {
        const line = parseFloat(getComputedStyle(foot).lineHeight) || 20;
        const least = Math.ceil(foot.offsetHeight - (box?.clientHeight ?? 0) + Math.min(box?.scrollHeight ?? 0, 2 * line));
        if (p.style.getPropertyValue('--foot-least') !== `${least}px`) p.style.setProperty('--foot-least', `${least}px`);
      }
      const need = Math.ceil(content(top) + hidden + Math.min(content(ul), three) + footWhole + border);
      if (need === needSaid.current) return;
      needSaid.current = need;
      needRef.current?.(need);
    };
    measureNeed();
    const ro = new ResizeObserver(measureNeed);
    for (const c of p.children) ro.observe(c);
    const ul = p.querySelector('[role="listbox"]');
    if (ul) {
      ro.observe(ul);
      for (const c of ul.children) ro.observe(c);
    }
    return () => ro.disconnect();
  });
  // The highlighted row is in view: the arrows scroll the list to it (review 1, S1).
  // At the commit, before the frame is drawn (FX2b: the read in the next frame found it not yet scrolled).
  useLayoutEffect(() => {
    if (model.hi >= 0) document.getElementById(optionId(model.hi))?.scrollIntoView({ block: 'nearest' });
  }, [model.hi, list?.start, list?.end]);
  // And again when the list's own height changes after (the reading's box settling to its least), or a row's (a state
  // arriving lengthens a row's second line; FX2d, R2-M1 in a band that follows the bar's need): the row the arrows
  // reach stays in view whatever the boxes above and in it do.
  const hiNow = useRef(model.hi);
  const sizes = useRef(new WeakMap<Element, number>());
  useLayoutEffect(() => {
    hiNow.current = model.hi;
  });
  useEffect(() => {
    const ul = document.getElementById(LIST_ID);
    if (!ul || typeof ResizeObserver === 'undefined') return undefined;
    // Only a size that changed from the one last seen: observing reports every box once, and a list remade by a render
    // must not pull a wheel's scroll back to the row.
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const h = e.contentRect.height;
        const was = sizes.current.get(e.target);
        sizes.current.set(e.target, h);
        if (was !== undefined && Math.abs(was - h) > 0.5) changed = true;
      }
      if (changed && hiNow.current >= 0) document.getElementById(optionId(hiNow.current))?.scrollIntoView({ block: 'nearest' });
    });
    ro.observe(ul);
    for (const c of ul.children) ro.observe(c);
    return () => ro.disconnect();
  }, [list]);
  return (
    <section ref={panelRef} className={styles.panel} aria-label={WORDS.barPanel} data-command-panel data-result={r.kind}>
      <div ref={topRef} className={styles.top}>
        {/* Asking which one, the question is the line's label (FX2b, SB15: the reading whole and the list's rows). */}
        {r.kind !== 'ambiguous' && <p className={cx(text.cap, styles.capLine)}>{WORDS.barReads}</p>}
        {r.kind === 'empty' && <p className={cx(text.m, styles.hint)}>{WORDS.barEmpty}</p>}
        {/* On a tie, directly under the input (FX2b, SB16): which one, and that Tab takes the highlighted one. Enter there
            marks this line until the reading changes (no clock), and says it again (the alert below). */}
        {r.kind === 'ambiguous' && (
          <p className={cx(styles.ask, nudge > 0 && styles.nudged)} data-ask data-nudged={nudge > 0 || undefined}>
            <span className={cx(text.d2, styles.askWords)}>{r.ask}</span>
            <span className={cx(text.m, styles.tabTakes)}>
              <kbd className={styles.kbd}>Tab</kbd> {WORDS.tabTakes(list && model.hi >= 0 ? ([...list.looks, ...list.places][model.hi]?.name ?? '') : '')}
            </span>
          </p>
        )}
        {/* Enter on a tie: said again to a screen reader; on the screen the button's line says it and the highlighted
            row carries the Tab it waits for (S17). */}
        {r.kind === 'ambiguous' && nudge > 0 && (
          <p key={nudge} className={styles.hide} role="alert" data-tie-nudge>
            {why}
          </p>
        )}
        {reading && (
          <p className={cx(styles.reads)} data-reads aria-live="polite">
            <Words parts={sentence(reading)} />
          </p>
        )}
        {r.kind === 'invalid' && (
          <div className={styles.red} data-red>
            <Notice tone="bad">{r.line}</Notice>
          </div>
        )}
        {/* The notes under the reading give way first (FX2b, SB15 with review 1's S1): they scroll in a box of their own,
            so the reading is whole and the list keeps its three rows where the panel has the room. */}
        {reading && notes.length > 0 && (
          <div className={styles.notes} data-notes>
            {notes.map((n) => (
              <p key={n} className={cx(text.m, styles.note)} data-note>
                {n}
              </p>
            ))}
          </div>
        )}
      </div>
      {list && (
        <div className={styles.listWrap}>
          <ul id={LIST_ID} role="listbox" aria-label={WORDS.barList} className={styles.list}>
            {list.looks.length > 0 && (
              <li role="presentation" className={cx(text.cap, styles.capLine, styles.group)}>
                {WORDS.startingWith('Looks', list.typed, list.looks.length)}
              </li>
            )}
            {list.looks.map((it, i) => row(it, i))}
            {list.places.length > 0 && (
              <li role="presentation" className={cx(text.cap, styles.capLine, styles.group)}>
                {WORDS.startingWith('Places', list.typed, list.places.length)}
              </li>
            )}
            {list.places.map((it, i) => row(it, looksN + i))}
          </ul>
          <div className={styles.fade} aria-hidden="true" />
        </div>
      )}
      <div className={styles.foot}>
        {list && (
          <p className={cx(text.m, styles.keys)} data-keys>
            <span>
              <kbd className={styles.kbd}>Tab</kbd>
              {WORDS.completes}
            </span>
            <span>
              <kbd className={styles.kbd}>↑</kbd>
              <kbd className={styles.kbd}>↓</kbd>
              {WORDS.choose}
            </span>
          </p>
        )}
        {/* O2: the dimmer line sits directly above the button, in the settings panel's words. */}
        {warm && dark.length > 0 && (
          <div className={styles.dark} data-dark>
            <p className={cx(text.m, styles.darkWords)}>
              <Icon name="dimmer" size={18} />
              <span>{darkLine(dark)}</span>
            </p>
            <Button tone="warn" size="sm" block changesLights {...(raiseList(dark).length > 0 ? { label: `${raiseWords(dark)}: ${raiseList(dark).join(', ')}` } : {})} onPress={() => raise(dark)}>
              {raiseWords(dark)}
            </Button>
          </div>
        )}
        {/* Everything Put on sends, the bar's look and what was waiting before it, above the button. Where the panel is
            short it scrolls in a box of its own, the first part of the foot to give way, and the button stays in the
            panel (FX2d review, M1); a press of Put on asks first while the list is not wholly in view (sendsSeen.ts). */}
        {warm && sends && (
          <div className={styles.sendsBox} data-bar-sends>
            {sends}
          </div>
        )}
        {words !== null && (
          <span data-bar-button>
            <Button tone={warm ? 'primary' : 'gray'} size="md" icon={warm && !busy ? 'arrowup' : undefined} block busy={busy} error={error} changesLights disabled={busy ? null : why} reasonElsewhere={quiet || r.kind === 'invalid' || r.kind === 'ambiguous'} onPress={onPress}>
              <span className={styles.buttonWords}>
                {words}
                {can && (
                  <kbd className={cx(text.m, styles.enter)} data-cap="enter">
                    {WORDS.enter}
                  </kbd>
                )}
              </span>
            </Button>
          </span>
        )}
      </div>
    </section>
  );
}
