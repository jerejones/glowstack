// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The five views beside Wiring (slices W5a, W5b), as parts the two pages
// draw: the house's inks (by strip, and light by light), the key, what is
// written over the house, the desk's panel and the phone's list. Each
// answers its one question. Nothing here sends anything: a pick in a view
// chooses what to show. Every figure is the server's (the path's figures,
// the health topic, the calibration topic, the site document); the rules
// that say and paint them are pure (path.ts, measured.ts, places.ts,
// power.ts, list.ts), tested as tables.

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import type { PathView, Site, StripProgress, Travel } from '../../api/types.gen.ts';
import type { Ink } from '../../house/frame.ts';
import type { ScreenPoint } from '../../house/house.ts';
import type { Vec } from '../../house/camera.ts';
import { cssColor, parseColor } from '../../styles/color.ts';
import { Button } from '../../kit/Button.tsx';
import { Icon, type IconName } from '../../kit/Icon.tsx';
import { HOME_UNIT, homeWhole } from '../../kit/units.ts';
import { count } from '../../words.ts';
import { POWER_SETTING, POWER_WHERE, type Health } from '../health.ts';
import { WhereSet } from '../WhereSet.tsx';
import type { CardLead } from './wiring.ts';
import { stripName } from './wiring.ts';
import {
  decode, HOW, keepApart, ramp, TOP, marks, mostSqueezed, mostStretched, oneIs, paintLevels, paintSteps, pathMeters, rangeWords, runsWords, scaleShort, scaleWords, STEP_WORDS, stepMeters,
  stretchRows, travelRows, twoLengths, noneShowsFrom, type RGB,
} from './path.ts';
import { cornerCount, cornerPips, cornersOf, measuredCounts, measuredInk, measuredTitle, straightLine } from './measured.ts';
import { inNoPlace, placeLabels, zoneColors, zonesOf, type Shape } from './places.ts';
import { amps, axisMarks, clockWords, controllerFigure, drawOf, outputRows, powerInk, powerTop, powerTotal, share, thenWords } from './power.ts';
import styles from './Parts.module.css';
import text from '../../styles/type.module.css';
import { cx } from '../../styles/cx.ts';
import { vars } from '../../styles/vars.ts';

/** The views, by the name in their path, with their questions (the design's table). */
export const VIEW_QUESTIONS: Readonly<Record<string, string>> = {
  wiring: 'Which controller and output feed each strip, and where the controllers are.',
  travel: 'How a path flows, and which way.',
  stretch: 'Where a pattern is stretched or squeezed.',
  measured: 'Which positions are measured, and which are estimated.',
  places: 'Which place and zone each strip is in.',
  power: 'How much current each output is drawing.',
};

/** Each kind of path's pictogram (the studio's travel tiles). */
export const PATH_ICON: Readonly<Record<string, IconName>> = {
  flow: 'travel-roofline', axis: 'travel-sweep', radial: 'travel-ripple', angular: 'travel-around', route: 'travel-route',
};

/** The views' colors as the renderer takes them, read from the tokens (decision F1b.2). */
export interface ViewColors {
  seq: readonly [RGB, RGB, RGB];
  stretch: readonly [RGB, RGB, RGB];
  zones: readonly RGB[];
}

export function viewColors(el: Element = document.documentElement): ViewColors {
  const style = getComputedStyle(el);
  const rgb = (name: string): RGB => {
    const c = parseColor(style.getPropertyValue(name));
    return c ? [c.r, c.g, c.b] : [200, 200, 200];
  };
  return {
    seq: [rgb('--v-seq-1'), rgb('--v-seq-2'), rgb('--v-seq-3')],
    stretch: [rgb('--v-sq'), rgb('--v-ev'), rgb('--v-st')],
    zones: Array.from({ length: 8 }, (_, i) => rgb(`--v-z${i + 1}`)),
  };
}

/** A row of a view's list on the phone: rows inside rows (list.ts). */
export interface PhoneRow {
  id: string;
  strips: number[];
  /** A strip's own row: its card opens under it. */
  strip?: number;
  name: string;
  sub?: string;
  /** A second line under sub (a controller's own facts under its state, FX5a WR15). */
  more?: string;
  value?: ReactNode;
  mark?: ReactNode;
  rows?: PhoneRow[];
}

/** What the over-the-house layer is given. */
export interface OverlayArgs {
  project: (points: readonly Vec[]) => ScreenPoint[];
  position: ((pixel: number) => Vec | null) | null;
  box: { w: number; h: number };
  /** The strip pointed at, whose figures are written beside it where the house does not carry them. */
  pointed: number | null;
  /** Whether this house's camera is the nearer of the two to a point: a place is named once, on that house. */
  nearer?: ((p: Vec) => boolean) | undefined;
  /** Leave out the start's pin and the words: the page draws the path's own handle and its label (Travel paths). */
  noWords?: boolean | undefined;
  /** Only the words that say which end is which (the start, the end, a lap): Travel paths, where the handle is moved (review 1, S8). */
  fewWords?: boolean | undefined;
  /** Which picture this is, for "None of this path shows from the front" (review 1, S8). */
  side?: 'front' | 'back' | undefined;
  /** The band in px at the picture's edges where the page keeps controls of its own (Travel paths: an off-picture handle's marker, OFF_BAND): pills keep out of it. */
  edge?: number | undefined;
}

/** A view as the pages draw it. */
export interface ViewParts {
  ink: readonly (Ink | null)[] | null;
  lightInk: Uint8Array | null;
  key: ReactNode;
  overlay: ((a: OverlayArgs) => ReactNode) | null;
  panel: ReactNode;
  /** The phone's line of total, above the list. */
  total: string;
  /** Words under it on the phone: what the figures are, and what is left out of the total (Power; review 1, M5). */
  notes?: readonly string[];
  /** Where the setting the notes name is made, said under them (FX6a, WT7). */
  where?: string;
  rows: PhoneRow[];
  lead: (strip: number) => CardLead;
  /** Whether a side shows nothing the view is about (said at its foot), from the strips it answers for. */
  answered: readonly number[];
}

/** What every view reads. */
export interface ViewInput {
  site: Site;
  health: Health | null;
  progress: readonly StripProgress[] | null;
  colors: ViewColors;
  /** The site's geometry, for painting light by light and for where marks go. */
  geometry: { count: number; strip: Uint16Array; positions: Float32Array } | null;
  /** Travel and Stretch: the path shown and its figures. */
  path: Travel | null;
  pv: PathView | null;
  pathError: string | null;
  /** Reads the path's figures again after pathError (review 1, S7). */
  pathRetry?: () => void;
}

const n = count;
const css = (c: RGB) => cssColor(c[0], c[1], c[2]);

/** stripInks gives each strip one ink (a not-wired strip's dashed line takes it), or null for none. */
function stripInks(site: Site, of: (k: number) => RGB | null): (Ink | null)[] {
  return (site.strips ?? []).map((_, k) => {
    const c = of(k);
    return c ? { rgb: c, dim: false } : null;
  });
}

// ---- marks the key and the house share ----

/** A sample of a mark in the key. */
export function KeyMark({ kind, color, shape }: { kind: 'ramp' | 'line' | 'hair' | 'dash' | 'arrow' | 'pin' | 'gap' | 'join' | 'dot' | 'ring' | 'bolt' | 'pill' | 'zone'; color?: string; shape?: Shape }) {
  if (kind === 'zone') return <span className={styles.zoneKey} aria-hidden="true"><ZoneMark color={color ?? ''} shape={shape ?? 'circle'} /><span className={styles.line} style={vars({ '--ink': color ?? '' })} /></span>;
  if (kind === 'bolt') return <Icon name="bolt" size={14} className={styles.boltKey} />;
  return <span className={cx(styles.mark, styles[kind === 'pill' ? 'pillKey' : kind])} style={vars({ ...(color ? { '--ink': color } : {}) })} aria-hidden="true" />;
}

/** The bolt: held back by a power limit, with its spoken name (it is never a figure's only sign: the key names it). */
export function Bolt({ size }: { size: 14 | 18 }) {
  return (
    <span role="img" aria-label="Held back by its power limit" className={styles.bolt}>
      <Icon name="bolt" size={size} />
    </span>
  );
}

/** A zone's mark: its color in its shape. */
export function ZoneMark({ color, shape }: { color: string; shape: Shape }) {
  return <span className={styles.zoneMark} data-shape={shape} style={vars({ '--ink': color })} aria-hidden="true" />;
}

/** The key: what the view's marks mean, in words, naming only what is on the picture. */
/**
 * The key's marks drawn over the picture (not a strip's own ink), by the key's ids, and how each is found there: the
 * phone keys only those its one picture draws whole (FX6a, WT5: "the key names the marks that are on the screen").
 */
export const OVER_PICTURE: Readonly<Record<string, string>> = {
  measured: '[data-corner="measured"]',
  estimated: '[data-corner="estimated"]',
  arrow: '[data-path-arrow]',
  pin: '[data-pin]',
  gap: '[data-gap]',
  join: '[data-join]',
  pill: '[data-place-name]',
  figure: '[data-mark="output"]',
  then: '[data-mark="output"]',
};

/** The key's entries for marks over the picture that the picture shown does not draw: left out of the key. */
export const KeyAbsent = createContext<ReadonlySet<string>>(new Set());

export function KeyList({ items: all }: { items: readonly { mark: ReactNode; text: string; id: string; short?: string }[] }) {
  const absent = useContext(KeyAbsent);
  const items = absent.size ? all.filter((i) => !absent.has(i.id)) : all;
  return (
    <ul className={cx(text.m, styles.key)} aria-label="Key">
      {items.map((i) => (
        <li key={i.id} data-key={i.id}>
          {i.mark}
          {/* On the phone, the desktop's marks in fewer words (FX5a, WR13); the shell shows one of the two. */}
          {i.short ? (
            <>
              <span className={styles.keyLong}>{i.text}</span>
              <span className={styles.keyShort}>{i.short}</span>
            </>
          ) : (
            i.text
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A word written on the house, with its line, in a pill. Given the picture's box and its words' width, it is kept
 * whole inside the picture, moved along its line as little as it must (FX6a, WT5: on the phone a distance or a figure
 * at the house's end ran off the screen).
 */
function Pill({ x, y, children, kind, behind = false, box, w, edge }: { x: number; y: number; children: ReactNode; kind?: string; behind?: boolean; box?: { w: number; h: number }; w?: number; edge?: number | undefined }) {
  const { x: at, y: atY } = pillAt(x, y, w, box, edge);
  return (
    <span className={cx(text.m, styles.pill)} data-mark={kind} data-behind={behind || undefined} style={vars({ '--x': `${at}px`, '--y': `${atY}px` })}>
      {children}
    </span>
  );
}

const PILL_H = 26;
/** The page's text size against 16 px (1 where there is no page): a pill's words grow with it. */
const textScale = () => (typeof document === 'undefined' ? 1 : (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16);
/** About how wide a pill's words are: their characters at the m style's average width at the page's text size, and the pill's padding. */
export const pillWidth = (s: string) => Math.round(s.length * 7.4 * textScale() + 20);
/** About how tall a pill is at the page's text size. */
const pillHeight = () => Math.round(PILL_H * textScale());

/**
 * pillAt is where a pill of width w whose middle is asked at (x, y) is drawn: inside the picture, 4 px from its sides,
 * or out of the band a page keeps at its edges for its own controls, which are drawn above the overlay (Travel paths'
 * off-picture marker sat on "Start · 0 ft" at 900 px: FX6a). What is kept apart is decided where the pills are drawn.
 */
function pillAt(x: number, y: number, w: number | undefined, box: { w: number; h: number } | undefined, edge: number | undefined): { x: number; y: number } {
  const m = edge ?? 4;
  const h = pillHeight();
  const px = box && w && box.w > w + 2 * m ? Math.min(Math.max(x, w / 2 + m), box.w - w / 2 - m) : x;
  const py = box && edge !== undefined && box.h > h + 2 * m ? Math.min(Math.max(y, h / 2 + m), box.h - h / 2 - m) : y;
  return { x: px, y: py };
}

let measurer: CanvasRenderingContext2D | null = null;
/** The px a name's pill adds to its words: 10 px of padding each side, the 10 px mark and its 6 px gap, 1 px of edge each side, 2 px of slack. */
const NAME_EXTRA = 40;

/**
 * nameWords measures a place name's words in the page's own font (the m style, semibold): their width in
 * em of that style, which the pill is drawn at (so the drawn width follows the text size), and the pill's
 * width and height in px now, which the names are placed by (W5b: 8 px apart as drawn).
 */
export function nameWords(words: string): { em: number; w: number; h: number } {
  if (!measurer) measurer = document.createElement('canvas').getContext('2d');
  const root = getComputedStyle(document.documentElement);
  const rem = parseFloat(root.fontSize) || 16;
  const px = rem * (parseFloat(root.getPropertyValue('--type-m-size')) || 0.8125);
  const line = rem * (parseFloat(root.getPropertyValue('--type-m-line')) || 1.125);
  if (measurer) measurer.font = `${root.getPropertyValue('--weight-semibold').trim()} ${px}px ${root.getPropertyValue('--text')}`;
  const w = measurer ? measurer.measureText(words).width : words.length * 0.55 * px;
  return { em: w / px, w: Math.ceil(w + NAME_EXTRA), h: Math.ceil(line + 6) };
}

/**
 * The desk's pointing, for a strip's name in a view's list (review 1, S4):
 * pointing at one shows its card as pointing at it on the house does, and a
 * press keeps it. DeskViews gives it; on the phone there is none. The pointer
 * over a name and the keyboard on it are each a pointer of their own, which
 * lets go only of its own pointing (pointing.ts).
 */
export const StripPointing = createContext<{ point: (by: string, k: number | null) => void; pick: (k: number) => void; shown: number | null } | null>(null);

/** A strip's name in a list: a button that points at it and keeps it, where the page points (StripPointing); else its name. */
export function StripName({ site, strip, className, label }: { site: Site; strip: number; className: string | undefined; label?: string }) {
  const p = useContext(StripPointing);
  const words = label ?? stripName(site, strip);
  // Gone (another view, another list), it points no more: neither its pointer nor its keyboard is kept (pointing.ts).
  const point = p?.point;
  useEffect(() => () => {
    point?.(`hover:${strip}`, null);
    point?.(`focus:${strip}`, null);
  }, [point, strip]);
  if (!p) return <span className={className}>{words}</span>;
  return (
    <AriaButton
      className={cx(className, styles.pointName)}
      aria-pressed={p.shown === strip}
      data-point-strip={site.strips?.[strip]?.id}
      onHoverChange={(on) => p.point(`hover:${strip}`, on ? strip : null)}
      onFocusChange={(on) => p.point(`focus:${strip}`, on ? strip : null)}
      onPress={() => p.pick(strip)}
    >
      {words}
    </AriaButton>
  );
}

// ---- Travel ----

export function travelParts(input: ViewInput): ViewParts {
  const { site, pv, path, colors, pathError } = input;
  const levels = pv ? decode(pv.levels) : null;
  const strips = site.strips ?? [];
  const reached = new Set((pv?.strips ?? []).map((s) => s.strip));
  // A not-wired strip on the path is its dashed line in the color of its middle light.
  const ink = pv && levels
    ? stripInks(site, (k) => {
        if (!reached.has(k)) return null;
        const s = strips[k]!;
        const mid = levels[Math.floor((s.first + s.last) / 2)];
        return mid === undefined || mid === 255 ? colors.seq[1] : ramp(mid / TOP, colors.seq);
      })
    : stripInks(site, () => null);
  const lightInk = levels ? paintLevels(levels, colors.seq) : new Uint8Array(0);
  const rows = pv ? travelRows(pv) : [];
  const unreached = pv?.unreached ?? [];
  const together = (pv?.pieces ?? []).some((p) => !p.arrow);
  const wiredOff = unreached.some((k) => strips[k]?.condition !== 'not_wired');
  const dashedOff = unreached.some((k) => strips[k]?.condition === 'not_wired');
  const key = pv ? (
    <KeyList items={[
      { id: 'scale', mark: <KeyMark kind="ramp" />, text: scaleWords(pv), short: scaleShort(pv) },
      { id: 'arrow', mark: <KeyMark kind="arrow" />, text: 'The way a pattern travels', short: 'Its way' },
      ...(together ? [{ id: 'together', mark: <KeyMark kind="line" color={css(colors.seq[1])} />, text: 'No arrow: lit together' }] : []),
      ...(pv.start ? [{ id: 'pin', mark: <KeyMark kind="pin" />, text: pv.kind === 'angular' ? 'The middle the path goes around, and where a lap starts' : 'Where the path starts', short: pv.kind === 'angular' ? 'The middle, and a lap’s start' : 'Its start' }] : []),
      ...((pv.gaps ?? []).length ? [{ id: 'gap', mark: <KeyMark kind="gap" />, text: `A gap the pattern crosses in step, with its length when it is ${pathMeters(1)} or more`, short: 'A gap crossed in step' }] : []),
      ...((pv.joins ?? []).length ? [{ id: 'join', mark: <KeyMark kind="join" />, text: 'Two strips joined: the same distance on both', short: 'Joined: one distance' }] : []),
      ...(wiredOff ? [{ id: 'off', mark: <KeyMark kind="hair" />, text: 'Not on this path' }] : []),
      ...(dashedOff || strips.some((s, k) => s.condition === 'not_wired' && reached.has(k)) ? [{ id: 'dash', mark: <KeyMark kind="dash" />, text: 'Not wired yet' }] : []),
    ]} />
  ) : null;
  const overlay = pv ? (a: OverlayArgs) => <TravelMarks pv={pv} a={a} /> : null;
  const many = rows.length > 8;
  const panel = (
    <section className={styles.panel} aria-label="The path, laid straight">
      {!path ? (
        <p className={cx(text.b, styles.empty)}>No saved paths yet. Draw travel on the house in the studio, and save it.</p>
      ) : pathError ? (
        <ReadFailed text={pathError} retry={input.pathRetry} />
      ) : !pv ? (
        <p className={cx(text.m, styles.loading)}>Reading the path…</p>
      ) : (
        <>
          <h2 className={cx(text.cap, styles.panelTitle)}>
            The path, laid straight · {rows.length === 1 ? '1 strip' : `${count(rows.length)} strips`} · {pv.laps ? `one lap, ${pathMeters(pv.lap)}` : `${pathMeters(pv.to)} long`}
            <span className={cx(text.m, styles.panelSays)}>Each strip from where the path reaches it to where it leaves it. Strips that overlap light together.</span>
          </h2>
          <LaidStraight pv={pv} site={site} rows={rows} byPlace={many} colors={colors.seq} />
          {unreached.length > 0 && (
            <p className={cx(text.m, styles.foot)}>
              Not on this path: {unreached.length === 1 ? stripName(site, unreached[0]!) : `${count(unreached.length)} strips`}. On a strip a path does not reach, a pattern travels along that strip by itself.
            </p>
          )}
        </>
      )}
    </section>
  );
  const phoneRows: PhoneRow[] = rows.map((r) => ({ id: `s${r.strip}`, strips: [r.strip], strip: r.strip, name: stripName(site, r.strip), value: r.value }));
  if (unreached.length) phoneRows.push({ id: 'off', strips: [...unreached], name: 'Not on this path', sub: `${count(unreached.length)} strips`, rows: unreached.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: 'Not on it' })) });
  return {
    ink, lightInk: levels ? lightInk : null, key, overlay, panel, rows: phoneRows,
    total: !path ? 'No saved paths yet.' : pv ? `${HOW[pv.kind]} · ${pv.laps ? `one lap, ${pathMeters(pv.lap)}` : pathMeters(pv.to)}` : 'Reading the path…',
    lead: () => ({ move: 'Fed by' }),
    answered: [...reached],
  };
}

/** The panel's bars: one row per strip (or per place, opening to its strips, when the path reaches more than eight), from where the path reaches it to where it leaves it. */
function LaidStraight({ pv, site, rows, byPlace, colors }: { pv: PathView; site: Site; rows: ReturnType<typeof travelRows>; byPlace: boolean; colors: readonly [RGB, RGB, RGB] }) {
  const span = pv.to - pv.from || 1;
  const pos = (m: number) => `${((m - pv.from) / span) * 100}%`;
  // Round marks in the home unit, placed by meters.
  const k = HOME_UNIT === 'ft' ? 1 / 0.3048 : 1;
  const ticks = axisTicks(pv.from * k, pv.to * k).map((t) => t / k);
  const at = (m: number) => {
    const c = ramp((m - pv.from) / span, colors);
    return cssColor(c[0], c[1], c[2]);
  };
  const bar = (r: (typeof rows)[number]) =>
    r.ranges.map(([a, b], i) => <span key={i} className={styles.bar} style={vars({ '--from': pos(a), '--to': pos(b), '--c1': at(a), '--c2': at(b) })} />);
  const row = (r: (typeof rows)[number]) => (
    <li key={r.strip} className={styles.lsRow} data-strip={site.strips?.[r.strip]?.id}>
      <StripName site={site} strip={r.strip} className={cx(text.b, styles.lsName)} />
      <span className={styles.track}>{bar(r)}</span>
      <span className={cx(text.m, styles.lsValue)}>{r.value}</span>
      <span className={cx(text.m, styles.lsRuns)}>{runsWords(r.runs)}</span>
    </li>
  );
  const groups = byPlace ? placeGroups(site, rows) : null;
  // Past eight strips, a place's strips open on demand (review 1, S4).
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (name: string) => setOpened((o) => {
    const next = new Set(o);
    if (!next.delete(name)) next.add(name);
    return next;
  });
  return (
    <div className={styles.laid}>
      <div className={cx(text.m, styles.axis)} aria-hidden="true">
        <span />
        <span className={styles.ticks}>
          {ticks.map((t) => (
            <span key={t} style={vars({ '--at': pos(t) })}>{Math.round(t * k).toLocaleString('en-US')}</span>
          ))}
          <span style={vars({ '--at': '100%' })}>{pathMeters(pv.to)}</span>
        </span>
        <span />
        <span>Its data runs</span>
      </div>
      <ul className={styles.lsRows}>
        {groups
          ? groups.map((g) => (
              <li key={g.name} className={styles.lsGroup}>
                <div className={cx(styles.lsRow, styles.lsPlace)} data-place={g.name}>
                  <AriaButton className={cx(text.b, styles.lsName, styles.pointName)} aria-expanded={opened.has(g.name)} onPress={() => toggle(g.name)}>
                    <Icon name={opened.has(g.name) ? 'up' : 'down'} size={14} />
                    {/* The place's name on one line, its count of strips under it (FX6a, WT18: beside it, a long name wrapped). */}
                    <span className={styles.lsPlaceWords}>
                      <span>{g.name}</span>
                      <span className={cx(text.m, styles.lsCount)}>{g.rows.length === 1 ? '1 strip' : `${count(g.rows.length)} strips`}</span>
                    </span>
                  </AriaButton>
                  <span className={styles.track}>{bar(spanOf(g.rows))}</span>
                  <span className={cx(text.m, styles.lsValue)}>{spanOf(g.rows).value}</span>
                  <span />
                </div>
                {opened.has(g.name) && <ul className={cx(styles.lsRows, styles.lsInner)}>{g.rows.map(row)}</ul>}
              </li>
            ))
          : rows.map(row)}
      </ul>
    </div>
  );
}

/** spanOf is a place's rows as one row: from the smallest to the largest distance of its strips (the higher range of a strip across a lap's start is its own). */
function spanOf(rows: ReturnType<typeof travelRows>): ReturnType<typeof travelRows>[number] {
  const all = rows.flatMap((r) => r.ranges);
  const lo = Math.min(...all.map((x) => x[0]));
  const hi = Math.max(...all.map((x) => x[1]));
  const ranges: [number, number][] = [[lo, hi]];
  return { strip: rows[0]!.strip, value: rangeWords(ranges), ranges, stretch: [1, 1], runs: '' };
}

/** placeGroups gathers a path's rows by their strip's place, in the house's order. */
function placeGroups(site: Site, rows: ReturnType<typeof travelRows>) {
  const out: { name: string; rows: typeof rows }[] = [];
  for (const z of site.zones ?? []) {
    for (const c of z.columns ?? []) {
      const own = rows.filter((r) => (c.strips ?? []).includes(r.strip) && !out.some((g) => g.rows.includes(r)));
      if (own.length) out.push({ name: c.name, rows: own });
    }
  }
  const rest = rows.filter((r) => !out.some((g) => g.rows.includes(r)));
  if (rest.length) out.push({ name: 'Other strips', rows: rest });
  return out;
}

/** axisTicks are round marks along a scale, about every fifth of it. */
function axisTicks(from: number, to: number): number[] {
  const span = to - from;
  if (span <= 0) return [from];
  const step = [1, 2, 5, 10, 20, 50, 100].find((s) => span / s <= 5) ?? 200;
  const out: number[] = [];
  for (let v = Math.ceil(from / step) * step; v < to - step / 2; v += step) out.push(v);
  return out;
}

/** What Travel writes on the house: the pin, the arrows, the gaps and joins, the words at the start, the end and each join. */
function TravelMarks({ pv, a }: { pv: PathView; a: OverlayArgs }) {
  const v = (p: { x: number; y: number; z: number }): Vec => [p.x, p.y, p.z];
  const pieces = pv.pieces ?? [];
  const ends = a.project(pieces.flatMap((p) => [v(p.from), v(p.to), v(p.mid)]));
  const ms = a.noWords ? [] : marks(pv).filter((m) => !a.fewWords || m.kind === 'start' || m.kind === 'end' || m.kind === 'lap');
  const at = a.project(ms.map((m) => v(m.at)));
  // Behind the house from this picture (the other's camera is nearer it): its words are gray, and give way to the others (review 1, S8).
  const behind = (p: { x: number; y: number; z: number }) => !!a.nearer && !a.nearer(v(p));
  const back = ms.map((m) => behind(m.at));
  const ph = pillHeight();
  const boxes = ms.map((m, i) => {
    const w = pillWidth(m.text);
    const c = pillAt(at[i]!.x, at[i]!.y - PILL_H / 2 - 10, w, a.box, a.edge);
    return { x: c.x - w / 2, y: c.y - ph / 2, w, h: ph, order: (back[i] ? 1000 : 0) + (m.kind === 'start' ? -1 : i) };
  });
  // One function decides both (FX3a, WS28): when none of the path shows from this side, the side says so and draws
  // no start, end, distance or arrow.
  const noneShows = noneShowsFrom(pieces.map((p) => p.mid), !!a.nearer, behind);
  if (noneShows) return <p className={cx(text.m, styles.noneShows)} data-none-shows>None of this path shows from the {a.side ?? 'this side'}: it is behind the house here.</p>;
  const keep = keepApart(boxes);
  const start = pv.start && !a.noWords ? a.project([v(pv.start)])[0]! : null;
  const lap = pv.lap_line && pv.lap_line.length === 2 ? a.project(pv.lap_line.map(v)) : null;
  const gaps = (pv.gaps ?? []).map((g) => a.project([v(g.from), v(g.to)]));
  const joins = a.project((pv.joins ?? []).map((j) => v(j.at)));
  return (
    <>
      <svg className={styles.marks} aria-hidden="true">
        {pieces.map((p, i) => {
          if (!p.arrow) return null;
          const f = ends[i * 3]!;
          const t = ends[i * 3 + 1]!;
          const m = ends[i * 3 + 2]!;
          // An arrow on a piece 34 px or longer on screen, at its middle, toward the larger distance.
          if (!m.visible || Math.hypot(t.x - f.x, t.y - f.y) < 34) return null;
          const deg = (Math.atan2(t.y - f.y, t.x - f.x) * 180) / Math.PI;
          return <path key={i} d="M -6 -5 L 4 0 L -6 5" transform={`translate(${m.x.toFixed(1)} ${m.y.toFixed(1)}) rotate(${deg.toFixed(1)})`} className={styles.arrow} data-path-arrow />;
        })}
        {gaps.map(([f, t], i) => (f && t && f.visible && t.visible ? <path key={`g${i}`} d={`M ${f.x} ${f.y} Q ${(f.x + t.x) / 2} ${Math.min(f.y, t.y) - 14} ${t.x} ${t.y}`} className={styles.gapBow} data-gap /> : null))}
        {joins.map((j, i) => (j.visible ? <path key={`j${i}`} d={`M ${j.x} ${j.y - 5} L ${j.x + 5} ${j.y} L ${j.x} ${j.y + 5} L ${j.x - 5} ${j.y} Z`} className={styles.join} data-join /> : null))}
        {lap && lap[0]!.visible && <line x1={lap[0]!.x} y1={lap[0]!.y} x2={lap[1]!.x} y2={lap[1]!.y} className={styles.lapLine} data-lap-line />}
        {start?.visible && (
          <g data-pin>
            <circle cx={start.x} cy={start.y} r={8} className={styles.pinRing} />
            <circle cx={start.x} cy={start.y} r={3} className={styles.pinDot} />
          </g>
        )}
      </svg>
      {ms.map((m, i) => (keep[i] && at[i]!.visible ? <Pill key={i} x={at[i]!.x} y={at[i]!.y - PILL_H / 2 - 10} kind={m.kind} behind={back[i]!} box={a.box} edge={a.edge} w={pillWidth(m.text)}>{m.text}</Pill> : null))}
    </>
  );
}

// ---- Stretch ----

export function stretchParts(input: ViewInput): ViewParts {
  const { site, pv, path, colors, geometry, pathError } = input;
  const steps = pv ? decode(pv.steps) : null;
  const reached = new Set((pv?.strips ?? []).map((s) => s.strip));
  const strips = site.strips ?? [];
  const lightInk = steps && geometry && steps.length === geometry.count ? paintSteps(steps, geometry.strip, geometry.positions, colors.stretch) : null;
  const ink = stripInks(site, (k) => {
    const r = pv?.strips?.find((s) => s.strip === k);
    if (!r) return null;
    const mid = Math.sqrt(r.stretch[0]! * r.stretch[1]!);
    return mid < 0.8 ? colors.stretch[0] : mid <= 1.25 ? colors.stretch[1] : colors.stretch[2];
  });
  const present = new Set<number>();
  if (steps) for (const s of steps) if (s !== 255) present.add(s);
  const unreached = pv?.unreached ?? [];
  const key = pv ? (
    <KeyList items={[
      ...[0, 1, 2, 3, 4].filter((s) => present.has(s)).map((s) => ({ id: `step${s}`, mark: <span className={styles.pair} aria-hidden="true"><span className={styles.dots} data-step={s} /><span className={styles.dashes} data-step={s} /></span>, text: STEP_WORDS[s]! })),
      { id: 'pair', mark: <KeyMark kind="line" />, text: 'Each pair: wired, then not wired yet' },
      ...(pv.kind === 'angular' && pv.start ? [{ id: 'pin', mark: <KeyMark kind="pin" />, text: 'The middle the path turns around' }] : []),
      ...(unreached.length ? [{ id: 'off', mark: <KeyMark kind="hair" />, text: 'Not on this path' }] : []),
    ]} />
  ) : null;
  const overlay = pv ? (a: OverlayArgs) => <StretchMarks pv={pv} site={site} a={a} /> : null;
  const most = pv ? mostStretched(pv) : [];
  const least = pv ? mostSqueezed(pv) : [];
  const shares = pv ? stepMeters(pv) : [];
  const panel = (
    <section className={styles.panel} aria-label="The path's stretch">
      {!path ? (
        <p className={cx(text.b, styles.empty)}>No saved paths yet. Draw travel on the house in the studio, and save it.</p>
      ) : pathError ? (
        <ReadFailed text={pathError} retry={input.pathRetry} />
      ) : !pv ? (
        <p className={cx(text.m, styles.loading)}>Reading the path…</p>
      ) : (
        <div className={styles.cards3}>
          <div className={styles.card}>
            <h2 className={cx(text.cap, styles.panelTitle)}>The strip this path reaches · {twoLengths(pv).strip}</h2>
            <p className={cx(text.m)}>{oneIs(pv)}</p>
            <p className={cx(text.m)} data-two-lengths>{twoLengths(pv).line}</p>
            <span className={styles.stack} aria-hidden="true">
              {shares.filter((x) => x.share > 0).map((x) => <span key={x.step} data-step={x.step} style={vars({ '--share': `${x.share * 100}%` })} />)}
            </span>
            <ul className={styles.stepRows}>
              {shares.map((x) => (
                <li key={x.step} className={cx(text.m)}>
                  <span className={styles.dots} data-step={x.step} aria-hidden="true" />
                  <span>{x.words}</span>
                  <span className={styles.num}>{x.meters}</span>
                </li>
              ))}
            </ul>
          </div>
          {pv.even ? (
            <div className={styles.card}>
              <p className={cx(text.b)}>Nothing on this path is stretched or squeezed.</p>
            </div>
          ) : (
            <>
              <StretchList title="Most stretched" rows={most} site={site} step={4} none="No strip is stretched on this path." />
              <StretchList title="Most squeezed" rows={least} site={site} step={0} none="No strip is squeezed on this path." />
            </>
          )}
        </div>
      )}
    </section>
  );
  const rows = pv ? stretchRows(pv) : [];
  const phoneRows: PhoneRow[] = rows.map((r) => ({ id: `s${r.strip}`, strips: [r.strip], strip: r.strip, name: stripName(site, r.strip), value: r.value }));
  if (unreached.length) phoneRows.push({ id: 'off', strips: [...unreached], name: 'Not on this path', sub: `${count(unreached.length)} strips`, rows: unreached.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: 'Not on it' })) });
  return {
    ink, lightInk, key, overlay, panel, rows: phoneRows,
    total: !path ? 'No saved paths yet.' : pv ? oneIs(pv).split('. ')[0]! + '.' : 'Reading the path…',
    lead: () => ({ move: 'Fed by' }),
    answered: [...reached].filter((k) => strips[k]),
  };
}

function StretchList({ title, rows, site, step, none }: { title: string; rows: ReturnType<typeof mostStretched>; site: Site; step: number; none: string }) {
  return (
    <div className={styles.card}>
      <h2 className={cx(text.cap, styles.panelTitle)}>{title}</h2>
      <ul className={styles.stepRows}>
        {rows.map((r) => (
          <li key={r.strip} className={cx(text.m)} data-strip={site.strips?.[r.strip]?.id}>
            <span className={styles.dashes} data-step={step} aria-hidden="true" />
            <StripName site={site} strip={r.strip} className={text.b} />
            <span className={styles.num}>{r.value}</span>
          </li>
        ))}
      </ul>
      {rows.length < 5 && <p className={cx(text.m, styles.foot)}>{rows.length === 0 ? none : `No other strip is ${step === 0 ? 'squeezed' : 'stretched'} on this path.`}</p>}
    </div>
  );
}

/** What Stretch writes: the pin a path turns around, and the pointed strip's two extremes, each where it is. */
function StretchMarks({ pv, site, a }: { pv: PathView; site: Site; a: OverlayArgs }) {
  const start = pv.kind === 'angular' && pv.start ? a.project([[pv.start.x, pv.start.y, pv.start.z]])[0]! : null;
  const r = a.pointed !== null ? pv.strips?.find((s) => s.strip === a.pointed) : undefined;
  const s = a.pointed !== null ? site.strips?.[a.pointed] : undefined;
  const ends = r && s && a.position ? [a.position(s.first), a.position(s.last)].filter((p): p is Vec => p !== null) : [];
  const pts = a.project(ends);
  return (
    <>
      {start?.visible && (
        <svg className={styles.marks} aria-hidden="true">
          <g data-pin>
            <circle cx={start.x} cy={start.y} r={8} className={styles.pinRing} />
            <circle cx={start.x} cy={start.y} r={3} className={styles.pinDot} />
          </g>
        </svg>
      )}
      {r && pts.length === 2 && (
        <>
          {pts[0]!.visible && <Pill x={pts[0]!.x} y={pts[0]!.y - 22} box={a.box} edge={a.edge} w={pillWidth('×0.00')}>{`×${Number(r.stretch[0]!.toPrecision(2))}`}</Pill>}
          {pts[1]!.visible && r.stretch[1] !== r.stretch[0] && <Pill x={pts[1]!.x} y={pts[1]!.y - 22} box={a.box} edge={a.edge} w={pillWidth('×0.00')}>{`×${Number(r.stretch[1]!.toPrecision(2))}`}</Pill>}
        </>
      )}
    </>
  );
}

// ---- Measured ----

export function measuredParts(input: ViewInput): ViewParts {
  const { site, progress, colors, geometry } = input;
  const strips = site.strips ?? [];
  const prog = progress ?? [];
  const corners = cornersOf(site, prog);
  const counts = measuredCounts(prog);
  const lightInk = geometry ? measuredInk(site, corners, geometry.count, colors.seq[1]) : null;
  const ink = stripInks(site, () => null);
  const withCorners = prog.filter((p) => p.total > 0);
  const straight = prog.filter((p) => p.total === 0);
  const anyEst = corners.some((c) => !c.measured);
  const key = (
    <KeyList items={[
      ...(corners.some((c) => c.measured) ? [{ id: 'measured', mark: <KeyMark kind="dot" />, text: 'A measured corner' }] : []),
      ...(anyEst ? [{ id: 'estimated', mark: <KeyMark kind="ring" />, text: 'An estimated corner, from the plan', short: 'An estimated corner' }] : []),
      { id: 'part', mark: <KeyMark kind="line" color={css(colors.seq[1])} />, text: 'Measured: between two measured corners', short: 'Between measured corners' },
      ...(anyEst ? [{ id: 'est', mark: <KeyMark kind="hair" />, text: 'Estimated: next to an estimated corner', short: 'Next to an estimated one' }] : []),
      ...(strips.some((s) => s.condition === 'not_wired') ? [{ id: 'dash', mark: <KeyMark kind="dash" />, text: 'Not wired yet, so all of it is estimated', short: 'Not wired yet' }] : []),
    ]} />
  );
  const overlay = (a: OverlayArgs) => {
    if (!a.position) return null;
    const pts = corners.map((c) => a.position!(c.light));
    const at = a.project(pts.filter((p): p is Vec => p !== null));
    let j = 0;
    const s = a.pointed !== null ? prog.find((p) => p.run === strips[a.pointed!]?.id) : undefined;
    const sp = a.pointed !== null && s && s.total > 0 && a.position ? a.position(strips[a.pointed]!.first) : null;
    const spAt = sp ? a.project([sp])[0]! : null;
    return (
      <>
        <svg className={styles.marks} aria-hidden="true">
          {corners.map((c, i) => {
            if (!pts[i]) return null;
            const p = at[j++]!;
            return p.visible ? <circle key={i} cx={p.x} cy={p.y} r={4} className={c.measured ? styles.cornerDot : styles.cornerRing} data-corner={c.measured ? 'measured' : 'estimated'} data-corner-strip={strips[c.strip]?.id} /> : null;
          })}
        </svg>
        {spAt?.visible && s && <Pill x={spAt.x} y={spAt.y - 22} box={a.box} edge={a.edge} w={pillWidth(cornerCount(s))}>{cornerCount(s)}</Pill>}
      </>
    );
  };
  const panel = (
    <section className={styles.panel} aria-label="Corners by strip">
      <h2 className={cx(text.cap, styles.panelTitle)}>
        {measuredTitle(counts)} · {withCorners.length === 1 ? '1 strip has corners' : `${count(withCorners.length)} strips have corners`}
      </h2>
      {withCorners.length === 0 ? (
        <p className={cx(text.b, styles.empty)}>No strip has a corner: every strip is straight, and sits where the plan puts it, between its two ends.</p>
      ) : (
        <ul className={styles.pipGrid}>
          {withCorners.map((p) => (
            <li key={p.run} className={cx(text.m)} data-strip={p.run}>
              <span className={text.b}>{p.name}</span>
              <span className={styles.pips} aria-hidden="true">{cornerPips(p.corners).map((m, i) => <i key={i} data-measured={m || undefined} />)}</span>
              <span className={styles.num}>{cornerCount(p)}</span>
            </li>
          ))}
        </ul>
      )}
      {straight.length > 0 && <p className={cx(text.m, styles.foot)}>The other {straightLine(straight.length)} have no corner to measure. Each sits where the plan puts it, between its two ends.</p>}
    </section>
  );
  const byRun = new Map(strips.map((s, k) => [s.id, k]));
  const phoneRows: PhoneRow[] = withCorners.map((p) => {
    const k = byRun.get(p.run) ?? -1;
    return { id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: cornerCount(p), mark: <KeyMark kind={p.measured === p.total ? 'dot' : 'ring'} /> };
  });
  if (straight.length) phoneRows.push({ id: 'straight', strips: straight.map((p) => byRun.get(p.run) ?? -1), name: straightLine(straight.length), rows: straight.map((p) => { const k = byRun.get(p.run) ?? -1; return { id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: 'No corner' }; }) });
  return {
    ink, lightInk, key, overlay, panel, rows: phoneRows,
    total: progress ? measuredTitle(counts) : 'Reading the corners…',
    lead: () => ({ move: 'Corners' }),
    answered: withCorners.map((p) => byRun.get(p.run) ?? -1),
  };
}

// ---- Places ----

export function placesParts(input: ViewInput): ViewParts {
  const { site, colors } = input;
  const zones = zonesOf(site);
  const byStrip = zoneColors(site, zones);
  const ink = stripInks(site, (k) => (byStrip[k] ? colors.zones[byStrip[k]! - 1]! : null));
  const none = inNoPlace(site, zones);
  const places = zones.reduce((a, z) => a + z.places.length, 0);
  const key = (
    <KeyList items={[
      ...zones.map((z) => ({ id: `z${z.id}`, mark: <KeyMark kind="zone" color={css(colors.zones[z.color - 1]!)} shape={z.shape} />, text: z.name })),
      { id: 'pill', mark: <KeyMark kind="pill" />, text: 'A place, named once, with its zone’s mark', short: 'A place, named once' },
      ...((site.strips ?? []).some((s) => s.condition === 'not_wired') ? [{ id: 'dash', mark: <KeyMark kind="dash" />, text: 'Dashes: not wired yet, in its zone’s color', short: 'Not wired yet' }] : []),
      ...(none.length ? [{ id: 'none', mark: <KeyMark kind="hair" />, text: 'In no place' }] : []),
    ]} />
  );
  const overlay = (a: OverlayArgs) => <PlaceNames site={site} zones={zones} colors={colors} a={a} />;
  const panel = (
    <section className={styles.panel} aria-label="Places by zone">
      <ul className={styles.zoneCards}>
        {zones.map((z) => (
          <li key={z.id} className={styles.card} data-zone={z.id}>
            {/* One layout whatever the zone's name (FX3a, WS58): its mark and name, then its figures on their own line. */}
            <h2 className={cx(text.h, styles.zoneHead)}>
              <ZoneMark color={css(colors.zones[z.color - 1]!)} shape={z.shape} />
              <span className={styles.zoneTitle}>{z.name}</span>
              <span className={cx(text.m, styles.zoneFigures)}>{z.strips.length === 1 ? '1 strip' : `${count(z.strips.length)} strips`} · {count(z.lights)} lights</span>
            </h2>
            <ul className={styles.stepRows}>
              {z.places.map((p) => (
                <li key={p.id} className={cx(text.m)}>
                  <span className={styles.line} style={vars({ '--ink': css(colors.zones[z.color - 1]!) })} aria-hidden="true" />
                  {p.strips.length === 1 ? <StripName site={site} strip={p.strips[0]!} className={text.b} label={p.name} /> : <span className={text.b}>{p.name}</span>}
                  {p.strips.length > 1 && <span>{n(p.strips.length)} strips</span>}
                  <span className={styles.num}>{n(p.lights)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {none.length > 0 && <p className={cx(text.m, styles.foot)}>In no place: {none.map((k) => stripName(site, k)).join(', ')}.</p>}
      <p className={cx(text.m, styles.foot)}>Groups are not drawn: a strip is in one place and one zone, and can be in several groups. A strip’s card lists its groups. Names, order and groups are changed on the Places page.</p>
    </section>
  );
  const phoneRows: PhoneRow[] = zones.map((z) => ({
    id: `z${z.id}`, strips: z.strips, name: z.name, value: `${count(z.lights)} lights`, mark: <ZoneMark color={css(colors.zones[z.color - 1]!)} shape={z.shape} />,
    rows: z.places.map((p) => (p.strips.length === 1
      ? { id: `p${p.id}`, strips: p.strips, strip: p.strips[0]!, name: p.name, value: count(p.lights) }
      : { id: `p${p.id}`, strips: p.strips, name: p.name, sub: `${count(p.strips.length)} strips`, value: count(p.lights), rows: p.strips.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: n(site.strips?.[k]?.lights ?? 0) })) })),
  }));
  if (none.length) phoneRows.push({ id: 'none', strips: none, name: 'In no place', rows: none.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: n(site.strips?.[k]?.lights ?? 0) })) });
  return {
    ink, lightInk: null, key, overlay, panel, rows: phoneRows,
    total: places === 1 ? '1 place' : `${count(places)} places`,
    lead: (k) => {
      const s = site.strips?.[k];
      const groups = (site.groups ?? []).filter((g) => (g.places ?? []).some((p) => (s?.ladder ?? []).some((r) => r.place === p)));
      return { move: 'Place', ...(groups.length ? { more: `In the groups: ${groups.map((g) => g.name).join(', ')}` } : {}) };
    },
    answered: (site.strips ?? []).map((_, k) => k).filter((k) => byStrip[k]),
  };
}

/** Each place named once, where more of it is on this side; names that would touch go in rows with a line to their place (places.ts). */
function PlaceNames({ site, zones, colors, a }: { site: Site; zones: ReturnType<typeof zonesOf>; colors: ViewColors; a: OverlayArgs }) {
  if (!a.position || a.box.w === 0) return null;
  const items: { id: string; text: string; color: string; shape: Shape; at: ScreenPoint }[] = [];
  for (const z of zones) {
    for (const p of z.places) {
      // The middle light of the place's middle strip, where it shows.
      const k = p.strips[Math.floor(p.strips.length / 2)]!;
      const s = site.strips?.[k];
      const pos = s ? a.position(Math.floor((s.first + s.last) / 2)) : null;
      if (!pos || (a.nearer && !a.nearer(pos))) continue;
      const at = a.project([pos])[0]!;
      if (!at.visible) continue;
      items.push({ id: `${z.id}/${p.id}`, text: p.name, color: css(colors.zones[z.color - 1]!), shape: z.shape, at });
    }
  }
  const sizes = items.map((i) => nameWords(i.text));
  const placed = placeLabels(items.map((i, k) => ({ id: i.id, w: sizes[k]!.w, h: sizes[k]!.h, anchor: { x: i.at.x, y: i.at.y } })), a.box);
  return (
    <>
      <svg className={styles.marks} aria-hidden="true">
        {placed.map((p, i) => (p?.line ? <line key={i} x1={p.line.x1} y1={p.line.y1} x2={p.line.x2} y2={p.line.y2} className={styles.nameLine} data-place-line={items[i]!.id} /> : null))}
      </svg>
      {placed.map((p, i) => (p ? (
        <span key={items[i]!.id} className={cx(text.m, styles.namePill)} data-place-name={items[i]!.id} style={vars({ '--x': `${p.x}px`, '--y': `${p.y}px`, '--words': `${sizes[i]!.em.toFixed(3)}em` })}>
          <ZoneMark color={items[i]!.color} shape={items[i]!.shape} />
          {items[i]!.text}
        </span>
      ) : null))}
    </>
  );
}

/** A read of a path's figures that failed: why, and Try again (review 1, S7). */
export function ReadFailed({ text: why, retry }: { text: string; retry: (() => void) | undefined }) {
  return (
    <div className={cx(styles.error, styles.readFailed)} role="alert" data-read-failed>
      <p className={cx(text.b)}>{why}</p>
      {retry && <Button tone="gray" size="sm" onPress={retry}>Try again</Button>}
    </div>
  );
}

// ---- Power ----

const POWER_SAYS = 'Worked out from what each light is showing, not measured at the supply.';

/** The design's sentence when there is nothing to show, said once per screen, in the panel (FX3a, WS8). */
export const POWER_NONE = 'No figures: the config files do not say what a light draws.';

// What would supply the figures (WS8): one sentence, Health's and the views' (FX3a review 1, S1).
export { POWER_SETTING };

/** A controller with no figures, beside others that have them: its own reason, never the panel's sentence again (WS8). */
export const POWER_NONE_ONE = 'Its config does not say what a light draws';

export function powerParts(input: ViewInput): ViewParts {
  const { site, health, colors, geometry } = input;
  const h = health ?? { controllers: [] };
  const top = powerTop(h);
  const lightInk = geometry ? powerInk(site, h, geometry.count, colors.seq) : null;
  const known = new Set(h.controllers.filter((c) => drawOf(c)).map((c) => c.id));
  const ink = stripInks(site, (k) => {
    const s = site.strips?.[k];
    const c = s ? site.controllers?.[s.controller] : undefined;
    return c && !c.unassigned && known.has(c.id) ? colors.seq[0] : null;
  });
  const lit = h.controllers.filter((c) => drawOf(c));
  const quiet = h.controllers.filter((c) => !drawOf(c));
  const notWired = (site.strips ?? []).filter((s) => s.condition === 'not_wired').length;
  const held = lit.some((c) => drawOf(c)!.power.outputs.some((o) => o.held));
  const then = lit.some((c) => drawOf(c)!.then);
  const key = (
    <KeyList items={[
      ...(top !== null ? [{ id: 'scale', mark: <KeyMark kind="ramp" />, text: `Current on the output that feeds it, from 0 A (darker) to ${amps(top)} (lighter)`, short: `Its output’s current, 0 to ${amps(top)}: darker to lighter` }] : []),
      ...(top !== null ? [{ id: 'figure', mark: <KeyMark kind="pill" />, text: 'Where an output begins, and what it is drawing', short: 'An output, and its draw' }] : []),
      ...(held ? [{ id: 'held', mark: <KeyMark kind="bolt" />, text: 'Held back by a power limit' }] : []),
      ...(then ? [{ id: 'then', mark: <KeyMark kind="pill" />, text: 'Then: a last figure, from before its controller stopped answering', short: 'Then: a last figure' }] : []),
      // With no figures at all, the panel's sentence is the one place that says so (FX5a, WR35): no entry repeats it.
      ...(quiet.length && top !== null ? [{ id: 'none', mark: <KeyMark kind="hair" />, text: 'No figures for its controller', short: 'No figures' }] : []),
      ...(notWired ? [{ id: 'dash', mark: <KeyMark kind="dash" />, text: 'No output yet: not wired' }] : []),
    ]} />
  );
  const total = powerTotal(h);
  const overlay = top === null ? null : (a: OverlayArgs) => <PowerFigures site={site} h={h} a={a} />;
  const marksAt = top === null ? [] : axisMarks(top);
  const panel = (
    <section className={styles.panel} aria-label="Power by controller">
      <h2 className={cx(text.cap, styles.panelTitle)}>
        {/* With no figures the panel says so once, below; the title does not say it again (WS8). */}
        {top === null ? 'Power' : <>Power{lit.some((c) => !drawOf(c)!.then) ? ' now' : ''} · {total.now}</>}
        {total.then && <span className={cx(text.m, styles.panelSays)} data-total-then>{total.then}.</span>}
        {/* The circled number is said only where output numbers are drawn (WS8). */}
        <span className={cx(text.m, styles.panelSays)}>{top === null ? POWER_SAYS : `${POWER_SAYS} The circled number is the output on its controller.`}</span>
      </h2>
      {top === null ? (
        <div className={styles.empty} data-power-none>
          <p className={cx(text.b)}>{POWER_NONE}</p>
          <p className={cx(text.m)}>{POWER_SETTING}</p>
          <WhereSet>{POWER_WHERE}</WhereSet>
        </div>
      ) : (
        <ul className={styles.powerCards}>
          {lit.map((c) => {
            const f = controllerFigure(c)!;
            const d = drawOf(c)!;
            return (
              <li key={c.id} className={styles.card} data-controller={c.id}>
                <h2 className={cx(text.h, styles.zoneName)}>
                  {c.name}
                  <span className={cx(text.h, styles.num)}>{f.held && <Bolt size={18} />}{f.figure}{f.then && ` ${thenWords(c)}`}</span>
                </h2>
                <p className={cx(text.m, styles.sub)}>{f.then ? `Not answering: its figures are its last, from ${clockWords(c.last!.at)}` : [c.board, `${d.power.outputs.length} outputs`].filter(Boolean).join(' · ')}</p>
                <div className={cx(text.m, styles.powerAxis)} aria-hidden="true">
                  {marksAt.map((m) => <span key={m} style={vars({ '--at': `${(m * 1000 / top) * 100}%` })}>{m}</span>)}
                </div>
                <ul className={styles.outRows}>
                  {outputRows(site, c).map((o) => (
                    <li key={o.output} className={cx(text.m)} data-output={o.output}>
                      <span className={styles.outNum}>{o.output}</span>
                      <span className={styles.outStrips}>{o.strips.length === 0 ? 'Nothing connected' : o.strips.map((k, i) => <span key={k}>{i > 0 && ', '}<StripName site={site} strip={k} className={undefined} /></span>)}</span>
                      <span className={styles.outTrack}><span className={styles.outBar} style={vars({ '--share': `${share(o.drawn, top) * 100}%` })} /></span>
                      <span className={styles.num}>{o.held && <Bolt size={14} />}{o.value}</span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
          {(quiet.length > 0 || notWired > 0) && (
            <li className={styles.card} data-drawing-nothing>
              <h2 className={cx(text.h)}>No figures</h2>
              {quiet.map((c) => (
                <p key={c.id} className={cx(text.m)}>
                  <span className={text.b}>{c.name}</span>
                  <br />
                  {c.power && !c.power.known ? `${POWER_NONE_ONE}.` : c.state === 'idle' ? 'Answering, nothing drawn' : 'Not answering, and no figures from before'}
                </p>
              ))}
              {notWired > 0 && (
                <p className={cx(text.m)}>
                  <span className={text.b}>{notWired === 1 ? '1 strip' : `${count(notWired)} strips`}</span>
                  <br />
                  No output yet: not wired
                </p>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
  const phoneRows: PhoneRow[] = [];
  for (const c of lit) {
    for (const o of outputRows(site, c)) {
      phoneRows.push({
        id: `${c.id}/${o.output}`, strips: o.strips, name: `${c.name} · output ${o.output}`,
        sub: [o.strips.map((k) => stripName(site, k)).join(', ') || 'Nothing connected', o.then && 'not answering: its last figure'].filter(Boolean).join(' · '),
        value: <>{o.held && <Bolt size={14} />}{o.value}</>,
        ...(o.strips.length === 1 ? { strip: o.strips[0]! } : { rows: o.strips.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k) })) }),
      });
    }
  }
  // A controller with no figures keeps its rows, with why (review 1, S2): its strips are not drawing nothing, they are unknown.
  for (const c of quiet) {
    const meta = site.controllers?.find((x) => x.id === c.id);
    if (!meta || meta.unassigned) continue;
    const ks = (meta.strips ?? []).filter((k) => site.strips?.[k] && site.strips[k]!.condition !== 'not_wired');
    if (ks.length === 0) continue;
    // With no figures at all, the sentence above the list says so once, and a row has no value (FX5a, WR35); beside
    // controllers that have figures, the ones without say so, shortly, and their strips leave it to them.
    const none = top === null;
    const why = c.power && !c.power.known ? (none ? undefined : POWER_NONE_ONE) : c.state === 'idle' ? 'Answering, nothing drawn' : 'Not answering, and no figures from before';
    phoneRows.push({ id: c.id, strips: ks, name: c.name, ...(why ? { sub: why } : {}), ...(none ? {} : { value: 'No figures' }), rows: ks.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k) })) });
  }
  const nw = (site.strips ?? []).map((s, k) => (s.condition === 'not_wired' ? k : -1)).filter((k) => k >= 0);
  if (nw.length) phoneRows.push({ id: 'nowire', strips: nw, name: 'No output yet', sub: `${count(nw.length)} strips`, rows: nw.map((k) => ({ id: `s${k}`, strips: [k], strip: k, name: stripName(site, k), value: 'Not wired' })) });
  return {
    ink, lightInk, key, overlay, panel, rows: phoneRows,
    total: total.now,
    notes: [...(total.then ? [`${total.then}.`] : []), ...(top === null ? [POWER_SETTING] : []), POWER_SAYS],
    ...(top === null ? { where: POWER_WHERE } : {}),
    lead: () => ({ move: 'Power' }),
    answered: (site.strips ?? []).map((s, k) => (s.condition !== 'not_wired' && known.has(site.controllers?.[s.controller]?.id ?? '') ? k : -1)).filter((k) => k >= 0),
  };
}

/** Each output's figure where it begins, a bolt where its limit holds it back, gray where it is behind the house. */
function PowerFigures({ site, h, a }: { site: Site; h: Pick<Health, 'controllers'>; a: OverlayArgs }) {
  if (!a.position) return null;
  const items: { id: string; text: string; held: boolean; at: ScreenPoint; behind: boolean }[] = [];
  // A last figure is said as then on the house too (review 1, M5).
  for (const c of h.controllers) {
    const d = drawOf(c);
    const meta = site.controllers?.find((x) => x.id === c.id);
    if (!d || !meta) continue;
    for (const o of meta.outputs ?? []) {
      const od = d.power.outputs.find((x) => x.output === o.output);
      const pos = od ? a.position(meta.first + o.start) : null;
      if (!od || !pos) continue;
      const at = a.project([pos])[0]!;
      if (at.visible) items.push({ id: `${c.id}/${o.output}`, text: d.then ? `${amps(od.drawn_ma)} ${thenWords(c)}` : amps(od.drawn_ma), held: od.held, at, behind: !!a.nearer && !a.nearer(pos) });
    }
  }
  const boxes = items.map((it, i) => ({ x: it.at.x - pillWidth(it.text) / 2, y: it.at.y - PILL_H - 8, w: pillWidth(it.text) + (it.held ? 18 : 0), h: PILL_H, order: (it.behind ? 1000 : 0) + i }));
  const keep = keepApart(boxes);
  return (
    <>
      <svg className={styles.marks} aria-hidden="true">
        {items.map((it, i) => <circle key={i} cx={it.at.x} cy={it.at.y} r={3.5} className={styles.outStart} />)}
      </svg>
      {items.map((it, i) => (keep[i] ? (
        <Pill key={it.id} x={it.at.x} y={it.at.y - PILL_H / 2 - 10} kind="output" behind={it.behind} box={a.box} edge={a.edge} w={pillWidth(it.text) + (it.held ? 18 : 0)}>
          {it.held && <Bolt size={14} />}
          {it.text}
        </Pill>
      ) : null))}
    </>
  );
}

export interface ViewQuery {
  controller?: string;
  strip?: string;
  path?: string;
}

/** partsFor builds a view's parts (parts.tsx); Wiring is drawn by its own pieces. */
export function partsFor(view: string, input: ViewInput): ViewParts | null {
  switch (view) {
    case 'travel':
      return travelParts(input);
    case 'stretch':
      return stretchParts(input);
    case 'measured':
      return measuredParts(input);
    case 'places':
      return placesParts(input);
    case 'power':
      return powerParts(input);
  }
  return null;
}

/** queryFor is a view's address with the chosen strip and path kept. */
export function queryFor(view: string, keep: { strip?: string | undefined; path?: string | undefined; controller?: string | undefined }): string {
  const q = new URLSearchParams();
  if (keep.strip) q.set('strip', keep.strip);
  if (view === 'wiring' && keep.controller) q.set('controller', keep.controller);
  if ((view === 'travel' || view === 'stretch') && keep.path) q.set('path', keep.path);
  const s = q.toString();
  return `workshop/views/${view}${s ? `?${s}` : ''}`;
}

