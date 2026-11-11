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

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from 'react-aria-components';
import { useLink } from '../api/connection.ts';
import { feed } from '../api/feed.ts';
import { GenChanged, loadGeometry, loadScene, loadSite } from '../api/site.ts';
import { store } from '../api/store.ts';
import type { Site } from '../api/types.gen.ts';
import { useTopic } from '../api/useTopic.ts';
import type { House, LinkState, SceneInput, SiteInfo } from '../house/house.ts';
import type { KeyEntry } from '../house/states.ts';
import { TOLERANCE_DESK, TOLERANCE_PHONE } from '../house/pick.ts';
import { WORDS } from '../words.ts';
import { setHouseDiag, type FrameNote } from './houseDiag.ts';
import type { Shell } from './routes.ts';
import { HouseOutline } from './Shape.tsx';
import styles from './HouseStage.module.css';
import text from '../styles/type.module.css';
import { cx } from '../styles/cx.ts';

type Shown = { kind: 'loading' } | { kind: 'drawn' } | { kind: 'fallback'; why: string; site: Site | null };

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

export function HouseStage({ shell }: { shell: Shell }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const houseRef = useRef<House | null>(null);
  const siteGen = useRef<number | null>(null);
  // The site document the picture shows (or the list stands for): a new
  // one, from a reload or a restarted server, is loaded again.
  const shownSite = useRef<Site | null>(null);
  const sceneKind = useRef<'model' | 'plan' | 'none' | null>(null);
  const [shown, setShown] = useState<Shown>({ kind: 'loading' });
  const [made, setMade] = useState(false);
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
  const shownRef = useRef(shown);
  shownRef.current = shown;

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
        return shownRef.current.kind;
      },
      get why() {
        const s = shownRef.current;
        return s.kind === 'fallback' ? s.why : null;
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
        if (alive) setShown({ kind: 'fallback', why: WORDS.houseFailed, site: await loadSite().catch(() => null) });
        return;
      }
      if (!alive) return;
      try {
        house = mod.createHouse(canvas, { tolerance: shell === 'phone' ? TOLERANCE_PHONE : TOLERANCE_DESK, reducedMotion: reducedQuery().matches });
      } catch (err) {
        const why = err instanceof mod.WebGLUnavailable ? WORDS.needsWebGL : WORDS.houseFailed;
        const site = await loadSite().catch(() => null);
        if (alive) setShown({ kind: 'fallback', why, site });
        return;
      }
      const h = house;
      houseRef.current = h;
      offs.push(h.on('camera', (e) => setMoved(e.moved)));
      offs.push(h.on('key', (k) => setKey(k)));
      offs.push(
        h.on('pick', (e) => {
          picks.push({ strip: e.strip, pixel: e.pixel, hold: e.hold });
          if (picks.length > 32) picks.shift();
        }),
      );
      offs.push(
        feed.want(FPS, (frame, watching) => {
          if (watching.gen !== siteGen.current) return;
          log.push({ seq: frame.seq, time: frame.time, probe: probeIn(frame.rgb, watching.ranges ?? [], probe) });
          if (log.length > 128) log.shift();
          h.setFrame(frame.rgb, watching.ranges ?? []);
        }),
      );
      const rm = reducedQuery();
      const onMotion = () => h.setReducedMotion(rm.matches);
      rm.addEventListener('change', onMotion);
      offs.push(() => rm.removeEventListener('change', onMotion));
      const ro = new ResizeObserver(() => h.resize());
      ro.observe(canvas);
      offs.push(() => ro.disconnect());
      setMade(true);
    })();
    return () => {
      alive = false;
      for (const off of offs) off();
      house?.dispose();
      houseRef.current = null;
      siteGen.current = null;
      shownSite.current = null;
      setMade(false);
    };
  }, [shell]);

  // The site, and again after every reload and every restart of the
  // server. Every result this waits for (the site document, the light
  // table, the scene and its picture, the model built from it) was asked
  // for at one generation of one running server; when it arrives, if
  // either has moved on, it is dropped, and the run that the move started
  // (this effect again, with the new gen or boot) loads the site instead.
  // So a late answer can never set up the picture for a server that is no
  // longer the one sending frames.
  useEffect(() => {
    const h = houseRef.current;
    // Until the first state, which server is answering is not known.
    if (!made || !h || boot === undefined) return;
    let alive = true;
    const ask = { gen, boot };
    const moved = () => {
      const snap = store.getSnapshot();
      return !alive || snap.gen !== ask.gen || snap.topics.server?.boot !== ask.boot;
    };
    (async () => {
      try {
        const site = await loadSite(ask.gen, ask.boot);
        // The server answered from a later generation than asked: its
        // state message, on the way, starts the run that loads it.
        if (moved() || site.gen !== ask.gen || shownSite.current === site) return;
        if (site.scene.kind === 'none') {
          shownSite.current = site;
          setShown({ kind: 'fallback', why: WORDS.noPositions, site });
          return;
        }
        const [bytes, scene] = await Promise.all([loadGeometry(site), sceneInput(site)]);
        if (moved()) return;
        const { parseGeometry } = await import('../house/geometry.ts');
        if (moved()) return;
        await h.setSite(parseGeometry(bytes), scene, siteInfo(site));
        if (moved()) return;
        shownSite.current = site;
        siteGen.current = site.gen;
        sceneKind.current = scene.kind;
        h.setStrips(store.getSnapshot().topics.strips?.strips ?? null);
        const last = feed.last();
        if (last && last.watching.gen === site.gen && linkRef.current === 'live') h.setFrame(last.frame.rgb, last.watching.ranges ?? []);
        setShown({ kind: 'drawn' });
      } catch (err) {
        // A reload while loading (409): the move starts the next run.
        if (err instanceof GenChanged || moved()) return;
        setShown({ kind: 'fallback', why: WORDS.houseFailed, site: await loadSite().catch(() => null) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [made, gen, boot]);

  useEffect(() => {
    houseRef.current?.setStrips(strips?.strips ?? null);
  }, [strips, made]);

  // Checking freezes the picture; Lost freezes it and turns it gray. Live
  // again, it draws the newest frame at once.
  useEffect(() => {
    const h = houseRef.current;
    if (!h) return;
    h.setLink(linkState);
    const last = feed.last();
    if (linkState === 'live' && last && last.watching.gen === siteGen.current) h.setFrame(last.frame.rgb, last.watching.ranges ?? []);
  }, [linkState, made]);

  const drawn = shown.kind === 'drawn';
  const label = [WORDS.houseLabel, link.kind === 'lost' && link.since !== null ? WORDS.houseAsOf(link.since) : '', WORDS.houseKeys].filter(Boolean).join(' ');

  return (
    <section className={styles.house} data-shell={shell} data-house={shown.kind} data-link={linkState} aria-label={WORDS.house}>
      {shown.kind === 'fallback' && <Fallback why={shown.why} site={shown.site} />}
      {/* The stage stays in the page under the list, so the renderer keeps
          its canvas and draws there again once a later site loads. */}
      <div className={styles.stage} hidden={shown.kind === 'fallback'}>
        <canvas ref={canvasRef} className={styles.canvas} hidden={!drawn} tabIndex={drawn ? 0 : -1} role="img" aria-label={label} />
        {shown.kind === 'loading' && (
          <div className={styles.loading} role="img" aria-label={WORDS.houseLoading}>
            <HouseOutline />
          </div>
        )}
      </div>
      {drawn && (
        <div className={styles.keyline}>
          <div className={styles.start}>
            {moved && (
              <Button className={cx(text.m, styles.reset)} onPress={() => houseRef.current?.resetView()}>
                {WORDS.resetView}
              </Button>
            )}
          </div>
          <ul className={styles.key} aria-label={WORDS.key}>
            {key.map((k) => (
              <li key={k} className={cx(text.m, styles.entry)}>
                <KeyMark entry={k} />
                {WORDS.keys[k]}
              </li>
            ))}
          </ul>
          <div className={styles.end} />
        </div>
      )}
    </section>
  );
}
