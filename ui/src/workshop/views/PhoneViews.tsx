// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Workshop's views on the phone (slices W2a, W5b; p-view-wiring,
// p-view-list): every view is the screen of the picture. The six views as
// a row of chips that scrolls sideways with the chosen one in view, one
// house with the switch between the front and the back, the key, one line
// of total, and a list. Tapping a chip changes the view; the side, the
// open rows and the path stay (one screen for all six: the house and its
// camera are kept). Views opens on the view last used on this device.
//
// The list (list.ts): rows inside rows, one open at each level; the halo
// on the house is around the strips of the innermost open row, a strip's
// own row putting it on that strip alone (W5b, S9). A strip's row opens
// to its card's lines. A tap on a strip on the house opens every row above
// its own and its row, and scrolls the list to it. Nothing here sends
// anything: a pick in a view chooses what to show.
//
// The phone leaves out three things and no others: the second house, the
// words written on the house (they are in the list), and pointing.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'react-aria-components';
import { HouseStage, type StageAPI } from '../../app/HouseStage.tsx';
import { Link } from '../../app/Link.tsx';
import { VIEWS, viewName } from '../../app/routes.ts';
import { Heading } from '../../app/Screens.tsx';
import { Shape } from '../../app/Shape.tsx';
import type { Site } from '../../api/types.gen.ts';
import { Icon } from '../../kit/Icon.tsx';
import { moreOf, startFor } from '../../kit/chipRow.ts';
import { vars } from '../../styles/vars.ts';
import { FindStrip } from './FindStrip.tsx';
import { WhereSet } from '../WhereSet.tsx';
import { Phrases } from '../Phrases.tsx';
import { notLately, stateLineFor } from '../health.ts';
import { Badge } from './Badge.tsx';
import { halo, pathTo, startOpen, toggle, type Open } from './list.ts';
import { WiringOverlay } from './Overlay.tsx';
import { openFor, StripCard, WiringLegend, WIRING } from './PhoneWiring.tsx';
import { KeyAbsent, PATH_ICON, partsFor, queryFor, ReadFailed, VIEW_QUESTIONS, viewColors, type PhoneRow, type ViewInput, type ViewQuery } from './parts.tsx';
import { absentFrom } from './keyShown.ts';
import { cardFirst, pathOf } from './path.ts';
import { lastPath, remember } from './remember.ts';
import { usePathView } from './usePathView.ts';
import { useWiring } from './useWiring.ts';
import { inks, outputWords, placeOf, stripName, unassignedOf, type CardLead, type WireController } from './wiring.ts';
import styles from './Views.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { count } from '../../words.ts';

/** CHIP_FADE is the chips' row's fade at an edge with more past it, in px (WR33), as the kit's chip row has it. */
const CHIP_FADE = 44;

/** wiringRows are Wiring's list: the controllers, lighting first, each opening to its strips, then the strips no controller feeds. */
export function wiringRows(site: Site, controllers: readonly WireController[], health: Parameters<typeof stateLineFor>[0], now: number): PhoneRow[] {
  const strip = (k: number): PhoneRow => {
    return { id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), sub: `${placeOf(site, k)} · ${(site.strips?.[k]?.lights ?? 0).toLocaleString('en-US')} lights`, value: outputWords(site, k) };
  };
  const rows: PhoneRow[] = controllers.map((c) => {
    const meta = site.controllers?.find((x) => x.id === c.id);
    return {
      // Its state, one phrase, under its name; then what it is, each part whole (FX5a, WR15): no value on the right.
      id: `c:${c.id}`, strips: c.strips, name: c.name, sub: stateLineFor(health, c.id, now),
      more: `Controller ${c.number} · ${count(meta?.outputs?.length ?? 0)} outputs · ${count(c.strips.length)} strips`,
      mark: <Badge number={c.number} color={c.color} state={c.state} />, rows: c.strips.map(strip),
    };
  });
  const un = unassignedOf(site);
  if (un.length) rows.push({ id: 'c:', strips: un, name: WIRING.unassigned, sub: `${count(un.length)} strips`, mark: <span className={styles.hair} aria-hidden="true" />, rows: un.map(strip) });
  return rows;
}

/** innermostStrip is the strip whose own row is open, or null. */
function innermostStrip(rows: readonly PhoneRow[], open: Open): number | null {
  let level: readonly PhoneRow[] = rows;
  let s: number | null = null;
  for (const id of open) {
    const r = level.find((x) => x.id === id);
    if (!r) break;
    if (r.strip !== undefined && !r.rows) s = r.strip;
    level = r.rows ?? [];
  }
  return s;
}

/** spansOf are the inclusive light ranges of strips, for the house's halo. */
function spansOf(site: Site, strips: readonly number[]): [number, number][] | null {
  const out: [number, number][] = [];
  for (const k of strips) {
    const s = site.strips?.[k];
    if (s) out.push([s.first, s.last]);
  }
  return out.length ? out : null;
}

export function PhoneViews({ view, query }: { view: string; query: ViewQuery }) {
  const { site, health, now: clock, controllers, colors: wireColors, progress } = useWiring();
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [stage, setStage] = useState<StageAPI | null>(null);
  const colors = useMemo(() => viewColors(), []);
  const path = site ? pathOf(site, query.path, lastPath()) : null;
  const pathAsk = path && (view === 'travel' || view === 'stretch') ? { path: path.id } : null;
  const { pv, error: pathError, retry: pathRetry } = usePathView(pathAsk, site?.gen ?? 0);
  const [paths, setPaths] = useState(false);
  useEffect(() => remember({ view }), [view]);
  // The chosen chip in view in its row (the row scrolls sideways), whenever the screen opens or the view changes: once the
  // chips are drawn, which is after the site arrives (FX3a, WS31: it ran before, on a screen still loading).
  const drawn = site !== null && site !== undefined;
  // The row lands where the chosen chip is whole and clear of both fades (FX5a: a chosen chip under the fade read at
  // 1 to 1 in the sweep), as the kit's ladder does (startFor), and again when the chips' size changes (the text size).
  useEffect(() => {
    const row = chipRow.current;
    if (!drawn || !row) return;
    const show = () => {
      const all = [...row.querySelectorAll<HTMLElement>('[data-view-chip]')];
      const chosen = all.findIndex((x) => x.dataset.viewChip === view);
      if (chosen < 0) return;
      const v = row.getBoundingClientRect();
      const chips = all.map((x) => {
        const r = x.getBoundingClientRect();
        return { start: r.left - v.left + row.scrollLeft, end: r.right - v.left + row.scrollLeft };
      });
      row.scrollLeft = startFor(chips, chosen, row.clientWidth, CHIP_FADE, CHIP_FADE);
    };
    show();
    const sizes = new ResizeObserver(show);
    for (const c of row.children) sizes.observe(c);
    return () => sizes.disconnect();
  }, [view, drawn]);
  useEffect(() => {
    if (pathAsk) remember({ path: pathAsk.path });
  }, [pathAsk?.path]);

  const geometry = stage?.geometry() ?? null;
  // The chips' row fades at an edge that has more chips past it (FX5a, WR33), as the kit's chip row does.
  const chipRow = useRef<HTMLElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  // The key names the marks over the picture that the side shown draws whole (FX6a, WT5): read from the picture after
  // each render and each move of it, and kept only when it changes.
  const [absent, setAbsent] = useState<ReadonlySet<string>>(() => new Set());
  const readAbsent = useCallback(() => {
    const root = screen.current;
    const canvas = root?.querySelector('canvas');
    if (!root || !canvas) return;
    const next = absentFrom(root, canvas);
    setAbsent((was) => (was.size === next.size && [...next].every((x) => was.has(x)) ? was : next));
  }, []);
  useEffect(() => {
    const id = requestAnimationFrame(readAbsent);
    return () => cancelAnimationFrame(id);
  });
  useEffect(() => stage?.onMove(() => requestAnimationFrame(readAbsent)), [stage, readAbsent]);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = chipRow.current;
    if (!el) return;
    const m = moreOf({ at: el.scrollLeft, shown: el.clientWidth, whole: el.scrollWidth });
    setMore((x) => (x.left === m.left && x.right === m.right ? x : m));
  }, []);
  useEffect(() => {
    const el = chipRow.current;
    if (!el) return;
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [measure, drawn]);
  const input: ViewInput | null = site ? { site, health, progress: (progress as ViewInput['progress']) ?? null, colors, geometry, path, pv, pathError, pathRetry } : null;
  const parts = input && view !== 'wiring' ? partsFor(view, input) : null;
  const rows: PhoneRow[] = site ? (view === 'wiring' ? wiringRows(site, controllers, health, clock) : parts?.rows ?? []) : [];

  // What is open: what the address asks (a chip's link carries the open strip, so it stays open in the next view), until a tap here.
  const addr = `${view}|${query.strip ?? ''}|${query.controller ?? ''}`;
  const asked = (): Open => {
    if (!site) return [];
    if (view === 'wiring') {
      const w = openFor(site, controllers, query);
      if (w.strip !== null) return [`c:${w.controller ?? ''}`, `s${w.strip}`];
      if (w.controller !== null) return [`c:${w.controller}`];
      return [];
    }
    const k = query.strip ? site.strips?.findIndex((s) => s.id === query.strip) ?? -1 : -1;
    return k >= 0 ? pathTo(rows, k) ?? [] : startOpen(rows);
  };
  const [own, setOwn] = useState<{ addr: string; open: Open } | null>(null);
  const open: Open = own && own.addr === addr ? own.open : asked();
  const setOpen = (next: Open) => setOwn({ addr, open: next });
  const openStrip = innermostStrip(rows, open);

  if (!site || !input) return <Shape kind="picture" site={!site} />;
  const wiring = view === 'wiring';
  const openController = wiring && open[0]?.startsWith('c:') ? open[0].slice(2) || null : null;
  const ink = wiring ? inks(site, controllers, wireColors, openController) : parts?.ink ?? null;
  const chosenSpans = wiring ? (openStrip !== null ? spansOf(site, [openStrip]) : null) : spansOf(site, halo(rows, open));
  const lead = (k: number): CardLead => {
    if (view === 'travel' || view === 'stretch') return { add: cardFirst(view, pv, k, path) };
    return parts?.lead(k) ?? { move: 'Fed by' };
  };
  const placed = controllers.some((c) => c.at);
  // A strip tapped on the house, or found by its name (WR12): every row above its own opens, its row opens, and the list
  // scrolls to it.
  const openStripRow = (k: number) => {
    const to = pathTo(rows, k);
    if (!to) return;
    setOpen(to);
    const id = site.strips?.[k]?.id ?? '';
    requestAnimationFrame(() => document.querySelector(`[data-strip="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }));
  };
  const hasPath = view === 'travel' || view === 'stretch';
  const saved = (site.travels ?? []).filter((t) => t.path && !t.fallback);
  const total = wiring ? WIRING.list : parts?.total ?? '';

  const renderRows = (list: readonly PhoneRow[], level: number): ReactNode =>
    list.map((r) => {
      const isOpen = open[level] === r.id;
      const isStrip = r.strip !== undefined && !r.rows;
      const s = isStrip ? site.strips?.[r.strip!] : undefined;
      const ctl = r.id.startsWith('c:') ? r.id.slice(2) : undefined;
      return (
        <li key={r.id} className={cx(styles.row, level > 0 && styles.inner, isOpen && styles.open)} data-strip={s?.id} data-controller={ctl} data-state={ctl ? controllers.find((c) => c.id === ctl)?.state ?? undefined : undefined} data-row={r.id}>
          <Button className={cx(styles.rowHead)} aria-expanded={isOpen} onPress={() => setOpen(toggle(open, level, r.id))}>
            {r.mark}
            <span className={styles.words}>
              <span className={cx(text.h)}>{r.name}</span>
              {r.sub && <span className={cx(text.m, styles.sub)}><Phrases parts={r.sub} /></span>}
              {r.more && <span className={cx(text.m, styles.sub)}><Phrases parts={r.more} /></span>}
            </span>
            {r.value !== undefined && <span className={cx(text.b, styles.value)}>{r.value}</span>}
            <Icon name={isOpen ? 'up' : 'down'} size={18} className={styles.chevron} />
          </Button>
          {isOpen && isStrip && (
            <div className={styles.card}>
              <StripCard key={`${view}|${r.strip}`} site={site} strip={r.strip!} health={health} progress={progress} lead={lead(r.strip!)} />
            </div>
          )}
          {isOpen && r.rows && (
            <ul className={styles.rows}>
              {r.rows.length === 0 && <li className={cx(text.b, styles.none)}>It feeds no strip yet.</li>}
              {renderRows(r.rows, level + 1)}
            </ul>
          )}
        </li>
      );
    });

  return (
    <div className={styles.screen} ref={screen}>
      <header className={styles.head}>
        <Link to="workshop" className={cx(styles.back)} aria-label="Back to the Workshop">
          <Icon name="left" />
        </Link>
        <div className={styles.titles}>
          {/* The view's name, with no eyebrow (as at a desk since WS52): its row is what the list needs (FX5a, WR13). */}
          <Heading className={cx(text.d2, styles.title)}>{viewName(view)}</Heading>
        </div>
        {/* The switch of sides at the end of the title's row: never over the picture, which is the lights' to the card's
            edge (FX5a2 review 1, M1), and no row of its own while the row has room for it (WR13). */}
        <div className={styles.sides} role="group" aria-label="Which side of the house">
          {(['front', 'back'] as const).map((s, i) => (
            <Button key={s} className={cx(text.m, styles.side)} aria-pressed={side === s} aria-label={WIRING.sides[i]!} onPress={() => setSide(s)}>
              {WIRING.sideShort[i]}
            </Button>
          ))}
        </div>
      </header>
      <nav ref={chipRow} className={styles.chipRow} aria-label="Views" onScroll={measure}
        style={vars({ '--fade-l': more.left ? `${CHIP_FADE}px` : '0px', '--fade-r': more.right ? `${CHIP_FADE}px` : '0px' })}>
        {VIEWS.map((v) => (
          <Link
            key={v}
            to={queryFor(v, { strip: openStrip !== null ? site.strips?.[openStrip]?.id : undefined, path: path?.id, controller: openController ?? undefined })}
            className={cx(text.b, styles.chip)}
            current={v === view}
            data-view-chip={v}
          >
            {v === view && <Icon name="check" size={14} />}
            {viewName(v)}
          </Link>
        ))}
      </nav>
      <p className={cx(text.m, styles.question)}>{VIEW_QUESTIONS[view]}</p>
      <KeyAbsent.Provider value={absent}>
        <HouseStage
          shell="phone"
          show="view"
          ink={ink}
          lightInk={wiring ? null : parts?.lightInk ?? null}
          side={side}
          // Every view frames the whole installation's lights (FX5a2, WR14; review 1, S2): the site camera from the side
          // shown, closer, every placed light in the card. Not each view's own subject: the camera stays put when a view
          // or a path is chosen, so the views read against each other.
          home="lights"
          chosen={chosenSpans}
          keysLabel="Arrows turn the picture. A tap on a strip opens its row in the list."
          legend={wiring ? <WiringLegend unassigned={unassignedOf(site).length > 0} states={controllers.map((c) => c.state)} notLately={!!health?.controllers.some(notLately)} /> : parts?.key}
          onReady={setStage}
          onPick={(e) => {
            if (e.strip !== null) openStripRow(e.strip);
          }}
          // HouseStage keeps one stage whether a view gives an overlay or not (HS; FX3a's WS32), so Stretch with no middle
          // to mark, which gives none, leaves the house drawn.
          // Every view's own marks over the picture, as at a desk (FX6a, WT5: the key names them): Wiring's badges, or the
          // view's overlay (Measured's corners, Travel's arrows and start, Places' names, Power's figures), with the strip
          // open in the list as the one pointed at. One side is shown at a time, so a place is named on it.
          overlay={wiring
            ? (project) => <WiringOverlay site={site} controllers={controllers} chosen={openController} project={project} position={stage?.position ?? null} />
            : parts?.overlay
              ? (project) => {
                  const el = screen.current?.querySelector('canvas');
                  return parts.overlay!({ project, position: stage?.position ?? null, box: { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }, pointed: openStrip, side });
                }
              : undefined}
        />
      </KeyAbsent.Provider>
      {wiring && !placed && <p className={cx(text.m, styles.none)}>{WIRING.noPositions}</p>}
      {hasPath && (
        <div className={cx(styles.row, paths && styles.open, styles.pathRow)}>
          <Button className={cx(styles.rowHead)} aria-expanded={paths} isDisabled={saved.length === 0} onPress={() => setPaths((p) => !p)}>
            <Icon name={path ? PATH_ICON[path.kind] ?? 'travel-route' : 'travel-route'} />
            <span className={styles.words}>
              <span className={cx(text.m, styles.sub)}>Path</span>
              <span className={cx(text.h)}>{path ? path.name : 'No paths yet'}</span>
            </span>
            <Icon name={paths ? 'up' : 'down'} size={18} className={styles.chevron} />
          </Button>
          {saved.length === 0 && <p className={cx(text.m, styles.none)}>No paths yet. Draw travel on the house in the studio, and save it.</p>}
          {paths && (
            <ul className={styles.rows} aria-label="Saved paths">
              {saved.map((t) => (
                <li key={t.id} className={cx(styles.row, styles.inner)}>
                  <Link to={queryFor(view, { path: t.id })} className={cx(styles.rowHead)} current={t.id === path?.id} onPress={() => setPaths(false)}>
                    <Icon name={PATH_ICON[t.kind] ?? 'travel-route'} size={18} />
                    <span className={styles.words}><span className={cx(text.b)}>{t.name}</span></span>
                    {t.id === path?.id && <Icon name="check" size={14} />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <FindStrip site={site} onChoose={openStripRow} />
      <h2 className={cx(text.cap, styles.label)}>{total}</h2>
      {!wiring && parts?.notes?.map((n) => <p key={n} className={cx(text.m, styles.note)} data-view-note>{n}</p>)}
      {!wiring && parts?.where && <WhereSet className={styles.note}>{parts.where}</WhereSet>}
      {wiring && controllers.length === 0 && <p className={cx(text.b, styles.none)}>No controllers yet. They are set in the config files.</p>}
      {pathError && <div className={styles.none}><ReadFailed text={pathError} retry={pathRetry} /></div>}
      <ul className={styles.rows} aria-label={`${viewName(view)}: the list`}>{renderRows(rows, 0)}</ul>
    </div>
  );
}
