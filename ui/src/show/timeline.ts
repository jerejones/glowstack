// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The timeline's layout (d-show): across is time, down is where on the
// house. A pure function of the show, the site's zones and the zoom, so
// node --test runs it as a table (timeline.test.ts) and the component only
// draws what it says.
//
//   - Rows are Everything and then each zone, in the site's order. A cue
//     sits in the row of its place: Everything for the show's whole place,
//     a place that is Everything or reaches across zones, or one this site
//     does not list; else its zone's row.
//   - Cues in one row never overlap as drawn: each takes the first lane of
//     its row whose last cue, drawn at least MIN_W wide, ends GAP before it
//     begins, and a row is as tall as its lanes. So a short cue (drawn
//     wider than its time) pushes the next one down a lane rather than
//     covering it.
//   - A cue's name is drawn on a plate inside the cue and never leaves it
//     (standing difference 1): it is cut with "…" to the room the cue has,
//     and with fewer than MIN_CHARS characters left it is not drawn at all.
//     A cut name is "tipped": the whole name is shown on hover and focus,
//     and in the panel. An act's name the same, along the top.
//   - The ruler's step is the first of STEPS whose marks are at least
//     MIN_TICK px apart at this zoom.
//   - Zoom is view state (it sends nothing): the seconds of the show per
//     pixel follow from the room the timeline has and a factor, from 1 (the
//     whole show fits) up to the most that leaves a second MAX_PPS px wide.

/** A cue as the timeline needs it (ShowViewCue). */
export interface TimelineCue {
  key: string;
  name: string;
  at: number;
  /** When it ends as it plays (0 or not past at: it runs to the timeline's end). */
  end: number;
  fadeIn: number;
  fadeOut: number;
  /** The area it plays on, "" for the show's whole place. */
  place: string;
}

/** An act: a named span of the show's time (ShowViewAct). */
export interface TimelineAct {
  key: string;
  name: string;
  at: number;
  end: number;
}

/** A row's definition: Everything, or a zone. place is what a cue dropped on the row is put on ("" for the show's whole place). */
export interface RowDef {
  id: string;
  name: string;
  place: string;
}

/** What of the site the rows are made from (api Site). */
export interface SitePart {
  everything: string;
  zones: readonly { id: string; name: string; place: string }[] | null;
  places: readonly { id: string; zone?: string | undefined; zones: readonly string[] | null; everything?: boolean | undefined }[] | null;
}

export const EVERYTHING = 'everything';

/** The height of one lane of cues, its plate included, and the room above and below a row's lanes. */
export const LANE = 30;
export const CUE_H = 26;
export const ROW_PAD = 6;
/** The least a row is drawn (d-show's rows). */
export const ROW_MIN = 44;
/** The narrowest a cue is drawn, so it can be seen, pointed at and focused. */
export const MIN_W = 10;
/** Between two cues of one lane, as drawn. */
export const GAP = 2;
/**
 * The least a cue's button is wide, to be pointed at (the desk's 24 px target; review 2, S2): a cue drawn narrower
 * keeps its real length drawn, and its button reaches out evenly on both sides to this width. A row's lanes are laid
 * out by these reaches, so no two buttons of a row overlap.
 */
export const HIT_W = 24;
/** The gap kept between a name run on past its cue and the next cue in its lane (FX4b, TB28): room for the measure, which
 * runs a few px short of the drawn plate (seen: 2.5 px over at 4). */
export const NAME_GAP = 10;

/** A label's plate: its room on each side inside the cue, and the fewest characters drawn before it is left out. */
export const PLATE_PAD = 8;
export const MIN_CHARS = 3;
/** Ruler marks at least this far apart. */
export const MIN_TICK = 72;
export const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600] as const;
/** The most a second is drawn wide, at the deepest zoom. */
export const MAX_PPS = 240;
/** A show that never ends is drawn this long past its last moment. */
export const OPEN_TAIL = 30;

/** rowsOf is the timeline's rows: Everything, then each zone in the site's order. */
export function rowsOf(site: SitePart, everythingName: string): RowDef[] {
  const rows: RowDef[] = [{ id: EVERYTHING, name: everythingName, place: '' }];
  for (const z of site.zones ?? []) rows.push({ id: z.id, name: z.name, place: z.place });
  return rows;
}

/** rowOf is the row a cue on place sits in. */
export function rowOf(site: SitePart, place: string): string {
  if (place === '' || place === site.everything) return EVERYTHING;
  const zone = (site.zones ?? []).find((z) => z.place === place);
  if (zone) return zone.id;
  const p = (site.places ?? []).find((x) => x.id === place);
  if (!p || p.everything) return EVERYTHING;
  const zs = p.zones ?? (p.zone ? [p.zone] : []);
  if (zs.length === 1 && (site.zones ?? []).some((z) => z.id === zs[0])) return zs[0] as string;
  return EVERYTHING;
}

/** spanOf is how long the timeline is drawn: the show's length, or for a show that never ends, past its last moment. */
export function spanOf<C extends Pick<TimelineCue, 'at' | 'end'>, A extends Pick<TimelineAct, 'at' | 'end'>>(length: number, cues: readonly C[], acts: readonly A[]): number {
  if (length > 0) return length;
  let last = 0;
  for (const c of cues) last = Math.max(last, c.at, c.end);
  for (const a of acts) last = Math.max(last, a.at, a.end);
  return last + OPEN_TAIL;
}

/** fitPps is the zoom at which the whole span fits the room. */
export function fitPps(room: number, span: number): number {
  return Math.max(room, 1) / Math.max(span, 1);
}

/** The zoom factors over fitting the whole show, from the whole show to the deepest. */
export const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128] as const;

/** zooms is the factors usable for this span and room: up to the first that draws a second MAX_PPS wide. */
export function zooms(room: number, span: number): number[] {
  const fit = fitPps(room, span);
  const out: number[] = [];
  for (const z of ZOOMS) {
    out.push(z);
    if (fit * z >= MAX_PPS) break;
  }
  return out;
}

/** zoomStep is the factor one step in or out from z (dir +1 in, -1 out), kept within zooms. */
export function zoomStep(room: number, span: number, z: number, dir: 1 | -1): number {
  const all = zooms(room, span);
  if (dir > 0) return all.find((x) => x > z) ?? (all[all.length - 1] as number);
  return [...all].reverse().find((x) => x < z) ?? (all[0] as number);
}

/** stepOf is the ruler's step at pps: the first whose marks are MIN_TICK apart. */
export function stepOf(pps: number): number {
  for (const s of STEPS) if (s * pps >= MIN_TICK) return s;
  return STEPS[STEPS.length - 1] as number;
}

/** clock writes seconds of a show as the editor does: 0:00, 1:05, 1:05.4 when tenths are asked for, 1:02:05 past an hour. */
export function clockText(sec: number, tenths = false): string {
  const t = Math.max(0, sec);
  const whole = Math.floor(t + 1e-6);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, '0');
  const tail = tenths ? '.' + String(Math.min(9, Math.floor((t - whole) * 10 + 1e-6))) : '';
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}${tail}` : `${m}:${ss}${tail}`;
}

/** A name as it fits a room: the text drawn, and whether it was cut (or left out), so the whole is tipped. */
export interface Label {
  text: string | null;
  cut: boolean;
}

/**
 * fit is a name cut to room px with "…" (measure gives a text's width): the
 * whole when it fits, cut keeping at least MIN_CHARS characters, else none.
 */
export function fit(name: string, room: number, measure: (s: string) => number): Label {
  if (measure(name) <= room) return { text: name, cut: false };
  const chars = [...name];
  for (let n = chars.length - 1; n >= MIN_CHARS; n--) {
    const t = chars.slice(0, n).join('').trimEnd() + '…';
    if (measure(t) <= room) return { text: t, cut: true };
  }
  return { text: null, cut: true };
}

export interface RowBox extends RowDef {
  y: number;
  height: number;
  lanes: number;
}

export interface CueBox {
  key: string;
  row: string;
  lane: number;
  /** Left edge and width as drawn (at least MIN_W). */
  x: number;
  w: number;
  /** Its button's left edge and width: the drawn box, reaching out to HIT_W when narrower (no two of a row overlap). */
  hitX: number;
  hitW: number;
  y: number;
  h: number;
  /** The fades' slopes, in px, each within the drawn width. */
  fadeIn: number;
  fadeOut: number;
  label: Label;
}

export interface ActBox {
  key: string;
  x: number;
  w: number;
  label: Label;
}

export interface Tick {
  x: number;
  text: string;
}

export interface Layout {
  pps: number;
  /** The span drawn, in seconds, and its width in px. */
  span: number;
  width: number;
  rows: RowBox[];
  cues: CueBox[];
  acts: ActBox[];
  ticks: Tick[];
  /** The rows' whole height. */
  height: number;
}

export interface LayoutInput {
  rows: readonly RowDef[];
  site: SitePart;
  cues: readonly TimelineCue[];
  acts: readonly TimelineAct[];
  /** The show's length as it plays (0: it never ends). */
  length: number;
  pps: number;
  measure: (s: string) => number;
  /**
   * Where each cue was in the layout drawn before (FX4, T23): a cue keeps its row's lane while it still fits there, so
   * adding or taking out one cue moves no other; a cue new, moved to another row, or no longer fitting its lane takes
   * the first lane free for it. Without it, the cues are packed afresh (by start).
   */
  prev?: ReadonlyMap<string, { row: string; lane: number }> | undefined;
  /**
   * The least span drawn: the editor's scale, so the rows, the ruler and the room to drop a look in are as wide as the
   * scale shown, whatever the show's length (FX4, T22; review 1, M5).
   */
  minSpan?: number | undefined;
}

/** reachOf is a cue's button for its drawn box: the box, or HIT_W wide around its middle. */
export function reachOf(x: number, w: number): { hitX: number; hitW: number } {
  if (w >= HIT_W) return { hitX: x, hitW: w };
  return { hitX: x + (w - HIT_W) / 2, hitW: HIT_W };
}

/** layout places every cue, act and mark of the timeline. */
export function layout(i: LayoutInput): Layout {
  const span = Math.max(spanOf(i.length, i.cues, i.acts), i.minSpan ?? 0);
  const pps = i.pps;
  const width = Math.ceil(span * pps);
  const xOf = (t: number) => Math.round(Math.min(Math.max(t, 0), span) * pps);

  // Each row's cues into lanes: by start, then the longer first, then their order in the show.
  const byRow = new Map<string, { c: TimelineCue; i: number; x: number; w: number }[]>();
  for (const r of i.rows) byRow.set(r.id, []);
  i.cues.forEach((c, n) => {
    const row = rowOf(i.site, c.place);
    const list = byRow.get(row) ?? byRow.get(EVERYTHING);
    if (!list) return;
    const x = xOf(c.at);
    const end = c.end > c.at ? c.end : span;
    const w = Math.max(xOf(end) - x, MIN_W);
    list.push({ c, i: n, x, w });
  });
  const placed = new Map<string, { row: string; lane: number; x: number; w: number; hitX: number; hitW: number }>();
  const lanesOf = new Map<string, number>();
  for (const [row, list] of byRow) {
    list.sort((a, b) => a.x - b.x || b.w - a.w || a.i - b.i);
    // Each lane's buttons as placed: a cue fits a lane when its button keeps GAP from every one there.
    const lanes: { from: number; to: number }[][] = [];
    const fits = (lane: number, hitX: number, hitW: number) => (lanes[lane] ?? []).every((o) => hitX + hitW + GAP <= o.from || o.to + GAP <= hitX);
    const put = (it: (typeof list)[number], lane: number, hitX: number, hitW: number) => {
      while (lanes.length <= lane) lanes.push([]);
      lanes[lane]?.push({ from: hitX, to: hitX + hitW });
      placed.set(it.c.key, { row, lane, x: it.x, w: it.w, hitX, hitW });
    };
    // First, every cue where it was, while it still fits there (T23); then the rest, each in the first lane free.
    const rest: typeof list = [];
    for (const it of list) {
      const was = i.prev?.get(it.c.key);
      const { hitX, hitW } = reachOf(it.x, it.w);
      if (was && was.row === row && fits(was.lane, hitX, hitW)) put(it, was.lane, hitX, hitW);
      else rest.push(it);
    }
    for (const it of rest) {
      const { hitX, hitW } = reachOf(it.x, it.w);
      let lane = 0;
      while (!fits(lane, hitX, hitW)) lane++;
      put(it, lane, hitX, hitW);
    }
    lanesOf.set(row, Math.max(lanes.length, 1));
  }

  const rows: RowBox[] = [];
  let y = 0;
  for (const r of i.rows) {
    const lanes = lanesOf.get(r.id) ?? 1;
    const height = Math.max(ROW_MIN, lanes * LANE + 2 * ROW_PAD);
    rows.push({ ...r, y, height, lanes });
    y += height;
  }
  const rowAt = new Map(rows.map((r) => [r.id, r]));

  // The room a cue's name may run on into (FX4b, TB28; choice 9): its own lane, up to the next cue there (its reach)
  // or the timeline's end; never over another cue.
  const byLane = new Map<string, { x: number; hitX: number }[]>();
  for (const p of placed.values()) {
    const k = `${p.row}\u0000${p.lane}`;
    const list = byLane.get(k) ?? [];
    list.push({ x: p.x, hitX: p.hitX });
    byLane.set(k, list);
  }
  const runRoom = (p: { row: string; lane: number; x: number; w: number }) => {
    const next = (byLane.get(`${p.row}\u0000${p.lane}`) ?? []).map((o) => o.hitX).filter((x) => x > p.x);
    const end = next.length ? Math.min(...next) - NAME_GAP : width;
    return Math.max(p.w, end - p.x);
  };

  const cues: CueBox[] = [];
  for (const c of i.cues) {
    const p = placed.get(c.key);
    if (!p) continue;
    const r = rowAt.get(p.row) as RowBox;
    // The lanes sit in the middle of a row taller than they need.
    const top = r.y + Math.round((r.height - r.lanes * LANE) / 2) + p.lane * LANE + Math.round((LANE - CUE_H) / 2);
    const len = Math.max(p.w, 1);
    let fi = Math.round(Math.max(c.fadeIn, 0) * pps);
    let fo = Math.round(Math.max(c.fadeOut, 0) * pps);
    if (fi + fo > len) {
      const k = len / (fi + fo);
      fi = Math.floor(fi * k);
      fo = Math.floor(fo * k);
    }
    cues.push({ key: c.key, row: p.row, lane: p.lane, x: p.x, w: p.w, hitX: p.hitX, hitW: p.hitW, y: top, h: CUE_H, fadeIn: fi, fadeOut: fo, label: fit(c.name, runRoom(p) - 2 * PLATE_PAD, i.measure) });
  }

  const acts: ActBox[] = i.acts.map((a) => {
    const x = xOf(a.at);
    const end = a.end > a.at ? a.end : span;
    const w = Math.max(xOf(end) - x, 1);
    return { key: a.key, x, w, label: fit(a.name, w - 2 * PLATE_PAD, i.measure) };
  });

  const step = stepOf(pps);
  const ticks: Tick[] = [];
  for (let t = 0; t <= span + 1e-9; t += step) ticks.push({ x: xOf(t), text: clockText(t) });

  return { pps, span, width, rows, cues, acts, ticks, height: y };
}

/** overlaps lists the pairs of drawn boxes that cover each other (the test's and the rendered read's rule). */
export function overlaps(boxes: readonly { key: string; x: number; w: number; y: number; h: number }[]): [string, string][] {
  const out: [string, string][] = [];
  for (let a = 0; a < boxes.length; a++) {
    for (let b = a + 1; b < boxes.length; b++) {
      const p = boxes[a] as (typeof boxes)[number];
      const q = boxes[b] as (typeof boxes)[number];
      if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) out.push([p.key, q.key]);
    }
  }
  return out;
}

/** timeAt is the moment of the show at px (from the timeline's left edge), within the span. */
export function timeAt(px: number, pps: number, span: number): number {
  return Math.min(Math.max(px / Math.max(pps, 1e-9), 0), span);
}

/** parseClock reads a typed time ("1:05.4", "65", "1:02:05"; "0:00" is 0) as seconds in tenths, or null. */
export function parseClock(s: string): number | null {
  const v = s.trim();
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(v)) return null;
  const parts = v.split(':');
  let t = 0;
  for (const p of parts) t = t * 60 + Number(p);
  if (parts.length > 1 && parts.slice(1).some((p) => Number(p) >= 60)) return null;
  return Number.isFinite(t) ? Math.round(t * 10) / 10 : null;
}

/**
 * cueNameFor is a new cue's name: the look's name, or with " 2", " 3" … the
 * first that no cue of the show has (the server refuses a name taken, and a
 * dot; a cue's name is at most 60 characters).
 */
export function cueNameFor(look: string, taken: readonly string[]): string {
  const base = look.replace(/\./g, '').trim().slice(0, 55).trim() || 'Cue';
  const have = new Set(taken);
  if (!have.has(base)) return base;
  for (let n = 2; ; n++) if (!have.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * scrollToStart is where the rows are scrolled sideways to bring a cue just added or moved into view (FX4b, TB21), or
 * null to leave them: its start in view leaves them (a cue longer than the view runs off its right edge, as a longer
 * show does); else its start comes to a quarter of the way in, so what comes before it stays in sight. x0 is the cue's
 * start and left the scroll, in the rows' px; view is the rows' visible width; margin the edge kept clear.
 */
export function scrollToStart(x0: number, left: number, view: number, margin = 16): number | null {
  if (x0 >= left + margin && x0 <= left + view - margin) return null;
  return Math.max(0, Math.round(x0 - view / 4));
}
