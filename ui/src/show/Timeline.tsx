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
import type { ShowDraft, ShowDraftAct, ShowDraftCue } from '../api/types.gen.ts';
import type { Sender } from '../api/sender.ts';
import { Guarded, useGated } from '../kit/control.tsx';
import { useSetting, type HeldSetting, type Phase, type Setting } from '../kit/useSetting.ts';
import { LOOK_DRAG } from '../studio/LooksPanel.tsx';
import { parseColor, cssColor } from '../styles/color.ts';
import { vars } from '../styles/vars.ts';
import { cx } from '../styles/cx.ts';
import text from '../styles/type.module.css';
import { actAdapter, actTimes, cueAdapter, cueTimes, momentAt, nudge, scrubAdapter, type CueDragValue, type ActCtx, type ActEdge, type ActTimes, type CueCtx, type CueEdge, type CueTimes, type ScrubCtx } from './drags.ts';
import { actSender, cueSender, moveCue, refOf, scrubSender, type ShowRef } from './send.ts';
import { clockText, CUE_H, fit, LANE, layout, PLATE_PAD, rowOf, type Layout, type RowDef, type SitePart } from './timeline.ts';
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

/** A draft whose cues and acts are lists (the wire's always are; its type allows null). */
export type Draft = ShowDraft & { cues: ShowDraftCue[]; acts: ShowDraftAct[] };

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

/** plateWords is what a cue's plate says, whole: its name, and "a show" after a show's (measured and drawn the same). */
const plateWords = (c: Pick<ShowDraftCue, 'name' | 'is_show'>) => (c.is_show ? `${c.name} ${W.aShow}` : c.name);

/** A cue's times as its drags and keys hold them. */
const timesOf = (c: ShowDraftCue): CueDragValue => ({ at: c.at, for: c.for, fade_in: c.fade_in, fade_out: c.fade_out, place: c.place });
const endOf = (t: CueTimes, end: number) => (t.for > 0 ? t.at + t.for : end);

/** cueLight is a cue's own light as a gradient, left to right (ShowDraftCue.light). */
function cueLight(light: readonly string[]): string {
  const cols = light.map((c) => parseColor(c)).filter((c): c is NonNullable<typeof c> => c !== null).map((c) => cssColor(c.r, c.g, c.b));
  if (cols.length === 0) return cssColor(140, 140, 150);
  if (cols.length === 1) return `linear-gradient(90deg, ${cols[0]}, ${cols[0]})`;
  return `linear-gradient(90deg, ${cols.join(', ')})`;
}

/** useMeasure measures a name as a cue's plate draws it, from the plate's own font. */
function useMeasure(probe: RefObject<HTMLElement | null>): (s: string) => number {
  const [font, setFont] = useState('');
  useLayoutEffect(() => {
    const el = probe.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    setFont(`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`);
  }, [probe]);
  // Fonts load after first paint: measure again once they have.
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => {
      const el = probe.current;
      if (!alive || !el) return;
      const cs = getComputedStyle(el);
      setFont(`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily} `);
    });
    return () => {
      alive = false;
    };
  }, [probe]);
  return useMemo(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx || !font) return (s: string) => [...s].length * 8;
    ctx.font = font.trim();
    const cache = new Map<string, number>();
    return (s: string) => {
      let w = cache.get(s);
      if (w === undefined) {
        w = Math.ceil(ctx.measureText(s).width);
        cache.set(s, w);
      }
      return w;
    };
  }, [font]);
}

interface CueProps {
  cue: ShowDraftCue;
  box: Layout['cues'][number];
  show: ShowRef;
  pps: number;
  span: number;
  chosen: boolean;
  reason: string | null;
  register: (key: string, n: ((el: Element, e: KeyboardEvent) => void) | null) => void;
  onChoose: (key: string) => void;
  onOpen: (cue: ShowDraftCue) => void;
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
function CueBlock({ cue, box, show, pps, span, chosen, reason, register, onChoose, onOpen, measure, rowAt, laneTop, rows, row, layer, nameTip, tipId }: CueProps) {
  const { claim, guard, isDisabled, report } = useGated({ disabled: reason });
  const server = useMemo(() => timesOf(cue), [cue.at, cue.for, cue.fade_in, cue.fade_out, cue.place]);
  // One subject for this instance's life (decision 31): this cue of this show, keyed by both. Its own sender, made once and left when
  // it goes (keyed by both, so another cue or another show is another instance).
  const sender = useOwnSender(() => cueSender(show, cue.key));
  const setting = useSetting<CueDragValue>(server, { release: true, inert: isDisabled, send: (v, phase: Phase) => sender.set({ ...v }, phase) });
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
  const choose = report(() => onChoose(cue.key));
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
          if (before !== null) void moveCue(show, cue.key, before);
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
  }, [cue, span, register, setting, rows, row, layer, show]);
  const name = cue.is_show ? `${cue.name}, ${W.aShow}` : cue.name;
  // What is drawn is what was measured (review 1, M5): the plate's words, "a show" included, fitted to the cue as
  // drawn now, its width while a drag holds it too.
  const label = setting.active ? fit(plateWords(cue), w - 2 * PLATE_PAD, measure) : box.label;
  const tip = label.cut ? name : undefined;
  const showTip = (e: { currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    nameTip({ name, x: r.left + r.width / 2, y: r.top });
  };
  const hideTip = () => nameTip(null);
  useEffect(() => () => nameTip(null), [nameTip]);
  return (
    <Guarded guard={guard}>
      <div
        className={cx(styles.cue, chosen && styles.chosen, setting.active && styles.moving)}
        style={vars({ '--x': `${x}px`, '--w': `${w}px`, '--y': `${y}px`, '--h': `${box.h}px`, '--fi': `${fi}px`, '--fo': `${fo}px`, '--light': cueLight(cue.light ?? []) })}
        data-cue-box={cue.key}
        data-moving={setting.active || undefined}
      >
        <span className={styles.light} aria-hidden="true" />
        <button
          type="button"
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
          onDoubleClick={report(() => cue.is_show && onOpen(cue))}
        >
          {label.text !== null && (
            <span className={cx(text.m, styles.plate)} data-plate>
              {cue.is_show && !label.cut ? (
                <>
                  {cue.name} <span className={styles.aShow}>{W.aShow}</span>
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
  act: ShowDraftAct;
  box: Layout['acts'][number];
  show: ShowRef;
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
function ActBlock({ act, box, show, pps, span, chosen, reason, register, onChoose, nameTip, tipId }: ActProps) {
  const { claim, guard, isDisabled, report } = useGated({ disabled: reason });
  const server = useMemo<ActTimes>(() => ({ at: act.at, for: act.for }), [act.at, act.for]);
  // One subject for this instance's life: this act of this show, keyed by both (decision 31).
  const sender = useOwnSender(() => actSender(show, act.key));
  const setting = useSetting<ActTimes>(server, { release: true, inert: isDisabled, send: (v, phase: Phase) => sender.set({ ...v }, phase) });
  const end = act.end > act.at ? act.end : span;
  const t = setting.value;
  const tEnd = setting.active ? (t.for > 0 ? t.at + t.for : end) : end;
  const x = setting.active ? Math.round(t.at * pps) : box.x;
  const w = setting.active ? Math.max(Math.round((tEnd - t.at) * pps), 1) : box.w;
  const choose = report(() => onChoose(act.key));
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
  draft: Draft;
  site: SitePart;
  rows: readonly RowDef[];
  /** The zoom factor over fitting the whole show (view state, timeline.ts's zooms). */
  zoom: number;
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
  onOpen: (cue: ShowDraftCue) => void;
  /** What the editor's keys ask of it. */
  keysRef: RefObject<TimelineKeys | null>;
  /** When the timeline has no cues: the line inside it. */
  empty?: ReactNode;
}

export function Timeline({ draft, site, rows, zoom, onRoom, chosen, onChoose, row, onRow, reason, timeNow, playing, addDropped, onOpen, keysRef, empty }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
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

  const span = useMemo(() => {
    const length = draft.length;
    if (length > 0) return length;
    let last = 0;
    for (const c of draft.cues) last = Math.max(last, c.at, c.end);
    for (const a of draft.acts) last = Math.max(last, a.at, a.end);
    return last + 30;
  }, [draft]);
  const pps = (Math.max(room, 1) / Math.max(span, 1)) * zoom;
  const lay = useMemo(
    () =>
      layout({
        rows,
        site,
        length: draft.length,
        pps,
        measure,
        cues: draft.cues.map((c) => ({ key: c.key, name: plateWords(c), at: c.at, end: c.end, fadeIn: c.fade_in, fadeOut: c.fade_out, place: c.place })),
        acts: draft.acts.map((a) => ({ key: a.key, name: a.name, at: a.at, end: a.end })),
      }),
    [rows, site, draft, pps, measure],
  );

  const ref = useMemo(() => refOf(draft), [draft.draft, draft.show]);
  // The editor is keyed by its show (ShowEditor's Editing): this is that show's rehearsal for its whole life.
  const scrub = useOwnSender(() => scrubSender(ref));

  // The keys' steps: each cue and act registers how it moves.
  const nudgers = useRef(new Map<string, (el: Element, e: KeyboardEvent) => void>());
  const register = useCallback((key: string, n: ((el: Element, e: KeyboardEvent) => void) | null) => {
    if (n) nudgers.current.set(key, n);
    else nudgers.current.delete(key);
  }, []);

  // The playhead: its scrub (a press on the ruler or on the playhead: Ruler and Playhead) and its keys.
  const origin = () => (lanes.current?.getBoundingClientRect().left ?? 0);
  const scrubSetting: HeldSetting<{ at: number }> = useSetting<{ at: number }>({ at: 0 }, { inert: reason !== null, send: (v, phase) => scrub.set({ ...v }, phase) });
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

  // A look dragged from Looks onto a row: a new cue at the moment it is dropped.
  const dropOn = (r: RowDef) => ({
    onDragOver: (e: DragEvent) => {
      if (reason === null && e.dataTransfer.types.includes(LOOK_DRAG)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    },
    onDrop: (e: DragEvent) => {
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
      <div ref={scroller} className={styles.scroller} tabIndex={0} data-show-part="timeline" aria-label={W.timelineName} data-scroller>
        <div ref={gridRef} className={styles.grid} style={vars({ '--content': `${contentW}px`, '--names': `${NAMES_W}px`, '--rows': `${lay.height}px` })}>
          <div ref={head} className={styles.head}>
            <div className={styles.corner} />
            <div className={styles.band}>
              <div className={styles.acts} onClick={unchoose}>
                {lay.acts.map((b) => {
                  const a = actOf.get(b.key);
                  return a ? <Act key={`${ref.show}/${b.key}`} act={a} box={b} show={ref} pps={pps} span={lay.span} chosen={chosen?.kind === 'act' && chosen.key === b.key} reason={reason} register={register} onChoose={(k) => onChoose({ kind: 'act', key: k })} nameTip={setTip} tipId={tipId} /> : null;
                })}
              </div>
              <Ruler ticks={lay.ticks} reason={reason} setting={scrubSetting} ctx={scrubCtx} focus={() => line.current?.focus()} />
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
                <div key={r.id} className={styles.row} style={vars({ '--y': `${r.y}px`, '--h': `${r.height}px` })} data-row={r.id} onClick={unchoose} {...dropOn(r)} />
              ))}
              {lay.cues.map((b) => {
                const c = cueOf.get(b.key);
                return c ? <Cue key={`${ref.show}/${b.key}`} cue={c} box={b} show={ref} pps={pps} span={lay.span} chosen={chosen?.kind === 'cue' && chosen.key === b.key} reason={reason} register={register} onChoose={(k) => onChoose({ kind: 'cue', key: k })} onOpen={onOpen} measure={measure} rowAt={rowAt} laneTop={laneTop} rows={rows} row={b.row} layer={(dir) => layerOf(b.key, dir)} nameTip={setTip} tipId={tipId} /> : null;
              })}
              {draft.cues.length === 0 && empty && <div className={styles.empty}>{empty}</div>}
            </div>
          </div>
          <Playhead lineRef={line} span={lay.span} reason={reason} setting={scrubSetting} ctx={scrubCtx} />
        </div>
      </div>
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

/** useOwnSender is this instance's sender, made once for its one subject, and left when the instance goes (at layout cleanup). */
function useOwnSender(make: () => Sender): Sender {
  const ref = useRef<Sender | null>(null);
  ref.current ??= make();
  const s = ref.current;
  useLayoutEffect(() => () => s.leave(), [s]);
  return s;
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
  const down = report(onDown);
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

/** The ruler: its marks, and a press on it scrubs the playhead (the one press, scrubAdapter). */
function Ruler({ ticks, reason, setting, ctx, focus }: { ticks: Layout['ticks']; reason: string | null; setting: HeldSetting<{ at: number }>; ctx: ScrubCtx; focus: () => void }) {
  const { claim, guard } = useGated({ disabled: reason });
  return (
    <Guarded guard={guard}>
      <div
        className={styles.ruler}
        data-ruler
        onPointerDown={(e) => {
          claim(e, { adapter: scrubAdapter, ctx, settings: [setting], focus });
        }}
      >
        <span className={styles.knob} aria-hidden="true" />
        {ticks.map((t) => (
          <span key={t.x} className={cx(text.m, styles.tick)} style={vars({ '--x': `${t.x}px` })}>
            {t.text}
          </span>
        ))}
      </div>
    </Guarded>
  );
}

/** The playhead's line, from the ruler down through every row: a slider for the keyboard (its arrows seek), and a press on it scrubs. */
function Playhead({ lineRef, span, reason, setting, ctx }: { lineRef: RefObject<HTMLDivElement | null>; span: number; reason: string | null; setting: HeldSetting<{ at: number }>; ctx: ScrubCtx }) {
  const { claim, guard, isDisabled } = useGated({ disabled: reason });
  return (
    <Guarded guard={guard}>
      <div
        ref={lineRef}
        className={styles.playhead}
        role="slider"
        tabIndex={0}
        data-show-part="playhead"
        data-playhead
        aria-label={W.playhead}
        aria-valuemin={0}
        aria-valuemax={span}
        aria-disabled={isDisabled || undefined}
        onPointerDown={(e) => {
          claim(e, { adapter: scrubAdapter, ctx, settings: [setting], focus: () => lineRef.current?.focus() });
        }}
      />
    </Guarded>
  );
}

/** nudgeOf is a key's step on the timeline, by its modifiers (drags.ts's nudge). */
export function nudgeOf(e: KeyboardEvent): number {
  return nudge(e.key, e.shiftKey, e.altKey);
}
