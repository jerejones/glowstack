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

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { useLink } from '../api/connection.ts';
import { feed } from '../api/feed.ts';
import { GenChanged, loadGeometry, loadScene, loadSite } from '../api/site.ts';
import { store } from '../api/store.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import type { House, LinkState, PickEvent, SceneInput, SiteInfo } from '../house/house.ts';
import type { Geometry } from '../house/geometry.ts';
import type { KeyEntry } from '../house/states.ts';
import { TOLERANCE_DESK, TOLERANCE_PHONE } from '../house/pick.ts';
import { WORDS } from '../words.ts';
import { setHouseDiag, type FrameNote } from './houseDiag.ts';
import { accepts, createLoads, type Outcome, type Token, type View, type Why } from './loads.ts';
import type { Shell } from './routes.ts';
import { HouseOutline } from './Shape.tsx';
import styles from './HouseStage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

/** What the renderer is: still being made, ready, or not to be had (and why). */
type Renderer = { kind: 'pending' } | { kind: 'ready'; house: House } | { kind: 'none'; why: Why };

/** What a load gives the renderer: the light table and the scene. */
interface Inputs {
  geometry: Geometry;
  scene: SceneInput;
}

const WHY: Record<Why, string> = { webgl: WORDS.needsWebGL, positions: WORDS.noPositions, failed: WORDS.houseFailed };

const FPS = 20;
const reducedQuery = () => matchMedia('(prefers-reduced-motion: reduce)');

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

/** probeIn reads one light's color from a frame, by its global id, or null when the frame does not hold it. */
function probeIn(rgb: Uint8Array, ranges: readonly (readonly [number, number])[], pixel: number | null): [number, number, number] | null {
  if (pixel === null) return null;
  let at = 0;
  for (const [lo, hi] of ranges) {
    if (pixel >= lo && pixel <= hi) {
      const o = (at + pixel - lo) * 3;
      return [rgb[o] ?? 0, rgb[o + 1] ?? 0, rgb[o + 2] ?? 0];
    }
    at += hi - lo + 1;
  }
  return null;
}

/** The mark beside each word of the key: the shape the house draws for it. */
function KeyMark({ entry }: { entry: KeyEntry }) {
  const dots = [3, 9, 15, 21].map((x) => <circle key={x} cx={x} cy={6} r={1.6} />);
  const dash = <path d="M1 6h4M9 6h4M17 6h4" />;
  return (
    <svg className={styles.mark} data-entry={entry} viewBox="0 0 24 12" aria-hidden="true" focusable="false">
      {entry === 'lit' && <g className={styles.lit}>{dots}</g>}
      {entry === 'off' && <g className={styles.off}>{dots}</g>}
      {entry === 'not_wired' && <g className={styles.dash}>{dash}</g>}
      {entry === 'tried_on' && (
        <>
          <g className={styles.dash}>{dash}</g>
          <g className={styles.tried}>{dots}</g>
        </>
      )}
      {(entry === 'repair' || entry === 'replace') && (
        <>
          <g className={styles.dash}>{dash}</g>
          <path className={entry === 'repair' ? styles.tickWarn : styles.tickBad} d="M12 1v10" />
        </>
      )}
      {entry === 'unanswered' && (
        <>
          <rect className={styles.ring} x={1} y={2} width={22} height={8} rx={4} />
          <g className={styles.off}>{[7, 12, 17].map((x) => <circle key={x} cx={x} cy={6} r={1.4} />)}</g>
        </>
      )}
    </svg>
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

/**
 * HouseStage draws the house on a screen. show "mine" draws this screen's
 * own feed (its try-on) in the renderer's tried-on form; "house" (the
 * default) draws what is on the house.
 */
export interface HouseStageProps {
  shell: Shell;
  show?: 'mine' | 'house';
  className?: string | undefined;
  /** A tap (or a press and hold) on a light of the house. */
  onPick?: ((e: PickEvent) => void) | undefined;
  /** What is chosen: a place's id, or exact lights (inclusive ranges of global ids). */
  chosen?: string | readonly (readonly [number, number])[] | null | undefined;
  /** At the right end of the key line: Tonight's "Places". */
  end?: ReactNode;
  /** Whether the key line is drawn under the picture (Why is it dark? has none: p-why). */
  keyLine?: boolean;
}

export function HouseStage({ shell, show = 'house', className, onPick, chosen = null, end, keyLine = true }: HouseStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const houseRef = useRef<House | null>(null);
  const sceneKind = useRef<'model' | 'plan' | 'none' | null>(null);
  const [renderer, setRenderer] = useState<Renderer>({ kind: 'pending' });
  const [view, setView] = useState<View<Site>>({ kind: 'loading' });
  const viewRef = useRef(view);
  // The one place the loading path changes what is shown (app/loads.ts):
  // every outcome of every load comes here with its token, and only the
  // newest load's are taken. Putting a loaded site into the renderer is
  // its action too, and its completion comes back the same way.
  const loads = useRef<ReturnType<typeof createLoads<Site, Inputs>> | null>(null);
  loads.current ??= createLoads<Site, Inputs>(
    (v) => {
      viewRef.current = v;
      setView(v);
    },
    (token, site, inputs) => {
      const h = houseRef.current;
      if (!h) return;
      h.setSite(inputs.geometry, inputs.scene, siteInfo(site)).then(
        () => {
          if (token.n === loads.current?.newest()) sceneKind.current = inputs.scene.kind;
          loads.current?.deliver(token, { kind: 'set', site, gen: site.gen });
        },
        () => loads.current?.deliver(token, { kind: 'failed', why: 'failed', site }),
      );
    },
  );
  const [moved, setMoved] = useState(false);
  const [key, setKey] = useState<readonly KeyEntry[]>([]);
  const link = useLink();
  const strips = useTopic('strips');
  const gen = useSyncExternalStore(store.subscribe, () => store.getSnapshot().gen);
  // A restarted server starts its generations again at 0, and its config
  // may have changed at the same number: its boot says it is another.
  const boot = useTopic('server')?.boot;
  const linkState: LinkState = link.kind === 'open' ? 'live' : link.kind === 'lost' ? 'lost' : 'frozen';
  const linkRef = useRef(linkState);
  linkRef.current = linkState;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const showRef = useRef(show);
  showRef.current = show;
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
    let probe: number | null = null;
    setHouseDiag({
      get state() {
        return viewRef.current.kind;
      },
      get why() {
        const v = viewRef.current;
        return v.kind === 'fallback' ? WHY[v.why] : null;
      },
      stats: () => house?.stats() ?? null,
      looks: () => house?.looks() ?? [],
      key: () => house?.key() ?? [],
      frames: () => log.slice(),
      picks: () => picks.slice(),
      probe: (i) => {
        probe = i;
      },
      scene: () => sceneKind.current,
      colorAt: (i) => house?.colorAt(i) ?? null,
      project: (pts) => house?.project(pts) ?? [],
      pick: (x, y) => house?.pick(x, y) ?? null,
    });
    offs.push(() => setHouseDiag(null));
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
        house = mod.createHouse(canvas, { tolerance: shell === 'phone' ? TOLERANCE_PHONE : TOLERANCE_DESK, reducedMotion: reducedQuery().matches });
      } catch (err) {
        if (alive) setRenderer({ kind: 'none', why: err instanceof mod.WebGLUnavailable ? 'webgl' : 'failed' });
        return;
      }
      const h = house;
      houseRef.current = h;
      offs.push(h.on('camera', (e) => setMoved(e.moved)));
      offs.push(h.on('key', (k) => setKey(k)));
      offs.push(
        h.on('pick', (e) => {
          picks.push({ strip: e.strip, pixel: e.pixel, hold: e.hold });
          pickRef.current?.(e);
          if (picks.length > 32) picks.shift();
        }),
      );
      const off = feed.want(
        FPS,
        (frame, watching) => {
          if (!accepts(viewRef.current, watching.gen)) return;
          log.push({ seq: frame.seq, time: frame.time, probe: probeIn(frame.rgb, watching.ranges ?? [], probe) });
          if (log.length > 128) log.shift();
          h.setFrame(frame.rgb, watching.ranges ?? []);
        },
        showRef.current,
      );
      feedOff.current = off;
      h.setMode(showRef.current === 'mine' ? 'tryOn' : 'live');
      offs.push(() => {
        feedOff.current = null;
        off();
      });
      const rm = reducedQuery();
      const onMotion = () => h.setReducedMotion(rm.matches);
      rm.addEventListener('change', onMotion);
      offs.push(() => rm.removeEventListener('change', onMotion));
      const ro = new ResizeObserver(() => h.resize());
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
  }, [renderer, gen, boot]);

  /** load fetches and builds what the site at token's generation and boot needs, and says how it went. */
  async function load(token: Token, h: House): Promise<Outcome<Site, Inputs>> {
    let site: Site | null = null;
    try {
      site = await loadSite(token.gen, token.boot);
      // Answered from a later generation than asked: the newer load will show it.
      if (site.gen !== token.gen) return { kind: 'stale' };
      if (site.scene.kind === 'none') return { kind: 'none', site };
      const v = viewRef.current;
      // The picture already shows this very site: put it in again only to say so.
      if (v.kind === 'drawn' && v.site === site && houseRef.current === h) return { kind: 'set', site, gen: site.gen };
      const [bytes, scene] = await Promise.all([loadGeometry(site), sceneInput(site)]);
      const { parseGeometry } = await import('../house/geometry.ts');
      return { kind: 'inputs', site, inputs: { geometry: parseGeometry(bytes), scene } };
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
    if (!h || view.kind !== 'drawn' || view.frames === null) return;
    // The canvas may only now be on screen (it was hidden under the list): size it to what it is shown at.
    h.resize();
    h.setStrips(store.getSnapshot().topics.strips?.strips ?? null);
    const last = feed.last();
    if (last && accepts(view, last.watching.gen) && linkRef.current === 'live') h.setFrame(last.frame.rgb, last.watching.ranges ?? []);
  }, [view]);

  useEffect(() => {
    houseRef.current?.setStrips(strips?.strips ?? null);
  }, [strips, renderer]);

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
    if (feedOff.current) feed.show(feedOff.current, show);
    houseRef.current?.setMode(show === 'mine' ? 'tryOn' : 'live');
  }, [show, renderer]);

  // Checking freezes the picture; Lost freezes it and turns it gray. Live
  // again, it draws the newest frame at once.
  useEffect(() => {
    const h = houseRef.current;
    if (!h) return;
    h.setLink(linkState);
    const last = feed.last();
    if (linkState === 'live' && last && accepts(viewRef.current, last.watching.gen)) h.setFrame(last.frame.rgb, last.watching.ranges ?? []);
  }, [linkState, renderer]);

  const drawn = view.kind === 'drawn';
  const label = [WORDS.houseLabel, link.kind === 'lost' && link.since !== null ? WORDS.houseAsOf(link.since) : '', WORDS.houseKeys].filter(Boolean).join(' ');

  return (
    <section className={cx(styles.house, className)} data-show={show} data-shell={shell} data-house={view.kind} data-link={linkState} aria-label={WORDS.house}>
      {view.kind === 'fallback' && <Fallback why={WHY[view.why]} site={view.site} />}
      {/* The stage stays in the page under the list, so the renderer keeps
          its canvas and draws there again once a later site loads. */}
      <div className={styles.stage} hidden={view.kind === 'fallback'}>
        <canvas ref={canvasRef} className={styles.canvas} hidden={!drawn} tabIndex={drawn ? 0 : -1} role="img" aria-label={label} />
        {view.kind === 'loading' && (
          <div className={styles.loading} role="img" aria-label={WORDS.houseLoading}>
            <HouseOutline />
          </div>
        )}
      </div>
      {/* The key line holds its place while the house loads, so the screen under it does not jump when it draws. */}
      {keyLine && (drawn || view.kind === 'loading' || (end && view.kind === 'fallback')) && (
        <div className={styles.keyline}>
          <div className={styles.start}>
            {moved && (
              <Button className={cx(text.m, styles.reset)} onPress={() => houseRef.current?.resetView()}>
                {WORDS.resetView}
              </Button>
            )}
          </div>
          <ul className={styles.key} aria-label={WORDS.key} hidden={!drawn}>
            {key.map((k) => (
              <li key={k} className={cx(text.m, styles.entry)}>
                <KeyMark entry={k} />
                {WORDS.keys[k]}
              </li>
            ))}
          </ul>
          <div className={styles.end}>{end}</div>
        </div>
      )}
    </section>
  );
}
