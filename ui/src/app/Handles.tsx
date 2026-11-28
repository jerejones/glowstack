// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The travel handles on the house (slice D6, d-travel): the handle for the
// way the panel's look travels, drawn over the picture where the travel
// is (handles.ts says what each kind draws and what a drag or a key makes
// of it). The panel renders this into the house's overlay (HouseStage's
// onOverlay), so its one setting, the look's `mapping`, goes through the
// panel's one sender for its subject (decision 27): turning a handle is a
// change of the look being tried on, tryon.change, paced like any drag,
// and the try-on follows it (decision 30). On a look that is on, the first
// change makes this screen's edit of it (decision 28); nothing is sent when
// the handles appear or go.
//
// The picture and the handles: the overlay takes no pointer itself, only
// its grips do. A pointer-down on a grip is the grip's press, claimed at
// the grip's own onPointerDown (kit/press.ts, decision 29): the owner then
// delivers that pointer's later events to the drag's adapter (the kit's
// usePointerDrag, a pure reducer), and the press never reaches the canvas,
// which is under the overlay, not around it. A pointer-down beside a grip
// lands on the canvas, whose orbit (a view that sends nothing) turns the
// picture. So one pointer either turns a handle or turns the picture,
// never both. A tap on a strip while the look travels a route adds the
// strip to the route's end (the house's tap, StageAPI.onTap).
//
// The grips follow the picture: they are placed by projecting their points
// through the renderer, again whenever it says the picture moved (the
// camera turned, the canvas resized, another site shown), so a handle
// stays on its strips while the camera moves. Each grip is a slider for
// the keyboard (its arrows are its own, the key table's 'value' row): an
// arrow's turn handle turns it 5° (15° with Shift), a pin and a path's
// start move by the arrows, the upright arrow's switch flips down and up.
//
// One subject per instance (decision 31): the panel keys this by the look
// and the travel it shows, so another look or another travel is another
// instance, and nothing of one handle's press is carried to the next.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { apiURL, pageAPIBase } from '../api/base.ts';
import type { Values } from '../api/sender.ts';
import type { TravelPath } from '../api/types.gen.ts';
import type { StageAPI } from './HouseStage.tsx';
import { defined, Guarded, useGated } from '../kit/control.tsx';
import type { Point as ClientPoint } from '../kit/arbiter.ts';
import { usePointerDrag } from '../kit/usePointerDrag.ts';
import { SettingValue, type HeldSetting, type Phase } from '../kit/useSetting.ts';
import {
  addStrip, aroundArc, arrowAt, pathShown, switchAt, type AskedPath, type SwitchPlace, boundsOf, directionWords, HANDLE_WORDS as WORDS, pieceArrow, routeLabels, routeLine, waveFronts, modelOf, nearestNode, NUDGE, NUDGE_BIG, nudge, pinTo, stepNode, stripEnds,
  AT_PLACE, nearestLight, TURN_BIG, TURN_STEP, headingDef, turnAcross, turnBy, verticalDef, withCenter, withOrigin, type Def, type Spans, type Lens, type Lights, type Model, type NodeAt, type Point, type Vec,
} from './handles.ts';
import { homeLength } from '../kit/units.ts';
import styles from './Handles.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { useValueThings } from '../kit/members.ts';
import { Icon } from '../kit/Icon.tsx';

export interface HandlesProps {
  /** The house's overlay, over its canvas, and what the picture can be asked. */
  el: HTMLElement;
  stage: StageAPI;
  /** The travel's definition as the server has it now (the look's own not saved, or the saved travel's). */
  def: Def;
  nodes: readonly NodeAt[];
  /** The panel's one sender: a handle's change is the look's `mapping`. */
  set: (values: Values, phase: Phase) => void;
  /** Disabled, and why (the panel says it). */
  disabled: string | null;
  /** The look's speed in words ("2 m/s"), for the label beside the handle; null when it has none. */
  speed: string | null;
  /** The site generation shown: a path solved in another is not drawn (review 4, S2). */
  gen: number;
  /** Whether a roofline's path is drawn as its cue (the studio's); Travel paths draws the Travel view's picture in its place (W6b). */
  cue?: boolean;
  /** Whether the handle's words are written beside it (the studio's); Travel paths says them in its key and panel (W6b). */
  labels?: boolean;
  /** The lights the look's place covers (Where.spans): an upright arrow is drawn on them (FX2b, SB3). */
  covers?: Spans | null;
  /** A strip's nearest named place, by name: what a pin is said to be near (SB42). */
  placeOf?: ((strip: number) => string | null) | null;
  /** Called when a handle's floating label is clicked (e.g. scrolling the studio panel to Travels). */
  onLabelClick?: (() => void) | undefined;
}

/** useMoves re-renders whenever the picture says what is drawn moved on the canvas. */
function useMoves(stage: StageAPI): number {
  const n = useRef(0);
  return useSyncExternalStore(
    (fn) =>
      stage.onMove(() => {
        n.current++;
        fn();
      }),
    () => n.current,
  );
}

export function Handles({ el, ...props }: HandlesProps): ReactNode {
  return createPortal(<Layer el={el} {...props} />, el);
}

function Layer({ el, stage, def, nodes, set, disabled, speed, gen, cue = true, labels = true, covers = null, placeOf = null, onLabelClick }: HandlesProps) {
  useMoves(stage);
  // A try-on's travel: this screen's own (none); a look's on the house, by its name (review 2, B1).
  const mappingThings = useValueThings('mapping');
  // The picture's size, read with the projection (each move the renderer reports, its resize among them): a mark is
  // drawn only where it fits inside the picture whole, never cut by its edge. It goes with the lens, this render's
  // own (decision 34: a render writes nothing outside itself).
  const g = stage.geometry();
  if (!g) return null;
  const lights: Lights = { count: g.count, positions: g.positions, strip: g.strip };
  const lens: Sized = { project: (p) => stage.project(p), unproject: (x, y, onto) => stage.unproject(x, y, onto), w: el.clientWidth, h: el.clientHeight, back: () => stage.resetView() };
  return (
    <SettingValue server={def} send={(v: Def, phase: Phase) => set({ mapping: v }, phase)} inert={disabled !== null} things={mappingThings}>
      {(h) => <Drawn h={h} model={modelOf(h.value, nodes, lights)} lens={lens} lights={lights} nodes={nodes} stage={stage} disabled={disabled} speed={speed} gen={gen} cue={cue} labels={labels} covers={covers} placeOf={placeOf} onLabelClick={onLabelClick} />}
    </SettingValue>
  );
}

interface DrawnProps {
  h: HeldSetting<Def>;
  model: Model;
  lens: Sized;
  lights: Lights;
  nodes: readonly NodeAt[];
  stage: StageAPI;
  disabled: string | null;
  speed: string | null;
  gen: number;
  cue: boolean;
  labels: boolean;
  covers: Spans | null;
  placeOf: ((strip: number) => string | null) | null;
  onLabelClick?: (() => void) | undefined;
}

const xy = (s: { x: number; y: number }) => `${s.x.toFixed(1)},${s.y.toFixed(1)}`;

function Drawn({ h, model, lens, lights, nodes, stage, disabled, speed, gen, cue, labels, covers, placeOf, onLabelClick }: DrawnProps) {
  const words = directionWords(model);
  const label = speed ? `${words.forward} · ${speed}` : words.forward;
  // A tap on a strip adds it to a route (the design's "click strips in order").
  const route = model.kind === 'route';
  useEffect(() => {
    if (!route || disabled !== null) return undefined;
    return stage.onTap((strip) => {
      if (strip === null) return;
      const e = stripEnds(lights, strip);
      if (e) h.complete(addStrip(h.value, e));
    });
  }, [route, disabled, stage, lights, h]);

  switch (model.kind) {
    case 'path': {
      const start = model.start;
      return (
        <>
          {cue && <RooflinePath def={h.value} lens={lens} gen={gen} />}
          <Grip
            h={h}
            at={start?.at ?? null}
            lens={lens}
            label={WORDS.handleStart}
            valueText={WORDS.startsAt(start?.node ?? '')}
            kind="pin"
            disabled={disabled}
            drag={(at) => {
              const n = nearestNode(at, nodes, lens);
              return n ? withOrigin(h.value, n.id) : null;
            }}
            keys={(e) => {
              const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
              const id = by ? stepNode(nodes, start?.node ?? '', by) : null;
              return id ? withOrigin(h.value, id) : null;
            }}
          />
          {start?.at && <Label show={labels} at={start.at} lens={lens} words={label} onClick={onLabelClick} />}
        </>
      );
    }
    case 'arrow': {
      const a = arrowAt(model, lens, lights, covers);
      const tail = lens.project(a.tail);
      const head = lens.project(a.head);
      const mid: Vec = [(a.tail[0] + a.head[0]) / 2, (a.tail[1] + a.head[1]) / 2, (a.tail[2] + a.head[2]) / 2];
      // The wave fronts it makes, faintest at the edges (d-travel), and its heading in degrees: the site names no north.
      const fronts = waveFronts(model, lens, lights).map(([p, q]) => [lens.project(p), lens.project(q)] as const);
      const said = model.upright || model.heading === null ? label : speed ? `${WORDS.headingShort(Math.round(model.heading))} · ${speed}` : WORDS.headingShort(Math.round(model.heading));
      const down = model.upright && model.dir[2] < 0;
      return (
        <>
          <svg className={styles.ink} aria-hidden="true">
            {fronts.map(([p, q], i) => (
              <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} className={cx(styles.front, i === 2 ? styles.frontMid : i === 1 || i === 3 ? styles.frontNear : undefined)} data-front />
            ))}
            <defs>
              <marker id="travel-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className={styles.head} />
              </marker>
            </defs>
            <polyline points={`${xy(tail)} ${xy(head)}`} className={styles.line} markerEnd="url(#travel-arrowhead)" data-arrow={model.upright ? 'upright' : 'ground'} />
            {/* No mark at the tail: it read as a second grip that turned nothing (S48). The turn grip is at the head. */}
            {/* The arrow, its far end included, takes a press: a drag that starts on it never turns the picture (SB3). */}
            <HitLine from={tail} to={head} />
          </svg>
          {/* One turn grip for every sweep (SB3): the same grip, upright or across, so one drag takes a sweep from down
              the house to across it (turnAcross), and a ground one turns as before. */}
          <Grip
            key="turn"
            h={h}
            at={a.head}
            lens={lens}
            label={WORDS.handleTurn}
            valueText={model.upright ? (down ? WORDS.sweepsDown : WORDS.sweepsUp) : WORDS.heading(Math.round(model.heading ?? 0))}
            kind="turn"
            disabled={disabled}
            drag={(at) => turnAcross(model, at, lens, lights, covers)}
            keys={(e) => {
              const step = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown' ? TURN_BIG : TURN_STEP;
              const by = { ArrowLeft: step, ArrowUp: step, PageUp: step, ArrowRight: -step, ArrowDown: -step, PageDown: -step }[e.key];
              if (by === undefined) return null;
              // Upright, an arrow key lays it across the ground, at that many degrees; across, it turns by them.
              return model.upright ? headingDef(by) : turnBy(model, by);
            }}
          />
          <Switch h={h} place={switchAt(a.tail, a.head, lens, lens, FLIP_INSET)} frame={lens} state={model.upright ? (down ? 'down' : 'up') : 'across'} disabled={disabled} />
          <Label show={labels} at={model.upright ? a.label : mid} lens={lens} words={said} onClick={onLabelClick} />
        </>
      );
    }
    case 'pin':
    case 'around': {
      const center = model.at;
      return (
        <>
          {model.kind === 'pin' && center?.at && <Rings at={center.at} lens={lens} />}
          {model.kind === 'around' && <Arc points={aroundArc(model, boundsOf(lights))} lens={lens} />}
          <Grip
            h={h}
            at={center?.at ?? null}
            lens={lens}
            label={model.kind === 'pin' ? WORDS.handlePin : WORDS.handleMiddle}
            valueText={pointWords(center, lights, placeOf)}
            kind="pin"
            disabled={disabled}
            drag={(at) => {
              const c = pinTo(center, at, lens, nodes, lights.count ? groundOf(lights) : 0);
              return c === null ? null : withCenter(h.value, c);
            }}
            keys={(e) => {
              const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              if (!d) return null;
              const c = nudge(center, d[0] as number, d[1] as number, e.shiftKey ? NUDGE_BIG : NUDGE, lens);
              return c ? withCenter(h.value, c) : null;
            }}
          />
          {center?.at && <Label show={labels} at={center.at} lens={lens} words={label} onClick={onLabelClick} />}
        </>
      );
    }
    case 'route': {
      const pts = model.points.map((p) => (p.at ? lens.project(p.at) : null));
      const line = routeLine(pts, model.closed).filter((p): p is NonNullable<typeof p> => p !== null);
      return (
        <>
          <svg className={styles.ink} aria-hidden="true">
            <polyline points={line.map(xy).join(' ')} className={styles.line} data-route data-closed={model.closed || undefined} />
          </svg>
          {/* Its points, numbered in order, as text (a pill); points at one place share one, every step read (S3). */}
          {routeLabels(pts).map((g) => {
            const at = placedAt(g.x, g.y, lens);
            return at.shown ? (
              <span key={g.steps.join()} className={cx(text.m, styles.point)} style={vars({ '--x': at.x, '--y': at.y })} data-route-point={g.steps[0]} data-route-steps={g.steps.join(',')} aria-hidden="true">
                {g.steps.join(', ')}
              </span>
            ) : null;
          })}
        </>
      );
    }
  }
  return null;
}

/** The ground: the lowest light's height. */
function groundOf(lights: Lights): number {
  let z = Infinity;
  for (let i = 0; i < lights.count; i++) {
    const v = lights.positions[i * 3 + 2] as number;
    if (!Number.isNaN(v) && v < z) z = v;
  }
  return Number.isFinite(z) ? z : 0;
}

/**
 * pointWords is a pin's spoken value in the owner's words (FX2b, SB42): the nearest named place, by the light nearest
 * the pin, and how far from it in the home unit (kit/units.ts homeLength), never a node's file name or meters.
 */
function pointWords(p: Point | null, lights: Lights, placeOf: ((strip: number) => string | null) | null): string {
  if (!p?.at) return WORDS.notPlaced;
  const near = nearestLight(p.at, lights);
  const place = near && placeOf ? placeOf(lights.strip[near.light] as number) : null;
  if (!near || !place) return WORDS.notPlaced;
  return near.meters <= AT_PLACE ? WORDS.atPlace(place) : WORDS.nearPlace(place, homeLength(near.meters));
}

/** A lens with the picture's size, as its render read it, and what brings a handle off the picture back: the picture's own view again (S49). */
type Sized = Lens & { w: number; h: number; back: () => void };

/** How far inside the picture's edge a mark's point must be for the mark to be drawn whole: half the largest mark. */
const EDGE = 20;
/** OFF_BAND is how far in from the picture's edges an off-picture handle's marker reaches (OffPicture: its middle EDGE + 8 in, its 16 px radius and 2 px ring): words a page draws over the picture keep out of it (FX6a). */
export const OFF_BAND = EDGE + 8 + 16 + 2;

/** fits says a canvas point is far enough inside the picture for a mark there to be drawn whole. */
function fits(s: { x: number; y: number }, box: { w: number; h: number }): boolean {
  return s.x >= EDGE && s.y >= EDGE && s.x <= box.w - EDGE && s.y <= box.h - EDGE;
}

/** How far inside the picture's edge the upright switch's middle stands: half the pill (32 px tall, "Down" in it) and its focus ring (5 px). */
const FLIP_INSET = { x: 48, y: 24 };

/** placedAt is a canvas point as placed would place it, with the same edge rule. */
function placedAt(x: number, y: number, box: { w: number; h: number }): { x: string; y: string; shown: boolean } {
  const inside = fits({ x, y }, box);
  return { x: `${x.toFixed(1)}px`, y: `${y.toFixed(1)}px`, shown: inside };
}

/** Where a world point is in the overlay, in its own pixels (its stylesheet places it by --x and --y); hidden when it is not in view, or so near the picture's edge that its mark would be cut. */
function placed(at: Vec | null, lens: Sized): { x: string; y: string; shown: boolean } {
  const s = at ? lens.project(at) : null;
  const inside = !!s && s.visible && fits(s, lens);
  return { x: `${(s?.x ?? 0).toFixed(1)}px`, y: `${(s?.y ?? 0).toFixed(1)}px`, shown: inside };
}

/** How far below the picture's top a label's point must be: the label stands above it (18 px and its own height). */
const LABEL_TOP = 64;

/**
 * keepInside keeps a label whole in the picture's box and clear of the picture's note ("Trying on · this screen only",
 * data-house-label or data-rehearsing; WP21): centred on its point it ran past the box's edge, cut, and at 130% text
 * under the note. Measured as drawn: moved along (--dx) to fit, and hidden, out of the Tab order too, where it would
 * still meet the note.
 */
export function keepInside(el: HTMLElement) {
  el.style.setProperty('--dx', '0px');
  el.hidden = false;
  const box = el.closest('section')?.getBoundingClientRect();
  if (!box) return;
  const r = el.getBoundingClientRect();
  const room = 8;
  const dx = r.left < box.left + room ? box.left + room - r.left : r.right > box.right - room ? Math.max(box.left + room - r.left, box.right - room - r.right) : 0;
  el.style.setProperty('--dx', `${dx.toFixed(1)}px`);
  // The note is drawn beside the picture's section, over it, not inside it: looked for on the page.
  const note = el.ownerDocument.querySelector('[data-house-label], [data-rehearsing]')?.getBoundingClientRect();
  const left = r.left + dx;
  const right = r.right + dx;
  if (note && note.width > 0 && r.top < note.bottom && r.bottom > note.top && left < note.right && right > note.left) el.hidden = true;
}

function Label({ show, at, lens, words, onClick }: { show: boolean; at: Vec; lens: Sized; words: string; onClick?: (() => void) | undefined }) {
  const p = placed(at, lens);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (ref.current) keepInside(ref.current);
  });
  if (!show || !p.shown || parseFloat(p.y) < LABEL_TOP) return null;
  // A press on it brings the panel's Travels into view (FX2b, SB8): the travel on the house leads to where it is set.
  return (
    <button ref={ref} type="button" className={cx(text.m, styles.label)} style={vars({ '--x': p.x, '--y': p.y })} aria-label={WORDS.labelToTravels(words)} onClick={onClick} data-handle-label>
      {words}
    </button>
  );
}

/** An Around's curved arrow, counter-clockwise from where its lap starts (handles.ts, aroundArc). */
function Arc({ points, lens }: { points: Vec[] | null; lens: Sized }) {
  if (!points) return null;
  const pts = points.map((p) => lens.project(p));
  if (!pts.some((p) => p.visible)) return null;
  return (
    <svg className={styles.ink} aria-hidden="true">
      <defs>
        <marker id="travel-archead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" className={styles.head} />
        </marker>
      </defs>
      <polyline points={pts.map(xy).join(' ')} className={styles.line} markerEnd="url(#travel-archead)" data-arc />
    </svg>
  );
}

/**
 * A path along the roofline (the design's "the path, with arrows along it ... gaps the pattern crosses in step drawn
 * as dashed bridges"): the server solves the definition shown (GET travels/path), saved or moved here, and this draws
 * each piece of strip it reaches, with an arrow where the piece is long enough (handles.ts, pieceArrow), and each gap
 * as a dashed bridge. An answer for a definition no longer shown is dropped.
 */
function RooflinePath({ def, lens, gen }: { def: Def; lens: Sized; gen: number }) {
  const key = JSON.stringify(def);
  const [got, setGot] = useState<(AskedPath & { path: TravelPath }) | null>(null);
  useEffect(() => {
    // A definition superseded, or a reload, ends the request still out (review 4, N1): only the newest is read.
    const stop = new AbortController();
    void fetch(apiURL(pageAPIBase(document), `travels/path?def=${encodeURIComponent(key)}`), { signal: stop.signal })
      .then((r) => (r.ok ? (r.json() as Promise<TravelPath>) : null))
      .then((path) => {
        if (!stop.signal.aborted && path) setGot({ key, path });
      })
      .catch(() => undefined);
    return () => stop.abort();
  }, [key, gen]);
  const path = pathShown(got, key, gen);
  if (!path) return null;
  const v = (p: { x: number; y: number; z: number }): Vec => [p.x, p.y, p.z];
  return (
    <svg className={styles.ink} aria-hidden="true">
      {(path.pieces ?? []).map((pc, i) => {
        const a = lens.project(v(pc.from));
        const b = lens.project(v(pc.to));
        const arrow = pieceArrow(v(pc.from), v(pc.to), pc.rises, lens);
        return (
          <g key={i}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.pathLine} />
            {arrow && <path d="M -6 -5 L 4 0 L -6 5" transform={`translate(${arrow.x.toFixed(1)} ${arrow.y.toFixed(1)}) rotate(${arrow.deg.toFixed(1)})`} className={styles.chevron} data-path-arrow />}
          </g>
        );
      })}
      {(path.gaps ?? []).map((gp, i) => {
        const a = lens.project(v(gp.from));
        const b = lens.project(v(gp.to));
        return <line key={`g${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={styles.bridge} data-gap />;
      })}
    </svg>
  );
}

function Rings({ at, lens }: { at: Vec; lens: Sized }) {
  const c = lens.project(at);
  const edge = lens.project([at[0] + 1, at[1], at[2]]);
  const r = Math.max(8, Math.hypot(edge.x - c.x, edge.y - c.y));
  if (!c.visible) return null;
  return (
    <svg className={styles.ink} aria-hidden="true">
      {[1, 2, 3].map((k) => (
        <circle key={k} cx={c.x} cy={c.y} r={r * k} className={styles.ring} />
      ))}
    </svg>
  );
}

interface GripProps {
  h: HeldSetting<Def>;
  at: Vec | null;
  lens: Sized;
  label: string;
  valueText: string;
  kind: 'pin' | 'turn';
  disabled: string | null;
  /** What a drag to a point of the overlay makes of the travel, or null for nothing. */
  drag: (at: { x: number; y: number }) => Def | null;
  /** What a key makes of it, or null when the key is not this grip's. */
  keys: (e: KeyboardEvent) => Def | null;
}

/**
 * OffPicture is a handle that is off the picture (FX2, S49: from a turned view a travel's pin could be off the screen
 * with nothing pointing to it): a marker at the picture's edge, pointing toward it, which brings the picture's own
 * view back, where the handle is in view.
 */
function OffPicture({ at, lens, label }: { at: Vec | null; lens: Sized; label: string }) {
  const box = lens;
  const s = at ? lens.project(at) : null;
  if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(box.w) || !Number.isFinite(box.h)) return null;
  // Behind the camera, a point projects mirrored: point the other way.
  const dx = (s.visible ? 1 : -1) * (s.x - box.w / 2);
  const dy = (s.visible ? 1 : -1) * (s.y - box.h / 2);
  const k = Math.min(Math.abs((box.w / 2 - EDGE - 8) / (dx || 1e-9)), Math.abs((box.h / 2 - EDGE - 8) / (dy || 1e-9)));
  const x = box.w / 2 + dx * Math.min(1, k);
  const y = box.h / 2 + dy * Math.min(1, k);
  const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (
    <button type="button" className={cx(styles.off, text.m)} style={vars({ '--x': `${x.toFixed(1)}px`, '--y': `${y.toFixed(1)}px`, '--turn': `${turn.toFixed(0)}deg` })} aria-label={WORDS.offPicture(label)} title={WORDS.offPicture(label)} onClick={() => lens.back()} data-handle-off>
      <Icon name="right" size={18} className={styles.offArrow} />
    </button>
  );
}

/** A grip: dragged by a pointer (claimed at its own pointer-down), stepped by its keys. */
function Grip({ h, at, lens, label, valueText, kind, disabled, drag, keys }: GripProps) {
  const { isDisabled, claim, touched, guard, report } = useGated({ disabled, changesLights: true, reasonElsewhere: true });
  const complete = report('complete', (d: Def) => h.complete(d));
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLElement | null>(null);
  // A pointer's point, in the overlay's (the canvas's) own pixels.
  const local = (p: ClientPoint) => {
    const r = box.current?.closest('[data-house-overlay]')?.getBoundingClientRect();
    return { x: p.x - (r?.left ?? 0), y: p.y - (r?.top ?? 0) };
  };
  const pointer = usePointerDrag({
    claim,
    touched,
    settings: [h],
    view: (v) => setDragging(v === 'dragging'),
    ended: () => setDragging(false),
    act: (a, p) => {
      const next = drag(local(p));
      const give = next ? [{ do: 'give' as const, value: next, end: a === 'end' || a === 'tap' }] : [];
      if (a === 'start') return { effects: [{ do: 'view', view: 'dragging' }, ...give] };
      if (a === 'move') return { effects: give };
      return { effects: [{ do: 'view', view: 'still' }, ...give] };
    },
  });
  const p = placed(at, lens);
  if (!p.shown) return <OffPicture at={at} lens={lens} label={label} />;
  return (
    <Guarded guard={guard}>
    <div
      ref={(node) => {
        box.current = node;
        pointer.ref(node);
      }}
      role="slider"
      tabIndex={isDisabled ? -1 : 0}
      aria-label={label}
      aria-valuetext={valueText}
      aria-disabled={isDisabled || undefined}
      className={cx(styles.grip, kind === 'turn' ? styles.turn : styles.pin)}
      style={vars({ '--x': p.x, '--y': p.y })}
      data-handle={kind}
      data-at={at ? at.map((v) => v.toFixed(3)).join(',') : undefined}
      {...defined({ 'data-dragging': dragging ? '' : undefined })}
      onPointerDown={pointer.onPointerDown}
      onKeyDown={
        isDisabled
          ? undefined
          : (e) => {
              const next = keys(e);
              if (!next) return;
              e.preventDefault();
              complete(next);
            }
      }
    >
      {/* The turn grip says what it does (FX2 review 1, N2): a turning mark, so the head reads as the place to turn the
          arrow from; the arm is its drawing, not a second grip. */}
      {kind === 'turn' && <Icon name="retry" size={14} className={styles.turnMark} />}
    </div>
    </Guarded>
  );
}

/**
 * A sweep's way up or down the house (FX2b, SB3, SB27, SB35): the switch drawn as the switch it is, both ways written
 * and the present one marked, its name what it sets (never a direction) and its value the way checked. It stands
 * beside its arrow, never on its line: to the right of the point switchAt gives, or to its left where the right has no
 * room. Across the ground, neither is marked, and either makes the sweep upright again.
 */
function Switch({ h, place, frame, state, disabled }: { h: HeldSetting<Def>; place: SwitchPlace | null; frame: { w: number }; state: 'down' | 'up' | 'across'; disabled: string | null }) {
  const { isDisabled, guard, report } = useGated({ disabled, changesLights: true, reasonElsewhere: true });
  const set = report('set', (down: boolean) => h.complete(verticalDef(down)));
  if (!place) return null;
  const right = place.x + SWITCH_GAP + SWITCH_W <= frame.w - FLIP_INSET.x / 2;
  return (
    <Guarded guard={guard}>
      <div
        role="radiogroup"
        aria-label={WORDS.sweepWay}
        className={cx(styles.switch, text.m)}
        style={vars({ '--x': `${(right ? place.x + SWITCH_GAP : place.x - SWITCH_GAP).toFixed(1)}px`, '--y': `${place.y.toFixed(1)}px`, '--from': right ? '0%' : '-100%' })}
        data-handle="flip"
        data-way={state}
        data-at={place.at.map((v) => v.toFixed(3)).join(',')}
      >
        {(['down', 'up'] as const).map((w) => (
          <button key={w} type="button" role="radio" aria-checked={state === w} disabled={isDisabled} className={cx(styles.way)} data-way-option={w} onClick={() => state !== w && set(w === 'down')}>
            {w === 'down' ? WORDS.down : WORDS.up}
          </button>
        ))}
      </div>
    </Guarded>
  );
}

/** How far beside its arrow the switch stands, in px, and how wide it is drawn at most (two words and their room). */
const SWITCH_GAP = 22;
const SWITCH_W = 128;

/** The arrow's line as a press target (SB3): a drag that starts on it stays off the picture. */
function HitLine({ from, to }: { from: { x: number; y: number }; to: { x: number; y: number } }) {
  // It takes the press (its stylesheet's pointer-events) and does nothing with it: the picture under it never sees it.
  return <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={styles.hit} data-handle-line />;
}
