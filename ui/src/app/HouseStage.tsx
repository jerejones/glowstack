// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The picture of the house on a screen: the renderer (house/, loaded after
// first paint, so three.js is never in the first load), the gray outline
// while it loads, and the key line under it with "Reset view" at its left
// end once the view has moved (the design's "Tonight": the house has its
// space to itself, nothing is drawn over it).
//
// What feeds it: the site document, the light table and the scene
// (api/site.ts, kept across reloads by version); frames straight from the
// socket (api/feed.ts), never through React; the strips topic; and the
// link (useLink): Checking freezes the picture, Lost freezes it and turns
// it gray. Nothing here sends anything but the screen's request for frames.
//
// When the browser makes no WebGL context, or the site's lights have no
// positions, the places are listed instead, with a line saying why: never
// a blank frame. With a plan and no scene model, the same renderer draws
// the plan flat.
//
// The canvas takes the keyboard (arrows turn it, Shift and an arrow move
// it, plus and minus zoom, 0 puts it back) and lets Tab go on. Choosing a
// place without pointing is the list of places, a named control (later
// screens); the canvas's label says what it is.

import { keyBreaks } from './keyRows.ts';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { useLink } from '../api/connection.ts';
import { Link } from './Link.tsx';
import { feed, takes, type FeedShow } from '../api/feed.ts';
import { GenChanged, loadGeometry, loadScene, loadSite } from '../api/site.ts';
import { store } from '../api/store.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import type { House, LinkState, PickEvent, Picked, Prepared, SceneInput, ScreenPoint, SiteInfo } from '../house/house.ts';
import type { Ink } from '../house/frame.ts';
import { framePose, type SiteCamera, type Vec } from '../house/camera.ts';
import type { Box, Geometry } from '../house/geometry.ts';
import type { KeyEntry } from '../house/states.ts';
import { TOLERANCE_DESK, TOLERANCE_PHONE } from '../house/pick.ts';
import { HouseCanvas } from './HouseCanvas.tsx';
import { WORDS } from '../words.ts';
import { addHouseDiag, type FrameNote } from './houseDiag.ts';
import { accepts, createLoads, fromKey, loadKey, WHY_WORDS, type Outcome, type Token, type View, type Why } from './loads.ts';
import type { Shell } from './routes.ts';
import { HouseOutline } from './Shape.tsx';
import styles from './HouseStage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { KeyMark } from './KeyMark.tsx';
import { onReducedMotion, reducedMotion } from '../styles/motion.ts';

/** What the renderer is: still being made, ready, or not to be had (and why). */
type Renderer = { kind: 'pending' } | { kind: 'ready'; house: House } | { kind: 'none'; why: Why };

/** A site a load prepared off screen, and what is drawn behind its lights. */
interface Ready {
  prepared: Prepared;
  scene: SceneInput['kind'];
  geometry: Geometry;
  /** The site's first camera, the one its front view starts from (frame, below). */
  camera: SiteCamera | null;
}

const FPS = 20;

function siteInfo(s: Site): SiteInfo {
  return {
    strips: s.strips ?? [],
    places: (s.places ?? []).map((p) => ({ id: p.id, spans: p.spans })),
    cameras: s.cameras ?? [],
    layers: s.scene.layers ?? [],
  };
}

/** svgImage turns a plan drawing's bytes into an image the renderer can draw; an SVG shown as an image runs no script. */
async function svgImage(bytes: ArrayBuffer): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function sceneInput(site: Site): Promise<SceneInput> {
  const bytes = loadScene(site);
  if (!bytes) return { kind: 'none' };
  if (site.scene.kind === 'model') return { kind: 'model', glb: await bytes };
  const plan = site.scene.plans?.[0];
  if (!plan) return { kind: 'none' };
  return { kind: 'plan', image: await svgImage(await bytes), viewBox: plan.view_box, scale: plan.scale, z: plan.z };
}

/** The mark beside each word of the key: the shape the house draws for it. */

/**
 * The picture's key: each item's mark and its words. HouseStage draws it under its picture; a screen with two pictures
 * draws one for both (the show editor, FX4 T53), with its own words for an item where the design gives them.
 */
export function Key({ entries, shell, words, links, hidden = false, hold = false, className }: { entries: readonly KeyEntry[]; shell: 'phone' | 'desktop'; words?: Partial<Record<KeyEntry, string>> | undefined; links?: Partial<Record<KeyEntry, string>> | undefined; hidden?: boolean; /** Not shown, its room kept (the phone's Tonight while the house loads). */ hold?: boolean; className?: string | undefined }) {
  // Its rows (FX1c, PT2): each entry whole, its mark beside its words, so where the rows break comes from the entries'
  // measured widths and the room of the line it is on (keyRows.ts), measured again whenever either changes size (a
  // larger text setting, a turned phone): one line while they fit, whole entries after, none alone.
  const ref = useRef<HTMLUListElement>(null);
  const [breaks, setBreaks] = useState<readonly number[]>([]);
  const named = entries.join(' ');
  useLayoutEffect(() => {
    const ul = ref.current;
    const line = ul?.parentElement;
    if (!ul || !line || hidden) return;
    const items = [...ul.querySelectorAll<HTMLElement>(':scope > li[data-key-entry]')];
    const measure = () => {
      const pad = getComputedStyle(line);
      const room = line.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
      const gap = parseFloat(getComputedStyle(ul).columnGap) || 0;
      const next = keyBreaks(items.map((li) => li.getBoundingClientRect().width), room, gap);
      setBreaks((was) => (was.length === next.length && was.every((b, i) => b === next[i]) ? was : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(line);
    for (const li of items) watch.observe(li);
    return () => watch.disconnect();
  }, [named, hidden]);
  return (
    <ul ref={ref} className={cx(styles.key, className)} aria-label={WORDS.key} hidden={hidden} aria-hidden={hold || undefined} data-hold={hold || undefined} data-key data-shell-key={shell}>
      {entries.map((k, i) => (
        <Fragment key={k}>
          {/* A new row where the measured widths put one: whole entries, none alone (FX1c, PT2; keyRows.ts). */}
          {breaks.includes(i) && <li className={styles.keyBreak} aria-hidden="true" />}
          <li className={cx(text.m, styles.entry)} data-key-entry={k}>
            <KeyMark entry={k} />
            {links?.[k] ? (
              <Link to={links[k] as string} className={cx(styles.keyLink)}>
                {words?.[k] ?? WORDS.keys[k]}
              </Link>
            ) : (
              (words?.[k] ?? WORDS.keys[k])
            )}
          </li>
        </Fragment>
      ))}
    </ul>
  );
}

function Fallback({ why, site }: { why: string; site: Site | null }) {
  return (
    <div className={styles.fallback} data-house-fallback>
      <p className={cx(text.b, styles.why)}>{why}</p>
      {site && (
        <ul className={styles.places} aria-label="Places">
          {(site.places ?? []).map((p) => (
            <li key={p.id} className={styles.place}>
              <span className={text.b}>{p.name}</span>
              <span className={cx(text.m, styles.count)}>{WORDS.lights(p.lights)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What a screen may ask of the picture besides drawing it (the studio's drop). */
export interface StageAPI {
  /** The strip and light at a point in the window, or null. */
  pickAt(clientX: number, clientY: number): Picked | null;
  /** Where points (meters, Z up) are on the canvas, in CSS pixels from its top left; and back, onto a height (the travel handles, D6). */
  project(p: readonly [number, number, number]): { x: number; y: number; visible: boolean };
  unproject(x: number, y: number, onto: number): [number, number, number] | null;
  /** The geometry of the site shown, or null before one is. */
  geometry(): Geometry | null;
  /** Told when what is drawn moves on the canvas: the camera turned, the canvas resized, another site shown. Returns its own stop. */
  onMove(fn: () => void): () => void;
  /** Told each tap on a light of the picture (not a hold, not a drag that turned it), which is then its alone: onPick is not told it. Returns its own stop. */
  onTap(fn: (strip: number | null) => void): () => void;
  /** Where each strip drawn is on the canvas now (its middle light), for walking the strips from the keyboard (D5). */
  stripPoints(): { points: { strip: number; x: number; y: number }[]; middle: { x: number; y: number } };
  /** Where a light is in the site shown, in meters, or null when its position is not known (a view's overlay, W2a). */
  position(pixel: number): Vec | null;
  /** The picture's own view again (its Reset view): what a handle off the picture's marker brings back (FX2, S49). */
  resetView(): void;
  /** How far points are from the camera, in meters (a view names a place on the house that sees it nearer, W5b). */
  distance(points: readonly Vec[]): number[];
  /**
   * Frames a box of the site (meters) along the site's camera's direction, fitted to the canvas (Calibrate's locator,
   * WP17), and reports whether it could: not before a site is shown, nor on a canvas with no size.
   */
  frame(box: Box): boolean;
}

/** middlesOf is each strip's middle light with a known position, in the geometry's order. */
export function middlesOf(g: Geometry): { strip: number; at: [number, number, number] }[] {
  const lights = new Map<number, number[]>();
  for (let i = 0; i < g.count; i++) {
    const s = g.strip[i] as number;
    if (s === 0xffff || Number.isNaN(g.positions[i * 3] as number)) continue;
    let l = lights.get(s);
    if (!l) lights.set(s, (l = []));
    l.push(i);
  }
  const out: { strip: number; at: [number, number, number] }[] = [];
  for (const [strip, l] of lights) {
    const i = l[Math.floor(l.length / 2)] as number;
    out.push({ strip, at: [g.positions[i * 3] as number, g.positions[i * 3 + 1] as number, g.positions[i * 3 + 2] as number] });
  }
  return out.sort((a, b) => a.strip - b.strip);
}

/**
 * HouseStage draws the house on a screen. show "mine" draws this screen's
 * own feed (its try-on) in the renderer's tried-on form; "house" (the
 * default) draws what is on the house.
 */
export interface HouseStageProps {
  shell: Shell;
  /** The picture's height on the phone, in px, where the screen fits it to what is under it (Tonight: FX1b, P8, P38); 260 when not given. */
  stageHeight?: number | undefined;
  /**
   * view: a Workshop view (W2a): no frames are asked for, and the strips are drawn in `ink`. rehearsal: the
   * rehearsal of the show `of` (the show editor, decision 32), drawn as tried on; a picture of one show's rehearsal
   * takes only that show's frames (api/feed.ts, takes). A screen showing another show mounts another picture.
   */
  show?: 'mine' | 'house' | 'view' | 'rehearsal';
  /** The show whose rehearsal a `rehearsal` picture draws (":new" for the new show). Read once, when the picture is made. */
  of?: string | undefined;
  /** A view's answer: each strip's ink by its index in the site, null for none. */
  ink?: readonly (Ink | null)[] | null | undefined;
  /** A view's answer light by light (W5a), over the strips' inks: 3 bytes a light, 0, 0, 0 for none; null for none. */
  lightInk?: Uint8Array | null | undefined;
  /** Which side the picture starts from: the site's camera, or the other side of the house (a view's back yard). */
  side?: 'front' | 'back' | undefined;
  /** Drawn over the picture, again whenever the camera moves: given where points of the house are on the canvas now. */
  overlay?: ((project: (points: readonly Vec[]) => ScreenPoint[]) => ReactNode) | undefined;
  /** In place of the house's own key of strip states (a view's key says what its colors mean). */
  legend?: ReactNode;
  className?: string | undefined;
  /** A tap (or a press and hold) on a light of the house. */
  onPick?: ((e: PickEvent) => void) | undefined;
  /** What is chosen: a place's id, or exact lights (inclusive ranges of global ids). */
  chosen?: string | readonly (readonly [number, number])[] | null | undefined;
  /** At the right end of the key line: Tonight's "Places". */
  end?: ReactNode;
  /** Whether the key line is drawn under the picture (Why is it dark? has none: p-why). */
  keyLine?: boolean;
  /** The studio's (WP8): a place lit as the pointer is over it elsewhere (the stack's column), or null. */
  highlight?: string | null;
  /** What the keys on the picture do, for its spoken name, where a screen gives them other meanings (the studio's walk, D5). */
  keysLabel?: string | undefined;
  /** A key entry that leads somewhere: the desk's "Not wired yet" to the light path of those strips (FX2, S1). */
  keyLinks?: Partial<Record<KeyEntry, string>> | undefined;
  /** Told the strip under the pointer, or null. */
  onHoverStrip?: (strip: number | null) => void;
  /** Given what the screen may ask of the picture, once it can answer (null when it no longer can). */
  onReady?: (api: StageAPI | null) => void;
  /** Told each frame drawn with the site it was drawn on, at most twice a second (the studio counts what is lit). */
  onFrame?: ((rgb: Uint8Array, ranges: readonly (readonly [number, number])[], site: Site) => void) | undefined;
  /** More words at the key's end, before `end`. */
  keyExtra?: ReactNode;
  /** The picture fills its box, and from 1280 px the key sits over its top right corner (d-studio). */
  fill?: boolean;
  /** The key stays on its line under the picture at every width (a try-on, whose label and chip are on the picture). */
  keyBelow?: boolean;
  /** At the key line's start, before Reset view (the studio's hold chip). */
  keyStart?: ReactNode;
  /** The picture's spoken name, where a screen shows more than one (the show editor's two). */
  label?: string | undefined;
  /** Given the element over the drawn picture, its box the canvas's, for what a screen draws on the house (the studio's travel handles, D6); null when it goes. */
  onOverlay?: ((el: HTMLElement | null) => void) | undefined;
  /** Told the key's items as the picture draws them, where a screen draws the key itself (the show editor's, for both pictures). */
  onKey?: ((k: readonly KeyEntry[]) => void) | undefined;
  /**
   * Reset view on the picture's own corner once moved, for a picture with no key line where its screen asks for it
   * (the show editor's two, FX4). Every other picture with no key line is as it was: no corner Reset (Calibrate's
   * corner, a phone job whose controls are all 56 px; the Workshop's views, Places and Travel paths; the phone's Why).
   */
  cornerReset?: boolean;
}

export function HouseStage({ shell, stageHeight, show = 'house', ink, lightInk = null, side = 'front', overlay, legend, className, onPick, chosen = null, end, keyLine = true, highlight = null, onHoverStrip, onReady, onFrame, keyExtra, fill = false, keyBelow = false, keyStart, keysLabel, keyLinks, label: named, of, onOverlay, onKey, cornerReset = false }: HouseStageProps) {
  // What this picture asks the feed for: its show is its own for its whole life (decision 31).
  const asks = useRef<FeedShow>(show === 'rehearsal' ? { rehearsal: of ?? '' } : show === 'mine' ? 'mine' : 'house');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const houseRef = useRef<House | null>(null);
  // Each strip's middle light, of the site shown: where the keyboard's walk stands on it (stripPoints).
  const middles = useRef<{ strip: number; at: [number, number, number] }[]>([]);
  const geometry = useRef<Geometry | null>(null);
  const camera = useRef<SiteCamera | null>(null);
  const sceneKind = useRef<'model' | 'plan' | 'none' | null>(null);
  const [renderer, setRenderer] = useState<Renderer>({ kind: 'pending' });
  const [view, setView] = useState<View<Site>>({ kind: 'loading' });
  const viewRef = useRef(view);
  // What is on screen: the view once React has shown it and the renderer
  // has been sized and asked to draw it. The diagnostics read this, so a
  // test never samples a decision that is not drawn yet.
  const onScreen = useRef<View<Site>>(view);
  /**
   * drawFrame is the one way a frame reaches the renderer. Whether it is
   * taken is decided now, as it arrives: only if what is shown takes
   * frames of its generation. It carries a check (that very view is still
   * the one shown) which the renderer asks when it writes the colors, so
   * a frame held back under reduced motion is dropped once a newer load
   * has begun. Colors already written may still be drawn once, on the
   * picture they were taken for.
   */
  const drawFrame = (h: House, rgb: Uint8Array, ranges: readonly (readonly [number, number])[], gen: number): boolean => {
    const v = viewRef.current;
    if (!accepts(v, gen)) return false;
    h.setFrame(rgb, ranges, () => viewRef.current === v);
    return true;
  };
  // The one place the loading path changes what is shown (app/loads.ts):
  // every outcome of every load comes here with its token, and only the
  // newest load's are taken. A load prepares its site off screen; the
  // loads commit the newest one's to the renderer, in the same step as
  // showing it, and release every older one's.
  const loads = useRef<ReturnType<typeof createLoads<Site, Ready>> | null>(null);
  loads.current ??= createLoads<Site, Ready>(
    (v) => {
      viewRef.current = v;
      setView(v);
    },
    {
      commit: (r) => {
        const h = houseRef.current;
        if (!h) throw new Error('No renderer to show it in.');
        h.commit(r.prepared);
        sceneKind.current = r.scene;
        middles.current = middlesOf(r.geometry);
        geometry.current = r.geometry;
        camera.current = r.camera;
        for (const fn of [...moveFns.current]) fn();
      },
      release: (r) => houseRef.current?.release(r.prepared),
    },
  );
  const [moved, setMoved] = useState(false);
  // The screen's reader of the key, as last committed (decision 34): told from the house's events, never in a render.
  const keyRef = useRef(onKey);
  useLayoutEffect(() => {
    keyRef.current = onKey;
  });
  // The overlay is drawn again when the camera moves (a count, so React redraws it).
  const [cameraTick, setCameraTick] = useState(0);
  const [key, setKey] = useState<readonly KeyEntry[]>([]);
  // Who the travel handles' StageAPI tells when the picture moves (it reads the geometry shown, above).
  const moveFns = useRef(new Set<() => void>());
  const link = useLink();
  const strips = useTopic('strips');
  const gen = useSyncExternalStore(store.subscribe, () => store.getSnapshot().gen);
  // A restarted server starts its generations again at 0, and its config
  // may have changed at the same number: its boot says it is another.
  const boot = useTopic('server')?.boot;
  // What the site is loaded for: a new generation, or the same under a new boot, is a new key (loads.ts).
  const loadFor = loadKey(gen, boot);
  const linkState: LinkState = link.kind === 'open' ? 'live' : link.kind === 'lost' ? 'lost' : 'frozen';
  const linkRef = useRef(linkState);
  useLayoutEffect(() => {
    linkRef.current = linkState;
  });
  const pickRef = useRef(onPick);
  // How many take the picture's taps now (onTap): while any does, a tap goes to them and not to onPick.
  const taking = useRef(0);
  useLayoutEffect(() => {
    pickRef.current = onPick;
  });
  const hoverRef = useRef(onHoverStrip);
  useLayoutEffect(() => {
    hoverRef.current = onHoverStrip;
  });
  const readyRef = useRef(onReady);
  useLayoutEffect(() => {
    readyRef.current = onReady;
  });
  const frameRef = useRef(onFrame);
  useLayoutEffect(() => {
    frameRef.current = onFrame;
  });
  const showRef = useRef(show);
  useLayoutEffect(() => {
    showRef.current = show;
  });
  const feedOff = useRef<(() => void) | null>(null);

  // Make the renderer once the page has drawn, and give it frames.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let alive = true;
    let house: House | null = null;
    const offs: (() => void)[] = [];
    const log: FrameNote[] = [];
    const picks: { strip: number | null; pixel: number; hold: boolean }[] = [];
    const offDiag = addHouseDiag({
      view: showRef.current === 'view',
      get state() {
        return onScreen.current.kind;
      },
      get why() {
        const v = onScreen.current;
        return v.kind === 'fallback' ? WHY_WORDS[v.why] : null;
      },
      stats: () => house?.stats() ?? null,
      looks: () => house?.looks() ?? [],
      key: () => house?.key() ?? [],
      frames: () => log.slice(),
      picks: () => picks.slice(),
      scene: () => sceneKind.current,
      colorAt: (i) => house?.colorAt(i) ?? null,
      project: (pts) => house?.project(pts) ?? [],
      pick: (x, y) => house?.pick(x, y) ?? null,
    });
    offs.push(offDiag);
    (async () => {
      let mod: typeof import('../house/house.ts');
      try {
        mod = await import('../house/house.ts');
      } catch {
        if (alive) setRenderer({ kind: 'none', why: 'failed' });
        return;
      }
      if (!alive) return;
      try {
        house = mod.createHouse(canvas, { tolerance: shell === 'phone' ? TOLERANCE_PHONE : TOLERANCE_DESK, reducedMotion: reducedMotion() });
      } catch (err) {
        if (alive) setRenderer({ kind: 'none', why: mod.whyNoHouse(err) });
        return;
      }
      const h = house;
      houseRef.current = h;
      offs.push(
        h.on('camera', (e) => {
          setMoved(e.moved);
          setCameraTick((n) => n + 1);
          for (const fn of [...moveFns.current]) fn();
        }),
      );
      offs.push(
        h.on('key', (k) => {
          setKey(k);
          keyRef.current?.(k);
        }),
      );
      offs.push(h.on('hover', (p) => hoverRef.current?.(p?.strip ?? null)));
      readyRef.current?.({
        pickAt: (x, y) => {
          const r = canvas.getBoundingClientRect();
          return h.pick(x - r.left, y - r.top);
        },
        project: (p) => h.project([[p[0], p[1], p[2]]])[0] ?? { x: NaN, y: NaN, visible: false },
        resetView: () => h.resetView(),
        unproject: (x, y, onto) => {
          const v = h.unproject(x, y, onto);
          return v ? [v[0], v[1], v[2]] : null;
        },
        geometry: () => geometry.current,
        onMove: (fn) => {
          moveFns.current.add(fn);
          return () => moveFns.current.delete(fn);
        },
        onTap: (fn) => {
          taking.current += 1;
          const off = h.on('pick', (e) => {
            if (!e.hold) fn(e.strip);
          });
          return () => {
            taking.current -= 1;
            off();
          };
        },
        stripPoints: () => {
          const m = middles.current;
          const pts = h.project(m.map((x) => x.at));
          const out: { strip: number; x: number; y: number }[] = [];
          pts.forEach((p, i) => {
            if (p.visible) out.push({ strip: (m[i] as (typeof m)[number]).strip, x: p.x, y: p.y });
          });
          // Read at the key it answers, for that step.
          return { points: out, middle: { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 } };
        },
        distance: (points) => h.distance(points),
        position: (pixel) => {
          const g = geometry.current;
          if (!g || pixel < 0 || pixel >= g.count) return null;
          const at: Vec = [g.positions[pixel * 3] as number, g.positions[pixel * 3 + 1] as number, g.positions[pixel * 3 + 2] as number];
          return at.some(Number.isNaN) ? null : at;
        },
        frame: (box) => {
          const w = canvas.clientWidth;
          const ht = canvas.clientHeight;
          if (w === 0 || ht === 0 || !geometry.current) return false;
          h.setCamera(framePose(camera.current, box, w / ht));
          return true;
        },
      });
      offs.push(() => readyRef.current?.(null));
      // A screen that reads the frames is told at most twice a second, and always of the newest frame: one that comes
      // inside the half second is told at its end, since a still house sends no frame after it (S24: the count of
      // what is lit followed a dimmer only at the next change).
      let told = 0;
      let later: ReturnType<typeof setTimeout> | null = null;
      let newest: { rgb: Uint8Array; ranges: readonly (readonly [number, number])[] } | null = null;
      const tell = () => {
        later = null;
        const v = viewRef.current;
        const f = newest;
        newest = null;
        if (!f || !frameRef.current || v.kind !== 'drawn') return;
        told = performance.now();
        frameRef.current(f.rgb, f.ranges, v.site);
      };
      offs.push(() => {
        if (later !== null) clearTimeout(later);
      });
      offs.push(
        h.on('pick', (e) => {
          picks.push({ strip: e.strip, pixel: e.pixel, hold: e.hold });
          // A tap is its taker's alone (a travel's route adds the strip), so it chooses nothing else (decision 29).
          if (e.hold || taking.current === 0) pickRef.current?.(e);
          if (picks.length > 32) picks.shift();
        }),
      );
      if (showRef.current === 'view') {
        // A view draws the installation, not what is lit: it asks for no frames.
        h.setMode('view');
        setRenderer({ kind: 'ready', house: h });
        const ro = new ResizeObserver(() => h.resize());
        ro.observe(canvas);
        offs.push(() => ro.disconnect());
        offs.push(onReducedMotion((on) => h.setReducedMotion(on)));
        return;
      }
      const off = feed.want(
        FPS,
        (frame, watching) => {
          if (!drawFrame(h, frame.rgb, watching.ranges ?? [], watching.gen)) return;
          if (frameRef.current) {
            newest = { rgb: frame.rgb, ranges: watching.ranges ?? [] };
            const since = performance.now() - told;
            if (since > 500) tell();
            else if (later === null) later = setTimeout(tell, 500 - since);
          }
          log.push({ seq: frame.seq, time: frame.time });
          if (log.length > 128) log.shift();
        },
        asks.current,
      );
      feedOff.current = off;
      h.setMode(showRef.current === 'mine' || showRef.current === 'rehearsal' ? 'tryOn' : 'live');
      offs.push(() => {
        feedOff.current = null;
        off();
      });
      offs.push(onReducedMotion((on) => h.setReducedMotion(on)));
      const ro = new ResizeObserver(() => {
        h.resize();
        for (const fn of [...moveFns.current]) fn();
      });
      ro.observe(canvas);
      offs.push(() => ro.disconnect());
      setRenderer({ kind: 'ready', house: h });
    })();
    return () => {
      alive = false;
      for (const off of offs) off();
      // Whatever its loads still bring changes nothing now.
      loads.current?.cancel();
      house?.dispose();
      houseRef.current = null;
      setRenderer({ kind: 'pending' });
    };
  }, [shell]);

  // A load: the site, and again after every reload and every restart of
  // the server. Nothing here changes what is shown: each step's outcome,
  // success or failure, goes to the loads with this load's token, and the
  // loads take only the newest load's (app/loads.ts). A later reload or
  // restart starts a newer load, and so makes this one's outcomes old.
  useEffect(() => {
    const L = loads.current!;
    const { gen, boot } = fromKey(loadFor);
    if (renderer.kind === 'pending') return;
    if (renderer.kind === 'none') {
      // No picture to be had: the places, as far as they can be fetched, and why.
      const token = L.start(gen, boot);
      void loadSite().then(
        (site) => L.deliver(token, { kind: 'failed', why: renderer.why, site }),
        () => L.deliver(token, { kind: 'failed', why: renderer.why, site: null }),
      );
      return;
    }
    // Until the first state, which server is answering is not known.
    if (boot === undefined) return;
    const token: Token = L.start(gen, boot);
    void load(token, renderer.house).then((o) => L.deliver(token, o));
  }, [renderer, loadFor]);

  /**
   * load fetches what the site at token's generation and boot needs and
   * prepares it off screen, and says how it went. It changes nothing on
   * screen: what it comes to goes to the loads.
   */
  async function load(token: Token, h: House): Promise<Outcome<Site, Ready>> {
    let site: Site | null = null;
    try {
      site = await loadSite(token.gen, token.boot);
      // Answered from a later generation than asked: the newer load will show it.
      if (site.gen !== token.gen) return { kind: 'stale' };
      if (site.scene.kind === 'none') return { kind: 'none', site };
      const [bytes, scene] = await Promise.all([loadGeometry(site), sceneInput(site)]);
      const { parseGeometry } = await import('../house/geometry.ts');
      const geometry = parseGeometry(bytes);
      const prepared = await h.prepare(geometry, scene, siteInfo(site));
      return { kind: 'prepared', site, gen: site.gen, prepared: { prepared, scene: scene.kind, geometry, camera: site.cameras?.[0] ?? null } };
    } catch (err) {
      // A reload while loading (409): the load the reload started shows the site.
      if (err instanceof GenChanged) return { kind: 'stale' };
      return { kind: 'failed', why: 'failed', site: site ?? (await loadSite(token.gen, token.boot).catch(() => null)) };
    }
  }

  // What is shown just became the newest load's picture: its strips, and
  // the newest frame, at once.
  useEffect(() => {
    const h = houseRef.current;
    if (!h || view.kind !== 'drawn' || view.frames === null) {
      onScreen.current = view;
      return;
    }
    // The canvas may only now be on screen (it was hidden under the list): size it to what it is shown at.
    h.resize();
    h.setStrips(store.getSnapshot().topics.strips?.strips ?? null);
    const last = feed.last();
    if (last && takes(asks.current, last.watching) && linkRef.current === 'live' && drawFrame(h, last.frame.rgb, last.watching.ranges ?? [], last.watching.gen)) {
      // A still house sends no frame again: the one shown now is the one to read.
      frameRef.current?.(last.frame.rgb, last.watching.ranges ?? [], view.site);
    }
    onScreen.current = view;
  }, [view]);

  useEffect(() => {
    houseRef.current?.setStrips(strips?.strips ?? null);
  }, [strips, renderer]);

  useEffect(() => {
    houseRef.current?.setHighlight(highlight);
  }, [highlight, renderer, view]);

  // What is chosen: a place, or exact lights. Kept by value, so a new array with the same ranges draws nothing new.
  const chosenKey = chosen === null ? '' : typeof chosen === 'string' ? chosen : JSON.stringify(chosen);
  useEffect(() => {
    const h = houseRef.current;
    if (!h || view.kind !== 'drawn') return;
    if (chosen === null || typeof chosen === 'string') {
      h.setChosenSpans(null);
      h.setChosen(chosen);
    } else {
      h.setChosen(null);
      h.setChosenSpans(chosen);
    }
  }, [chosenKey, renderer, view]);

  // The try-on's own frames, or (held) the house's.
  useEffect(() => {
    if (show === 'view' || show === 'rehearsal') return;
    asks.current = show;
    if (feedOff.current) feed.show(feedOff.current, show);
    houseRef.current?.setMode(show === 'mine' ? 'tryOn' : 'live');
  }, [show, renderer]);

  // A view's answer, and the side it is seen from.
  useEffect(() => {
    houseRef.current?.setInk(ink ?? null);
  }, [ink, renderer, view]);
  useEffect(() => {
    houseRef.current?.setLightInk(lightInk);
  }, [lightInk, renderer, view]);
  useEffect(() => {
    houseRef.current?.setSide(side);
  }, [side, renderer, view]);

  // Checking freezes the picture; Lost freezes it and turns it gray. Live
  // again, it draws the newest frame at once.
  useEffect(() => {
    const h = houseRef.current;
    if (!h) return;
    h.setLink(linkState);
    const last = feed.last();
    if (linkState === 'live' && last && takes(asks.current, last.watching)) drawFrame(h, last.frame.rgb, last.watching.ranges ?? [], last.watching.gen);
  }, [linkState, renderer]);

  const drawn = view.kind === 'drawn';

  const label = [named ?? WORDS.houseLabel, link.kind === 'lost' && link.since !== null ? WORDS.houseAsOf(link.since) : '', keysLabel ?? WORDS.houseKeys].filter(Boolean).join(' ');

  const stage = (
    <div className={styles.stage} hidden={view.kind === 'fallback'} style={vars({ '--stage-h': stageHeight ? `${stageHeight}px` : '260px' })}>
      {/* The canvas in a box of its own, so what a screen draws over the picture (onOverlay) sits beside a box with no
          words and no control: words and grips on a picture are the design, not two siblings colliding. */}
      <div className={styles.picture}>
        <HouseCanvas canvasRef={canvasRef} className={styles.canvas} drawn={drawn} label={label} house={houseRef} />
      </div>
      {/* After the picture, so what is drawn on it is above it: a press on it is its own, one beside it turns the picture. */}
      {onOverlay && drawn && <div ref={onOverlay} className={styles.handles} data-house-overlay />}
      {/* With no key line of its own, where the screen asks (the show editor's pictures), Reset view sits on the
          picture's corner once moved. */}
      {cornerReset && !keyLine && moved && drawn && (
        <Button className={cx(text.m, styles.reset, styles.resetOn)} onPress={() => houseRef.current?.resetView()}>
          {WORDS.resetView}
        </Button>
      )}
      {view.kind === 'loading' && (
        <div className={styles.loading} role="img" aria-label={WORDS.houseLoading}>
          <HouseOutline />
        </div>
      )}
    </div>
  );

  return (
    <section className={cx(styles.house, className)} data-show={show} data-shell={shell} data-fill={fill || undefined} data-key-below={keyBelow || undefined} data-house={view.kind} data-link={linkState} aria-label={WORDS.house}>
      {view.kind === 'fallback' && <Fallback why={WHY_WORDS[view.why]} site={view.site} />}
      {/* The stage stays in the page under the list, so the renderer keeps
          its canvas and draws there again once a later site loads. A view's
          overlay sits beside the stage, not beside the canvas: its marks are
          over the picture, never a control's siblings. */}
      {overlay ? (
        <div className={styles.withOverlay}>
          {stage}
          {drawn && renderer.kind === 'ready' && (
            <div className={styles.overlay} data-camera={cameraTick}>
              {overlay((pts) => renderer.house.project(pts))}
            </div>
          )}
        </div>
      ) : (
        stage
      )}
      {/* The key line holds its place while the house loads, so the screen under it does not jump when it draws. */}
      {keyLine && (drawn || view.kind === 'loading' || (end && view.kind === 'fallback')) && (
        <div className={styles.keyline} data-house-keyline>
          <div className={styles.start}>
            {keyStart}
            {moved && (
              <Button className={cx(text.m, styles.reset)} onPress={() => houseRef.current?.resetView()}>
                {WORDS.resetView}
              </Button>
            )}
          </div>
          {legend ? (
            <div className={styles.key} hidden={!drawn}>
              {legend}
            </div>
          ) : (
          // On a phone its room is kept while the house loads, so nothing under it or above it moves when it draws (T-search).
          <Key entries={key} shell={shell} links={keyLinks} hidden={!drawn && shell !== 'phone'} hold={!drawn && shell === 'phone'} />
          )}
          <div className={styles.end}>
            {keyExtra}
            {end}
          </div>
        </div>
      )}
    </section>
  );
}
