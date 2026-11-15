// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Health says (slices W1 and W4): the words and figures of the
// needs-you cards, the four tiles, and each tile's detail, from the health
// topic (slice E5) and the site document. Pure, so node --test runs it
// (health.test.ts); the phone's and the desk's screens only draw it.
//
// Two rules hold everything here (decision 20, and E5's "never dark"):
//
//   - Nothing says a light is dark because its controller stopped
//     answering. A controller that does not answer may still be showing
//     frames, holding the last one or running its own fallback, so its
//     strips are "Strips it feeds", with "Light state unknown", and its
//     figures are its last ones, marked "then", with their age.
//   - Figures are what the engine measured or estimated, never a
//     prediction: power is the output stage's estimate of what it sends,
//     frames are counted.
//
// Nothing here changes the lights. The one command the detail offers,
// "Expected to be off" (controller.mark_off), is a note for Glowstack: it
// switches nothing and sends nothing to a controller.

import type { ControllerHealth as WireController, Health as WireHealth, MinuteFrames, Need, Site } from '../api/types.gen.ts';

/** Solid is a wire type with every list present: the wire may send null for an empty one. */
export type Solid<T> = [T] extends [readonly (infer U)[] | null] ? Solid<U>[] : T extends object ? { [K in keyof T]: Solid<T[K]> } : T;
export type Health = Solid<WireHealth>;
export type ControllerHealth = Solid<WireController>;
type Draw = NonNullable<WireController['power']>;

const draw = (d: Draw | null): Solid<Draw> | null => (d ? { ...d, outputs: d.outputs ?? [], strips: d.strips ?? [] } : null);

/** solid is the health topic with every list present, the one shape the rest of this file reads. */
export function solid(h: WireHealth): Health {
  return {
    needs: h.needs ?? [],
    controllers: (h.controllers ?? []).map((c) => ({
      ...c, notes: c.notes ?? [], problems: c.problems ?? [], strips: c.strips ?? [], power: draw(c.power),
      last: c.last ? { ...c.last, power: draw(c.last.power) } : null,
    })),
    unassigned: { ...h.unassigned, strips: h.unassigned.strips ?? [] },
    strips: (h.strips ?? []).map((x) => ({ ...x, strips: x.strips ?? [] })),
    frames: { ...h.frames, hour: h.frames.hour ?? [] },
  };
}

export type State = ControllerHealth['state'];
import { TILE_NAMES, tileOf, type Tile } from '../app/routes.ts';
import type { MARKS } from '../kit/marks.ts';

export { TILE_NAMES, tileOf, type Tile };
export type Condition = 'working' | 'not_wired' | 'repair' | 'replace';

/** The four tiles, in the order the Workshop draws them. */
export const TILES: readonly Tile[] = ['controllers', 'frames', 'power', 'strips'];


/** The words of each state: its mark in a key, and a controller's line. Four shapes, so they part in grayscale. */
/**
 * NOT_LATELY is an answering controller whose lit strips are not known (lit null: no sample since the house changed, or
 * sampling stopped), in one phrase for every surface: its line, the tile, the key (FX3a review 2, M4). No fifth shape.
 */
export const NOT_LATELY = 'Answering; what it is sent hasn’t been measured lately';

/** notLately is whether a controller answers with a strip that could be lit and what is lit is not known. */
export const notLately = (c: Pick<ControllerHealth, 'state' | 'working' | 'lit'>): boolean => c.state === 'idle' && c.working > 0 && c.lit === null;

/** keyWords is a state's entry in a key: idle's says the unknown too while a controller on the screen is (M4). */
export function keyWords(s: State, anyNotLately: boolean): string {
  return s === 'idle' && anyNotLately ? `${STATE_WORDS.idle}, or what it is sent hasn’t been measured lately` : STATE_WORDS[s];
}

export const STATE_WORDS: Readonly<Record<State, string>> = {
  not_answering: 'Not answering',
  lighting: 'Lighting strips',
  idle: 'Answering, idle',
  powered_off: 'Powered off',
};

/** The states in the order a list and a key give them: not answering first, then lighting, idle, powered off. */
export const STATE_ORDER: readonly State[] = ['not_answering', 'lighting', 'idle', 'powered_off'];

export const CONDITION_WORDS: Readonly<Record<Condition, string>> = {
  working: 'Working',
  not_wired: 'Not wired yet',
  repair: 'Needs repair',
  replace: 'To be replaced',
};

// ---- numbers as a person reads them ----

const n = (x: number) => x.toLocaleString('en-US');
/** perSecond is a rate of frames in words: "1 frame a second", else "N frames a second". */
export const perSecond = (x: number) => `${n(x)} ${x === 1 ? 'frame' : 'frames'} a second`;

/** amps writes a current: "2.4 A", "11 A", "0 A"; a tenth of an amp, no ".0". */
export function amps(ma: number): string {
  const a = Math.round(ma / 100) / 10;
  return `${a.toLocaleString('en-US', { maximumFractionDigits: 1 })} A`;
}

/** ampsOf writes a current against a limit: "25 of 30 A". */
export function ampsOf(ma: number, max: number): string {
  return `${amps(ma).slice(0, -2)} of ${amps(max)}`;
}

/** age writes how long ago, or for how long: "less than a minute", "4 min", "2 h 5 min", "3 days". */
export function age(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 day' : `${d} days`;
}

/** clock writes a time of day: "9:37 pm". */
export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(' AM', ' am').replace(' PM', ' pm');
}

const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;

/**
 * nameList writes names for a line that wraps between names only: up to
 * six whole, else the first five and "and N more". Each item is one name,
 * kept whole by the screen (a nowrap span); the separators are their own.
 */
export function nameList(names: readonly string[]): { names: string[]; more: number } {
  if (names.length <= 6) return { names: [...names], more: 0 };
  return { names: names.slice(0, 5), more: names.length - 5 };
}

// ---- the tiles ----

export interface ControllersTile {
  lighting: number;
  of: number;
  /** Each controller's mark, in the list's order. */
  marks: State[];
  /** "2 lighting · 1 idle · 1 not measured lately · 3 off", naming only the states some controller is in. */
  line: string;
  /** How many answering controllers' lit strips are not known (NOT_LATELY). */
  unknown: number;
}

const TILE_STATE: Readonly<Record<State, string>> = { not_answering: 'not answering', lighting: 'lighting', idle: 'idle', powered_off: 'off' };

export function controllersTile(h: Health): ControllersTile {
  const cs = h.controllers;
  // An idle controller whose lit strips are not known is counted apart, in words (FX3a review 2, M4).
  const unknown = cs.filter(notLately).length;
  const count = (s: State) => cs.filter((c) => c.state === s).length - (s === 'idle' ? unknown : 0);
  const parts = STATE_ORDER.flatMap((s) => [
    ...(count(s) > 0 ? [`${count(s)} ${TILE_STATE[s]}`] : []),
    ...(s === 'idle' && unknown > 0 ? [`${unknown} not measured lately`] : []),
  ]);
  return { lighting: cs.filter((c) => c.state === 'lighting').length, of: cs.length, marks: cs.map((c) => c.state), line: parts.join(' · ') || 'No controllers yet', unknown };
}

export interface FramesTile {
  fps: number;
  /** The last hour, a minute a point, for the tile's line; empty before the first minute. */
  hour: MinuteFrames[];
  line: string;
}

/**
 * framesTile is the Frames tile (FX3a, WS2): the house's rate, and the controllers' slow sends over the window with their
 * share of what was sent (review 1, M3), never the house's own figure.
 */
export function framesTile(h: Health): FramesTile {
  let late = 0;
  let sent = 0;
  for (const c of h.controllers) {
    late += c.frames?.late_hour ?? 0;
    sent += c.frames?.sent_hour ?? 0;
  }
  const many = h.needs.some((x) => x.kind === 'late_frames');
  return { fps: h.frames.fps, hour: h.frames.hour, line: `Last hour · ${slowWords(late, sent, many).replace(/^No/, 'no')}` };
}

export interface PowerTile {
  /** No figures: the config does not say what a light draws, or no controller with a supply answers. */
  known: boolean;
  drawnMA: number;
  maxMA: number;
  /** The share of the supplies' limit drawn, 0 to 1. */
  share: number;
  held: number;
  line: string;
}

export function powerTile(h: Health): PowerTile {
  let drawn = 0;
  let max = 0;
  let held = 0;
  let known = false;
  for (const c of h.controllers) {
    if (!c.power?.known) continue;
    known = true;
    drawn += c.power.drawn_ma;
    max += c.power.max_ma;
    if (c.power.held) held++;
  }
  const line = !known
    ? 'No figures: the config files do not say what a light draws'
    : held === 0
      ? 'No supply at its limit'
      : held === 1
        ? 'One supply at its limit'
        : `${n(held)} supplies at their limit`;
  return { known, drawnMA: drawn, maxMA: max, share: max > 0 ? Math.min(1, drawn / max) : 0, held, line };
}

export interface StripsTile {
  working: number;
  of: number;
  /** Each condition that has strips, with how many, in the topic's order. */
  parts: { condition: Condition; strips: number }[];
  line: string;
}

export function stripsTile(h: Health): StripsTile {
  const parts = h.strips.map((s) => ({ condition: s.condition, strips: s.strips.length }));
  const of = parts.reduce((a, p) => a + p.strips, 0);
  const working = parts.find((p) => p.condition === 'working')?.strips ?? 0;
  const words: Record<Condition, string> = { working: 'working', not_wired: 'not wired yet', repair: 'need repair', replace: 'to be replaced' };
  const line = parts.map((p) => `${n(p.strips)} ${p.condition === 'repair' && p.strips === 1 ? 'needs repair' : words[p.condition]}`).join(' · ');
  return { working, of, parts, line: line || 'No strips yet' };
}

// ---- needs ----

export interface NeedCard {
  /** What, as the engine names it: "Awning is not answering". */
  title: string;
  /** How much and where. */
  detail: string;
  /** Where the card leads: a tile's detail with its row open. */
  to: string;
  kind: Need['kind'];
}

/** rowFor is a tile's detail, with one row open. */
export function rowFor(tile: Tile, row: string | null): string {
  return `workshop/health/${tile}${row ? `?row=${encodeURIComponent(row)}` : ''}`;
}

/**
 * setupLine is what is still to set up, said under "Nothing needs you." so that line is read as "no fault" and not as
 * "nothing left to do" (FX3a, WS26): strips not wired yet, and a config with no power figures. Null when nothing is
 * left. It opens the detail that lists it: the Strips detail on "Not wired yet", or Power.
 */
export function setupLine(h: Health): { text: string; to: string } | null {
  const notWired = h.strips.find((s) => s.condition === 'not_wired')?.strips.length ?? 0;
  const noFigures = h.controllers.length > 0 && h.controllers.every((c) => !(c.power ?? c.last?.power)?.known);
  const parts = [notWired > 0 ? `${plural(notWired, 'strip', 'strips')} not wired yet` : null, noFigures ? 'no power figures in the config files' : null].filter(Boolean);
  if (parts.length === 0) return null;
  return { text: `Still to set up: ${parts.join(' · ')}`, to: notWired > 0 ? rowFor('strips', 'not_wired') : rowFor('power', null) };
}

/** noController is the design's words for the strips no controller feeds, where controllers are the subject (Health, both devices; FX3a, WS50). */
export function noController(strips: number): string {
  return `${plural(strips, 'strip has', 'strips have')} no controller yet`;
}

export function needCard(need: Need, h: Health, site: Site | null, now: number): NeedCard {
  const c = h.controllers.find((x) => x.id === need.controller);
  let detail = '';
  let row: string | null = need.controller ?? null;
  switch (need.kind) {
    case 'not_answering': {
      const since = need.since ? Date.parse(need.since) : null;
      const last = c?.last_answered ? Date.parse(c.last_answered) : null;
      detail = [since !== null ? `For ${age(now - since)}` : null, last !== null ? `last answered ${clock(last)}` : 'not answered since Glowstack started']
        .filter(Boolean)
        .join(' · ');
      break;
    }
    case 'at_limit':
      detail = c?.power ? `Draws ${ampsOf(c.power.drawn_ma, c.power.max_ma)} · its supply holds it back` : 'Its supply holds it back';
      break;
    case 'light_out': {
      const s = need.strip !== undefined ? site?.strips?.[need.strip] : undefined;
      detail = s ? `On ${s.name} · recorded by Calibrate` : 'Recorded by Calibrate';
      // Strips opens on the strip's condition, whose row lists it.
      row = s?.condition ?? null;
      break;
    }
    case 'settings':
      detail = c?.problems.length ? c.problems.join(' · ') : 'Its last check found settings Glowstack does not expect';
      break;
    case 'late_frames':
      // What, how much, where (FX3a, WS2): its slow sends over the window, and it opens Frames on its row. It is the
      // hour's history, not a reading of now: it clears as that hour passes (review 1, M3, N1).
      detail = c?.frames ? `${slowWords(c.frames.late_hour, c.frames.sent_hour, false)} in about the last hour · it clears as that hour passes` : 'Its sends took longer than its frame time';
      break;
  }
  return { title: need.text, detail, to: rowFor(need.tile, row), kind: need.kind };
}

// ---- a controller ----

/** stripNames are a controller's strips by name, in the site's order. */
export function stripNames(c: Pick<ControllerHealth, 'strips'>, site: Site | null): string[] {
  return c.strips.map((k) => site?.strips?.[k]?.name ?? `Strip ${k + 1}`);
}

/** stateLine is a controller's second line: its state in words, and the notes on it. */
export function stateLine(c: ControllerHealth, now: number): string {
  const parts: string[] = [];
  switch (c.state) {
    case 'not_answering': {
      const since = c.since ? Date.parse(c.since) : null;
      parts.push(since !== null ? `Not answering for ${age(now - since)}` : 'Not answering');
      break;
    }
    case 'lighting': {
      // The strips Glowstack sends a light lit now, never the strips recorded as working (FX3a, WS1).
      parts.push(`Lighting ${plural(c.lit ?? 0, 'strip', 'strips')}`);
      break;
    }
    case 'idle':
      // Answering, and sent nothing lit; while what it is sent lit is not known (no sample since the house changed, or
      // sampling stopped: lit is null), it says so (decision 20; FX3a review 1, M4).
      parts.push(notLately(c) ? NOT_LATELY : c.lit === 0 && c.working > 0 ? 'Answering, nothing lit' : 'Answering, idle');
      if (c.strips.length === 0) parts.push('no strips connected');
      else if (c.working === 0) parts.push('no strip of its own lights yet');
      break;
    case 'powered_off':
      parts.push('Powered off');
      parts.push(c.why === 'expected' ? 'expected' : 'no strip of its own lights yet');
      break;
  }
  if (c.notes.includes('expected_off')) parts.push('expected to be off');
  if (c.notes.includes('rebooted')) parts.push(c.reboots === 1 ? 'restarted once' : `restarted ${n(c.reboots)} times`);
  if (c.notes.includes('not_sent') && c.state !== 'powered_off') parts.push('not sent to');
  return parts.join(' · ');
}

/** stateLineFor is a controller's line by its id in the health topic: its stateLine, the one line every screen gives (Health and Wiring), or "Not known yet" before health arrives. */
export function stateLineFor(health: Health | null, id: string, now: number): string {
  const c = health?.controllers.find((x) => x.id === id);
  return c ? stateLine(c, now) : 'Not known yet';
}

export interface RowValue {
  text: string;
  /** The bolt: its supply holds it back. */
  held: boolean;
  /** The figure is from before (a controller not answering): "then". */
  then: boolean;
}

/** controllerValue is a controller's figure at the row's end: power now, its last power and age, or nothing. */
export function controllerValue(c: ControllerHealth, now: number): RowValue | null {
  if (c.state === 'powered_off') return null;
  if (c.state === 'not_answering') {
    const p = c.last?.power;
    if (!c.last || !p?.known) return null;
    return { text: `${amps(p.drawn_ma)}, ${age(now - Date.parse(c.last.at))} ago`, held: false, then: true };
  }
  if (!c.power?.known) return null;
  return { text: c.power.max_ma > 0 ? ampsOf(c.power.drawn_ma, c.power.max_ma) : amps(c.power.drawn_ma), held: c.power.held, then: false };
}

export interface Line {
  label: string;
  value: string;
  /** A bar under the line, 0 to 1, held back or not. */
  bar?: { share: number; held: boolean };
  /** The value is a list of names, kept whole and wrapped between them. */
  names?: { names: string[]; more: number };
  /** Amber words: a figure that is not now. */
  quiet?: boolean;
  /** Help text: a sentence or two under the row, ordinary weight, left-aligned, not a figure (FX3a, WS25). */
  help?: boolean;
  /** Where a setting is made: under the help, quieter, headed WHERE_SET, with the files' names (FX6a, WT7). */
  where?: boolean;
  /** A list of strips, as rows, grouped by place when long (FX3a, WS19); i is the strip's place in the row's strips. */
  list?: StripList;
}

/** A condition's strips as a list (FX3a, WS19): groups of rows in the house's order, a group named by its place when the list is grouped. */
export type StripList = { name: string | null; items: { name: string; i: number }[] }[];

/** STRIP_LIST_PLAIN is how many strips one list holds before it is grouped by place. */
export const STRIP_LIST_PLAIN = 12;

/**
 * stripList is a condition's strips as rows in the house's order (the site's order of strips), never a paragraph
 * (FX3a, WS19): one group when it is short, else grouped by each strip's place, in the order the places first come.
 */
/**
 * placeRung is a strip's place: the smallest named place on its ladder that holds it, never a group, its zone's own place
 * or Everything. A place made of exactly this strip shares the strip's own rung and is its place; the strip's own rung
 * with no place is not. Which is which is the rung's identity (named), never its name (FX3a, WS30; review 1, S3). Null
 * when it is in no place but its zone. The Views' card and Health's grouped lists both read it.
 */
export function placeRung(site: Pick<Site, 'strips' | 'groups' | 'zones'> | null, strip: number): { place: string; name: string } | null {
  const s = site?.strips?.[strip];
  if (!s) return null;
  const groups = new Set((site?.groups ?? []).map((g) => g.id));
  const zonePlace = site?.zones?.find((z) => z.id === s.zone)?.place;
  const r = (s.ladder ?? []).find((x) => !x.everything && x.place !== zonePlace && !groups.has(x.place) && (!x.strip || x.named));
  return r ? { place: r.place, name: r.name } : null;
}

export function stripList(strips: readonly number[], site: Pick<Site, 'strips' | 'groups' | 'zones'> | null): StripList {
  const items = strips.map((k, i) => ({ k, i, name: site?.strips?.[k]?.name ?? `Strip ${k + 1}` })).sort((a, b) => a.k - b.k);
  if (items.length <= STRIP_LIST_PLAIN) return [{ name: null, items: items.map(({ name, i }) => ({ name, i })) }];
  const out: StripList = [];
  for (const it of items) {
    // Grouped by its place, by the rule the strip's card says it with (S3), or by its zone where it has no other.
    const s = site?.strips?.[it.k];
    const place = placeRung(site, it.k)?.name ?? site?.zones?.find((z) => z.id === s?.zone)?.name ?? 'In no place';
    let g = out.find((x) => x.name === place);
    if (!g) out.push((g = { name: place, items: [] }));
    g.items.push({ name: it.name, i: it.i });
  }
  return out;
}

/** outputsOf is how many outputs a controller has, from the site document. */
function outputsOf(id: string, site: Site | null): number {
  return site?.controllers?.find((c) => c.id === id)?.outputs?.length ?? 0;
}

/**
 * controllerLines are a controller's open row: Power first while it is
 * held back; for one not answering, when it last answered and its figures
 * then; Sending, Board, Reached at, Lights, and the strips it feeds, with
 * "Light state unknown" where that is the truth. Nothing in it says dark.
 */
export function controllerLines(c: ControllerHealth, site: Site | null, now: number): Line[] {
  const out: Line[] = [];
  const outputs = outputsOf(c.id, site);
  if (c.state === 'not_answering' || (c.answers === false && c.state === 'powered_off')) {
    const last = c.last_answered ? Date.parse(c.last_answered) : null;
    out.push({ label: 'Last answered', value: last !== null ? `${clock(last)} · ${age(now - last)} ago` : 'Not since Glowstack started' });
    if (c.last) {
      const p = c.last.power;
      if (p?.known) out.push({ label: 'Power then', value: p.max_ma > 0 ? ampsOf(p.drawn_ma, p.max_ma) : amps(p.drawn_ma), quiet: true });
      out.push({ label: 'Sending then', value: perSecond(c.last.fps), quiet: true });
    }
  } else {
    if (c.power?.known && c.power.held) {
      out.push({ label: 'Power', value: `${ampsOf(c.power.drawn_ma, c.power.max_ma)} · held back by its supply`, bar: { share: share(c.power.drawn_ma, c.power.max_ma), held: true } });
    } else if (c.power?.known && c.power.max_ma > 0) {
      out.push({ label: 'Power', value: ampsOf(c.power.drawn_ma, c.power.max_ma) });
    }
    out.push({ label: 'Sending', value: !c.sending ? 'Not sent to' : c.frames ? perSecond(c.frames.fps) : 'Frames' });
  }
  out.push({ label: 'Board', value: c.board || 'Not known yet' });
  out.push({ label: 'Reached at', value: c.host || 'No address in the config' });
  out.push({ label: 'Lights', value: outputs > 0 ? `${n(c.lights)} on ${plural(outputs, 'output', 'outputs')}` : n(c.lights) });
  const names = stripNames(c, site);
  out.push({ label: 'Strips it feeds', value: names.length === 0 ? 'None yet' : names.join(', '), ...(names.length > 0 ? { names: nameList(names) } : {}) });
  if (c.light_unknown && c.strips.length > 0) out.push({ label: 'Their lights', value: 'Light state unknown' });
  if (c.problems.length > 0) out.push({ label: 'Settings', value: c.problems.join(' · ') });
  return out;
}

const share = (a: number, b: number) => (b > 0 ? Math.min(1, a / b) : 0);

/** The expected-to-be-off switch's words: its own line says it switches nothing (W1). */
export const MARK = {
  label: 'Expected to be off',
  says: 'Keeps it out of Needs you. It switches nothing.',
};

// ---- the four details ----

export interface Row {
  /** The row's id in the address (?row=): a controller's id, a condition. */
  id: string;
  name: string;
  /** The mark at its start: a state, or none. */
  state?: State;
  line: string;
  value: RowValue | null;
  lines: Line[];
  /** A controller's own: what the open row's switch and links act on. */
  controller?: ControllerHealth;
  /** A condition's strips, by index in the site, for the open row's links. */
  strips?: number[];
}

export interface Detail {
  tile: Tile;
  /** The figure at the top right, and its word: "1 of 6", "lighting". */
  figure: string;
  word: string;
  /** The key's states: only those on the screen. */
  key: State[];
  rows: Row[];
  /** The last row: the strips no controller feeds (Controllers), or a line for an empty list. */
  /** mark: the kit's mark for its meaning (kit/marks.ts), drawn beside a last row that is a link (FX6a, WT21). */
  last: { text: string; to: string | null; help?: string; where?: string; mark?: keyof typeof MARKS } | null;
}

/** What would supply the power figures, in the owner's terms: the setting's own name and where it is set; the app has no control for it (WS8; review 1, S1: Health says it too). */
/**
 * What would give the power figures, in the owner's words (FX3a review 1, S1; FX6a, WT7), and, in a quieter line under
 * it headed WHERE_SET, where that is set. Health's Power and the Power view say both.
 */
export const POWER_SETTING = 'Each controller needs what one of its lights draws, on each color and when idle. With that, every output’s current is worked out from what its lights show.';
export const POWER_WHERE = 'In controllers.yaml, as led_ma under each controller’s power: the milliamps one light draws on each color and idle. It is set there, not in Glowstack.';

/**
 * What a controller's slow send is (FX3a, WS2, WS25; review 1, M3): help text under its row, in the owner's words, saying
 * what the count measures and what it does not see, so that none is never read as "no stutter".
 */
export const SLOW_MEANS = 'A slow send is a frame that took Glowstack longer to send than this controller’s frame time: the gap its max_fps asks for or, with no cap, the time between the frames it is given. Only the sending is timed. A frame waiting to be sent, a frame drawn late, or a controller slow to show what it gets is not counted here, so none does not mean the lights never stuttered.';

/** PART is what a row's words are joined with: a phrase's parts, each kept whole, a line breaking only between them. */
export const PART = ' · ';

/**
 * rowWords sets a row's words for a narrow row (FX5a, WR15): the right side holds one short value, its first part; the
 * value's other parts join the line under the name, after its own. Words are kept, only placed: "Answering, nothing lit"
 * and "20 a second · no slow sends" become the line "Answering, nothing lit · no slow sends" and the value "20 a second".
 */
export function rowWords(line: string, value: string | null): { line: string[]; value: string | null } {
  const parts = value ? value.split(PART) : [];
  return { line: [...line.split(PART), ...parts.slice(1)].filter(Boolean), value: parts[0] ?? null };
}

/** shareWords is a part of a whole in words: "0.4%", "under 0.1%", "12%". */
export function shareWords(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const p = (100 * part) / whole;
  if (p > 0 && p < 0.1) return 'under 0.1%';
  return `${p < 10 ? (Math.round(p * 10) / 10).toString() : Math.round(p).toString()}%`;
}

/**
 * slowWords is a controller's slow sends over the window with their share of what was sent (FX3a, WS2; review 1, M3):
 * "No slow sends"; "3 slow sends, under 0.1% of 2,400 sent"; with need (the server made a need of it: the threshold is
 * the server's, never the screen's), "· enough to be a need". It says no verdict where no rule makes one.
 */
export function slowWords(slow: number, of: number, need: boolean): string {
  if (slow === 0) return 'No slow sends';
  return `${plural(slow, 'slow send', 'slow sends')}, ${shareWords(slow, of)} of ${n(of)} sent${need ? ' · enough to be a need' : ''}`;
}

/**
 * overWords is the house's own figure over the window (FX3a, WS23; review 1, M3): how many times its drawing ran over its
 * frame time. It is a count of times, not of frames lost (one long overrun is one), and has no rule, so no verdict.
 */
export function overWords(times: number): string {
  return times === 0 ? 'its drawing never ran over its frame time in about the last hour' : `its drawing ran over its frame time ${times === 1 ? 'once' : `${n(times)} times`} in about the last hour`;
}

export function detail(tile: Tile, h: Health, site: Site | null, now: number): Detail {
  switch (tile) {
    case 'controllers': {
      const t = controllersTile(h);
      const rows = h.controllers.map((c): Row => ({ id: c.id, name: c.name, state: c.state, line: stateLine(c, now), value: controllerValue(c, now), lines: controllerLines(c, site, now), controller: c }));
      const u = h.unassigned.strips.length;
      const last = h.controllers.length === 0
        ? { text: 'No controllers yet. They are set in the config files.', to: null }
        : u > 0
          ? { text: noController(u), to: rowFor('strips', 'not_wired'), mark: 'noController' as const }
          : null;
      return { tile, figure: `${t.lighting} of ${t.of}`, word: 'lighting', key: STATE_ORDER.filter((s) => t.marks.includes(s)), rows, last };
    }
    case 'frames': {
      const order = new Map((site?.controllers ?? []).map((c, i) => [c.id, i]));
      const sent = h.controllers.filter((c) => c.frames).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      const needy = new Set(h.needs.filter((x) => x.kind === 'late_frames').map((x) => x.controller));
      const rows = sent.map((c): Row => ({
        id: c.id, name: c.name, state: c.state, line: stateLine(c, now),
        // Closed, as the design's table has it: frames a second, and its slow sends over the window (FX3a, WS2; M3).
        value: { text: `${n(c.frames!.fps)} a second · ${c.frames!.late_hour === 0 ? 'no slow sends' : plural(c.frames!.late_hour, 'slow send', 'slow sends')}`, held: needy.has(c.id), then: false },
        lines: [
          // WS23: what a controller's rate is, against the most it takes.
          { label: 'Sent', value: `${perSecond(c.frames!.fps)}${c.frames!.max > 0 ? `, of the ${n(c.frames!.max)} it takes at most` : ''}` },
          { label: 'Slow sends, about the last hour', value: slowWords(c.frames!.late_hour, c.frames!.sent_hour, needy.has(c.id)) },
          { label: 'Slow sends mean', value: SLOW_MEANS, help: true },
          { label: 'Replaced by a newer one before sending', value: `${n(c.frames!.dropped)} since Glowstack started` },
        ],
        controller: c,
      }));
      const t = framesTile(h);
      return {
        tile, figure: `${n(t.fps)}`, word: 'a second', key: STATE_ORDER.filter((s) => sent.some((c) => c.state === s)), rows,
        // The house's own figures, named apart from the controllers' (WS2, WS23): the frames Glowstack draws a second against
        // the rate asked for, and how often its drawing ran over its frame time (review 1, M3); never a total of the rows.
        last: rows.length === 0 ? { text: 'No controller is being sent frames.', to: null } : { text: `Glowstack draws ${n(h.frames.fps)} of ${n(h.frames.target)} ${h.frames.target === 1 ? 'frame' : 'frames'} a second for the whole house · ${overWords(h.frames.late_hour)}`, to: null },
      };
    }
    case 'power': {
      const ps = h.controllers.filter((c) => c.power?.known && (c.power.max_ma > 0 || c.power.drawn_ma > 0));
      ps.sort((a, b) => Number(b.power!.held) - Number(a.power!.held) || b.power!.drawn_ma - a.power!.drawn_ma);
      const rows = ps.map((c): Row => {
        const p = c.power!;
        return {
          id: c.id, name: c.name, state: c.state, line: stateLine(c, now),
          value: { text: p.max_ma > 0 ? ampsOf(p.drawn_ma, p.max_ma) : amps(p.drawn_ma), held: p.held, then: false },
          lines: p.outputs.map((o) => ({
            label: `Output ${o.output}`,
            value: o.max_ma > 0 ? `${ampsOf(o.drawn_ma, o.max_ma)}${o.held ? ' · held back' : ''}` : amps(o.drawn_ma),
            bar: { share: share(o.drawn_ma, o.max_ma), held: o.held },
          })),
          controller: c,
        };
      });
      const t = powerTile(h);
      return {
        tile, figure: t.known ? ampsOf(t.drawnMA, t.maxMA).replace(' A', '') : '—', word: t.known ? 'amps' : 'no figures', key: [], rows,
        last: rows.length === 0 ? (t.known ? { text: 'No controller that answers has a supply limit or a draw.', to: null } : { text: t.line + '.', to: null, help: POWER_SETTING, where: POWER_WHERE }) : null,
      };
    }
    case 'strips': {
      const t = stripsTile(h);
      const rows = h.strips.map((s): Row => {
        const names = s.strips.map((k) => site?.strips?.[k]?.name ?? `Strip ${k + 1}`);
        return {
          id: s.condition, name: CONDITION_WORDS[s.condition], line: plural(s.strips.length, 'strip', 'strips'),
          value: { text: plural(s.lights, 'light', 'lights'), held: false, then: false },
          lines: [
            // What brings a strip out of this list, in the owner's words, above it (FX5a, WR27).
            ...(LEAVES[s.condition] ? [{ label: 'What brings a strip out', value: LEAVES[s.condition]!, help: true }, { label: WHERE_SET, value: CONDITION_WHERE, where: true }] : []),
            { label: 'Its strips', value: names.join(', '), list: stripList(s.strips, site) },
          ],
          strips: s.strips,
        };
      });
      return { tile, figure: `${n(t.working)} of ${n(t.of)}`, word: 'working', key: [], rows, last: rows.length === 0 ? { text: 'No strips yet. They are set in the config files.', to: null } : null };
    }
  }
}

/**
 * LEAVES is what brings a strip out of a condition's list, said above it (FX5a, WR27), as the owner's steps in order
 * (FX6a, WT7): what is done to the strip; that its condition is recorded outside Glowstack, and marked working there;
 * that the list changes when Glowstack reads its setup again. A strip is in a list because of the condition recorded
 * for it in the scene model (its run's status), so marking it working is what takes it out, and the three say so alike
 * (FX5a review 1, M3: a controller and an output, or its corners measured, do not; they are jobs of their own). No file
 * is named in the steps: CONDITION_WHERE, under them, says where this is set. A working strip's list has none.
 */
const MARKED = 'Then mark it working in the house’s model, which is changed outside Glowstack. The list changes when Glowstack reads its setup again: when it is reloaded or restarted.';

export const LEAVES: Readonly<Partial<Record<Condition, string>>> = {
  not_wired: `Wire the strip. ${MARKED} Giving it a controller and an output, if it has none, and measuring its corners in Calibrate are jobs of their own.`,
  repair: `Mend the strip. ${MARKED}`,
  replace: `Replace the strip. ${MARKED}`,
};

/** A quieter line's heading, under the steps: where the setting they name is made, for the person who makes it (WT7). */
export const WHERE_SET = 'Where this is set';

/** Where a strip's condition is recorded, said alike by the three lists, once, under the steps (FX5a review 2, C; WT7). */
export const CONDITION_WHERE = 'The house’s model is the scene file, the .glb that layout.yaml names. A strip’s condition is its run’s status there.';

/**
 * openRow is the row open when a detail opens: the address's (a needs-you
 * card's), else the only row, else none. One row is open at a time.
 */
export function openRow(d: Detail, asked: string | null | undefined): string | null {
  if (asked && d.rows.some((r) => r.id === asked)) return asked;
  return d.rows.length === 1 ? d.rows[0]!.id : null;
}

/** The words a screen may draw for a stopped controller; health.test.ts holds that none says dark. */
export const NEVER = /\bdark\b/i;
