// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The house renderer (plan 3.4): the picture of the house every screen is
// built around. Imperative, three.js, no React: frames go from the socket
// straight here, never through React.
//
//   createHouse(canvas, options): House
//   house.setSite(geometry, scene, site)  house.setFrame(rgb, ranges, still)  house.setStrips(states)
//   house.prepare(geometry, scene, site) → prepared   house.commit(prepared)   house.release(prepared)
//   house.setMode(live | tryOn | view)    house.setChosen(place)       house.setHighlight(place)
//   house.setCamera(name | pose)          house.resetView()            house.resize()
//   house.pick(x, y) → {strip, pixel}     house.project(points)        house.unproject(x, y, onto)
//   house.on('pick' | 'miss' | 'hover' | 'camera' | 'key', fn)        house.dispose()
//   house.setLink(live | frozen | lost)   house.setReducedMotion(on)   house.stats()
//   house.looks()  house.key()  house.colorAt(pixel)  house.moved
//   house.setInk(inks)   (W2a: a Workshop view's answer, in view mode)
//   house.distance(points)  (W5b: how far from the camera)
//   house.setLightInk(rgb)  (W5a: a view's answer light by light, over the strips' inks)
//   house.setLayers(choice)  (FX8: which of the model's drawing layers this device draws)
//
// The API is frozen once F4b lands: a later slice that needs more adds a
// method and changes none (docs/architecture.md, F4b.1).
//
// What it draws (the design's "Night Glass"): every light a dot, in the
// frame's own color, with a glow when lit and a small gray disc when off;
// the six states of a strip as shapes (house/states.ts); a dead light as
// a gap; strips behind the house faintly through it; the scene model's
// surfaces and edges, or a plan drawing laid flat. Every color is a token
// read from the page's computed style (decision F1b.2).
//
// What it costs: it draws only when something changed (a frame that
// differs, a camera move, a new state) and never otherwise: no animation
// frame is asked for while nothing changes. A frame identical to the last
// is not drawn. A frame uploads the colors once (3 bytes a light). The
// pixel ratio is capped at 2.

import {
  AddEquation, AlwaysStencilFunc, CustomBlending, KeepStencilOp, MeshBasicMaterial, OneFactor, OneMinusDstAlphaFactor, OneMinusSrcAlphaFactor, WebGLRenderTarget, BufferAttribute, EqualStencilFunc, IncrementStencilOp, ReplaceStencilOp, BufferGeometry, CanvasTexture, DoubleSide, EdgesGeometry, GreaterDepth, Group,
  InstancedBufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute,
  LineSegments, Mesh, NormalBlending, PropertyBinding, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Points, Scene, ShaderMaterial,
  HalfFloatType, UnsignedByteType, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { parseColor } from '../styles/color.ts';
import { behind, boxAround, clearWindow, clipFor, corners, coveredEdges, coveredKey, DEFAULT_FOV, fitPoints, homeAlong, POLAR_MAX, POLAR_MIN, merge, planView, poseFor, ringLevel, turned, type Clear, type Covered, type Home, type Pose, type SiteCamera, type Vec } from './camera.ts';
import { applyFrame, inkColors, inkOf, litStrips, loneGaps, runsBack, type Ink, type Range } from './frame.ts';
import { bounds, neighbors, nextDead, NO_STRIP, placed, prevDead, spacing, type Box, type Geometry } from './geometry.ts';
import { nearest } from './pick.ts';
import { createPacer } from './pacer.ts';
import { createSites } from './newest.ts';
import * as S from './shaders.ts';
import { keyOf, sameLooks, stripLook, type Condition, type KeyEntry, type Mode, type StripLook } from './states.ts';

/** What the renderer needs of the site document (api/types.gen.ts Site). */
export interface SiteInfo {
  strips: readonly { id: string; place: string; first: number; last: number; condition: Condition }[];
  places: readonly { id: string; spans: readonly (readonly [number, number])[] | null }[];
  cameras: readonly ({ id: string } & SiteCamera)[];
  /** The model's drawing layers and how the config shows them (where a device has made no choice: setLayers). */
  layers: readonly { name: string; kind: 'lines' | 'surfaces'; visible?: boolean | undefined }[];
}

/** What GET /scene gave: the model, a plan drawing laid flat, or nothing to draw behind the lights. */
export type SceneInput =
  | { kind: 'model'; glb: ArrayBuffer }
  | { kind: 'plan'; image: CanvasImageSource; viewBox: readonly [number, number, number, number]; scale: number; z: number }
  | { kind: 'none' };

/** A strip's state from the strips topic (api/types.gen.ts StripState). */
export interface StripStateIn {
  id: string;
  condition: Condition;
  answers: boolean | null;
}

/** live: frames draw. frozen: frames are ignored (Checking). lost: frozen and gray. */
export type LinkState = 'live' | 'frozen' | 'lost';

export interface Picked {
  /** The strip's index in the site document, or null for a light on no strip. */
  strip: number | null;
  /** The light's global id. */
  pixel: number;
}

export interface PickEvent extends Picked {
  /** Pressed and held: the same sheet, on that exact light. */
  hold: boolean;
  /** Shift was down at the press (the studio's Shift and a click adds to what is chosen: FX7). */
  shift: boolean;
}

/** A tap on the picture where there is no light (FX7: the studio's click off the strips). Never a hold. */
export interface MissEvent {
  shift: boolean;
}

export interface CameraEvent {
  /** Whether the view has moved from where it starts (Reset view shows only then). */
  moved: boolean;
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** In front of the camera and inside the canvas. */
  visible: boolean;
}

export interface HouseOptions {
  /** How far from a strip a tap still picks it, in CSS pixels (TOLERANCE_PHONE, TOLERANCE_DESK). */
  tolerance: number;
  /** The element the tokens are read from; the canvas by default. */
  tokens?: Element;
  /** Under reduced motion the house redraws slowly: at most this often, in ms. */
  reducedMotion?: boolean;
  /** For tests: a pixel ratio instead of the device's (capped at 2 either way). */
  pixelRatio?: number;
  /** For tests: what draws, instead of a WebGLRenderer on the canvas (house.test.ts counts its draws in Node). */
  renderer?: (canvas: HTMLCanvasElement) => WebGLRenderer;
}

/** What the renderer has done, counted: the cost of a frame as work, not time. */
export interface HouseStats {
  /** Times the scene was drawn, and draw calls in the last and in all. */
  renders: number;
  drawCalls: number;
  drawCallsTotal: number;
  /** The last draw's time and all draws' on the page's clock, in ms: the CPU's part, the calls made (HS4). */
  drawMs: number;
  drawMsTotal: number;
  /** How many copies across a line is drawn with (HS4: n, its least width in device pixels), and the faces' level (1; under a view, VIEW_FACE). */
  lineCopies: number;
  face: number;
  /** Frames given, drawn, identical to the last, ignored (frozen or for another layout), held back (reduced motion). */
  framesIn: number;
  framesApplied: number;
  /**
   * framesApplied as the last render found it: the latest frame applied is drawn when the two are equal,
   * whether that render came before anyone asked or not (a static house is not drawn again).
   */
  framesDrawn: number;
  framesSame: number;
  framesIgnored: number;
  framesHeld: number;
  /** The model's drawing layers drawn now, by name (FX8: setLayers). */
  layers: string[];
  /** Lights whose colors were sent to the GPU, and bytes, in all. */
  pointsUploaded: number;
  bytesUploaded: number;
  /** The lights are drawn on a layer of their own (FX9); false where the device would not make it, and they are drawn in
   * the picture itself. */
  lightLayer: boolean;
  /** The lights' layer's type: half floats, the sums of their shares (FX9 after review 3); bytes where the device will not
   * make that (each light under the ones before it); null with no layer. */
  lightLayerType: 'half-float' | '8-bit' | null;
  /** Times the WebGL context was restored after being lost (each redraws). */
  restores: number;
  /** The WebGL context is lost now: nothing is on the canvas until it is restored and drawn again. */
  lost: boolean;
  /** Whether a draw is waiting for the next animation frame. */
  pending: boolean;
  /** Lights in the site: every one is drawn, at every zoom (FX9). */
  lights: number;
  /** The WebGL renderer's name, as the browser reports it. */
  renderer: string;
  /** The link as last told (setLink): lost draws everything in gray; and how many times it has changed. */
  link: LinkState;
  linkChanges: number;
  /** Whether it was told reduced motion is asked for (at creation, or since by setReducedMotion): it then draws at most a frame every SLOW_MS. */
  reducedMotion: boolean;
}

type Events = {
  pick: PickEvent;
  miss: MissEvent;
  hover: Picked | null;
  camera: CameraEvent;
  key: KeyEntry[];
};

/**
 * A site made ready off screen (house.prepare): its model or plan built,
 * its programs made, held by nothing the picture draws. Commit it to show
 * it, or release it.
 */
export interface Prepared {
  readonly kind: 'prepared';
}

export interface House {
  setSite(geometry: Geometry, scene: SceneInput, site: SiteInfo): Promise<void>;
  /** prepare builds a site off screen: nothing on screen changes until it is committed. */
  prepare(geometry: Geometry, scene: SceneInput, site: SiteInfo): Promise<Prepared>;
  /** commit puts a prepared site on screen, all at once (synchronously); it may be committed once. */
  commit(prepared: Prepared): void;
  /** release frees a prepared site that will not be shown. */
  release(prepared: Prepared): void;
  /**
   * setFrame draws a frame. still is asked at the moment the frame is
   * drawn (a frame held back under reduced motion is drawn later): if it
   * says no, the frame is dropped. It is required: a caller says which
   * picture its frame was taken for.
   */
  setFrame(rgb: Uint8Array, ranges: readonly Range[], still: () => boolean): void;
  setStrips(states: readonly StripStateIn[] | null): void;
  setMode(mode: Mode): void;
  /**
   * setInk gives a Workshop view's answer (slice W2a): each strip's ink, by
   * its index in the site, or null for a strip the view has no answer for.
   * In view mode the lights are drawn in their strip's ink and no frame is
   * drawn (a view is about the installation, not what is lit); a strip
   * that is not wired is its dashed line in its ink. Outside view mode it
   * is kept for when the mode turns to view.
   */
  setInk(inks: readonly (Ink | null)[] | null): void;
  /**
   * setLightInk gives a view's answer light by light (W5a: a distance, a
   * stretch, a current): 3 bytes a light, in global-id order, over the
   * strips' inks; a light at 0, 0, 0 has no answer and is drawn as one.
   * A strip that is not wired keeps its dashed line in its strip's ink.
   * null goes back to the strips' inks. Kept, as setInk's, outside view mode.
   */
  setLightInk(rgb: Uint8Array | null): void;
  /** setSide starts the view from the site's camera (front) or from the other side of the house (back), and resets to it (W2a). */
  setSide(side: 'front' | 'back'): void;
  /**
   * setHome gives the picture a screen's own view (HS2): a box of the site to frame, or 'lights' to frame the lights'
   * own extent, centered; on either side (setSide), from the site's camera's direction. It is where the picture starts
   * and what Reset view and a resize while unmoved return to, and it is not "moved". Given while the view is unmoved,
   * the picture goes there at once; moved, it stays, and Reset view goes there. null: the site's own view, as before.
   */
  setHome(home: Home | null): void;
  /**
   * The start view as fitted (HS2): the home it was fitted for (as JSON; '' for none), its revision (one more each time
   * it is fitted: a home given, Reset view, a resize while unmoved), the revision the newest render drew, and the
   * canvas size it was fitted at. A read waits for the view it asked for to be fitted and drawn.
   */
  view(): { home: string; covered: string; rev: number; drawn: number; size: [number, number] };
  /**
   * setCovered says how much of the picture, at each edge, its screen draws over (HS3), in CSS px: the fit (the start,
   * Reset view, a resize while unmoved, a home) keeps its subject in what is left, centered there. Given while the
   * view is unmoved, the picture refits at once; moved, it stays, and Reset view refits. null: the whole picture.
   */
  setCovered(covered: Covered | null): void;
  setChosen(place: string | null): void;
  setHighlight(place: string | null): void;
  /** Choose exact lights rather than a place (the light path outlines the strips in question); null clears. */
  setChosenSpans(spans: readonly Range[] | null): void;
  setCamera(camera: string | Pose): void;
  resetView(): void;
  resize(): void;
  pick(x: number, y: number): Picked | null;
  /**
   * A tap or a hold the stage's press made (house/tapHold.ts), at a point on the canvas, and whether Shift was down at
   * the press: told to the pick listeners when it is on a light, and a tap on no light to the miss listeners.
   */
  tell(x: number, y: number, hold: boolean, shift?: boolean): void;
  project(points: readonly Vec[]): ScreenPoint[];
  /** distance is how far points (meters, Z up) are from the camera, in meters (W5b: a place is named on the house that sees it nearer). */
  distance(points: readonly Vec[]): number[];
  unproject(x: number, y: number, onto: number): Vec | null;
  on<K extends keyof Events>(event: K, fn: (e: Events[K]) => void): () => void;
  dispose(): void;
  setLink(state: LinkState): void;
  setReducedMotion(on: boolean): void;
  stats(): HouseStats;
  /** How many lights are marked chosen and pointed at (the highlight) now: what the outline draws (FX7's reads). */
  marked(): { chosen: number; highlight: number };
  /** How each strip is drawn now, by its index in the site document. */
  looks(): readonly StripLook[];
  /** The key's entries: the states some strip shows. */
  key(): readonly KeyEntry[];
  /** The color drawn for a light now, 0 to 255 each, or null for no such light. */
  colorAt(pixel: number): [number, number, number] | null;
  /**
   * setLayers says which of the model's drawing layers this device draws (FX8): by layer name, true drawn and false
   * not; a layer it does not name is as the site config marks it (SiteInfo.layers' visible). It is kept for every site
   * shown after, and it changes the picture at once and nothing else: the model is not loaded again, and the camera,
   * the picture's size and its framing (made on the config's marking, whatever is drawn) stay as they are.
   */
  setLayers(choice: Readonly<Record<string, boolean>>): void;
  /** Whether the view has moved from where it starts. */
  readonly moved: boolean;
}

/** The size of a dot's core, in CSS pixels. */
const DOT_PX = 3;
/** The least gap a dead light leaves in its strip, in CSS pixels (shaders.ts, LIGHTS_VERTEX: uGap). */
const DEAD_GAP_PX = 6;
/** The least strength of a lone lit light whose share is under a pixel, within its share (LIGHTS_FRAGMENT: uFloor). */
const LONE_FLOOR = 0.75;
/**
 * How far off along its ray the depth pass stands each lit light's core, in meters, at most (LIGHTS_VERTEX: uPush): as
 * far as its strip goes off in depth across a pixel and a half about it, and DEPTH_STEP_M more.
 */
const DEPTH_SLACK_M = 0.5;
/** The least of it, over the depth buffer's own steps (LIGHTS_VERTEX: uPushMin). */
const DEPTH_STEP_M = 0.005;
/** The hover halo's strength: a band, the same once its discs join (shaders.ts, HALO_FRAGMENT). */
const HOVER_STRENGTH = 0.22;
/** One dash and its gap, in CSS pixels. */
const DASH_PX = 9;
/** A tick's point, in CSS pixels: its bar 4 by 15 in a rim one wide (shaders.ts, MARK_FRAGMENT). Even, so its edges are whole. */
const TICK_PX = 18;
/** The least width of a line (a strip drawn as a line: not wired, repair, replace, a view's), in CSS px (HS4). */
const LINE_PX = 1.5;
/** How bright the house's faces are under a view (HS4: the dark end of a view's scale clears them). */
const VIEW_FACE = 0.6;
/** The most copies across of a line (a pixel ratio of 2.67 and more draws its least width as 4 device pixels). */
const LINE_COPIES = 4;
/** The share of the dash pattern (DASH_PX) a dash takes, the rest its gap. */
const DASH_ON = 0.55;

/**
 * lineCount is how many buffer pixels across a line is drawn (HS4): LINE_PX at the buffer's ratio, rounded up, and one
 * more where the browser resamples the buffer to a finer screen (screen above the buffer's ratio).
 */
export function lineCount(pr: number, screen: number): number {
  const resampled = screen > pr + 1e-6 ? 1 : 0;
  return Math.min(LINE_COPIES, Math.max(1, Math.ceil(LINE_PX * pr - 1e-9) + resampled));
}

/**
 * dashShare is the share of the dash pattern a dash is drawn with when the line is n pixels across. The copies sit
 * across a square n pixels a side, so they lengthen each dash along the line by n - 1 pixels where the line runs along
 * an axis, and by up to (n - 1)·√2 on a diagonal ((n - 1)(|cos θ| + |sin θ|)). The dash drawn is n - 1 pixels shorter:
 * dash and gap keep their lengths along the axes, about; on a diagonal the gap is shorter by up to (n - 1)(√2 - 1),
 * a pixel or two, and still longer than the line is wide (HS4 review 1, N1).
 */
export function dashShare(pr: number, n: number): number {
  const pattern = DASH_PX * pr;
  return Math.max(0.1, (DASH_ON * pattern - (n - 1)) / pattern);
}
/** How bright the strips seen through the house are. */
const BEHIND = 0.24;
/** Mark bits on a light: chosen, under the pointer. */
const CHOSEN = 1;
const HIGHLIGHT = 2;
/** The camera layer of what hides a light: the house's surfaces (draw: the lights' layer). */
const OCCLUDES = 1;

/** WebGLUnavailable is thrown by createHouse when the browser makes no WebGL context. */
export class WebGLUnavailable extends Error {}

/** whyNoHouse says why createHouse threw: the browser made no WebGL context, or something else failed. */
export function whyNoHouse(err: unknown): 'webgl' | 'failed' {
  return err instanceof WebGLUnavailable ? 'webgl' : 'failed';
}

type RGB = [number, number, number];

/** token reads a color token from computed style: [r, g, b] 0 to 1, and its alpha. */
function token(el: Element, name: string): { rgb: RGB; a: number } {
  const c = parseColor(getComputedStyle(el).getPropertyValue(name));
  if (!c) throw new Error(`The house needs the token ${name}.`);
  return { rgb: [c.r / 255, c.g / 255, c.b / 255], a: c.a };
}

/** createHouse makes the renderer on a canvas, or throws WebGLUnavailable. */
export function createHouse(canvas: HTMLCanvasElement, options: HouseOptions): House {
  let renderer: WebGLRenderer;
  try {
    renderer = options.renderer?.(canvas) ?? new WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power', stencil: true }); // the stencil: the chosen band never over a light (FX1c, PT4), and an off light never in a lit light's pixel (FX9). Premultiplied: what the canvas holds over the empty sky is shown at the strength it is drawn with (with it off, a mark of strength a over the sky showed at a², FX9 review 1, M4).
  } catch {
    throw new WebGLUnavailable('This browser made no WebGL context.');
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearAlpha(0);
  renderer.info.autoReset = true;
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER));

  const tokensEl = options.tokens ?? canvas;
  const T = {
    off: token(tokensEl, '--off-dot'),
    blueprint: token(tokensEl, '--blueprint'),
    screen: token(tokensEl, '--screen'),
    warn: token(tokensEl, '--warn'),
    bad: token(tokensEl, '--bad'),
    real: token(tokensEl, '--real'),
    top: token(tokensEl, '--house-top'),
    side: token(tokensEl, '--house-side'),
    edge: token(tokensEl, '--house-edge'),
    band: token(tokensEl, '--chosen-band'),
  };

  const scene = new Scene();
  const world = new Group();
  scene.add(world);
  let camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(35, 1, 0.1, 2000);
  camera.up.set(0, 0, 1);
  let controls: OrbitControls<PerspectiveCamera | OrthographicCamera> = new OrbitControls(camera, canvas);
  // The controls write `cursor: auto` on the canvas; the page's stylesheets say its cursor (the studio's pointer over a
  // strip a click chooses, FX2b SB30).
  const dropCursor = () => {
    const st: Partial<CSSStyleDeclaration> = canvas.style ?? {};
    if (typeof st.removeProperty === 'function') st.removeProperty('cursor');
  };
  dropCursor();

  // State.
  let geo: Geometry | null = null;
  let site: SiteInfo | null = null;
  let flat = false;
  let box: Box | null = null;
  let lightSpacing = 0;
  let colors = new Uint8Array(0);
  let lit = new Uint8Array(0);
  let stripStates: readonly StripStateIn[] | null = null;
  let mode: Mode = 'live';
  let inks: readonly (Ink | null)[] | null = null;
  let lightInk: Uint8Array | null = null;
  let side: 'front' | 'back' = 'front';
  let link: LinkState = 'live';
  let reduced = options.reducedMotion ?? false;
  let chosen: string | null = null;
  let chosenSpans: readonly Range[] | null = null;
  let highlight: string | null = null;
  let looks: StripLook[] = [];
  let key: KeyEntry[] = [];
  let startPose: Pose | null = null;
  // A screen's own view (setHome), or null for the site's own (startView as it always was).
  let home: Home | null = null;
  // What a screen draws over the picture, at each edge (HS3), or null.
  let covered: Covered | null = null;
  // The start view's revision: one more each time it is fitted (a home given, Reset view, a resize while unmoved), and
  // the revision the newest render drew (HS2 review, M2: a read waits for the view it asked for to be drawn).
  let viewRev = 0;
  let viewDrawn = -1;
  let viewSize: [number, number] = [0, 0];
  // The drawing buffer's size and pixel ratio as last applied (applySize), the screen's pixel ratio it was applied for
  // (above the buffer's when the browser resamples it: HS4 review 1, M2), and the camera they were applied to.
  let buffer: [number, number, number, number] | null = null;
  let sized: unknown = null;
  let moved = false;
  let disposed = false;
  let lost = false;
  let raf = 0;
  let drawing = false; // a draw is under way (resize: draw)
  // Under reduced motion a frame is drawn at most every SLOW_MS, the newest (pacer.ts).
  const pacer = createPacer<{ rgb: Uint8Array; ranges: readonly Range[]; still: () => boolean }>(
    (f) => apply(f.rgb, f.ranges, f.still),
    (f) => ({ ...f, rgb: f.rgb.slice() }),
    { now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) },
  );
  let projected: { xy: Float32Array; depth: Float32Array } | null = null;
  // The colors and positions with one empty light before the first and after the last: each is read three ways, as
  // the light before, the light and the light after (buildLights). colors is the lights' own part of it.
  let colorBuf: InstancedInterleavedBuffer | null = null;
  // Each lit light's fewer dark lights to the next lit one (frame.ts, loneGaps; LIGHTS_VERTEX: aLone), and which lights
  // are neighbors along their strips (geometry.ts, neighbors).
  let loneBuf: InstancedBufferAttribute | null = null;
  // Which of the lights before each are as it is, lit or off, and how many so without a break (frame.ts, runsBack;
  // LIGHTS_VERTEX: aBack).
  let backBuf: InstancedBufferAttribute | null = null;
  let nearFlags: Uint8Array = new Uint8Array(0);
  // Each dashed segment's start carries on from the one before (1) or starts afresh (0).
  let dashCont = new Uint8Array(0);
  // The dashes are measured on the screen, so they are measured again when the view moves.
  let dashStale = true;
  const stats = { restores: 0, renders: 0, drawCalls: 0, drawCallsTotal: 0, drawMs: 0, drawMsTotal: 0, lineCopies: 1, face: 1, framesIn: 0, framesApplied: 0, framesDrawn: 0, framesSame: 0, framesIgnored: 0, framesHeld: 0, pointsUploaded: 0, bytesUploaded: 0, lightLayer: true, lightLayerType: 'half-float' as 'half-float' | '8-bit' | null, linkChanges: 0 };
  const listeners: { [K in keyof Events]: Set<(e: Events[K]) => void> } = { pick: new Set(), miss: new Set(), hover: new Set(), camera: new Set(), key: new Set() };
  const emit = <K extends keyof Events>(k: K, e: Events[K]) => {
    for (const fn of listeners[k]) fn(e);
  };

  // Materials. Each shares the uniforms it can, so one change reaches every pass.
  const uGray = { value: 0 };
  const uSize = { value: DOT_PX };
  // The buffer's size, a dead light's least gap and an off light's half width far off, each in buffer pixels (draw
  // sets them).
  const uView = { value: new Vector2(1, 1) };
  const uGap = { value: DEAD_GAP_PX };
  const uLine = { value: 0.75 };
  const uTryOn = { value: 0 };
  const uAnyChosen = { value: 0 };
  const uDash = { value: 0.1 };
  // The share of the dash pattern a dash takes in front (lineCopies shortens it by what the copies add).
  const uOn = { value: DASH_ON };
  // The lights' passes share these; each says its mark's half size across, in dots, whether it is cut to the light's
  // share of its strip, which mark it draws (0: the lights themselves), and which lights (0 all, 1 the lit, 2 the off).
  const lightUniforms = (extent: number, clip: number, bit: number, only = 0) => ({
    uSize, uView, uGap, uTryOn, uAnyChosen, uGray,
    uExtent: { value: extent }, uClip: { value: clip }, uMarkBit: { value: bit }, uOnly: { value: only }, uPush: { value: 0 }, uPushMin: { value: DEPTH_STEP_M }, uPushCap: { value: 0 },
  });
  // The lights are drawn on a layer of their own (lightTarget), empty to start with, and that layer is laid over the
  // picture where the lights were drawn before (lightsOver). On it each light's mark adds its color times its share of
  // the pixel, and its share, premultiplied (ADD, in half floats): a pixel holds the sum of its lights' colors by their
  // shares, and the sum of their shares, whatever order they come in. Laid over the picture the color is divided by the
  // sum of shares where that is more than one, and the coverage is the less of it and one (LAYER_FRAGMENT): so a pixel
  // shows the mixture of its lights weighted by their shares and never more (decisions.md, FX9 review 1), a box filter
  // with no order, no lights before to count and nothing small left out (FX9 after review 3). The lit lights are drawn
  // first and mark the stencil (bit 2 in front, 4 through the house); the off lights then only where no lit one drew, so
  // an off light's gray never mixes into a lit pixel; the lights through the house only where no lit one in front drew.
  // In front, a depth pass of the lit lights' cores (litDepth) comes first, so where strips cross the nearer one shows.
  // A device that will not make a layer of half floats gets one of bytes (toBytes): there each mark goes under what is
  // there (UNDER), made up for what the lights before it in its pass covered (shaders.ts, over; frame.ts, runsBack),
  // as this layer was drawn before review 3; one that will make neither, none (withoutLayer).
  const ADD = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor } as const;
  const UNDER = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneMinusDstAlphaFactor, blendDst: OneFactor, blendSrcAlpha: OneMinusDstAlphaFactor, blendDstAlpha: OneFactor } as const;
  // The hover halo is one color: blended over the picture with the same strengths it comes out as an even band.
  const OVER = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneMinusSrcAlphaFactor } as const;
  // How the lights' marks are blended (shaders.ts, LIGHTS_FRAGMENT): 0 added on the half-float layer; 1 under what is
  // there, made up for the lights before, on a layer of bytes (toBytes); 2 over the picture by its share alone, no layer
  // (withoutLayer).
  const uMode = { value: 0 };
  const dotsMaterial = (faint: number, behind: boolean, only: 1 | 2, depthOnly = false) => {
    return new ShaderMaterial({
      vertexShader: S.LIGHTS_VERTEX,
      fragmentShader: S.LIGHTS_FRAGMENT,
      uniforms: {
        ...lightUniforms(1.5, 1, 0, only), uLine, uFloor: { value: LONE_FLOOR }, uDepthOnly: { value: depthOnly ? 1 : 0 }, uMode,
        uOff: { value: T.off.rgb }, uFaint: { value: faint }, uGlow: { value: behind ? 0.5 : 1 }, uUnder: { value: behind ? 1 : 0 },
      },
      transparent: true,
      ...(depthOnly
        ? { colorWrite: false, depthWrite: true }
        : {
            // The lit lights mark the stencil (bit 2 in front, 4 through the house), the off ones draw only where no lit one
            // did. Those through the house go under what is there, made up for the lights before them (uUnder), on a layer
            // of their own on half floats (behindTarget) and in the one layer of bytes: they stand apart as dots with
            // glows, and added their glows would pile up; laid under the lights in front they fill what those leave
            // (FX9 after review 3).
            depthWrite: false, ...(behind ? UNDER : ADD), stencilWrite: true, stencilWriteMask: behind ? 4 : 2,
            ...(only === 1
              ? { stencilRef: behind ? 4 : 2, stencilFunc: AlwaysStencilFunc, stencilZPass: ReplaceStencilOp }
              : { stencilRef: 0, stencilFuncMask: behind ? 6 : 2, stencilFunc: EqualStencilFunc, stencilZPass: KeepStencilOp }),
          }),
      ...(behind ? { depthFunc: GreaterDepth } : {}),
    });
  };
  const haloMaterial = (bit: number, strength: number, ring = 0) =>
    new ShaderMaterial({
      vertexShader: S.LIGHTS_VERTEX,
      fragmentShader: S.HALO_FRAGMENT,
      uniforms: { ...lightUniforms(2.5, 1, bit), uColor: { value: T.real.rgb }, uStrength: { value: strength }, uRing: { value: ring } },
      transparent: true, depthWrite: false, depthTest: false, ...OVER,
    });
  const dashMaterial = (faint: number, behind: boolean) =>
    new ShaderMaterial({
      vertexShader: S.DASH_VERTEX,
      fragmentShader: S.DASH_FRAGMENT,
      uniforms: { uDash, uOn: behind ? { value: DASH_ON } : uOn, uGray, uFaint: { value: faint }, uAlpha: { value: T.blueprint.a }, uShift: { value: new Vector2(0, 0) } },
      transparent: true, depthWrite: false,
      ...(behind ? { depthFunc: GreaterDepth } : {}),
    });
  // The buffer's height, in its pixels, for a mark lifted toward the eye by its own size (shaders.ts, MARK_VERTEX).
  const uViewH = { value: 1 };
  const markMaterial = (shape: number, size: number, faint: number, behind: boolean, lift = 0) =>
    new ShaderMaterial({
      vertexShader: S.MARK_VERTEX,
      fragmentShader: S.MARK_FRAGMENT,
      uniforms: { uSize: { value: size }, uLevel: { value: 0 }, uShape: { value: shape }, uGray, uFaint: { value: faint }, uLift: { value: lift }, uViewH },
      transparent: true, depthWrite: false,
      ...(behind ? { depthFunc: GreaterDepth } : {}),
    });
  const faceMaterial = new ShaderMaterial({
    vertexShader: S.FACE_VERTEX,
    fragmentShader: S.FACE_FRAGMENT,
    uniforms: { uTop: { value: T.top.rgb }, uSide: { value: T.side.rgb }, uGray, uFace: { value: 1 } },
    side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const edgeMaterial = new ShaderMaterial({
    vertexShader: S.EDGE_VERTEX,
    fragmentShader: S.EDGE_FRAGMENT,
    uniforms: { uColor: { value: T.edge.rgb }, uAlpha: { value: T.edge.a } },
    transparent: true, depthWrite: false,
  });

  // The lights: one geometry, a quad drawn once for each light (an instance), in front, through the house, and as
  // halos (shaders.ts, LIGHTS_VERTEX).
  const lightGeo = new InstancedBufferGeometry();
  const litDepth = new Mesh(lightGeo, dotsMaterial(1, false, 1, true));
  (litDepth.material as ShaderMaterial).uniforms.uPush!.value = DEPTH_SLACK_M;
  const dots = new Mesh(lightGeo, dotsMaterial(1, false, 1));
  const dotsOff = new Mesh(lightGeo, dotsMaterial(1, false, 2));
  const dotsBehind = new Mesh(lightGeo, dotsMaterial(BEHIND, true, 1));
  const dotsBehindOff = new Mesh(lightGeo, dotsMaterial(BEHIND, true, 2));
  // The chosen place (FX1c, PT4; the design's picture of a place): a pale band along its strips with its lights whole
  // inside it. First each chosen light's own sprite is marked in the stencil and nothing drawn; then a wider disc around
  // each is drawn only where the stencil is clear, once per pixel, so the discs join into one even band and none of it
  // is over a light. By form and in a neutral, never a glow (FX1b, P10, kept).
  // Both passes draw every chosen light's whole disc, uncut, so the cleared channel and the band are each one unbroken
  // line along the strip: the band shows as its two edges, an outline beside the lights.
  const chosenClear = new Mesh(
    lightGeo,
    new ShaderMaterial({
      vertexShader: S.LIGHTS_VERTEX,
      fragmentShader: S.CHOSEN_CLEAR_FRAGMENT,
      uniforms: lightUniforms(1.5, 0, CHOSEN),
      colorWrite: false, depthWrite: false, depthTest: false,
      stencilWrite: true, stencilRef: 1, stencilFunc: AlwaysStencilFunc, stencilZPass: ReplaceStencilOp,
    }),
  );
  const chosenHalo = new Mesh(
    lightGeo,
    new ShaderMaterial({
      vertexShader: S.LIGHTS_VERTEX,
      fragmentShader: S.CHOSEN_BAND_FRAGMENT,
      uniforms: { ...lightUniforms(2.7, 0, CHOSEN), uColor: { value: T.band.rgb }, uStrength: { value: T.band.a } },
      transparent: true, depthWrite: false, depthTest: false, blending: NormalBlending,
      stencilWrite: true, stencilRef: 0, stencilFunc: EqualStencilFunc, stencilZPass: IncrementStencilOp,
    }),
  );
  const hoverHalo = new Mesh(lightGeo, haloMaterial(HIGHLIGHT, HOVER_STRENGTH));
  const dashGeo = new BufferGeometry();
  const dashes = new LineSegments(dashGeo, dashMaterial(1, false));
  const dashesBehind = new LineSegments(dashGeo, dashMaterial(BEHIND, true));
  // The line's copies, moved by whole device pixels across a square, so it is LINE_PX wide at least whatever the
  // picture's size and the pixel ratio (HS4: a GL line is one device pixel). The pass seen through the house is not
  // copied: its strength would add up. Which copies are drawn is set at each draw (draw: lineCopies).
  const dashCopies = Array.from({ length: LINE_COPIES * LINE_COPIES - 1 }, () => {
    const c = new LineSegments(dashGeo, dashMaterial(1, false));
    c.renderOrder = 3;
    c.frustumCulled = false;
    c.visible = false;
    return c;
  });
  const ringGeo = new BufferGeometry();
  const ringMat = markMaterial(0, DOT_PX * 3.6, 1, false);
  const rings = new Points(ringGeo, ringMat);
  const tickGeo = new BufferGeometry();
  const ticks = new Points(tickGeo, markMaterial(1, TICK_PX, 1, false, 1));
  const ticksBehind = new Points(tickGeo, markMaterial(1, TICK_PX, BEHIND * 1.5, true, 1));
  const model = new Group();
  // Order: surfaces, then what is seen through them, then halos, lines, outline, dots and ticks.
  model.renderOrder = 0;
  dashesBehind.renderOrder = 1;
  ticksBehind.renderOrder = 1;
  chosenClear.renderOrder = 2;
  chosenHalo.renderOrder = 2.5;
  hoverHalo.renderOrder = 2;
  dashes.renderOrder = 3;
  rings.renderOrder = 4;
  // The lights' own layer, drawn first (draw), its passes in this order: the lit lights' depth, the lit lights and the
  // off ones in front, then those through the house.
  litDepth.renderOrder = 0;
  dots.renderOrder = 1;
  dotsOff.renderOrder = 2;
  dotsBehind.renderOrder = 3;
  dotsBehindOff.renderOrder = 4;
  const lightScene = new Scene();
  lightScene.add(litDepth, dots, dotsOff);
  // On half floats the lights through the house have a layer of their own, of bytes (each holds one light's worth at
  // most, under what is there), laid under the lights in front (LAYER_FRAGMENT); on bytes they join the one layer.
  const behindScene = new Scene();
  behindScene.add(dotsBehind, dotsBehindOff);
  // Not multisampled: a light's edges are cut in its shader (its share and its disc), so samples would change a few
  // hundred pixels by a few levels, at four times the layer's memory (FX9 review 1).
  const lightTarget = new WebGLRenderTarget(1, 1, { samples: 0, depthBuffer: true, stencilBuffer: true, type: HalfFloatType });
  const behindTarget = new WebGLRenderTarget(1, 1, { samples: 0, depthBuffer: true, stencilBuffer: true, type: UnsignedByteType });
  const uHasBehind = { value: 1 };
  // The house's surfaces as depth alone, on the lights' layer, so a light behind one is drawn as one through the house.
  const occluder = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const occluderScene = new Scene().add(new Mesh(new PlaneGeometry(1, 1), occluder));
  // The lights' layer laid over the picture, premultiplied.
  const lightsOver = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      vertexShader: S.LAYER_VERTEX,
      fragmentShader: S.LAYER_FRAGMENT,
      uniforms: { uLayer: { value: lightTarget.texture }, uBehind: { value: behindTarget.texture }, uHasBehind },
      transparent: true, depthWrite: false, depthTest: false, ...OVER,
    }),
  );
  lightsOver.renderOrder = 5;
  // A device that will not make a layer of half floats (draw: its framebuffer not complete) gets one of bytes. Sums of
  // shares past one do not fit in a byte, so each mark goes under what is there instead, made up for what the lights
  // before it in its pass covered (uMode 1; runsBack's bytes then go with each frame): a pixel holds one light's worth at
  // most, a run's lights in it their mixture, the first drawn in it showing where strips meet in it.
  let layerType: 'half-float' | '8-bit' | null = 'half-float';
  function toBytes() {
    layerType = '8-bit';
    stats.lightLayerType = layerType;
    uMode.value = 1;
    lightTarget.dispose();
    lightTarget.texture.type = UnsignedByteType;
    behindTarget.dispose();
    uHasBehind.value = 0;
    // On bytes a dense strip's small shares are rounded away: the boost (shaders.ts, uPushCap), as before review 4.
    (dots.material as ShaderMaterial).uniforms.uPushCap!.value = DEPTH_SLACK_M;
    lightScene.add(dotsBehind, dotsBehindOff);
    for (const m of [dots, dotsOff, dotsBehind, dotsBehindOff]) {
      Object.assign(m.material as ShaderMaterial, UNDER);
      (m.material as ShaderMaterial).needsUpdate = true;
    }
    backsChanged();
  }
  // Without any layer (draw: the device would make neither), the lights are drawn in the picture where they were before
  // FX9 review 1: through the house first, the lit lights' depth, then in front. Each is blended over what is there by
  // its share alone (uMode 2): over a picture, not an empty layer, making up for the lights before would let the last of
  // them stand for all (review 2, R2-M2). A pixel shared by lights is so a mixture leaning to the last drawn, each light
  // at most its share: no channel more than the mixture's, and none of its lights there whole (an uneven mixture is
  // allowed here: decisions.md, FX9 after review 3). Once chosen it is kept for the renderer's life, a restored context
  // too.
  let layerless = false;
  function withoutLayer() {
    if (layerless) return;
    layerless = true;
    layerType = null;
    lightTarget.dispose();
    behindTarget.dispose();
    uHasBehind.value = 0;
    (dots.material as ShaderMaterial).uniforms.uPushCap!.value = DEPTH_SLACK_M;
    stats.lightLayer = false;
    stats.lightLayerType = null;
    uMode.value = 2;
    lightsOver.visible = false;
    const order: [Mesh, number][] = [[dotsBehind, 1], [dotsBehindOff, 1.1], [litDepth, 4.9], [dots, 5], [dotsOff, 5.1]];
    for (const [m, o] of order) {
      m.renderOrder = o;
      const mat = m.material as ShaderMaterial;
      if (mat.colorWrite) Object.assign(mat, OVER);
      mat.needsUpdate = true;
      world.add(m);
    }
  }
  ticks.renderOrder = 6;
  for (const o of [litDepth, dots, dotsOff, dotsBehind, dotsBehindOff, lightsOver, chosenClear, chosenHalo, hoverHalo, dashes, dashesBehind, rings, ticks, ticksBehind]) o.frustumCulled = false;
  world.add(model, dashesBehind, ticksBehind, chosenClear, chosenHalo, hoverHalo, dashes, ...dashCopies, rings, lightsOver, ticks);

  // The screen's pixel ratio, and the drawing buffer's: the screen's, at most 2 (past it the browser resamples the buffer).
  const screenRatio = () => options.pixelRatio ?? window.devicePixelRatio ?? 1;
  const pixelRatio = () => Math.min(2, screenRatio());

  // ---- drawing on demand ----

  function invalidate() {
    if (disposed || raf) return;
    raf = requestAnimationFrame(draw);
  }

  /** pxPerMeter is how many device pixels a meter at the target spans now. */
  function pxPerMeter(): number {
    const h = renderer.domElement.height || 1;
    if (camera instanceof OrthographicCamera) return (h * camera.zoom) / (camera.top - camera.bottom);
    const d = camera.position.distanceTo(controls.target) || 1;
    return h / 2 / (d * Math.tan(((camera.fov * Math.PI) / 180) / 2));
  }

  /**
   * measureDashes gives every dashed segment's ends their distance along
   * the strip on the screen, in device pixels, so a dash is the same length
   * near and far. The shader undoes the perspective in between (DASH_VERTEX).
   */
  function measureDashes() {
    dashStale = false;
    const pos = dashGeo.getAttribute('position') as BufferAttribute | undefined;
    const dist = dashGeo.getAttribute('aDist') as BufferAttribute | undefined;
    if (!pos || !dist || pos.count === 0) return;
    camera.updateMatrixWorld();
    const m = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
    const w = renderer.domElement.width / 2;
    const h = renderer.domElement.height / 2;
    const p = pos.array as Float32Array;
    const out = dist.array as Float32Array;
    const screen = (k: number): [number, number] | null => {
      const x = p[k * 3]!, y = p[k * 3 + 1]!, z = p[k * 3 + 2]!;
      const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      if (cw <= 1e-6) return null;
      return [((m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / cw) * w, ((m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / cw) * h];
    };
    let run = 0;
    for (let seg = 0; seg < pos.count / 2; seg++) {
      if (!dashCont[seg]) run = 0;
      const a = screen(seg * 2);
      const b = screen(seg * 2 + 1);
      out[seg * 2] = run;
      if (a && b) run += Math.hypot(b[0] - a[0], b[1] - a[1]);
      out[seg * 2 + 1] = run;
    }
    dist.needsUpdate = true;
  }

  /**
   * lineCopies sets which of a line's copies are drawn, and where: n across (n = LINE_PX in buffer pixels, rounded up),
   * each moved by whole buffer pixels in a square about the line, so a line is n buffer pixels wide whichever way it
   * runs. One pixel (n = 1) draws none. Where the browser resamples the buffer to a finer screen (a screen's ratio past
   * the buffer's cap of 2, as a phone's 3), the resampling softens a line's edges and takes up to a pixel of its width
   * as drawn: the line takes one buffer pixel more (HS4 review 1, M2).
   */
  function lineCopies(pr: number, screen: number) {
    const n = lineCount(pr, screen);
    uOn.value = dashShare(pr, n);
    stats.lineCopies = n;
    const w = renderer.domElement.width || 1;
    const h = renderer.domElement.height || 1;
    const lo = -Math.floor((n - 1) / 2);
    let k = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const sx = lo + i, sy = lo + j;
        if (sx === 0 && sy === 0) continue;
        const c = dashCopies[k++]!;
        c.visible = dashes.visible;
        ((c.material as ShaderMaterial).uniforms.uShift!.value as Vector2).set((2 * sx) / w, (2 * sy) / h);
      }
    }
    for (; k < dashCopies.length; k++) dashCopies[k]!.visible = false;
  }

  /** draw renders what is in the scene and the buffers now; it carries nothing of its own from when it was asked for. */
  function draw() {
    raf = 0;
    if (disposed) return;
    drawing = true;
    try {
      drawNow();
    } finally {
      drawing = false;
    }
  }

  function drawNow() {
    // The screen's ratio changed with no notice of it yet (watchRatio's): the buffer follows it before this draw, and
    // the next draw is at the new ratio (HS4 review 1, M1).
    if (buffer && (buffer[2] !== pixelRatio() || buffer[3] !== screenRatio())) api.resize();
    // The ratio the buffer was made at, so what is measured in its pixels is measured as it is (HS4 review 1, M1).
    const pr = buffer?.[2] ?? pixelRatio();
    const screen = buffer?.[3] ?? screenRatio();
    const ppm = pxPerMeter();
    // A phone's picture (a canvas under 600 px wide) draws its dots half again as large, so a lit strip reads as lit at
    // arm's length (FX1c, PT11): a lit dot's core is about 5 CSS px across, the floor; a dead light's gap scales too.
    const big = canvas.clientWidth > 0 && canvas.clientWidth < 600 ? 1.5 : 1;
    uSize.value = DOT_PX * big * pr;
    uView.value.set(renderer.domElement.width || 1, renderer.domElement.height || 1);
    uGap.value = DEAD_GAP_PX * big * pr;
    // An off light far off is a line as wide as a dashed one (lineCount: LINE_PX, more where the browser resamples).
    uLine.value = lineCount(pr, screen) / 2;
    uDash.value = DASH_PX * pr;
    lineCopies(pr, screen);
    if (dashStale) measureDashes();
    // The outline's rings sit about a ring apart or more, the ones between fading as they close up (ringLevel).
    ringMat.uniforms.uSize!.value = DOT_PX * 3.6 * pr;
    ringMat.uniforms.uLevel!.value = ringLevel(ppm * lightSpacing, DOT_PX * 3.6 * pr);
    for (const t of [ticks, ticksBehind]) (t.material as ShaderMaterial).uniforms.uSize!.value = TICK_PX * pr;
    uViewH.value = renderer.domElement.height || 1;
    const t0 = performance.now();
    // The lights' layer, at the buffer's size: emptied, the house's surfaces as depth, then the lights (lightScene).
    const bw = renderer.domElement.width || 1, bh = renderer.domElement.height || 1;
    // Only the layers still drawn to are kept the buffer's size (one given up is disposed and never made again).
    if (!layerless && (lightTarget.width !== bw || lightTarget.height !== bh)) lightTarget.setSize(bw, bh);
    if (layerType === 'half-float' && (behindTarget.width !== bw || behindTarget.height !== bh)) behindTarget.setSize(bw, bh);
    renderer.autoClear = false;
    // Cleared to nothing, each draw: a context lost and restored forgets the clear color (it came back opaque black,
    // and the lights' layer, laid over the picture, hid all of it).
    renderer.setClearAlpha(0);
    let calls = 0;
    if (!layerless) {
      // A device that will not make the layers (a framebuffer not complete), at any draw (a resize, a restore): on half
      // floats both, the lights in front and those through the house (FX9 review 4, R4-M2: the second refused, the
      // picture went black); if either is not, the one layer of bytes; if that is not, the lights are drawn in the
      // picture itself from then on (withoutLayer): a true picture, if a pixel's mixture leans to its last light, never
      // a black one.
      const gl = renderer.getContext();
      const complete = (t: WebGLRenderTarget) => {
        renderer.setRenderTarget(t);
        return typeof gl.checkFramebufferStatus !== 'function' || gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      };
      let made = complete(lightTarget) && (layerType !== 'half-float' || complete(behindTarget));
      if (!made && layerType === 'half-float') {
        toBytes();
        renderer.setRenderTarget(null);
        made = complete(lightTarget);
      }
      if (!made) withoutLayer();
      renderer.setRenderTarget(layerless ? null : lightTarget);
    }
    // A layer: cleared, the house's surfaces drawn into it as depth, then its lights.
    const layer = (lights: Scene) => {
      renderer.clear(true, true, true);
      camera.layers.set(OCCLUDES);
      scene.overrideMaterial = occluder;
      renderer.render(scene, camera);
      calls += renderer.info.render.calls;
      scene.overrideMaterial = null;
      camera.layers.set(0);
      renderer.render(lights, camera);
      calls += renderer.info.render.calls;
    };
    if (!layerless) {
      layer(lightScene);
      if (layerType === 'half-float') {
        renderer.setRenderTarget(behindTarget);
        layer(behindScene);
      }
    }
    renderer.setRenderTarget(null);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);
    calls += renderer.info.render.calls;
    stats.drawMs = performance.now() - t0;
    stats.drawMsTotal += stats.drawMs;
    stats.renders++;
    viewDrawn = viewRev;
    stats.framesDrawn = stats.framesApplied;
    stats.drawCalls = calls;
    stats.drawCallsTotal += stats.drawCalls;
  }

  // ---- the site ----

  /**
   * buildLights fills the lights' geometry: one quad, drawn once for each light. A light's position and color are read
   * with its neighbors' (LIGHTS_VERTEX: aPrev, aCenter, aNext; aColorPrev, aColor, aColorNext) from one buffer each, read
   * three ways one light apart, so a frame still uploads 3 bytes a light.
   */
  function buildLights(g: Geometry) {
    const pos = new Float32Array((g.count + 2) * 3);
    for (let i = 0; i < g.count; i++) {
      if (!placed(g, i)) continue;
      pos[i * 3 + 3] = g.positions[i * 3]!;
      pos[i * 3 + 4] = g.positions[i * 3 + 1]!;
      pos[i * 3 + 5] = g.positions[i * 3 + 2]!;
    }
    const padded = new Uint8Array((g.count + 2) * 3);
    colors = padded.subarray(3, 3 + g.count * 3);
    lit = new Uint8Array(g.strips);
    for (const name of Object.keys(lightGeo.attributes)) lightGeo.deleteAttribute(name);
    lightGeo.setIndex([0, 1, 2, 0, 2, 3]);
    lightGeo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    const at = new InstancedInterleavedBuffer(pos, 3, 1);
    lightGeo.setAttribute('aPrev', new InterleavedBufferAttribute(at, 3, 0));
    lightGeo.setAttribute('aCenter', new InterleavedBufferAttribute(at, 3, 3));
    lightGeo.setAttribute('aNext', new InterleavedBufferAttribute(at, 3, 6));
    colorBuf = new InstancedInterleavedBuffer(padded, 3, 1);
    lightGeo.setAttribute('aColorPrev', new InterleavedBufferAttribute(colorBuf, 3, 0, true));
    lightGeo.setAttribute('aColor', new InterleavedBufferAttribute(colorBuf, 3, 3, true));
    lightGeo.setAttribute('aColorNext', new InterleavedBufferAttribute(colorBuf, 3, 6, true));
    nearFlags = neighbors(g);
    lightGeo.setAttribute('aNear', new InstancedBufferAttribute(nearFlags, 1));
    loneBuf = new InstancedBufferAttribute(new Uint8Array(g.count), 1);
    lightGeo.setAttribute('aLone', loneBuf);
    backBuf = new InstancedBufferAttribute(new Uint8Array(g.count * 2), 2);
    lightGeo.setAttribute('aBack', backBuf);
    const back = prevDead(g);
    const on = nextDead(g);
    const dead = new Float32Array(g.count * 2);
    for (let i = 0; i < g.count; i++) {
      dead[i * 2] = back[i]!;
      dead[i * 2 + 1] = on[i]!;
    }
    lightGeo.setAttribute('aDead', new InstancedBufferAttribute(dead, 2));
    lightGeo.setAttribute('aKind', new InstancedBufferAttribute(new Uint8Array(g.count), 1));
    lightGeo.setAttribute('aMark', new InstancedBufferAttribute(new Uint8Array(g.count), 1));
    lightGeo.instanceCount = g.count;
  }

  /** colorsChanged sends the lights' colors to the GPU: the whole of them, or the given ranges of light ids. */
  function colorsChanged(ranges?: readonly Range[]) {
    if (!colorBuf) return;
    colorBuf.clearUpdateRanges();
    // The buffer starts one light before the first (buildLights).
    if (ranges) for (const [a, b] of ranges) colorBuf.addUpdateRange((a + 1) * 3, (b - a + 1) * 3);
    colorBuf.needsUpdate = true;
    // Which lit lights stand alone, and (on a layer of bytes) which lights before each are as it is, change with any
    // light about them: all of it again, a byte a light (three on a layer of bytes).
    if (loneBuf) {
      loneGaps(colors, nearFlags, loneBuf.array as Uint8Array);
      loneBuf.needsUpdate = true;
    }
    backsChanged();
  }

  /** backsChanged works out runsBack's bytes again: wanted only on a layer of bytes (toBytes). */
  function backsChanged() {
    if (!backBuf) return;
    runsBack(colors, nearFlags, backBuf.array as Uint8Array);
    backBuf.needsUpdate = true;
  }

  /** conditionOf is a strip's condition: the strips topic's, else the site document's. */
  function conditionOf(i: number): Condition {
    const s = site!.strips[i]!;
    return stripStates?.find((x) => x.id === s.id)?.condition ?? s.condition;
  }

  /** rebuildStrips redraws what depends on the strips' conditions and controllers: kinds, lines, outline, ticks. */
  function rebuildStrips() {
    if (!geo || !site) return;
    const g = geo;
    const byId = new Map((stripStates ?? []).map((s) => [s.id, s]));
    const kind = lightGeo.getAttribute('aKind') as BufferAttribute;
    const k = kind.array as Uint8Array;
    const cond: Condition[] = site.strips.map((_, i) => conditionOf(i));
    for (let i = 0; i < g.count; i++) {
      const s = g.strip[i]!;
      if (!placed(g, i)) k[i] = 3;
      else if (s === NO_STRIP || s >= cond.length) k[i] = 0;
      else k[i] = cond[s] === 'working' ? 0 : cond[s] === 'not_wired' ? 1 : 2;
    }
    kind.needsUpdate = true;

    // Dashed lines: every strip that is not working, its lights in order,
    // with straight runs merged so a long eave is a few segments.
    const dpos: number[] = [];
    const dcont: number[] = [];
    const dcol: number[] = [];
    const rpos: number[] = [];
    const ridx: number[] = [];
    const rcol: number[] = [];
    const tpos: number[] = [];
    const tcol: number[] = [];
    const tidx: number[] = [];
    site.strips.forEach((st, si) => {
      const c = cond[si]!;
      const unanswered = byId.get(st.id)?.answers === false;
      const pts: number[] = [];
      for (let i = st.first; i <= st.last && i < g.count; i++) if (g.strip[i] === si && placed(g, i)) pts.push(i);
      if (pts.length === 0) return;
      const P = (i: number): Vec => [g.positions[i * 3]!, g.positions[i * 3 + 1]!, g.positions[i * 3 + 2]!];
      if (c !== 'working') {
        const own = mode === 'view' ? inkOf(inks?.[si]) : null;
        const col: RGB = own ? [own[0] / 255, own[1] / 255, own[2] / 255] : T.blueprint.rgb;
        let a = P(pts[0]!);
        let last = a;
        let dirA: Vec | null = null;
        // cont: the segment carries on from the one before (its dashes run on).
        let cont = 0;
        const flush = (b: Vec) => {
          dpos.push(...a, ...b);
          dcont.push(cont);
          dcol.push(...col, ...col);
          cont = 1;
        };
        for (let j = 1; j < pts.length; j++) {
          const b = P(pts[j]!);
          const step = Math.hypot(b[0] - last[0], b[1] - last[1], b[2] - last[2]);
          // A jump far longer than the pitch is a gap in the strip: no line across it.
          if (lightSpacing > 0 && step > lightSpacing * 8) {
            if (last !== a) flush(last);
            cont = 0;
            a = b;
            last = b;
            dirA = null;
            continue;
          }
          const dir: Vec = step > 0 ? [(b[0] - last[0]) / step, (b[1] - last[1]) / step, (b[2] - last[2]) / step] : [0, 0, 0];
          if (dirA && dir[0] * dirA[0] + dir[1] * dirA[1] + dir[2] * dirA[2] < 0.9995) {
            flush(last);
            a = last;
            dirA = dir;
          } else if (!dirA) dirA = dir;
          last = b;
        }
        if (last !== a) flush(last);
        if (c === 'repair' || c === 'replace') {
          const mid = P(pts[Math.floor(pts.length / 2)]!);
          tpos.push(...mid);
          tcol.push(...(c === 'repair' ? T.warn.rgb : T.bad.rgb));
          tidx.push(0);
        }
      }
      if (unanswered) {
        for (const i of pts) {
          rpos.push(...P(i));
          ridx.push(i - st.first);
          rcol.push(...T.warn.rgb);
        }
      }
    });
    dashGeo.setAttribute('position', new BufferAttribute(new Float32Array(dpos), 3));
    dashGeo.setAttribute('aDist', new BufferAttribute(new Float32Array(dpos.length / 3), 1));
    dashCont = Uint8Array.from(dcont);
    dashStale = true;
    dashGeo.setAttribute('aColor', new BufferAttribute(new Float32Array(dcol), 3));
    ringGeo.setAttribute('position', new BufferAttribute(new Float32Array(rpos), 3));
    ringGeo.setAttribute('aIndex', new BufferAttribute(new Float32Array(ridx), 1));
    ringGeo.setAttribute('aColor', new BufferAttribute(new Float32Array(rcol), 3));
    tickGeo.setAttribute('position', new BufferAttribute(new Float32Array(tpos), 3));
    tickGeo.setAttribute('aIndex', new BufferAttribute(new Float32Array(tidx), 1));
    tickGeo.setAttribute('aColor', new BufferAttribute(new Float32Array(tcol), 3));
    dashes.visible = dpos.length > 0;
    rings.visible = rpos.length > 0;
    ticks.visible = tpos.length > 0;
    const behind = !flat;
    dotsBehind.visible = dotsBehindOff.visible = behind;
    dashesBehind.visible = behind && dashes.visible;
    ticksBehind.visible = behind && ticks.visible;
    updateLooks();
  }

  /** updateLooks works out each strip's state, and tells the key when the set changed. */
  function updateLooks() {
    if (!site) return;
    const byId = new Map((stripStates ?? []).map((s) => [s.id, s]));
    const next = site.strips.map((s, i) => stripLook(conditionOf(i), byId.get(s.id)?.answers ?? null, lit[i] === 1, mode));
    if (!sameLooks(next, looks)) {
      looks = next;
      const k = keyOf(looks);
      if (k.join() !== key.join()) {
        key = k;
        emit('key', key);
      }
    }
  }

  /** placeLights lists the lights of a place: a place's spans, or a strip's own id (run:…). */
  function placeLights(id: string | null): [number, number][] {
    if (!id || !site) return [];
    const p = site.places.find((x) => x.id === id);
    if (p?.spans) return p.spans.map(([a, b]) => [a, b]);
    const s = site.strips.find((x) => x.place === id || x.id === id);
    return s ? [[s.first, s.last]] : [];
  }

  function remark() {
    if (!geo) return;
    const attr = lightGeo.getAttribute('aMark') as BufferAttribute | undefined;
    if (!attr) return;
    const m = attr.array as Uint8Array;
    m.fill(0);
    for (const [a, b] of chosenSpans ?? placeLights(chosen)) for (let i = Math.max(0, a); i <= b && i < m.length; i++) m[i]! |= CHOSEN;
    for (const [a, b] of placeLights(highlight)) for (let i = Math.max(0, a); i <= b && i < m.length; i++) m[i]! |= HIGHLIGHT;
    attr.needsUpdate = true;
    const any = chosen !== null || (chosenSpans !== null && chosenSpans.length > 0);
    uAnyChosen.value = any ? 1 : 0;
    // The whole house chosen is no place singled out: no band over the whole picture (FX1c, PT4).
    let marked = 0;
    for (let i = 0; i < m.length; i++) if (m[i]! & CHOSEN) marked++;
    chosenHalo.visible = chosenClear.visible = any && marked < m.length;
    hoverHalo.visible = highlight !== null;
    invalidate();
  }

  // ---- the model or the plan ----

  /** release frees what a built model or plan holds on the GPU. */
  function release(part: Object3D) {
    part.traverse((o) => {
      const g = (o as Mesh).geometry as BufferGeometry | undefined;
      g?.dispose();
      // A plan's material and texture are its own; the model's two materials are shared and kept.
      const m = (o as Mesh).material as ShaderMaterial | undefined;
      if (m && m !== faceMaterial && m !== edgeMaterial) {
        (m.uniforms.uMap?.value as CanvasTexture | undefined)?.dispose();
        m.dispose();
      }
    });
  }

  function clearModel() {
    for (const child of [...model.children]) {
      model.remove(child);
      release(child);
    }
  }

  /** A model or plan built on the side: put into the scene only by commit. */
  interface Built {
    part: Object3D;
    box: Box | null;
  }
  interface PreparedSite extends Prepared {
    geometry: Geometry;
    scene: SceneInput;
    site: SiteInfo;
    built: Built | null;
    used: boolean;
  }

  async function loadModel(glb: ArrayBuffer, layers: SiteInfo['layers']): Promise<Built> {
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    // The loader makes names safe for animation paths ("shed walls" becomes "shed_walls"); match them the same way.
    const byName = new Map(layers.map((l) => [PropertyBinding.sanitizeNodeName(l.name), l]));
    const keep: Object3D[] = [];
    gltf.scene.updateMatrixWorld(true);
    // Every layer, the ones the config hides too (FX8: a device may draw them); each part knows its layer and whether
    // the config shows it. What is drawn is set at commit and by setLayers (showLayers).
    gltf.scene.traverse((o) => {
      const layer = byName.get(o.name) ?? (o.parent ? byName.get(o.parent.name) : undefined);
      if (!layer) return;
      const m = o as Mesh;
      if (!m.geometry) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      const tag = (x: Object3D) => {
        x.userData.layer = layer.name;
        x.userData.marked = layer.visible !== false;
        keep.push(x);
      };
      if ((o as Mesh).isMesh && layer.kind === 'surfaces') {
        g.computeVertexNormals();
        const face = new Mesh(g, faceMaterial);
        face.layers.enable(OCCLUDES);
        tag(face);
        tag(new LineSegments(new EdgesGeometry(g, 25), edgeMaterial));
      } else if ((o as LineSegments).isLineSegments || (o as Mesh).isMesh) {
        tag(new LineSegments((o as Mesh).isMesh ? new EdgesGeometry(g, 25) : g, edgeMaterial));
      }
    });
    // glTF is Y up and the site Z up: a glTF point (x, y, z) is the site's (x, -z, y).
    const turn = new Group();
    turn.rotation.x = Math.PI / 2;
    turn.add(...keep);
    // The model group adds no transform of its own, so its box is the turned part's.
    turn.updateMatrixWorld(true);
    // Framed on the surfaces the config shows, as before FX8, whatever this device draws: switching a layer never moves
    // the camera or what a fit frames.
    let b: Box | null = null;
    for (const o of keep) {
      if (!(o as Mesh).isMesh || o.userData.marked !== true) continue;
      const g = (o as Mesh).geometry;
      g.computeBoundingBox();
      const bb = g.boundingBox!.clone().applyMatrix4(o.matrixWorld);
      b = merge(b, [bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z]);
    }
    return { part: turn, box: b };
  }

  // This device's choice of the model's layers (setLayers): by name, drawn or not; a layer not named is as marked.
  let layerChoice: Readonly<Record<string, boolean>> = {};
  /** showLayers draws the model's parts whose layer this device draws, and hides the rest. */
  function showLayers() {
    model.traverse((o) => {
      const name = o.userData.layer as string | undefined;
      if (name === undefined) return;
      o.visible = Object.hasOwn(layerChoice, name) ? layerChoice[name] === true : o.userData.marked === true;
    });
  }
  /** layersDrawn is the layers with a part drawn now, by name, in the model's order. */
  function layersDrawn(): string[] {
    const out = new Set<string>();
    model.traverse((o) => {
      if (o.userData.layer !== undefined && o.visible) out.add(o.userData.layer as string);
    });
    return [...out];
  }

  function loadPlan(s: Extract<SceneInput, { kind: 'plan' }>): Built {
    const [vx, vy, vw, vh] = s.viewBox;
    const w = vw * s.scale;
    const h = vh * s.scale;
    // Draw the drawing at a size that keeps its lines sharp, its own colors dropped in the shader.
    const px = 2048;
    const c = document.createElement('canvas');
    c.width = vw >= vh ? px : Math.round((px * vw) / vh);
    c.height = vw >= vh ? Math.round((px * vh) / vw) : px;
    c.getContext('2d')!.drawImage(s.image, 0, 0, c.width, c.height);
    const tex = new CanvasTexture(c);
    const mat = new ShaderMaterial({
      vertexShader: S.PLAN_VERTEX,
      fragmentShader: S.PLAN_FRAGMENT,
      uniforms: { uMap: { value: tex }, uColor: { value: T.edge.rgb }, uAlpha: { value: Math.min(1, T.edge.a * 3) } },
      transparent: true, depthWrite: false, side: DoubleSide,
    });
    const plane = new Mesh(new PlaneGeometry(w, h), mat);
    // The drawing is y down: its top edge is at the smallest y. A plane's
    // texture is upright with y up, so it is turned over about x.
    plane.position.set(vx * s.scale + w / 2, vy * s.scale + h / 2, s.z - 0.01);
    plane.scale.y = -1;
    return { part: plane, box: [vx * s.scale, vy * s.scale, s.z, (vx + vw) * s.scale, (vy + vh) * s.scale, s.z] };
  }

  // ---- the camera ----

  function aspect() {
    const c = renderer.domElement;
    return (c.clientWidth || 1) / (c.clientHeight || 1);
  }

  function makeControls() {
    controls.dispose();
    controls = new OrbitControls(camera, canvas);
    dropCursor();
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    if (flat) {
      controls.enableRotate = false;
    } else {
      controls.minPolarAngle = POLAR_MIN;
      controls.maxPolarAngle = POLAR_MAX;
    }
    controls.addEventListener('change', onControls);
    // A person's press or gesture on the picture (HS3 review 1, M2), apart from whether it has moved anything yet: while
    // one is down, no automatic refit moves the picture under it; at its end, one waiting is made if it was not moved.
    controls.addEventListener('start', () => {
      holding = true;
    });
    controls.addEventListener('end', () => {
      holding = false;
      if (heldRefit) {
        heldRefit = false;
        if (!moved && box) api.resetView();
      }
    });
  }

  // A press or gesture of a person's is down on the picture (the controls' start to their end), and an automatic refit
  // (a new cover or home, a resize while unmoved) waits for its end.
  let holding = false;
  let heldRefit = false;
  /** refit fits the start view again now, or once the person's press or gesture ends (HS3 review 1, M2). */
  function refit() {
    if (holding) heldRefit = true;
    else api.resetView();
  }

  // Set while the renderer moves the camera itself (fitting, starting
  // again), so only a person's move counts as the view having moved.
  let placing = false;

  function onControls() {
    projected = null;
    dashStale = true;
    if (placing) {
      invalidate();
      return;
    }
    if (!moved) moved = true;
    emit('camera', { moved });
    invalidate();
  }

  function applyPose(p: Pose) {
    if (flat) return;
    const cam = camera as PerspectiveCamera;
    cam.fov = p.fov;
    cam.position.set(...p.from);
    controls.target.set(...p.to);
    const d = cam.position.distanceTo(controls.target);
    // The pose's own planes where it gives them (a home's, from its points' depths), else as always (clipFor).
    const clip = clipFor(p);
    cam.near = clip.near;
    cam.far = clip.far;
    controls.minDistance = d / 12;
    controls.maxDistance = d * 4;
    cam.updateProjectionMatrix();
    placing = true;
    controls.update();
    placing = false;
  }

  function fitPlan(to: Box | null = box, win: Clear | null = null) {
    if (!to) return;
    const cam = camera as OrthographicCamera;
    const a = aspect();
    // With a part of the screen clear of what is drawn over it (HS3), the plan is sized for that part.
    const v = win ? planView(to, a * ((win.x1 - win.x0) / (win.y1 - win.y0)), (win.y1 - win.y0) / 2) : planView(to, a);
    cam.left = (-v.height * a) / 2;
    cam.right = (v.height * a) / 2;
    cam.top = v.height / 2;
    cam.bottom = -v.height / 2;
    cam.zoom = 1;
    const top = (box ?? to)[5];
    cam.position.set(v.x, v.y, top + 100);
    controls.target.set(v.x, v.y, top);
    cam.near = 1;
    cam.far = 400;
    controls.minZoom = 0.5;
    controls.maxZoom = 40;
    cam.updateProjectionMatrix();
    placing = true;
    controls.update();
    placing = false;
    if (win) {
      // The plan's middle moved onto the clear part's middle, along the camera's own right and up.
      cam.updateMatrixWorld();
      const e = cam.matrixWorld.elements;
      const mx = ((win.x0 + win.x1) / 2) * ((v.height * a) / 2);
      const my = ((win.y0 + win.y1) / 2) * (v.height / 2);
      const shift: Vec = [-(e[0]! * mx + e[4]! * my), -(e[1]! * mx + e[5]! * my), -(e[2]! * mx + e[6]! * my)];
      cam.position.set(cam.position.x + shift[0], cam.position.y + shift[1], cam.position.z + shift[2]);
      controls.target.set(controls.target.x + shift[0], controls.target.y + shift[1], controls.target.z + shift[2]);
      placing = true;
      controls.update();
      placing = false;
    }
  }

  /** homePoints is what a home frames: its box's corners, or every placed light. */
  function homePoints(h: Home): Vec[] {
    if (h !== 'lights') return corners(h);
    const g = geo;
    const out: Vec[] = [];
    if (!g) return out;
    for (let i = 0; i < g.count; i++) if (placed(g, i)) out.push([g.positions[i * 3]!, g.positions[i * 3 + 1]!, g.positions[i * 3 + 2]!]);
    return out;
  }

  /**
   * applySize brings the drawing buffer and the camera to the canvas's size now; false when it has none. A fit is made
   * for the size it applies (HS2 review 2, M2: a home given between a size change and the ResizeObserver's call was
   * fitted for one size and drawn at another), so startView applies it first, as resize does.
   */
  function applySize(): boolean {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return false;
    // The buffer only when its size or pixel ratio differs from what was last applied: setting it clears what is drawn.
    const pr = pixelRatio();
    const screen = screenRatio();
    if (!buffer || buffer[0] !== w || buffer[1] !== h || buffer[2] !== pr) {
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
    }
    buffer = [w, h, pr, screen];
    if (camera instanceof PerspectiveCamera) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    } else if (box) {
      const a = w / h;
      const half = (camera.top - camera.bottom) / 2;
      camera.left = -half * a;
      camera.right = half * a;
      camera.updateProjectionMatrix();
    }
    viewSize = [w, h];
    sized = camera;
    return true;
  }

  function startView() {
    if (!box) return;
    viewRev++;
    applySize();
    // The part of the picture clear of what its screen draws over it (HS3), or null: the whole picture, as always.
    const win = clearWindow(covered, canvas.clientWidth, canvas.clientHeight);
    if (home !== null || win !== null) {
      // A screen's own view (HS2), its box or the lights, or with part of the picture covered the site's whole box:
      // from the site camera's direction, on the side shown, in the clear part.
      const pts = home !== null ? homePoints(home) : corners(box);
      if (pts.length) {
        if (flat) fitPlan(boxAround(pts), win);
        else {
          const cam = site?.cameras[0] ?? null;
          const along = homeAlong(cam);
          startPose = fitPoints(pts, side === 'back' ? turned(along) : along, cam && cam.fov > 0 ? cam.fov : DEFAULT_FOV, aspect(), win);
          applyPose(startPose);
        }
        return;
      }
    }
    if (flat) fitPlan();
    else {
      const front = poseFor(site?.cameras[0] ?? null, box, aspect());
      startPose = side === 'back' ? behind(front, box, aspect()) : front;
      applyPose(startPose);
    }
  }

  // ---- pointer: hover ----
  //
  // A tap and a hold on the picture are a press of the kit's one owner (house/tapHold.ts, claimed by the stage,
  // HouseStage.tsx, with the hold's timer the press's own, WP9 review 2, M2); the stage tells them back here (tell),
  // so every listener hears them as before. Here only a mouse with no button down is pointing at a strip.
  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.buttons !== 0 || listeners.hover.size === 0) return;
    const p = local(e);
    emit('hover', pick(p.x, p.y));
  };
  canvas.addEventListener('pointermove', onMove);
  // The pointer leaving the canvas is over no strip.
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && listeners.hover.size > 0) emit('hover', null);
  };
  canvas.addEventListener('pointerleave', onLeave);

  // A lost WebGL context loses the picture; three.js restores its own
  // resources when the context comes back, but nothing would ask it to
  // draw a picture that is not changing. Draw it again then, every pass
  // measured afresh.
  const onLost = () => {
    lost = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const onRestored = () => {
    lost = false;
    dashStale = true;
    projected = null;
    stats.restores++;
    invalidate();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // ---- keys on the canvas: turn, tilt, pan, zoom, start again ----

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !box) return;
    const target = controls.target.clone();
    const offset = camera.position.clone().sub(target);
    const step = Math.PI / 18;
    let handled = true;
    const zoom = (f: number) => {
      if (camera instanceof OrthographicCamera) {
        camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * f));
        camera.updateProjectionMatrix();
      } else {
        const d = Math.min(controls.maxDistance, Math.max(controls.minDistance, offset.length() / f));
        camera.position.copy(target.add(offset.setLength(d)));
      }
    };
    const pan = (dx: number, dy: number) => {
      const span = flat ? (camera as OrthographicCamera).top / (camera as OrthographicCamera).zoom : offset.length() * 0.4;
      const right = new Vector3().setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * span * 0.15);
      const up = new Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(dy * span * 0.15);
      camera.position.add(right).add(up);
      controls.target.add(right).add(up);
    };
    const turn = (az: number, pol: number) => {
      if (flat) return pan(-az / step, pol / step);
      const r = offset.length();
      const theta = Math.atan2(offset.y, offset.x) + az;
      let phi = Math.acos(Math.min(1, Math.max(-1, offset.z / r))) + pol;
      phi = Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, phi));
      camera.position.set(target.x + r * Math.sin(phi) * Math.cos(theta), target.y + r * Math.sin(phi) * Math.sin(theta), target.z + r * Math.cos(phi));
    };
    switch (e.key) {
      case 'ArrowLeft':
        if (e.shiftKey) pan(-1, 0);
        else turn(-step, 0);
        break;
      case 'ArrowRight':
        if (e.shiftKey) pan(1, 0);
        else turn(step, 0);
        break;
      case 'ArrowUp':
        if (e.shiftKey) pan(0, 1);
        else turn(0, -step / 2);
        break;
      case 'ArrowDown':
        if (e.shiftKey) pan(0, -1);
        else turn(0, step / 2);
        break;
      case '+':
      case '=':
        zoom(1.25);
        break;
      case '-':
      case '_':
        zoom(0.8);
        break;
      case '0':
      case 'Home':
        api.resetView();
        e.preventDefault();
        return;
      default:
        handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    camera.lookAt(controls.target);
    controls.update();
    onControls();
  };
  canvas.addEventListener('keydown', onKey);

  // ---- picking ----

  function project(): { xy: Float32Array; depth: Float32Array } {
    if (projected) return projected;
    const g = geo!;
    const xy = new Float32Array(g.count * 2).fill(NaN);
    const depth = new Float32Array(g.count);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    camera.updateMatrixWorld();
    const m = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
    const kind = (lightGeo.getAttribute('aKind') as BufferAttribute).array as Uint8Array;
    for (let i = 0; i < g.count; i++) {
      if (kind[i] === 3) continue;
      const x = g.positions[i * 3]!;
      const y = g.positions[i * 3 + 1]!;
      const z = g.positions[i * 3 + 2]!;
      const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      if (cw <= 0) continue;
      const cx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / cw;
      const cy = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / cw;
      const cz = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / cw;
      if (cz < -1 || cz > 1) continue;
      xy[i * 2] = ((cx + 1) / 2) * w;
      xy[i * 2 + 1] = ((1 - cy) / 2) * h;
      depth[i] = cz;
    }
    projected = { xy, depth };
    return projected;
  }

  function pick(x: number, y: number): Picked | null {
    if (!geo) return null;
    const p = project();
    const i = nearest(p.xy, p.depth, x, y, options.tolerance);
    if (i < 0) return null;
    const s = geo.strip[i]!;
    return { strip: s === NO_STRIP ? null : s, pixel: i };
  }

  // ---- frames ----

  /**
   * apply writes a frame's colors into the light buffers: the only writer
   * of them. It asks still (the stage's answer: the picture the frame was
   * taken for is the one on screen) when it writes, so a frame held back
   * under reduced motion is dropped if that has changed. Colors already
   * written are drawn by the next animation frame (draw), even if a newer
   * load has begun meanwhile: a frame taken before then may be drawn once,
   * on the picture it was taken for. A commit replaces the buffers. It
   * says whether it wrote the frame (the pacer's next wait starts then).
   */
  /** paintInk draws the view's answer in place of a frame: every light in its strip's ink. */
  function paintInk() {
    if (!geo || mode !== 'view') return;
    if (lightInk && lightInk.length === geo.count * 3) colors.set(lightInk);
    else inkColors(colors, geo.strip, inks ?? []);
    colorsChanged();
    litStrips(colors, geo.strip, geo.strips, lit);
    updateLooks();
    invalidate();
  }

  function apply(rgb: Uint8Array, ranges: readonly Range[], still: () => boolean): boolean {
    if (disposed || link !== 'live' || mode === 'view' || !still()) {
      stats.framesIgnored++;
      return false;
    }
    if (!geo) return false;
    if (!applyFrame(colors, rgb, ranges)) {
      // Refused (another layout's) or the same as the last: not drawn.
      if (rgb.length === ranges.reduce((n, [a, b]) => n + b - a + 1, 0) * 3) stats.framesSame++;
      else stats.framesIgnored++;
      return false;
    }
    stats.framesApplied++;
    colorsChanged(ranges);
    stats.pointsUploaded += rgb.length / 3;
    stats.bytesUploaded += rgb.length + 3 * geo.count;
    litStrips(colors, geo.strip, geo.strips, lit);
    updateLooks();
    invalidate();
    return true;
  }

  // setSite's rule: the newest call's site goes on screen, an overtaken one is released (newest.ts).
  const sites = createSites<[Geometry, SceneInput, SiteInfo], Prepared>({
    prepare: ([g, sc, s]) => api.prepare(g, sc, s),
    commit: (p) => api.commit(p),
    release: (p) => api.release(p),
    gone: () => disposed,
  });

  // The screen's pixel ratio changes with no change of the canvas's size when a window moves to another display, or
  // with the browser's zoom: a size observer is not told. The buffer, what is measured on the screen and the
  // uniforms follow it together, through resize, also with the house idle (HS4 review 1, M1; it was so before HS4 for
  // every mark). A media query on the ratio now is told once when it changes; then one on the new ratio. A house that
  // draws for any reason follows it at its next draw too, told or not (draw).
  let unwatchRatio = () => {};
  function watchRatio() {
    if (options.pixelRatio !== undefined || typeof window.matchMedia !== 'function') return;
    const q = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const changed = () => {
      unwatchRatio();
      if (disposed) return;
      watchRatio();
      api.resize();
    };
    q.addEventListener('change', changed);
    unwatchRatio = () => q.removeEventListener('change', changed);
  }

  const api: House = {
    setSite(g, sc, s) {
      // prepare, then commit unless a newer call, a commit or dispose came first (newest.ts).
      return sites.set([g, sc, s]);
    },
    async prepare(g, sc, s) {
      // Built off screen: the model group is not in the scene, and nothing
      // the picture draws (lights, camera, strips) is touched here.
      let built: Built | null = null;
      if (sc.kind === 'model') built = await loadModel(sc.glb, s.layers);
      else if (sc.kind === 'plan') built = loadPlan(sc);
      if (built && !disposed) {
        // Its programs are made now, off screen, so its first draw has every pass.
        const off = new Scene();
        off.add(built.part);
        renderer.compile(off, camera);
        off.remove(built.part);
      }
      const p: PreparedSite = { kind: 'prepared', geometry: g, scene: sc, site: s, built, used: false };
      return p;
    },
    commit(prepared) {
      // The one place a site is put on screen, in one synchronous step.
      const p = prepared as PreparedSite;
      if (p.used) throw new Error('A prepared site is committed or released once.');
      p.used = true;
      if (disposed) {
        if (p.built) release(p.built.part);
        return;
      }
      const { geometry: g, scene: sc, site: s, built } = p;
      sites.superseded(); // a setSite still preparing is older than this
      // A frame held back for the site that was on screen is not this one's.
      pacer.drop();
      geo = g;
      site = s;
      projected = null;
      clearModel();
      if (built) model.add(built.part);
      showLayers();
      flat = sc.kind === 'plan';
      lightSpacing = spacing(g);
      buildLights(g);
      const around = built?.box ?? null;
      const lights = bounds(g);
      box = merge(lights, around) ?? [0, 0, 0, 1, 1, 1];
      const next = flat ? new OrthographicCamera(-1, 1, 1, -1, 1, 400) : new PerspectiveCamera(35, aspect(), 0.1, 2000);
      next.up.set(...(flat ? ([0, -1, 0] as Vec) : ([0, 0, 1] as Vec)));
      camera = next;
      makeControls();
      rebuildStrips();
      paintInk();
      remark();
      // Every program the picture uses is made before its first draw: the resize below draws at once where the size
      // changed (FX10, review 1, N2), so before it: the picture's, the lights' own layer's (FX9), and the surfaces' as
      // depth on that layer (occluderScene: a mesh of the occluder material, so its program is made).
      renderer.compile(scene, camera);
      renderer.compile(lightScene, camera);
      renderer.compile(occluderScene, camera);
      api.resize();
      startView();
      moved = false;
      emit('camera', { moved });
      invalidate();
    },
    release(prepared) {
      const p = prepared as PreparedSite;
      if (p.used) return;
      p.used = true;
      if (p.built) release(p.built.part);
    },
    setFrame(rgb, ranges, still) {
      stats.framesIn++;
      if (pacer.frame({ rgb, ranges, still }, reduced) === 'replaced') stats.framesHeld++;
    },
    setStrips(states) {
      stripStates = states;
      rebuildStrips();
      invalidate();
    },
    setMode(m) {
      if (m === mode) return;
      const wasView = mode === 'view';
      mode = m;
      uTryOn.value = m === 'tryOn' ? 1 : 0;
      faceMaterial.uniforms.uFace!.value = m === 'view' ? VIEW_FACE : 1;
      stats.face = m === 'view' ? VIEW_FACE : 1;
      if (m === 'view' || wasView) {
        // The view's ink in, or out until the next frame: nothing of one is left in the other.
        if (!wasView) paintInk();
        else if (geo) {
          colors.fill(0);
          colorsChanged();
          litStrips(colors, geo.strip, geo.strips, lit);
        }
        rebuildStrips();
      }
      updateLooks();
      invalidate();
    },
    setSide(next) {
      if (next === side) return;
      side = next;
      api.resetView();
    },
    view() {
      return { home: home === null ? '' : JSON.stringify(home), covered: coveredKey(covered), rev: viewRev, drawn: viewDrawn, size: viewSize };
    },
    setCovered(next) {
      // By value (HS3 review 1, M3): the four edges in one order, a missing edge 0.
      if (coveredKey(next) === coveredKey(covered)) return;
      covered = coveredEdges(next) ? next : null;
      if (!moved) refit();
    },
    setHome(next) {
      if (JSON.stringify(next) === JSON.stringify(home)) return;
      home = next;
      if (!moved) refit();
    },
    setInk(next) {
      inks = next;
      if (mode !== 'view') return;
      rebuildStrips();
      paintInk();
    },
    setLightInk(next) {
      lightInk = next;
      if (mode !== 'view') return;
      paintInk();
    },
    setLayers(choice) {
      layerChoice = { ...choice };
      showLayers();
      invalidate();
    },
    setChosen(place) {
      if (place === chosen) return;
      chosen = place;
      remark();
    },
    setChosenSpans(spans) {
      chosenSpans = spans;
      remark();
    },
    setHighlight(place) {
      if (place === highlight) return;
      highlight = place;
      remark();
    },
    setCamera(c) {
      if (!box) return;
      if (typeof c === 'string') {
        const cam = site?.cameras.find((x) => x.id === c);
        if (!cam) return;
        applyPose(poseFor(cam, box, aspect()));
      } else applyPose(c);
      onControls();
    },
    resetView() {
      startView();
      projected = null;
      dashStale = true;
      moved = false;
      emit('camera', { moved });
      invalidate();
    },
    resize() {
      // A notice with the size as already applied, to the same camera, changes nothing (HS3 review 1, N1: it fitted and
      // drew again, as it always had).
      if (camera === sized && buffer && canvas.clientWidth === buffer[0] && canvas.clientHeight === buffer[1] && buffer[2] === pixelRatio() && buffer[3] === screenRatio()) return;
      if (!applySize()) return;
      // Until the view is moved, it stays fitted to the screen; not under a person's press, until it ends.
      if (!moved && box) {
        if (holding) heldRefit = true;
        else startView();
      }
      projected = null;
      dashStale = true;
      emit('camera', { moved });
      // Drawn now, not at the next frame: setting the buffer's size cleared it, and a resize noticed after layout (a
      // ResizeObserver's) is painted before the next frame's draw, so each step of a resize (the studio's left column
      // sliding, FX10, or a window dragged) showed an empty picture for a frame. Inside a draw (its ratio's catch-up),
      // the draw under way paints it.
      if (drawing) return invalidate();
      if (raf) cancelAnimationFrame(raf);
      draw();
    },
    pick,
    project(points) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      camera.updateMatrixWorld();
      return points.map((p) => {
        const v = new Vector3(...p).project(camera);
        const x = ((v.x + 1) / 2) * w;
        const y = ((1 - v.y) / 2) * h;
        return { x, y, visible: v.z >= -1 && v.z <= 1 && x >= 0 && y >= 0 && x <= w && y <= h };
      });
    },
    distance(points) {
      return points.map((p) => camera.position.distanceTo(new Vector3(...p)));
    },
    unproject(x, y, onto) {
      const w = canvas.clientWidth || 1;
      const h = canvas.clientHeight || 1;
      camera.updateMatrixWorld();
      const a = new Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, -1).unproject(camera);
      const b = new Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 1).unproject(camera);
      const dz = b.z - a.z;
      if (Math.abs(dz) < 1e-9) return null;
      const t = (onto - a.z) / dz;
      if (t < 0) return null;
      return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, onto];
    },
    tell(x, y, hold, shift = false) {
      const hit = pick(x, y);
      if (hit) emit('pick', { ...hit, hold, shift });
      else if (!hold) emit('miss', { shift });
    },
    on(event, fn) {
      listeners[event].add(fn);
      return () => listeners[event].delete(fn);
    },
    dispose() {
      disposed = true;
      unwatchRatio();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      pacer.drop();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      canvas.removeEventListener('keydown', onKey);
      controls.dispose();
      clearModel();
      for (const g of [lightGeo, dashGeo, ringGeo, tickGeo]) g.dispose();
      scene.traverse((o) => {
        const mat = (o as Mesh).material as ShaderMaterial | undefined;
        mat?.dispose();
      });
      lightScene.traverse((o) => ((o as Mesh).material as ShaderMaterial | undefined)?.dispose());
      lightsOver.geometry.dispose();
      occluderScene.traverse((o) => (o as Mesh).geometry?.dispose());
      occluder.dispose();
      lightTarget.dispose();
      behindTarget.dispose();
      renderer.dispose();
    },
    setLink(state) {
      if (state === link) return;
      link = state;
      stats.linkChanges++;
      uGray.value = state === 'lost' ? 1 : 0;
      if (state !== 'live') pacer.drop();
      invalidate();
    },
    setReducedMotion(on) {
      reduced = on;
    },
    marked() {
      const m = lightGeo.getAttribute('aMark') as BufferAttribute | undefined;
      let chosenN = 0;
      let lit = 0;
      if (m) for (const v of m.array as Uint8Array) {
        if (v & CHOSEN) chosenN++;
        if (v & HIGHLIGHT) lit++;
      }
      return { chosen: chosenN, highlight: lit };
    },
    stats() {
      return { ...stats, lost, pending: raf !== 0, lights: geo?.count ?? 0, renderer: rendererName, reducedMotion: reduced, layers: layersDrawn(), link };
    },
    looks: () => looks,
    key: () => key,
    colorAt(i) {
      if (!geo || i < 0 || i >= geo.count) return null;
      return [colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!];
    },
    get moved() {
      return moved;
    },
  };
  watchRatio();
  return api;
}
