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
import { Fragment, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { later } from './later.ts';
import { Button as KitButton } from '../kit/Button.tsx';
import { ListRow } from '../kit/ListRow.tsx';
import { useLink } from '../api/connection.ts';
import { Link } from './Link.tsx';
import { feed, takes, type FeedShow } from '../api/feed.ts';
import { GenChanged, loadGeometry, loadScene, loadSite } from '../api/site.ts';
import { store } from '../api/store.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import type { House, LinkState, PickEvent, Picked, Prepared, SceneInput, ScreenPoint, SiteInfo } from '../house/house.ts';
import type { Ink } from '../house/frame.ts';
import { coveredKey, framePose, type Covered, type Home, type SiteCamera, type Vec } from '../house/camera.ts';
import type { Box, Geometry } from '../house/geometry.ts';
import type { KeyEntry } from '../house/states.ts';
import { TOLERANCE_DESK, TOLERANCE_PHONE } from '../house/pick.ts';
import { HouseCanvas } from './HouseCanvas.tsx';
import { WORDS } from '../words.ts';
import { addHouseDiag, type FrameNote } from './houseDiag.ts';
import { accepts, createLoads, fromKey, LOAD_MS, loadKey, retryable, WHY_BARE, WHY_WORDS, type Outcome, type Token, type View, type Why } from './loads.ts';
import type { Shell } from './routes.ts';
import { HouseOutline, Waiting } from './Shape.tsx';
import styles from './HouseStage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';
import { vars } from '../styles/vars.ts';
import { KeyMark } from './KeyMark.tsx';
import { onReducedMotion, reducedMotion } from '../styles/motion.ts';
import { changeChoice, kept, siteKey, useChoice } from './layers.ts';
import { ShowLayers } from './ShowLayers.tsx';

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

async function sceneInput(site: Site, fresh = false): Promise<SceneInput> {
  const bytes = loadScene(site, fresh);
  if (!bytes) return { kind: 'none' };
  if (site.scene.kind === 'model') return { kind: 'model', glb: await bytes };
  const plan = site.scene.plans?.[0];
  if (!plan) return { kind: 'none' };
  return { kind: 'plan', image: await svgImage(await bytes), viewBox: plan.view_box, scale: plan.scale, z: plan.z };
}

/** The mark beside each word of the key: the shape the house draws for it. */

// The whole key's sheet, loaded when it is first opened (the phone's sheets are their own chunk: app/ready.ts).
const KeySheet = later(() => import('../kit/Sheet.tsx').then((m) => m.Sheet), () => null);

/**
 * The picture's key: each item's mark and its words. HouseStage draws it under its picture; a screen with two pictures
 * draws one for both (the show editor, FX4 T53), with its own words for an item where the design gives them.
 */
export function Key({ entries, shell, words, links, hidden = false, hold = false, className, kinds, oneLine = false }: { entries: readonly KeyEntry[]; shell: 'phone' | 'desktop'; words?: Partial<Record<KeyEntry, string>> | undefined; links?: Partial<Record<KeyEntry, string>> | undefined; hidden?: boolean; /** Not shown, its room kept (the phone's Tonight while the house loads). */ hold?: boolean; className?: string | undefined; /** Only these kinds of mark, in this order (a place's own strips', Tonight's commonest first: FX1c, M4); all, in the key's order, when absent. */ kinds?: readonly KeyEntry[] | undefined; /** One line (the phone, FX1c, M4): what does not fit is one 44 px control that opens the whole key in a sheet. */ oneLine?: boolean }) {
  // Given kinds, those of them the picture draws, in the kinds' order (Tonight's commonest first); else every entry.
  const shown = kinds ? kinds.filter((k) => entries.includes(k)) : entries;
  // Its rows (FX1c, PT2): each entry whole, its mark beside its words, so where the rows break comes from the entries'
  // measured widths and the room of the line it is on (keyRows.ts), measured again whenever either changes size (a
  // larger text setting, a turned phone): one line while they fit, whole entries after, none alone. One line instead
  // (oneLine): as many entries as fit beside the control for the rest, measured on a hidden copy of every entry.
  const ref = useRef<HTMLUListElement>(null);
  const measureRef = useRef<HTMLUListElement>(null);
  const [breaks, setBreaks] = useState<readonly number[]>([]);
  const [fit, setFit] = useState<number>(shown.length);
  const [all, setAll] = useState(false);
  const named = shown.join(' ');
  useLayoutEffect(() => {
    const ul = ref.current;
    const line = ul?.parentElement;
    if (!ul || !line || hidden) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(ul).columnGap) || 0;
      if (oneLine) {
        const copy = measureRef.current;
        if (!copy) return;
        const widths = [...copy.querySelectorAll<HTMLElement>(':scope > li[data-key-copy]')].map((li) => li.getBoundingClientRect().width);
        const more = copy.querySelector<HTMLElement>('[data-key-more-copy]')?.getBoundingClientRect().width ?? 0;
        const room = ul.clientWidth;
        let n = widths.length;
        const span = (k: number) => widths.slice(0, k).reduce((t, w) => t + w, 0) + gap * Math.max(0, k - 1);
        if (span(n) > room + 0.5) {
          n = 0;
          while (n < widths.length && span(n + 1) + gap + more <= room + 0.5) n++;
        }
        setFit(n);
        return;
      }
      const pad = getComputedStyle(line);
      const room = line.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
      const items = [...ul.querySelectorAll<HTMLElement>(':scope > li[data-key-entry]')];
      const next = keyBreaks(items.map((li) => li.getBoundingClientRect().width), room, gap);
      setBreaks((was) => (was.length === next.length && was.every((b, i) => b === next[i]) ? was : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(oneLine ? ul : line);
    for (const li of (oneLine ? measureRef.current : ul)?.querySelectorAll(':scope > li') ?? []) watch.observe(li);
    return () => watch.disconnect();
  }, [named, hidden, oneLine]);
  const entry = (k: KeyEntry, attrs: Record<string, string | true>) => (
    <li className={cx(text.m, styles.entry)} {...attrs}>
      <KeyMark entry={k} />
      {links?.[k] && !attrs['data-key-copy'] ? (
        <Link to={links[k] as string} className={cx(styles.keyLink)}>
          {words?.[k] ?? WORDS.keys[k]}
        </Link>
      ) : (
        (words?.[k] ?? WORDS.keys[k])
      )}
    </li>
  );
  const rest = oneLine ? shown.length - Math.min(fit, shown.length) : 0;
  return (
    <>
      <ul ref={ref} className={cx(styles.key, oneLine && styles.keyOneLine, className)} aria-label={WORDS.key} hidden={hidden} aria-hidden={hold || undefined} data-hold={hold || undefined} data-key data-shell-key={shell} data-key-one-line={oneLine || undefined}>
        {(oneLine ? shown.slice(0, fit) : shown).map((k, i) => (
          <Fragment key={k}>
            {/* A new row where the measured widths put one: whole entries, none alone (FX1c, PT2; keyRows.ts). */}
            {!oneLine && breaks.includes(i) && <li className={styles.keyBreak} aria-hidden="true" />}
            {entry(k, { 'data-key-entry': k })}
          </Fragment>
        ))}
        {rest > 0 && (
          <li className={styles.moreSlot}>
            <Button className={cx(text.m, styles.more)} onPress={() => setAll(true)} aria-label={WORDS.keyAll(rest)} data-key-more>
              {WORDS.keyMore(rest)}
            </Button>
          </li>
        )}
      </ul>
      {/* Every entry, measured where nobody sees it: what fits on the one line comes from these (oneLine). */}
      {oneLine && (
        <ul ref={measureRef} className={cx(styles.key, styles.keyMeasure)} aria-hidden="true">
          {shown.map((k) => (
            <Fragment key={k}>{entry(k, { 'data-key-copy': true })}</Fragment>
          ))}
          <li className={cx(text.m, styles.more)} data-key-more-copy>
            {WORDS.keyMore(shown.length)}
          </li>
        </ul>
      )}
      {all && (
        <Suspense fallback={<Waiting />}>
        <KeySheet title={WORDS.key} onClose={() => setAll(false)}>
          <ul className={cx(styles.keyAll)} aria-label={WORDS.key}>
            {shown.map((k) => (
              <Fragment key={k}>{entry(k, { 'data-key-all': k })}</Fragment>
            ))}
          </ul>
        </KeySheet>
        </Suspense>
      )}
    </>
  );
}

/**
 * Fallback stands in for the picture, in the picture's own room (HS review 1, M3: drawn inside the stage, which keeps
 * its size, so the screen's other controls stay where they were): why, the places as far as they are known, and, where
 * asking again may mend it (a load that failed or was not answered in time: HS), Try again, which asks again,
 * replacing what is on the way. While that is on its way the button is busy, so a second press asks nothing (M2). The
 * words and the button stay in view; the list scrolls under them. A row does what a tap on that place in the picture
 * does where the screen's job is to choose a place (S1: `to` or `press`); elsewhere it is the place's name and size.
 */
function Fallback({ why, site: known, retry, retrying, place, roomy }: { why: Why; site: Site | null; retry: () => void; retrying: boolean; place: PlaceAction | undefined; roomy: boolean }) {
  // A picture too short for a list (HS review 2, R2-S1: the show editor's at 1024 by 768): why and Try again alone,
  // and the words do not say the places are listed here.
  const site = roomy ? known : null;
  return (
    <div className={styles.fallback} data-house-fallback data-why={why} data-retrying={retrying || undefined} data-compact={roomy ? undefined : true}>
      <div className={styles.fallbackTop}>
        <p className={cx(text.b, styles.why)}>{retrying ? WORDS.houseTrying : site ? WHY_WORDS[why] : WHY_BARE[why]}</p>
        {retryable(why) && (
          <KitButton tone="gray" size="sm" busy={retrying} onPress={retry}>
            {WORDS.houseTryAgain}
          </KitButton>
        )}
      </div>
      {site && (
        <ul className={styles.places} aria-label="Places">
          {(site.places ?? []).map((p) => (
            <li key={p.id} className={styles.place}>
              {place ? (
                <ListRow name={p.name} value={WORDS.lights(p.lights)} {...('to' in place ? { to: place.to(p.id) } : { onPress: () => place.press(p.id) })} />
              ) : (
                <>
                  <span className={text.b}>{p.name}</span>
                  <span className={cx(text.m, styles.count)}>{WORDS.lights(p.lights)}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The least height of the picture's room in which its places are listed in its stead (HS review 2, R2-S1): why, Try
 * again and two rows of the list. Shorter (the show editor's pictures at 1024 by 768: 72 to 114 px), why and Try again alone.
 */
const ROOMY_PX = 180;

/** What a row of the list that stands in for the picture does (S1): leads to a page, or does what the screen says. */
export type PlaceAction = { to: (place: string) => string } | { press: (place: string) => void };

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
  /**
   * The picture's own view, where a screen gives one (HS2): a box of the site to frame, [x0, y0, z0, x1, y1, z1] in
   * meters with Z up, or 'lights' to frame the lights' own extent, centered. On the side given, from the site camera's
   * direction. The picture starts there and is not "moved" (no Reset view); a person's move is, and Reset view and a
   * resize while unmoved return to it. Given as a new value later, the picture goes there if it is not moved. Not
   * given: the site's own view, exactly as before.
   */
  home?: Home | null | undefined;
  /**
   * How much of the picture's box, at each edge, the screen draws over it, in CSS px (HS3): { top, right, bottom,
   * left }, a missing edge 0. The fit (the first pose, Reset view, a resize while unmoved, a home of either kind) keeps
   * its subject (the home, else the site's box) in what is left, centered there. A new value (by value) refits a picture
   * not moved; moved, it stays, and Reset view refits. Not given: the whole picture, exactly as before.
   */
  covered?: Covered | null | undefined;
  /** Drawn over the picture, again whenever the camera moves: given where points of the house are on the canvas now. */
  overlay?: ((project: (points: readonly Vec[]) => ScreenPoint[]) => ReactNode) | undefined;
  /** In place of the house's own key of strip states (a view's key says what its colors mean). */
  legend?: ReactNode;
  className?: string | undefined;
  /** A tap (or a press and hold) on a light of the house. */
  onPick?: ((e: PickEvent) => void) | undefined;
  /** A tap on the picture where there is no light (not a hold, not a drag that turned it), with Shift down or not (FX7). */
  onMiss?: ((e: { shift: boolean }) => void) | undefined;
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
  /** Only these kinds of mark in its key, in this order (a place's own strips', Tonight's commonest first: FX1c, M4); every one drawn when absent. */
  keyKinds?: readonly KeyEntry[] | undefined;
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
  /**
   * The key on one line, as the phone's (whole entries, then one control for the rest), where its line is under the
   * picture: the studio under 1280 px, whose line is then as tall whatever the key says and whatever is at its start,
   * so a try-on's longer words and its hold chip take nothing from the picture (FX10, point 4; review 1, M2).
   */
  keyOneLine?: boolean;
  /** The picture's spoken name, where a screen shows more than one (the show editor's two). */
  label?: string | undefined;
  /** Given the element over the drawn picture, its box the canvas's, for what a screen draws on the house (the studio's travel handles, D6); null when it goes. */
  onOverlay?: ((el: HTMLElement | null) => void) | undefined;
  /**
   * What a row of the places listed in the picture's stead does (HS review 1, S1), on a screen whose job is to choose
   * a place: what a tap on that place in the picture would have. Without it a row is only the place's name and size.
   */
  place?: PlaceAction | undefined;
  /** Told the key's items as the picture draws them, where a screen draws the key itself (the show editor's, for both pictures). */
  onKey?: ((k: readonly KeyEntry[]) => void) | undefined;
  /**
   * Reset view on the picture's own corner once moved, for a picture with no key line where its screen asks for it
   * (the show editor's two, FX4). Every other picture with no key line is as it was: no corner Reset (Calibrate's
   * corner, a phone job whose controls are all 56 px; the Workshop's views, Places and Travel paths; the phone's Why).
   */
  cornerReset?: boolean;
  /** The "Show" menu of the model's drawing layers on the picture's bottom left corner (FX8: the studio's picture); every picture follows the choice. */
  layersMenu?: boolean;
}

export function HouseStage({ shell, stageHeight, show = 'house', ink, lightInk = null, side = 'front', home = null, covered = null, overlay, legend, className, onPick, onMiss, chosen = null, end, keyLine = true, highlight = null, onHoverStrip, onReady, onFrame, keyExtra, fill = false, keyBelow = false, keyStart, keyOneLine = false, keysLabel, keyLinks, keyKinds, label: named, of, onOverlay, onKey, cornerReset = false, place, layersMenu = false }: HouseStageProps) {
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
  // Try again (HS): each press is a newer load, asking afresh for what the last one waited on. asked is the attempt the
  // last load was started for, written by the load's effect.
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(0);
  // A Try again on its way (HS review 1, M2): until the newer load's outcome is shown (drawn, or a fallback again, at
  // its bound at the latest), the button is busy and a second press asks nothing.
  const [retrying, setRetrying] = useState(false);
  // Whether the picture's room is tall enough for the list in its stead (HS review 2, R2-S1: ROOMY_PX), measured on the
  // stage, whose size the list never changes (it is drawn over the canvas, inset 0).
  const stageRef = useRef<HTMLDivElement>(null);
  const [roomy, setRoomy] = useState(true);
  useEffect(() => {
    const st = stageRef.current;
    if (!st || typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(() => setRoomy(st.clientHeight >= ROOMY_PX));
    o.observe(st);
    return () => o.disconnect();
  }, []);
  // What the picture's state last said to a screen reader (M2), politely, never moving focus.
  const [said, setSaid] = useState('');
  const troubled = useRef(false);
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
  const missRef = useRef(onMiss);
  // How many take the picture's taps now (onTap): while any does, a tap goes to them and not to onPick (nor onMiss).
  const taking = useRef(0);
  useLayoutEffect(() => {
    pickRef.current = onPick;
    missRef.current = onMiss;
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
    const picks: { strip: number | null; pixel: number; hold: boolean; shift: boolean }[] = [];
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
      marked: () => house?.marked() ?? null,
      // Each strip's middle on the canvas, as the stage's stripPoints gives the keyboard's walk (FX7's reads click these).
      stripPoints: () => {
        const m = middles.current;
        return (house?.project(m.map((x) => x.at)) ?? []).flatMap((p, i) => (p.visible ? [{ strip: (m[i] as (typeof m)[number]).strip, x: p.x, y: p.y }] : []));
      },
      looks: () => house?.looks() ?? [],
      key: () => house?.key() ?? [],
      frames: () => log.slice(),
      picks: () => picks.slice(),
      scene: () => sceneKind.current,
      colorAt: (i) => house?.colorAt(i) ?? null,
      project: (pts) => house?.project(pts) ?? [],
      pick: (x, y) => house?.pick(x, y) ?? null,
      home: (h) => setDiagHome(h),
      covered: (c) => setDiagCovered(c),
      moved: () => house?.moved ?? false,
      fitted: () => house?.view() ?? null,
      lights: (most = 400) => {
        const g = geometry.current;
        if (!g) return [];
        const placedAt: [number, number, number][] = [];
        for (let i = 0; i < g.count; i++) {
          const p: [number, number, number] = [g.positions[i * 3] as number, g.positions[i * 3 + 1] as number, g.positions[i * 3 + 2] as number];
          if (!p.some(Number.isNaN)) placedAt.push(p);
        }
        const step = Math.max(1, Math.ceil(placedAt.length / most));
        return placedAt.filter((_, i) => i % step === 0 || i === placedAt.length - 1);
      },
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
      // A device that can draw the house but not its lights (no layer at any size: house.ts): the picture is not shown
      // as the lights' picture; the places are listed and why, as for a browser with no WebGL (FX12 review 1, M2).
      offs.push(
        h.on('nolights', () => {
          if (alive) setRenderer({ kind: 'none', why: 'lights' });
        }),
      );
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
          picks.push({ strip: e.strip, pixel: e.pixel, hold: e.hold, shift: e.shift });
          // A tap is its taker's alone (a travel's route adds the strip), so it chooses nothing else (decision 29).
          if (e.hold || taking.current === 0) pickRef.current?.(e);
          if (picks.length > 32) picks.shift();
        }),
      );
      offs.push(
        h.on('miss', (e) => {
          if (taking.current === 0) missRef.current?.(e);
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
    // Asked again (Try again): every request of this load is a new one, whatever an older one left on the way.
    const fresh = attempt !== asked.current;
    asked.current = attempt;
    const token: Token = L.start(gen, boot);
    // A load not answered in time says so in the house's own place, with Try again (HS): the stall of one request, or
    // of a step after it, leaves no "loading" for ever. Its own answer, if it comes later, is still drawn; a newer
    // load's token makes it old (loads.ts). The places it lists are the site's, if that much came (the same request
    // the load makes: api/site.ts shares it).
    let known: Site | null = null;
    const slow = setTimeout(() => L.deliver(token, { kind: 'failed', why: 'slow', site: known }), LOAD_MS);
    void load(token, renderer.house, fresh).then((o) => {
      // Stale (the server reloaded past this load's generation) ends nothing: the newer generation's load replaces this
      // one when the socket brings it, and until then this load's bound still says slow, with Try again, so a Try
      // again is never busy for ever (HS review 2, R2-M1).
      if (o.kind !== 'stale') clearTimeout(slow);
      L.deliver(token, o);
    });
    // After the load's own (fresh) request is made, so this shares it, never a stuck one it replaced.
    loadSite(gen, boot).then((x) => (known = x), () => undefined);
    return () => clearTimeout(slow);
  }, [renderer, loadFor, attempt]);

  /**
   * load fetches what the site at token's generation and boot needs and
   * prepares it off screen, and says how it went. It changes nothing on
   * screen: what it comes to goes to the loads.
   */
  async function load(token: Token, h: House, fresh: boolean): Promise<Outcome<Site, Ready>> {
    let site: Site | null = null;
    try {
      site = await loadSite(token.gen, token.boot, fresh);
      // Answered from a later generation than asked: the newer load will show it.
      if (site.gen !== token.gen) return { kind: 'stale' };
      if (site.scene.kind === 'none') return { kind: 'none', site };
      const [bytes, scene] = await Promise.all([loadGeometry(site, fresh), sceneInput(site, fresh)]);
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

  // The canvas is on screen only once a picture is drawn (it is hidden while it loads, so the renderer's resize found
  // no size): its drawing buffer is sized to it here, before the page is painted, so the first frame drawn is never
  // the canvas's default 300 by 150 stretched (HS review 1, N1).
  useLayoutEffect(() => {
    if (view.kind === 'drawn') houseRef.current?.resize();
  }, [view]);

  // The outcome of a Try again is shown: the button is pressable again. And what is shown now is said (M2): the
  // picture's trouble and Try again's words, and that it has loaded once it is drawn after trouble.
  useEffect(() => {
    setRetrying(false);
    if (view.kind === 'fallback' && retryable(view.why)) {
      troubled.current = true;
      setSaid(view.site && roomy ? WHY_WORDS[view.why] : WHY_BARE[view.why]);
    } else if (view.kind === 'drawn' && troubled.current) {
      troubled.current = false;
      setSaid(WORDS.houseBack);
    }
  }, [view]);
  const tryAgain = () => {
    if (retrying) return;
    setRetrying(true);
    setSaid(WORDS.houseTrying);
    setAttempt((a) => a + 1);
  };

  // What is shown just became the newest load's picture: its strips, and
  // the newest frame, at once.
  useEffect(() => {
    const h = houseRef.current;
    if (!h || view.kind !== 'drawn' || view.frames === null) {
      onScreen.current = view;
      return;
    }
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
  // The screen's own view (HS2), kept by value, so a new array with the same box changes nothing. The diagnostics'
  // home (houseDiag.ts) stands in for the prop, through this same effect, for the reads of it.
  const [diagHome, setDiagHome] = useState<Home | null | undefined>(undefined);
  const shownHome = diagHome !== undefined ? diagHome : home;
  const homeKey = shownHome === null ? '' : JSON.stringify(shownHome);
  useEffect(() => {
    houseRef.current?.setHome(shownHome);
  }, [homeKey, renderer, view]);
  // What the screen draws over the picture (HS3), kept by value; the diagnostics' stands in for the prop as home's does.
  const [diagCovered, setDiagCovered] = useState<Covered | null | undefined>(undefined);
  const shownCovered = diagCovered !== undefined ? diagCovered : covered;
  // The four edges in one order, a missing edge 0 (HS3 review 1, M3): a cover written otherwise is the same value.
  const shownCoveredKey = coveredKey(shownCovered);
  useEffect(() => {
    houseRef.current?.setCovered(shownCovered);
  }, [shownCoveredKey, renderer, view]);

  // FX8: the model's layers this device draws (app/layers.ts), on every picture, as they change here or in another
  // window; a choice about a layer the model shown no longer has, or one the config now agrees with, is forgotten.
  const [layerSite] = useState(siteKey);
  const layerChoice = useChoice(layerSite);
  const modelLayers = view.kind === 'drawn' && view.site.scene.kind === 'model' ? (view.site.scene.layers ?? []) : null;
  useEffect(() => {
    houseRef.current?.setLayers(layerChoice);
  }, [layerChoice, renderer]);
  useEffect(() => {
    if (!modelLayers) return;
    if (kept(modelLayers, layerChoice) !== layerChoice) changeChoice(layerSite, (c) => kept(modelLayers, c));
  }, [modelLayers, layerChoice, layerSite]);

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
    <div ref={stageRef} className={styles.stage} data-fallback={view.kind === 'fallback' || undefined} style={vars({ '--stage-h': stageHeight ? `${stageHeight}px` : '260px' })}>
      {/* A view's overlay (its marks over the picture, never a control's siblings) is drawn inside the stage, raised
          over the canvas: the stage keeps one place in the page whether a screen gives an overlay or not, so a change of
          view that adds or drops one never remounts the stage and its canvas (HS; FX3a's WS32). */}
      {overlay && drawn && renderer.kind === 'ready' && (
        <div className={styles.overlay} data-camera={cameraTick}>
          {overlay((pts) => renderer.house.project(pts))}
        </div>
      )}
      {/* The canvas in a box of its own, so what a screen draws over the picture (onOverlay) sits beside a box with no
          words and no control: words and grips on a picture are the design, not two siblings colliding. */}
      <div className={styles.picture}>
        <HouseCanvas canvasRef={canvasRef} className={styles.canvas} drawn={drawn} label={label} house={houseRef} />
      </div>
      {/* After the picture, so what is drawn on it is above it: a press on it is its own, one beside it turns the picture. */}
      {onOverlay && drawn && <div ref={onOverlay} className={styles.handles} data-house-overlay />}
      {/* With no key line of its own, where the screen asks (the show editor's pictures), Reset view sits on the
          picture's corner once moved. */}
      {/* FX8: the model's layers, on the picture's own corner (as the show editor's Reset view is), out of every line's
          flow, so it moves nothing in any arrangement of the key line. */}
      {layersMenu && drawn && modelLayers && modelLayers.length > 0 && (
        <div className={styles.layersOn} data-layers-on>
          <ShowLayers site={layerSite} layers={modelLayers} />
        </div>
      )}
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
      {view.kind === 'fallback' && <Fallback why={view.why} site={view.site} retry={tryAgain} retrying={retrying} place={place} roomy={roomy} />}
    </div>
  );

  return (
    <section className={cx(styles.house, className)} data-show={show} data-shell={shell} data-fill={fill || undefined} data-key-below={keyBelow || undefined} data-key-one-line={(keyOneLine && shell !== 'phone') || undefined} data-house={view.kind} data-link={linkState} aria-label={WORDS.house}>
      {/* The stage is always this one element here, with its overlay inside it, and the list that stands in for the
          picture inside it too, over the canvas, which keeps its size: the renderer draws there again once a later
          site loads. */}
      {stage}
      <p className={styles.said} role="status">
        {said}
      </p>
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
          <Key entries={key} shell={shell} links={keyLinks} hidden={!drawn && shell !== 'phone'} hold={!drawn && shell === 'phone'} kinds={keyKinds} oneLine={shell === 'phone' || keyOneLine} />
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
