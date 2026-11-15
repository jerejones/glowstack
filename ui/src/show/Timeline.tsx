// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The timeline (d-show): acts along the top, the ruler with the playhead,
// and a row for Everything and each zone, each cue drawn in its own light
// with sloped ends for its fades and its name on a plate inside it. Where
// everything goes is timeline.ts's, a pure function of the show and the
// zoom; this draws it.
//
// One scroller holds it all: the row names stay at the left and the acts
// and the ruler at the top while it scrolls either way. Scrolling and
// zooming are this screen's view and send nothing; a wheel over it only
// scrolls (it never changes a value: nothing here listens to a wheel).
//
// Every drag is an adapter of the one press (show/drags.ts, kit/press.ts):
// a cue's middle, its two ends and its two slopes, an act and its ends,
// and the playhead's scrub. A control's only pointer handler is its
// onPointerDown, which claims the press for the adapter and the setting it
// feeds; a cue's and an act's settings go only on release (one edit for
// the draft's Undo), the playhead's steps go paced and its end once. Each
// has its key in the editor's column of the key table (show/useShowKeys.ts):
// the arrows on a cue, a handle, an act or the playhead.
//
// A look dragged from Looks onto a row is the studio's drag of a look onto
// the house (LooksPanel's LOOK_DRAG): dropped, it is a new cue at that
// moment on that row's place.

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import type { ShowView, ShowViewAct, ShowViewCue } from '../api/types.gen.ts';
import type { Sender } from '../api/sender.ts';
import { Guarded, useGated } from '../kit/control.tsx';
import { useSetting, type HeldSetting, type Phase, type Setting } from '../kit/useSetting.ts';
import { LOOK_DRAG } from '../studio/LooksPanel.tsx';
import { cueLight } from './light.ts';
import { useMeasure } from './useMeasure.ts';
import { vars } from '../styles/vars.ts';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import { actAdapter, actTimes, cueAdapter, cueTimes, momentAt, nudge, scrubAdapter, type CueDragValue, type ActCtx, type ActEdge, type ActTimes, type CueCtx, type CueEdge, type CueTimes, type ScrubCtx } from './drags.ts';
import { baseOf, useActSender, useCuePresses, useCueSender, useScrubSender } from './send.ts';
import { Subject } from '../kit/subject.ts';
import { playheadKey } from './playhead.ts';
import { clockText, scrollToStart, CUE_H, fit, LANE, layout, PLATE_PAD, reachOf, rowOf, type Layout, type RowDef, type SitePart } from './timeline.ts';
import { SHOW_WORDS as W } from './words.ts';
import styles from './Timeline.module.css';

/** The row names' column, and the band of acts and the ruler, as drawn (Timeline.module.css's). */
export const NAMES_W = 140;

/** A cut name shown whole above its cue: the name, and where (its cue's center and top on the screen). */
export interface Tip {
  name: string;
  x: number;
  y: number;
}

/** A show as the editor draws it (decision 32's ShowView), its cues and acts lists (the wire's always are; its type allows null). */
export type View = ShowView & { cues: ShowViewCue[]; acts: ShowViewAct[] };

/** What is chosen in the timeline. */
export type Chosen = { kind: 'cue'; key: string } | { kind: 'act'; key: string } | null;

/** What the editor's keys ask of the timeline (show/useShowKeys.ts's doers): the step of what the keyboard is on. */
export interface TimelineKeys {
  /**
   * An arrow on a cue, a handle or an act: Left and Right move it in time (Shift ten seconds, Alt a tenth); on a cue,
   * Up and Down move it to the row above or below, and Alt with Up or Down a layer up or down (show.cue.move).
   */
  nudge(el: Element, e: KeyboardEvent): void;
  /** An arrow on the playhead: the rehearsal goes dt seconds along. */
  seek(dt: number): void;
}

/**
 * plateWords is what a cue's plate says, whole: its name, and "a show" after a show's, with how much of it plays when
 * the cue is shorter than the show (FX4, T17); measured and drawn the same.
 */
const plateWords = (c: Pick<ShowViewCue, 'name' | 'is_show'>, plays: string | null) => (c.is_show ? `${c.name} ${W.aShow}${plays ? ` · ${plays}` : ''}` : c.name);

/** A cue's times as its drags and keys hold them. */
const timesOf = (c: ShowViewCue): CueDragValue => ({ at: c.at, for: c.for, fade_in: c.fade_in, fade_out: c.fade_out, place: c.place });
const endOf = (t: CueTimes, end: number) => (t.for > 0 ? t.at + t.for : end);

interface CueProps {
  /** How much of the cue, from its start, is scrolled under the row names (FX4, T44): its name is fitted to the rest. */
  clip?: number;
  /** How much of a show placed here plays, when not all of it (FX4, T17; show/cue.ts), or null. */
  plays: string | null;
  /** After the moment the show around moves on (review 2, S5): its light drawn quiet. */
  quiet?: boolean;
  cue: ShowViewCue;
  box: Layout['cues'][number];
  /** The version a first change names (send.ts's baseOf): its show's, while no copy of it is shown. */
  base: string;
  pps: number;
  span: number;
  chosen: boolean;
  reason: string | null;
  register: (key: string, n: ((el: Element, e: KeyboardEvent) => void) | null) => void;
  onChoose: (key: string) => void;
  onOpen: (cue: ShowViewCue) => void;
  /** The row a pointer at y is over (read when called), and the top of a cue's first lane in the row of a place. */
  rowAt: (y: number) => { id: string; place: string } | null;
  laneTop: (place: string) => number | null;
  /** The rows in order, for Up and Down: their ids and places. */
  rows: readonly RowDef[];
  /** The cue's row now (timeline.ts's rowOf). */
  row: string;
  /** The cue a layer up or down: the "before" of show.cue.move, or null when it is at that end. */
  layer: (dir: 1 | -1) => string | null;
  /** The plate's own measure (useMeasure): what is drawn is what is measured. */
  measure: (s: string) => number;
  /**
   * A cut name shown whole above its cue while it has the pointer or the keyboard (the stack's tip; review 1, S4). A
   * view, not a change: an inert cue's name is still shown.
   */
  nameTip: (t: Tip | null) => void;
  tipId: string;
}

/** A cue: its block in its own light, its plate, and, chosen, its four handles. */
function CueBlock({ cue, plays, clip = 0, box, quiet = false, base, pps, span, chosen, reason, register, onChoose, onOpen, measure, rowAt, laneTop, rows, row, layer, nameTip, tipId }: CueProps) {
  const { claim, guard, isDisabled, report } = useGated({ disabled: reason });
  const server = useMemo(() => timesOf(cue), [cue.at, cue.for, cue.fade_in, cue.fade_out, cue.place]);
  // One subject for this instance's life (decision 31): this cue of this show, keyed by both. Its own sender, made once and left when
  // it goes (keyed by both, so another cue or another show is another instance).
  const sender = useCueSender(base);
  const presses = useCuePresses(base);
  const setting = useSetting<CueDragValue>(server, { things: [], release: true, inert: isDisabled, send: (v, phase: Phase) => sender.set({ ...v }, phase) });
  const t = setting.value;
  const end = endOf(t, cue.end > cue.at ? cue.end : span);
  // While a drag holds times of its own the cue is drawn at them, in its lane.
  const x = setting.active ? Math.round(t.at * pps) : box.x;
  const w = setting.active ? Math.max(Math.round((end - t.at) * pps), 10) : box.w;
  const fi = setting.active ? Math.min(Math.round(t.fade_in * pps), w) : box.fadeIn;
  const fo = setting.active ? Math.min(Math.round(t.fade_out * pps), w - fi) : box.fadeOut;
  const ctx = (edge: CueEdge): CueCtx => ({ edge, from: setting.value, end: endOf(setting.value, cue.end > cue.at ? cue.end : span), limit: span, pps, place: cue.place, row, rowAt });
  // Moved to another row by a drag: drawn in that row's first lane until the change lands.
  const y = setting.active && t.place !== cue.place ? (laneTop(t.place) ?? box.y) : box.y;
  // Its button: the cue as drawn, reaching out to HIT_W when it is narrower (review 2, S2; timeline.ts lays lanes out by it).
  const reach = reachOf(x, w);
  // Its offer is the cue it shows (decision 34): a press chooses that cue, whatever is drawn here by the release.
  const choose = report('choose', (key: string) => onChoose(key), cue.key);
  // The keyboard's step of the cue or one of its handles: one completed change, through the same queue.
  useEffect(() => {
    register(cue.key, (el, e) => {
      const edge = (el.getAttribute('data-edge') ?? 'move') as CueEdge;
      const from = timesOf(cue);
      const up = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (up !== 0 && edge === 'move') {
        if (e.altKey) {
          // A layer up (Alt Up: nearer the top) or down: show.cue.move, a completed press.
          const before = layer(up < 0 ? 1 : -1);
          if (before !== null) void presses.move(before);
          return;
        }
        // The row above or below: the cue goes on that row's place, through the same queue as its drag.
        const i = rows.findIndex((r) => r.id === row) + up;
        const to = rows[i];
        if (to) setting.complete({ ...from, place: to.place });
        return;
      }
      const dt = nudge(e.key, e.shiftKey, e.altKey);
      if (dt) setting.complete({ ...cueTimes(from, cue.end > cue.at ? cue.end : span, edge, dt, span), place: from.place });
    });
    return () => register(cue.key, null);
  }, [cue, span, register, setting, rows, row, layer, presses]);
  // Its spoken name says its row too (FX4, T18), so a cue reached by Tab says where on the house it plays.
  const rowName = rows.find((r) => r.id === row)?.name ?? '';
  const name = `${cue.is_show ? `${cue.name}, ${W.aShow}${plays ? `, ${plays}` : ''}` : cue.name}${rowName ? `, ${W.onRow(rowName)}` : ''}`;
  // What is drawn is what was measured (review 1, M5): the plate's words, "a show" included, fitted to the cue as
  // drawn now, its width while a drag holds it too.
  // Scrolled partly under the row names, the name is fitted to the part in view and drawn from the names' edge (T44).
  // Chosen at the timeline's start, its start handle sits at its left edge: the name begins after it, fitted to the
  // room left (FX4b, TB23), never under it.
  const handleRoom = chosen && x < 6 ? HANDLE_ROOM : 0;
  const label = setting.active ? fit(plateWords(cue, plays), w - 2 * PLATE_PAD - handleRoom, measure) : clip > 0 ? fit(plateWords(cue, plays), w - clip - 2 * PLATE_PAD, measure) : handleRoom ? fit(plateWords(cue, plays), w - 2 * PLATE_PAD - handleRoom, measure) : box.label;
  const tip = label.cut ? name : undefined;
  const showTip = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    nameTip({ name, x: r.left + r.width / 2, y: r.top });
  };
  const hideTip = () => nameTip(null);
  useEffect(() => () => nameTip(null), [nameTip]);
  // While the cue has the keyboard, its tip follows it (FX4b, TB31): moved by keys to another time or row, the tip is
  // placed again at the cue and says its row now; a name that now fits has no tip.
  const btn = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const b = btn.current;
    if (!b || document.activeElement !== b) return;
    if (tip) showTip({ currentTarget: b });
    else nameTip(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y, tip]);
  return (
    <Guarded guard={guard}>
      <div
        className={cx(styles.cue, chosen && styles.chosen, setting.active && styles.moving)}
        style={vars({ '--x': `${x}px`, '--w': `${w}px`, '--y': `${y}px`, '--h': `${box.h}px`, '--fi': `${fi}px`, '--fo': `${fo}px`, '--light': cueLight(cue.light ?? []), '--bx': `${reach.hitX - x}px`, '--bw': `${reach.hitW}px` })}
        data-cue-box={cue.key}
        data-at-start={x < 6 || undefined}
        data-moving={setting.active || undefined}
        data-quiet={quiet || undefined}
      >
        <span className={styles.light} aria-hidden="true" />
        <button
          type="button"
          ref={btn}
          className={styles.cueButton}
          data-show-part="cue"
          data-cue={cue.key}
          data-show-cue={cue.is_show || undefined}
          aria-label={name}
          aria-pressed={chosen}
          aria-describedby={chosen ? 'show-cue-times' : undefined}
          disabled={isDisabled}
          {...(tip
            ? { 'aria-describedby': chosen ? `show-cue-times ${tipId}` : tipId, onFocus: showTip, onBlur: hideTip, onPointerEnter: showTip, onPointerLeave: hideTip }
            : {})}
          onPointerDown={(e) => {
            choose();
            claim(e, { adapter: cueAdapter, ctx: ctx('move'), settings: [setting] });
          }}
          onClick={() => choose()}
          onDoubleClick={report('open', (c: typeof cue) => c.is_show && onOpen(c), cue)}
        >
          {label.text !== null && (
            <span className={cx(text.m, styles.plate)} style={vars({ '--clip': `${clip > 0 && !setting.active ? clip : 0}px` })} data-plate>
              {cue.is_show && !label.cut ? (
                <>
                  {cue.name} <span className={styles.aShow}>{W.aShow}</span>
                  {plays && <span className={styles.aShow} data-plays>{` · ${plays}`}</span>}
                </>
              ) : (
                label.text
              )}
            </span>
          )}
        </button>
        {chosen && !isDisabled && (
          <>
            {(
              [
                ['start', W.start(cue.name), t.at, styles.hStart],
                ['end', W.end(cue.name), end, styles.hEnd],
                ['fadeIn', W.fadeInOf(cue.name), t.fade_in, styles.hFadeIn],
                ['fadeOut', W.fadeOutOf(cue.name), t.fade_out, styles.hFadeOut],
              ] as const
            ).map(([edge, label, value, cls]) => (
              <Handle key={edge} part={{ 'data-cue': cue.key }} edge={edge} label={label} value={value} span={span} className={cls} reason={reason} onDown={choose} ctx={() => ({ kind: 'cue', ctx: ctx(edge) })} setting={setting} />
            ))}
          </>
        )}
      </div>
    </Guarded>
  );
}
const Cue = memo(CueBlock);

interface ActProps {
  act: ShowViewAct;
  box: Layout['acts'][number];
  /** The version a first change names (send.ts's baseOf): its show's, while no copy of it is shown. */
  base: string;
  pps: number;
  span: number;
  chosen: boolean;
  reason: string | null;
  register: (key: string, n: ((el: Element, e: KeyboardEvent) => void) | null) => void;
  onChoose: (key: string) => void;
  /** A cut name shown whole above it (as a cue's). */
  nameTip: (t: Tip | null) => void;
  tipId: string;
}

/** An act, along the top: its name, and, chosen, its two ends to drag. */
function ActBlock({ act, box, base, pps, span, chosen, reason, register, onChoose, nameTip, tipId }: ActProps) {
  const { claim, guard, isDisabled, report } = useGated({ disabled: reason });
  const server = useMemo<ActTimes>(() => ({ at: act.at, for: act.for }), [act.at, act.for]);
  // One subject for this instance's life: this act of this show, keyed by both (decision 31).
  const sender = useActSender(base);
  const setting = useSetting<ActTimes>(server, { things: [], release: true, inert: isDisabled, send: (v, phase: Phase) => sender.set({ ...v }, phase) });
  const end = act.end > act.at ? act.end : span;
  const t = setting.value;
  const tEnd = setting.active ? (t.for > 0 ? t.at + t.for : end) : end;
  const x = setting.active ? Math.round(t.at * pps) : box.x;
  const w = setting.active ? Math.max(Math.round((tEnd - t.at) * pps), 1) : box.w;
  // Its offer is the act it shows (decision 34).
  const choose = report('choose', (key: string) => onChoose(key), act.key);
  const ctx = (edge: ActEdge) => ({ edge, from: setting.value, end, limit: span, pps });
  useEffect(() => {
    register(act.key, (el, e) => {
      const dt = nudge(e.key, e.shiftKey, e.altKey);
      if (!dt) return;
      const edge = (el.getAttribute('data-edge') ?? 'move') as ActEdge;
      setting.complete(actTimes({ at: act.at, for: act.for }, end, edge, dt, span));
    });
    return () => register(act.key, null);
  }, [act, end, span, register, setting]);
  return (
    <Guarded guard={guard}>
      <div className={cx(styles.act, chosen && styles.chosenAct)} style={vars({ '--x': `${x}px`, '--w': `${w}px` })} data-act-box={act.key}>
        <button
          type="button"
          className={styles.actButton}
          data-show-part="act"
          data-act={act.key}
          aria-label={`${W.actTitle} ${act.name}, ${clockText(act.at)}`}
          aria-pressed={chosen}
          disabled={isDisabled}
          {...(box.label.cut
            ? {
                'aria-describedby': tipId,
                onFocus: (e: { currentTarget: Element }) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  nameTip({ name: act.name, x: r.left + r.width / 2, y: r.top });
                },
                onBlur: () => nameTip(null),
                onPointerEnter: (e: { currentTarget: Element }) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  nameTip({ name: act.name, x: r.left + r.width / 2, y: r.top });
                },
                onPointerLeave: () => nameTip(null),
              }
            : {})}
          onPointerDown={(e) => {
            choose();
            claim(e, { adapter: actAdapter, ctx: ctx('move'), settings: [setting] });
          }}
          onClick={() => choose()}
        >
          {box.label.text !== null && <span className={cx(text.m, styles.actName)}>{box.label.text}</span>}
        </button>
        {chosen && !isDisabled && (
          <>
            {(['start', 'end'] as const).map((edge) => (
              <Handle
                key={edge}
                part={{ 'data-act': act.key }}
                edge={edge}
                label={edge === 'start' ? W.start(act.name) : W.end(act.name)}
                value={edge === 'start' ? t.at : tEnd}
                span={span}
                className={edge === 'start' ? styles.hStart : styles.hEnd}
                reason={reason}
                onDown={choose}
                ctx={() => ({ kind: 'act', ctx: ctx(edge) })} setting={setting}
              />
            ))}
          </>
        )}
      </div>
    </Guarded>
  );
}
const Act = memo(ActBlock);

export interface TimelineProps {
  draft: View;
  site: SitePart;
  rows: readonly RowDef[];
  /** The zoom factor over fitting `scale` (view state, timeline.ts's zooms). */
  zoom: number;
  /**
   * The span, in seconds, the zoom is relative to (FX4, T22): the show's span as it was when the editor opened or was
   * last fitted, so a cue added past the end makes the timeline longer, never denser.
   */
  scale: number;
  /** Told the room the timeline has, for the zoom's steps. */
  onRoom: (px: number) => void;
  chosen: Chosen;
  onChoose: (c: Chosen) => void;
  /** The row a look added from Looks goes on (its id). */
  row: string;
  onRow: (id: string) => void;
  /** Why nothing here can be changed now, or null. */
  reason: string | null;
  /** The playhead's moment now (from the rehearsal clock), read each frame. */
  timeNow: () => number;
  playing: boolean;
  /** A look dropped on a row at a moment. */
  addDropped: (look: string, at: number, row: RowDef) => void;
  onOpen: (cue: ShowViewCue) => void;
  /** What the editor's keys ask of it. */
  keysRef: RefObject<TimelineKeys | null>;
  /** When the timeline has no cues: the line inside it. */
  empty?: ReactNode;
  /** Where the show around moves on, inside a show shorter there than this one (review 2, S5): a line, the cues after it quiet. */
  movesOn?: number | null;
  /** How much of a show placed as a cue plays, when not all of it (FX4, T17), or null. */
  playsOf?: (cue: ShowViewCue) => string | null;
}

export function Timeline({ draft, site, rows, zoom, scale, onRoom, chosen, onChoose, row, onRow, reason, timeNow, playing, addDropped, onOpen, keysRef, empty, movesOn = null, playsOf = () => null }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLSpanElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const measure = useMeasure(probe);
  const tipId = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const [room, setRoom] = useState(800);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = Math.max(el.clientWidth - NAMES_W - 24, 200);
      setRoom(r);
      onRoom(r);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onRoom]);

  // The scale changes only by Zoom, a fit, or the room the window gives (FX4, T22), never by what the show holds.
  const pps = (Math.max(room, 1) / Math.max(scale, 1)) * zoom;
  // Where each cue was as last drawn, so adding or taking out one moves no other (T23): kept from the commit.
  const lanesRef = useRef<ReadonlyMap<string, { row: string; lane: number }> | undefined>(undefined);
  const lay = useMemo(
    () =>
      layout({
        prev: lanesRef.current,
        minSpan: scale,
        rows,
        site,
        length: draft.length,
        pps,
        measure,
        cues: draft.cues.map((c) => ({ key: c.key, name: plateWords(c, playsOf(c)), at: c.at, end: c.end, fadeIn: c.fade_in, fadeOut: c.fade_out, place: c.place })),
        acts: draft.acts.map((a) => ({ key: a.key, name: a.name, at: a.at, end: a.end })),
      }),
    [rows, site, draft, pps, measure, playsOf, scale],
  );
  useLayoutEffect(() => {
    lanesRef.current = new Map(lay.cues.map((c) => [c.key, { row: c.row, lane: c.lane }]));
  }, [lay]);
  // The show's span as drawn: its length, or past its last moment for a show that never ends.
  const span = lay.span;

  const base = baseOf(draft);
  // The editor is keyed by its show (ShowEditor's Editing): this is that show's rehearsal for its whole life.
  const scrub = useScrubSender();

  // The keys' steps: each cue and act registers how it moves.
  const nudgers = useRef(new Map<string, (el: Element, e: KeyboardEvent) => void>());
  const register = useCallback((key: string, n: ((el: Element, e: KeyboardEvent) => void) | null) => {
    if (n) nudgers.current.set(key, n);
    else nudgers.current.delete(key);
  }, []);

  // The playhead: its scrub (a press on the ruler or on the playhead: Ruler and Playhead) and its keys.
  const origin = () => (lanes.current?.getBoundingClientRect().left ?? 0);
  const scrubSetting: HeldSetting<{ at: number }> = useSetting<{ at: number }>({ at: 0 }, { things: [], inert: reason !== null, send: (v, phase) => scrub.set({ ...v }, phase) });
  const scrubCtx = { origin, pps, span };
  // The row under a pointer, read from the rows as drawn now (they scroll); the top of a row's first lane; the cue a
  // layer up or down in the show's order (bottom first): the "before" show.cue.move takes ("" is the top).
  const rowAt = useCallback((y: number) => {
    for (const el of lanes.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []) {
      const r = el.getBoundingClientRect();
      if (y >= r.top && y < r.bottom) {
        const id = el.getAttribute('data-row');
        const def = rows.find((x) => x.id === id);
        return def ? { id: def.id, place: def.place } : null;
      }
    }
    return null;
  }, [rows]);
  const laneTop = useCallback((place: string) => {
    const r = lay.rows.find((x) => x.id === rowOf(site, place));
    return r ? r.y + Math.round((r.height - r.lanes * LANE) / 2) + Math.round((LANE - CUE_H) / 2) : null;
  }, [lay, site]);
  const order = draft.cues.map((c) => c.key);
  const layerOf = (key: string, dir: 1 | -1): string | null => {
    const i = order.indexOf(key);
    if (dir > 0) return i + 1 >= order.length ? null : (order[i + 2] ?? '');
    return i <= 0 ? null : (order[i - 1] as string);
  };
  useLayoutEffect(() => {
    keysRef.current = {
      nudge(el, e) {
        const key = el.getAttribute('data-cue') ?? el.getAttribute('data-act');
        if (key) nudgers.current.get(key)?.(el, e);
      },
      seek(dt) {
        const at = Math.min(Math.max(Math.round((timeNow() + dt) * 10) / 10, 0), span);
        scrubSetting.complete({ at });
      },
    };
  });

  // The playhead is drawn each frame from the rehearsal clock (a moment held by a scrub while it lasts), never through React.
  const scrubbing = scrubSetting.active;
  const held = scrubSetting.value.at;
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const t = scrubbing ? held : timeNow();
      const x = Math.round(t * pps);
      gridRef.current?.style.setProperty('--at', `${x}px`);
      line.current?.setAttribute('aria-valuenow', String(Math.round(t * 10) / 10));
      line.current?.setAttribute('aria-valuetext', clockText(t, true));
      // Playing past the right edge: the timeline follows it (view only).
      const sc = scroller.current;
      if (playing && !scrubbing && sc && x + NAMES_W > sc.scrollLeft + sc.clientWidth - 16) sc.scrollLeft = x;
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [pps, timeNow, playing, scrubbing, held]);

  // Zooming keeps the chosen cue, else the playhead, where it was on the screen (FX4, T33): the moment under it is
  // kept at the same distance from the timeline's left edge as the scale changes.
  const zoomRef = useRef({ pps, at: 0 });
  const chosenAt = chosen?.kind === 'cue' ? (lay.cues.find((c) => c.key === chosen.key)?.x ?? null) : null;
  useLayoutEffect(() => {
    const sc = scroller.current;
    const was = zoomRef.current;
    if (sc && was.pps !== pps && was.pps > 0) {
      const t = chosenAt !== null ? chosenAt / pps : timeNow();
      const onScreen = t * was.pps - was.at;
      sc.scrollLeft = Math.max(0, t * pps - onScreen);
    }
    zoomRef.current = { pps, at: sc?.scrollLeft ?? 0 };
  }, [pps, chosenAt, timeNow]);
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const keep = () => {
      zoomRef.current = { ...zoomRef.current, at: sc.scrollLeft };
    };
    sc.addEventListener('scroll', keep, { passive: true });
    return () => sc.removeEventListener('scroll', keep);
  }, []);
  // A cue just added or moved (the chosen one, where it now is) is brought into view, clear of the ruler at the top and
  // the row names at the left, which stay over the rows (T33). Nothing moves when it is in view already.
  const chosenBox = chosen?.kind === 'cue' ? (lay.cues.find((c) => c.key === chosen.key) ?? null) : null;
  const boxKey = chosenBox ? `${chosenBox.key}:${chosenBox.x}:${chosenBox.y}:${chosenBox.w}` : '';
  useLayoutEffect(() => {
    const sc = scroller.current;
    if (!sc || !chosenBox) return;
    const headH = head.current?.offsetHeight ?? 0;
    const left = sc.scrollLeft;
    const top = sc.scrollTop;
    // Its start in view, what comes before it kept in sight; a cue longer than the view runs off the right (TB21).
    const to = scrollToStart(chosenBox.x, left, sc.clientWidth - NAMES_W);
    if (to !== null) sc.scrollLeft = to;
    const y0 = headH + chosenBox.y;
    const y1 = y0 + chosenBox.h;
    if (y0 < top + headH + 8) sc.scrollTop = Math.max(0, y0 - headH - 8);
    else if (y1 > top + sc.clientHeight - 8) sc.scrollTop = y1 - sc.clientHeight + 8;
    // Only when the chosen cue or where it is drawn changes, never as the person scrolls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxKey]);

  // How far the rows are scrolled sideways, once a frame at most: a cue crossing the names' edge fits its name to what
  // is in view (T44). Only those cues draw again.
  const [scrolled, setScrolled] = useState(0);
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    let raf = 0;
    const read = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setScrolled(sc.scrollLeft));
    };
    sc.addEventListener('scroll', read, { passive: true });
    return () => {
      sc.removeEventListener('scroll', read);
      cancelAnimationFrame(raf);
    };
  }, []);

  // A press on the ruler or the line puts the keyboard on the playhead without moving the view (FX4, T7).
  const focusPlayhead = useCallback(() => line.current?.focus({ preventScroll: true }), []);

  // A look dragged from Looks onto a row: a new cue at the moment it is dropped.
  // While a look is dragged over a row, that row is marked and the moment it would start at is shown; on leaving, both
  // go (FX4, T15). The drag stays the browser's own (decision 29's addendum): this is only what it is over.
  const [over, setOver] = useState<{ row: string; at: number } | null>(null);
  useEffect(() => {
    const gone = () => setOver(null);
    window.addEventListener('dragend', gone);
    window.addEventListener('drop', gone);
    return () => {
      window.removeEventListener('dragend', gone);
      window.removeEventListener('drop', gone);
    };
  }, []);
  const dropOn = (r: RowDef) => ({
    onDragOver: (e: DragEvent) => {
      if (reason === null && e.dataTransfer.types.includes(LOOK_DRAG)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        const at = Math.round(momentAt(e.clientX, { origin, pps, span }) * 10) / 10;
        setOver((o) => (o && o.row === r.id && o.at === at ? o : { row: r.id, at }));
      }
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver((o) => (o?.row === r.id ? null : o));
    },
    onDrop: (e: DragEvent) => {
      setOver(null);
      const id = e.dataTransfer.getData(LOOK_DRAG);
      if (!id || reason !== null) return;
      e.preventDefault();
      onRow(r.id);
      addDropped(id, momentAt(e.clientX, { origin, pps, span }), r);
    },
  });
  const unchoose = (e: MouseEvent) => {
    if (e.target === e.currentTarget) onChoose(null);
  };

  const cueOf = useMemo(() => new Map(draft.cues.map((c) => [c.key, c])), [draft.cues]);
  const actOf = useMemo(() => new Map(draft.acts.map((a) => [a.key, a])), [draft.acts]);
  const contentW = lay.width + 24;

  return (
    <div className={styles.timeline} data-timeline data-pps={pps.toFixed(3)}>
      <span ref={probe} className={cx(text.m, styles.plate, styles.probe)} aria-hidden="true">
        x
      </span>
      {/* Each cue is a Tab stop; this goes past them all (FX4, T18). */}
      <a
        href="#after-timeline"
        className={cx(text.m, styles.skip)}
        data-skip-timeline
        onClick={(e) => {
          e.preventDefault();
          after.current?.focus();
        }}
      >
        {W.skipTimeline}
      </a>
      <div ref={scroller} className={styles.scroller} tabIndex={0} data-show-part="timeline" aria-label={W.timelineName} data-scroller>
        <div ref={gridRef} className={styles.grid} style={vars({ '--content': `${contentW}px`, '--names': `${NAMES_W}px`, '--rows': `${lay.height}px` })}>
          <div ref={head} className={styles.head}>
            <div className={styles.corner} />
            <div className={styles.band}>
              <div className={styles.acts} onClick={unchoose}>
                {lay.acts.map((b) => {
                  const a = actOf.get(b.key);
                  return a ? (
                    // One instance per act (decision 31): its own subject, sender and setting.
                    <Subject key={b.key} kind="act" id={b.key}>
                      <Act act={a} box={b} base={base} pps={pps} span={lay.span} chosen={chosen?.kind === 'act' && chosen.key === b.key} reason={reason} register={register} onChoose={(k) => onChoose({ kind: 'act', key: k })} nameTip={setTip} tipId={tipId} />
                    </Subject>
                  ) : null;
                })}
              </div>
              <Ruler ticks={lay.ticks} reason={reason} setting={scrubSetting} ctx={scrubCtx} focus={focusPlayhead} knobRef={line} span={lay.span} width={lay.width} onKey={(key) => {
                const at = playheadKey(key, timeNow(), Math.min(draft.length > 0 ? draft.length : lay.span, lay.span), draft.acts);
                if (at !== null) scrubSetting.complete({ at: Math.round(at * 10) / 10 });
              }} />
            </div>
          </div>
          <div className={styles.body}>
            <div className={styles.names}>
              {lay.rows.map((r) => (
                <div key={r.id} className={cx(styles.rowName, r.id === row && styles.rowTarget)} style={vars({ '--y': `${r.y}px`, '--h': `${r.height}px` })} data-row-name={r.id}>
                  <span className={text.b}>{r.name}</span>
                </div>
              ))}
            </div>
            <div ref={lanes} className={styles.lanes} onClick={unchoose}>
              {lay.rows.map((r) => (
                <div key={r.id} className={cx(styles.row, over?.row === r.id && styles.rowOver)} style={vars({ '--y': `${r.y}px`, '--h': `${r.height}px` })} data-row={r.id} data-drop-over={over?.row === r.id || undefined} onClick={unchoose} {...dropOn(r)} />
              ))}
              {over && lay.rows.find((r) => r.id === over.row) && (
                <div className={styles.dropAt} style={vars({ '--x': `${Math.round(over.at * pps)}px`, '--y': `${lay.rows.find((r) => r.id === over.row)!.y}px`, '--h': `${lay.rows.find((r) => r.id === over.row)!.height}px` })} data-drop-at={over.at} aria-hidden="true">
                  <span className={cx(text.m, styles.dropTime)}>{clockText(over.at, true)}</span>
                </div>
              )}
              {lay.cues.map((b) => {
                const c = cueOf.get(b.key);
                return c ? (
                  // One instance per cue (decision 31): its own subject, sender, setting and handles.
                  <Subject key={b.key} kind="cue" id={b.key}>
                    <Cue cue={c} plays={playsOf(c)} clip={scrolled > b.x && scrolled < b.x + b.w ? Math.round(scrolled - b.x) : 0} box={b} quiet={movesOn !== null && c.at >= movesOn - 1e-9} base={base} pps={pps} span={lay.span} chosen={chosen?.kind === 'cue' && chosen.key === b.key} reason={reason} register={register} onChoose={(k) => onChoose({ kind: 'cue', key: k })} onOpen={onOpen} measure={measure} rowAt={rowAt} laneTop={laneTop} rows={rows} row={b.row} layer={(dir) => layerOf(b.key, dir)} nameTip={setTip} tipId={tipId} />
                  </Subject>
                ) : null;
              })}
              {draft.cues.length === 0 && empty && <div className={styles.empty}>{empty}</div>}
              {movesOn !== null && <div className={styles.movesOn} style={vars({ '--x': `${Math.round(movesOn * pps)}px` })} role="img" aria-label={W.movesOnLine} data-moves-on={movesOn} />}
            </div>
          </div>
          <Playhead reason={reason} setting={scrubSetting} ctx={scrubCtx} focus={focusPlayhead} />
          {/* The rows go on under the window's foot (FX4b, TB2: the frame does not give): d-show's fade says so. Held
              at the scroller's foot while there is more below, it comes to rest under the last row at the end. */}
          <div className={styles.moreBelow} aria-hidden="true" data-rows-fade />
        </div>
      </div>
      <span ref={after} id="after-timeline" tabIndex={-1} className={styles.probe} data-after-timeline>
        {W.afterTimeline}
      </span>
      {tip && (
        <div role="tooltip" id={tipId} className={cx(text.m, styles.cueTip)} style={vars({ '--tx': `${tip.x}px`, '--ty': `${tip.y}px` })} data-cue-tip>
          {tip.name}
        </div>
      )}
      {/* The chosen cue's times, said to assistive technology from its block. */}
      <span id="show-cue-times" className={styles.probe}>
        {chosen?.kind === 'cue' && cueOf.get(chosen.key) ? `${clockText(cueOf.get(chosen.key)!.at, true)} to ${clockText(cueOf.get(chosen.key)!.end, true)}` : ''}
      </span>
    </div>
  );
}


/**
 * A handle of the chosen cue or act: a control of its own, so when it goes (another cue chosen, the cue taken out)
 * its press ends with it (useGated's unmount), whatever the pointer is doing. It feeds its cue's or act's setting.
 */
function Handle({ part, edge, label, value, span, className, reason, onDown, ctx, setting }: {
  part: Record<string, string>;
  edge: string;
  label: string;
  value: number;
  span: number;
  className: string | undefined;
  reason: string | null;
  onDown: () => void;
  /** The drag's context, read at the press: a cue's (cueAdapter) or an act's (actAdapter). */
  ctx: () => { kind: 'cue'; ctx: CueCtx } | { kind: 'act'; ctx: ActCtx };
  /** The cue's or act's setting, which the drag feeds. */
  setting: Setting<CueTimes> | Setting<ActTimes>;
}) {
  const { claim, guard, report } = useGated({ disabled: reason });
  const down = report('down', onDown);
  return (
    <Guarded guard={guard}>
      <span
        role="slider"
        tabIndex={0}
        className={cx(styles.handle, className)}
        data-show-part="handle"
        {...part}
        data-edge={edge}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={span}
        aria-valuenow={Math.round(value * 10) / 10}
        aria-valuetext={clockText(value, true)}
        onPointerDown={(e) => {
          down();
          const c = ctx();
          if (c.kind === 'cue') claim(e, { adapter: cueAdapter, ctx: c.ctx, settings: [setting] });
          else claim(e, { adapter: actAdapter, ctx: c.ctx, settings: [setting] });
        }}
      />
    </Guarded>
  );
}

/** The room a chosen cue's start handle takes at the timeline's start (Timeline.module.css, .handle: 10 px, and a gap). */
const HANDLE_ROOM = 12;

/** A slider's own keys the playhead takes (FX4b, TB35: playhead.ts, playheadKey). */
const SLIDER_KEYS = new Set(['Home', 'End', 'PageUp', 'PageDown']);

/** The ruler: its marks, and a press on it scrubs the playhead (the one press, scrubAdapter). */
function Ruler({ ticks, reason, setting, ctx, focus, knobRef, span, width, onKey }: { ticks: Layout['ticks']; reason: string | null; setting: HeldSetting<{ at: number }>; ctx: ScrubCtx; focus: () => void; knobRef: RefObject<HTMLDivElement | null>; span: number; width: number; /** A slider's own keys: Home, End, Page Up, Page Down (FX4b, TB35). */ onKey: (key: string) => void }) {
  const { claim, guard, isDisabled, report, keyed } = useGated({ disabled: reason });
  report('playheadKey', onKey);
  return (
    <Guarded guard={guard}>
      <div
        className={styles.ruler}
        data-ruler
        onPointerDown={(e) => {
          claim(e, { adapter: scrubAdapter, ctx, settings: [setting], focus });
        }}
      >
        {/* The playhead for the keyboard: a slider in the ruler, which stays at the top while the rows scroll, so focus on
            it never scrolls the rows (FX4, T7); its arrows seek. */}
        {/* Its own layer in the ruler: the playhead runs behind every label by design (the labels are drawn over it). */}
        <span className={styles.knobLayer}>
        <div
          ref={knobRef}
          className={styles.knob}
          role="slider"
          tabIndex={0}
          data-show-part="playhead"
          data-playhead
          aria-label={W.playhead}
          aria-valuemin={0}
          aria-valuemax={span}
          aria-disabled={isDisabled || undefined}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey || e.altKey || !SLIDER_KEYS.has(e.key)) return;
            e.preventDefault();
            keyed(e, 'playheadKey', e.key);
          }}
        />
        </span>
        {ticks.map((t, i) => (
          // The last label, at the timeline's end, is drawn to the left of its mark, whole (FX4, T39).
          <span key={t.x} className={cx(text.m, styles.tick, i === ticks.length - 1 && t.x > width - 56 && styles.tickEnd)} style={vars({ '--x': `${t.x}px` })} data-tick-end={(i === ticks.length - 1 && t.x > width - 56) || undefined}>
            {t.text}
          </span>
        ))}
      </div>
    </Guarded>
  );
}

/** The playhead's line, from the ruler down through every row: a press on it scrubs (the keyboard's is the ruler's knob). */
function Playhead({ reason, setting, ctx, focus }: { reason: string | null; setting: HeldSetting<{ at: number }>; ctx: ScrubCtx; focus: () => void }) {
  const { claim, guard } = useGated({ disabled: reason });
  return (
    <Guarded guard={guard}>
      <div
        className={styles.playhead}
        aria-hidden="true"
        onPointerDown={(e) => {
          claim(e, { adapter: scrubAdapter, ctx, settings: [setting], focus });
        }}
      />
    </Guarded>
  );
}

/** nudgeOf is a key's step on the timeline, by its modifiers (drags.ts's nudge). */
export function nudgeOf(e: KeyboardEvent): number {
  return nudge(e.key, e.shiftKey, e.altKey);
}
