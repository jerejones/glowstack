// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's views at a desk (slices W2b, W5a, W5b; d-view-*). One
// page for all six, so switching views keeps the two pictures and their
// cameras: the chips change what the houses are inked with, what is
// written over them, the key and the panel, never the pictures. The
// chosen strip and the chosen path stay as they were (each chip's link
// carries them). Views opens on the view last used on this device.
//
// The page: the Workshop's pages at the left with the strip's card under
// them; across the top the view's name in a column as wide as the longest
// name (so the chips never move), the six views as chips, the path
// (Travel and Stretch), and the view's question; the house from the front
// and from the back (stacked under 1280 px), the key, which wraps, and
// the view's own panel. Nothing on it changes the lights: a click in a
// view chooses what to show.
//
// Pointing at a strip, on either house, shows its card ("You pointed
// at"); a click keeps it ("You chose") until a click on it again or on no
// strip lets it go; a click never widens to its place or zone. The
// keyboard does the same through the key table's row for the house in a
// view (studio/keys.ts, 'view'): the arrows walk the strips, and the strip
// the keyboard is on counts as pointed at; Enter keeps it; Escape lets go,
// then ends the walk. In Wiring a controller's card chooses it: its
// strips at full strength, the others stepped down, a dotted line to
// where each strip's data comes in.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Menu as AriaMenu, MenuItem, MenuTrigger, Popover } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import type { Vec } from '../../house/camera.ts';
import { Link } from '../../app/Link.tsx';
import { navigate } from '../../app/router.ts';
import { VIEWS, viewName } from '../../app/routes.ts';
import { Heading } from '../../app/Screens.tsx';
import { Shape } from '../../app/Shape.tsx';
import { GateRegion } from '../../app/LightsGate.tsx';
import { Icon } from '../../kit/Icon.tsx';
import { nameList, notLately, stateLineFor } from '../health.ts';
import { SideList } from '../WorkshopPage.tsx';
import { Badge } from './Badge.tsx';
import { WiringOverlay } from './Overlay.tsx';
import { NoControllerMark, openFor, StripCard, WIRING, WiringLegend } from './PhoneWiring.tsx';
import { FindStrip } from './FindStrip.tsx';
import { pointTo, type Pointing } from './pointing.ts';
import { PATH_ICON, partsFor, queryFor, StripName, StripPointing, VIEW_QUESTIONS, viewColors, type ViewInput, type ViewQuery } from './parts.tsx';
import { cardFirst, pathOf } from './path.ts';
import { lastPath, remember } from './remember.ts';
import { usePathView } from './usePathView.ts';
import { useViewKeys } from './useViewKeys.ts';
import { useWiring } from './useWiring.ts';
import { inks, outputWords, placeOf, stripName, unassignedOf, type CardLead } from './wiring.ts';
import styles from './DeskView.module.css';
import desk from '../Desk.module.css';
import text from '../../styles/type.module.css';
import read from '../Read.module.css';
import { cx } from '../../styles/cx.ts';
import { count } from '../../words.ts';

export default function DeskViews({ title, view, query }: { title: string; view: string; query: ViewQuery }) {
  const { site, health, now, controllers, colors: wireColors, progress } = useWiring();
  const asked = site ? openFor(site, controllers, query) : { controller: null, strip: null };
  // What the address asks for wins until this page changes it; another address is another choice (decision 31's lesson: what the address names is what is shown).
  const addr = `${query.strip ?? ''}|${query.controller ?? ''}`;
  const [own, setOwn] = useState<{ addr: string; strip?: number | null; controller?: string | null }>({ addr });
  const mine = own.addr === addr ? own : { addr };
  // What is pointed at, and by which pointer: each house and each name's pointer and keyboard; each lets go only of its
  // own (pointing.ts: the pointer going straight from a house onto a name is told the name first, the house's leave after).
  const [pointing, setPointing] = useState<Pointing | null>(null);
  const pointed = pointing?.strip ?? null;
  const point = (by: string, k: number | null) => setPointing((p) => pointTo(p, by, k));
  const [walk, setWalk] = useState<number | null>(null);
  const stages = useRef<Map<'front' | 'back', StageAPI | null>>(new Map());
  const boxes = useRef<Map<'front' | 'back', HTMLElement | null>>(new Map());
  const [ready, setReady] = useState(0);
  const strip = mine.strip !== undefined ? mine.strip : asked.strip;
  const controller = mine.controller !== undefined ? mine.controller : asked.controller || null;
  const colors = useMemo(() => viewColors(), []);
  const path = site ? pathOf(site, query.path, lastPath()) : null;
  const pathAsk = path && (view === 'travel' || view === 'stretch') ? { path: path.id } : null;
  const { pv, error: pathError, retry: pathRetry } = usePathView(pathAsk, site?.gen ?? 0);

  useEffect(() => remember({ view }), [view]);
  useEffect(() => {
    if (pathAsk) remember({ path: pathAsk.path });
  }, [pathAsk?.path]);

  useViewKeys({
    walking: walk !== null,
    chosen: strip !== null,
    stage: (canvas) => stages.current.get(canvas.closest<HTMLElement>('[data-side]')?.dataset.side === 'back' ? 'back' : 'front') ?? null,
    walk: setWalk,
    keep: () => {
      if (walk !== null) setOwn({ ...mine, strip: walk });
    },
    letGo: () => setOwn({ ...mine, strip: null }),
    endWalk: () => setWalk(null),
  });
  // The text size changes the place names' widths: an em-sized probe tells the page to place them again.
  const probe = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = probe.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setReady((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [site !== null]);
  // Leaving the house ends the walk (the strip the keyboard was on is no longer pointed at).
  useEffect(() => {
    const out = (e: FocusEvent) => {
      if (!(e.target instanceof HTMLCanvasElement)) return;
      setWalk(null);
    };
    document.addEventListener('focusout', out);
    return () => document.removeEventListener('focusout', out);
  }, []);

  const geometry = stages.current.get('front')?.geometry() ?? null;
  void ready;
  const input: ViewInput | null = site ? { site, health, progress: (progress as ViewInput['progress']) ?? null, colors, geometry, path, pv, pathError, pathRetry } : null;
  const parts = input ? partsFor(view, input) : null;

  if (!site || !input) return <Shape kind="workshop" site={!site} />;
  // Pointing (the pointer, or the keyboard on a strip) shows a strip; else the kept one.
  const shown = walk ?? pointed ?? strip;
  const heading = shown === null ? null : walk !== null || pointed !== null ? (shown === strip ? 'You chose' : 'You pointed at') : 'You chose';
  const stripOf = (k: number | null) => (k === null ? undefined : site.strips?.[k]);
  const ownerOf = (k: number | null) => {
    const s = stripOf(k);
    const c = s ? site.controllers?.[s.controller] : undefined;
    return c && !c.unassigned ? c.id : null;
  };
  const focus = controller ?? ownerOf(strip);
  const wiring = view === 'wiring';
  const ink = wiring ? inks(site, controllers, wireColors, focus) : parts?.ink ?? null;
  const haloOf = stripOf(shown);
  const chosenSpans = haloOf ? [[haloOf.first, haloOf.last] as [number, number]] : null;
  const unassigned = unassignedOf(site);
  const pick = (k: number | null) => {
    if (k === null || k === strip) {
      setOwn({ ...mine, strip: null });
      return;
    }
    setOwn({ addr, strip: k, controller: wiring ? ownerOf(k) : controller });
  };
  const keptStrip = strip !== null ? site.strips?.[strip]?.id : undefined;
  const lead = (k: number): CardLead => {
    if (view === 'travel' || view === 'stretch') return { add: cardFirst(view, pv, k, path) };
    return parts?.lead(k) ?? { move: 'Fed by' };
  };

  const house = (side: 'front' | 'back') => (
    <figure className={styles.side} data-side={side} ref={(el) => void boxes.current.set(side, el)}>
      <figcaption className={cx(text.cap, styles.sideName)}>{side === 'front' ? 'From the front' : 'From the back'}</figcaption>
      <HouseStage
        shell="desktop"
        show="view"
        ink={ink}
        lightInk={wiring ? null : parts?.lightInk ?? null}
        side={side}
        chosen={chosenSpans}
        keyLine={false}
        keysLabel="Arrows walk the strips, Enter keeps the one you are on, Escape lets it go. Ctrl and an arrow turn the picture."
        onReady={(api) => {
          stages.current.set(side, api);
          setReady((n) => n + 1);
        }}
        onHoverStrip={(k) => point(side, k)}
        onPick={(e) => pick(e.strip)}
        overlay={(project) => {
          const api = stages.current.get(side) ?? null;
          if (wiring) return <WiringOverlay site={site} controllers={controllers} chosen={focus} project={project} position={api?.position ?? null} />;
          const el = boxes.current.get(side)?.querySelector('canvas');
          const other = stages.current.get(side === 'front' ? 'back' : 'front') ?? null;
          // Named once: on this house when its camera is nearer, or when the other is not drawn.
          const nearer = api && other ? (p: Vec) => api.distance([p])[0]! <= other.distance([p])[0]! : undefined;
          return parts?.overlay?.({ project, position: api?.position ?? null, box: { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }, pointed: shown, nearer, side }) ?? null;
        }}
      />
    </figure>
  );

  const shownStrip = stripOf(shown);
  // The field's match does what a click on that strip does: it keeps it (and in Wiring its controller), never lets it go.
  const find = (k: number) => setOwn({ addr, strip: k, controller: wiring ? ownerOf(k) : controller });
  const hasPath = view === 'travel' || view === 'stretch';
  const paths = (site.travels ?? []).filter((t) => t.path && !t.fallback);
  return (
    <div className={cx(desk.frame, styles.frame)}>
      <SideList
        current="view"
        below={
          <section className={styles.card} aria-label="The strip’s card" aria-live="polite" data-card={shownStrip?.id ?? ''}>
            {shownStrip && shown !== null ? (
              <>
                <span className={text.cap}>{heading}</span>
                <h2 className={cx(text.h, styles.cardName)}>{stripName(site, shown)}</h2>
                <StripCard key={`${view}|${shown}`} site={site} strip={shown} health={health} progress={progress} lead={lead(shown)} />
              </>
            ) : (
              <>
                <span className={text.cap}>A strip’s details</span>
                <p className={cx(text.m, read.read, styles.cardIdle)}>Point at a strip on the house, or at its name in the list, and its details show here. Click it to keep them. The arrow keys walk the strips.</p>
              </>
            )}
          </section>
        }
      />
      <div className={styles.page}>
        <span ref={probe} className={styles.emProbe} aria-hidden="true" />
        <header className={styles.top}>
          {/* No eyebrow, as on every Workshop page (WS52); the name keeps its column so the chips never move. */}
          <div className={styles.name}>
            <Heading className={cx(text.d2, styles.title)}>{title}</Heading>
          </div>
          <nav className={styles.chips} aria-label="Views">
            {VIEWS.map((v) => (
              <Link key={v} to={queryFor(v, { strip: keptStrip, path: path?.id, controller: focus ?? undefined })} className={cx(text.m, styles.chip)} current={v === view} data-view-chip={v}>
                {v === view && <Icon name="check" size={14} />}
                {viewName(v)}
              </Link>
            ))}
          </nav>
          {hasPath && (
            <MenuTrigger>
              <Button className={cx(text.m, styles.path)} isDisabled={paths.length === 0} aria-label={path ? `Path: ${path.name}. Choose another path` : 'No paths yet'}>
                <span className={styles.pathWord}>Path</span>
                {path && <Icon name={PATH_ICON[path.kind] ?? 'travel-route'} size={18} />}
                <span className={cx(text.b, styles.pathName)}>{path ? path.name : 'No paths yet'}</span>
                <Icon name="down" size={18} />
              </Button>
              <Popover className={cx(styles.pathList)} placement="bottom start" offset={6}>
                <GateRegion>
                  <AriaMenu aria-label="Saved paths" onAction={(id) => navigate(queryFor(view, { strip: keptStrip, path: String(id) }))}>
                    {paths.map((t) => (
                      <MenuItem key={t.id} id={t.id} className={cx(text.m, styles.pathItem)} textValue={t.name}>
                        <Icon name={PATH_ICON[t.kind] ?? 'travel-route'} size={18} />
                        <span>{t.name}</span>
                        {t.id === path?.id && <Icon name="check" size={14} />}
                      </MenuItem>
                    ))}
                  </AriaMenu>
                </GateRegion>
              </Popover>
            </MenuTrigger>
          )}
          <p className={cx(text.m, read.read, styles.question)}>{VIEW_QUESTIONS[view]}</p>
        </header>
        {hasPath && paths.length === 0 && <p className={cx(text.m, styles.question)}>No paths yet: draw travel on the house in the studio, and save it.</p>}
        <div className={styles.houses}>
          {house('front')}
          {house('back')}
        </div>
        <div className={styles.legend}>
          {wiring ? <WiringLegend unassigned={unassigned.length > 0} controllers={controllers} notLately={!!health?.controllers.some(notLately)} /> : parts?.key}
        </div>
        {/* The phone's field, at a desk too, over the lists (FX6a, WT10): a strip found by its name is chosen as a click
            on it chooses it, the card filled. */}
        <FindStrip site={site} onChoose={find} lift={false} className={styles.findAtDesk} />
        {wiring ? (
          <StripPointing.Provider value={{ point, pick, shown }}>
            <h2 className={cx(text.cap, styles.label)}>
              {controllers.length === 1 ? 'The one controller' : `The ${count(controllers.length)} controllers`}
              {controllers.every((c) => !c.at) ? ' · where they are is not recorded' : ''}
            </h2>
            {controllers.length === 0 && <p className={cx(text.b)}>No controllers yet. They are set in the config files.</p>}
            {(controllers.length > 0 || unassigned.length > 0) && (
              <ul className={styles.cards}>
                {controllers.map((c) => {
                  const names = nameList(c.strips.map((k) => stripName(site, k)));
                  const meta = site.controllers?.find((x) => x.id === c.id);
                  const ch = health?.controllers.find((x) => x.id === c.id);
                  return (
                    <li key={c.id} className={styles.cardItem}>
                      <Button className={cx(styles.controller)} aria-pressed={focus === c.id} data-controller={c.id} onPress={() => setOwn({ ...mine, controller: focus === c.id ? null : c.id })}>
                        <span className={styles.cTitle}>
                          <Badge number={c.number} color={c.color} state={c.state} />
                          <span className={cx(text.h)}>{c.name}</span>
                        </span>
                        <span className={cx(text.m, read.read)}>Controller {c.number}{ch?.board ? ` · ${ch.board}` : ''} · {meta?.outputs?.length ?? 0} outputs</span>
                        <span className={cx(text.m, read.read, styles.state)}>{stateLineFor(health, c.id, now)}</span>
                        <span className={cx(text.m)}>{(meta?.lights ?? 0).toLocaleString('en-US')} lights</span>
                        {c.strips.length === 0 && <span className={cx(text.m, styles.feeds)}>No strips assigned yet</span>}
                      </Button>
                      {/* Its strips as rows, each with its output, pointed at and kept as a strip on the house is (FX3a, WS17):
                          the same source as the phone's rows (fedBy). */}
                      {c.strips.length > 0 && (
                        <ul className={styles.feedRows} aria-label={`${c.name}: the strips it feeds`}>
                          {c.strips.map((k) => (
                            <li key={k} className={cx(text.m, styles.feedRow)} data-feed-strip={site.strips?.[k]?.id}>
                              <StripName site={site} strip={k} className={undefined} />
                              <span className={styles.feedOut}>{outputWords(site, k)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
                {/* The strips no controller feeds, under the key's words for them, each a row that chooses its strip, with
                    its place, in the house's order (FX6a, WT10): at a desk they were only on the house. */}
                {unassigned.length > 0 && (
                  <li className={styles.cardItem} data-unassigned>
                    <div className={styles.controller}>
                      <span className={styles.cTitle}>
                        <NoControllerMark />
                        <span className={cx(text.h)}>{WIRING.unassigned}</span>
                      </span>
                      <span className={cx(text.m, read.read)}>{count(unassigned.length)} {unassigned.length === 1 ? 'strip' : 'strips'}</span>
                    </div>
                    <ul className={styles.feedRows} aria-label={`${WIRING.unassigned}: the strips`}>
                      {unassigned.map((k) => (
                        <li key={k} className={cx(text.m, styles.unRow)} data-feed-strip={site.strips?.[k]?.id}>
                          <StripName site={site} strip={k} className={undefined} />
                          <span className={styles.unPlace}>{placeOf(site, k)}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                )}
              </ul>
            )}
          </StripPointing.Provider>
        ) : (
          <StripPointing.Provider value={{ point, pick, shown }}>{parts?.panel}</StripPointing.Provider>
        )}
      </div>
    </div>
  );
}
