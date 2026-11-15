// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Schedule page (slice W7; d-schedule), as rules: words about time in
// the house's own clock, the day's axis from noon to noon (23 or 25 hours
// on a clock change), which row a timed look's bar is in and its lane,
// where its name goes, what each timed look is doing in Tonight's words,
// the home-automation system's marks from the record, and the arguments
// Save sends. Pure, so node --test runs it (schedule.test.ts).
//
// Nothing here predicts light. A status says what the schedule put on and
// whether it is on (the house topic says whether it shows); a start to
// come says when it starts ("Starts at 9:30 pm"), never what will light.
// The last row is what the home-automation system did, from the record of
// what happened, never from what was planned.

import type { AutomationChange, HouseLook, ScheduleNight, ScheduleSave, Site, TimedLook, TimedLookDraft, TimedRun } from '../api/types.gen.ts';
import { joinNames } from '../app/placeLine.ts';

const HOUR = 3600_000;
const MINUTE = 60_000;

/** The house's clock: an IANA zone, always named (the schedule topic's), never this screen's own (review 1, M5). */
export type Zone = string;

/** zoneOf is the zone the schedule topic names, as Intl takes it; one Intl does not know is read as UTC, and said (zoneNote). */
export function zoneOf(name: string | null | undefined): Zone {
  if (!name) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return name;
  } catch {
    return 'UTC';
  }
}

/** zoneNote is the one line that says whose clock the page's times are, and why when it is not the house's own. */
export function zoneNote(name: string, from: 'site' | 'server' | 'server_offset'): string {
  const zone = zoneOf(name);
  if (zone !== name) return `Times are in UTC: Glowstack named a zone this screen does not know (${name}).`;
  if (from === 'site') return `Times are the house’s clock (${zone}).`;
  if (from === 'server') return `Times are Glowstack’s own clock (${zone}): no zone is set for the house.`;
  return `Times are Glowstack’s own clock as it is now (UTC${zone}): its zone has no name, so a clock change is not followed.`;
}

export interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 Sunday … 6 Saturday. */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formats = new Map<string, Intl.DateTimeFormat>();

/** wall is what the house's clock reads at ms. */
export function wall(ms: number, zone: Zone): Wall {
  const key = zone;
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
    formats.set(key, f);
  }
  const ps = f.formatToParts(new Date(ms));
  const part = (type: Intl.DateTimeFormatPartTypes) => ps.find((p) => p.type === type)?.value ?? '';
  const parts = { year: part('year'), month: part('month'), day: part('day'), hour: part('hour'), minute: part('minute'), weekday: part('weekday') };
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: WEEKDAYS.indexOf(parts.weekday ?? ''),
  };
}

/** hm writes a time of day: "5:32 pm", "midnight", "noon". */
export function hm(hour: number, minute: number): string {
  if (minute === 0 && hour === 0) return 'midnight';
  if (minute === 0 && hour === 12) return 'noon';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

/** timeOf is a moment as the house's clock reads it: "5:32 pm". */
export function timeOf(ms: number, zone: Zone): string {
  const w = wall(ms, zone);
  return hm(w.hour, w.minute);
}

const sameDay = (a: Wall, b: Wall) => a.year === b.year && a.month === b.month && a.day === b.day;

/**
 * whenOf is a moment in words about the clock, not the page: a bare time on the same calendar day as now, its
 * weekday within the week ahead or behind ("Wed at 5:32 pm"), else its date ("Tue, Nov 24 at 5:32 pm"). Never
 * "today" or "tomorrow".
 */
export function whenOf(ms: number, now: number, zone: Zone): string {
  const w = wall(ms, zone);
  const n = wall(now, zone);
  const t = hm(w.hour, w.minute);
  if (sameDay(w, n)) return t;
  if (Math.abs(ms - now) < 6 * 24 * HOUR) return `${WEEKDAYS[w.weekday]} at ${t}`;
  return `${WEEKDAYS[w.weekday]}, ${MONTHS[w.month - 1]} ${w.day} at ${t}`;
}

/** A calendar date, "2026-11-10", moved by days. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y!, m! - 1, d! + days));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

const dateWords = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y!, m! - 1, d!));
  return { weekday: WEEKDAYS[t.getUTCDay()]!, month: MONTHS[m! - 1]!, day: d! };
};

/** headOf names both ends of a page: "Tue, Nov 10, noon to Wed, noon". */
export function headOf(date: string): string {
  const a = dateWords(date);
  const b = dateWords(addDays(date, 1));
  return `${a.weekday}, ${a.month} ${a.day}, noon to ${b.weekday}, noon`;
}

export interface Tick {
  /** Where on the page, 0 to 1. */
  at: number;
  label: string;
}

/**
 * axisOf is the page's hours: a mark every two hours of the clock, placed by elapsed time from noon to noon, so
 * a page of 23 or 25 hours is drawn at the same width with the hours it has: the missing hour is absent, the
 * repeated one is there twice.
 */
export function axisOf(from: number, to: number, zone: Zone): Tick[] {
  const out: Tick[] = [];
  const span = to - from;
  if (span <= 0) return out;
  for (let t = from; t < to; t += HOUR) {
    const w = wall(t, zone);
    if (w.minute !== 0 || w.hour % 2 !== 0) continue;
    out.push({ at: (t - from) / span, label: w.hour === 12 ? 'Noon' : `${w.hour % 12 || 12} ${w.hour < 12 ? 'am' : 'pm'}` });
  }
  return out;
}

/** at is where a moment falls on the page, 0 to 1 (outside: below 0 or above 1). */
export const placeOn = (ms: number, from: number, to: number) => (ms - from) / (to - from);

/** The rows of the day: Everything, then each zone in the stack's order. */
export interface DayRow {
  /** The row's place: Everything's, or a zone's place. */
  place: string;
  name: string;
  /** A zone's count of places, for its second line. */
  places: number | null;
}

export function rowsOf(site: Site): DayRow[] {
  const ev = site.places?.find((p) => p.everything);
  return [
    { place: ev?.id ?? 'everything', name: ev?.name ?? 'Everything', places: null },
    ...(site.zones ?? []).map((z) => ({ place: z.place, name: site.places?.find((p) => p.id === z.place)?.name ?? z.name, places: z.columns?.length ?? 0 })),
  ];
}

/** rowFor is the row a timed look's bar is in: its zone's, or Everything's when its place reaches across zones. */
export function rowFor(site: Site, place: string): string {
  const ev = site.places?.find((p) => p.everything)?.id ?? 'everything';
  const zonesOf = (id: string): string[] => {
    const p = site.places?.find((x) => x.id === id);
    if (p) return p.zones ?? [];
    const g = site.groups?.find((x) => x.id === id);
    if (g) return [...new Set((g.places ?? []).flatMap(zonesOf))];
    const s = site.strips?.find((x) => x.place === id);
    return s?.zone ? [s.zone] : [];
  };
  const zones = zonesOf(place);
  if (zones.length !== 1) return ev;
  return site.zones?.find((z) => z.id === zones[0])?.place ?? ev;
}

/** A bar as the page draws it. */
export interface Bar {
  timed: string;
  row: string;
  /** Its start and end on the page, 0 to 1, cut to the page. */
  from: number;
  to: number;
  /** Runs off the page's start or end. */
  cutStart: boolean;
  cutEnd: boolean;
  kind: 'lit' | 'off' | 'missed';
  lane: number;
}

/** BARRED: the statuses a run draws a bar for. A run that does not run, or waits for a location, has none. */
const BARRED: Record<TimedRun['status'], Bar['kind'] | null> = {
  upcoming: 'lit', on: 'lit', off: 'lit', missed: 'missed', switched_off: 'off', does_not_run: null, waiting: null, unknown: null,
};

/**
 * barsOf lays the night's runs out: one bar per run with a start and end, in its row, never narrower than
 * minWidth (a share of the page), and bars that would overlap in a row (as drawn) each on a lane of their own.
 */
export function barsOf(site: Site, night: Pick<ScheduleNight, 'from' | 'to' | 'runs'>, timed: readonly Pick<TimedLook, 'id' | 'place'>[], minWidth: number): Bar[] {
  const from = Date.parse(night.from);
  const to = Date.parse(night.to);
  const bars: Bar[] = [];
  for (const r of night.runs ?? []) {
    const kind = BARRED[r.status];
    const t = timed.find((x) => x.id === r.timed);
    if (!kind || !r.start || !r.end || !t) continue;
    const a = placeOn(Date.parse(r.start), from, to);
    const b = placeOn(Date.parse(r.end), from, to);
    if (b <= 0 || a >= 1) continue;
    bars.push({ timed: r.timed, row: rowFor(site, t.place), from: Math.max(0, a), to: Math.min(1, b), cutStart: a < 0, cutEnd: b > 1, kind, lane: 0 });
  }
  bars.sort((x, y) => x.from - y.from || x.to - y.to);
  const ends = new Map<string, number[]>();
  for (const bar of bars) {
    const lanes = ends.get(bar.row) ?? [];
    const drawnTo = Math.max(bar.to, bar.from + minWidth);
    let lane = lanes.findIndex((end) => end <= bar.from);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = drawnTo;
    ends.set(bar.row, lanes);
    bar.lane = lane;
  }
  return bars;
}

/**
 * nameSpot is where a bar's name goes: on a plate inside it when it fits, after it when that is free up to the
 * next bar in its lane (or the page's end), else nowhere (it is shown on pointing and in the list). Its place is
 * written beside it only where that fits too (full), else the name alone. Widths are in pixels.
 */
export function nameSpot(bar: Pick<Bar, 'from' | 'to' | 'row' | 'lane'>, others: readonly Pick<Bar, 'from' | 'to' | 'row' | 'lane'>[], words: number, page: number, full = words): { spot: 'inside' | 'after' | 'none'; full: boolean } {
  const width = Math.max(24, (bar.to - bar.from) * page);
  const end = bar.from * page + width;
  const next = others.filter((o) => o !== bar && o.row === bar.row && o.lane === bar.lane && o.from * page >= end).reduce((m, o) => Math.min(m, o.from * page), page);
  for (const [w, isFull] of [[full, true], [words, false]] as const) {
    if (w + 16 <= width) return { spot: 'inside', full: isFull };
    if (end + 8 + w <= next) return { spot: 'after', full: isFull };
  }
  return { spot: 'none', full: false };
}

const pad = (n: number) => String(n).padStart(2, '0');
const clockOf = (at: string) => {
  const [h, m] = at.split(':').map(Number);
  return hm(h ?? 0, m ?? 0);
};

/** lengthWords writes a length as the end's control says it: "3 min", "1 h", "1 h 30 min". */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || '0 min';
}

/** lengthOf reads the server's length ("3 h", "90 min", "1.5 h") in minutes, or null. */
export function lengthOf(text: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(min|h|s)\s*$/.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  return Math.round(m[2] === 'h' ? v * 60 : m[2] === 's' ? v / 60 : v);
}

/** offsetWords writes a sunset start: "Sunset", "15 min before sunset", "1 h after sunset". */
export function offsetWords(offset: number, capital = true): string {
  if (offset === 0) return capital ? 'Sunset' : 'sunset';
  return `${lengthWords(Math.abs(offset))} ${offset < 0 ? 'before' : 'after'} sunset`;
}

/** timesOf is a timed look's times in the list: "4:30 pm to 8:00 pm", "15 min before sunset to 6:30 am", "8:00 pm, for 3 min". */
export function timesOf(d: Pick<TimedLookDraft, 'start' | 'end'>): string {
  const start = d.start.sunset !== undefined && d.start.sunset !== null ? offsetWords(d.start.sunset) : clockOf(d.start.at ?? '00:00');
  if (d.end.for) return `${start}, for ${lengthWords(lengthOf(d.end.for) ?? 0)}`;
  return `${start} to ${clockOf(d.end.at ?? '00:00')}`;
}

const ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const SHORT: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

/** daysOf writes its days: "Every day", "Mon to Thu", "Fri, Sat". */
export function daysOf(days: readonly string[] | null | undefined): string {
  const set = ORDER.filter((d) => days?.includes(d));
  if (set.length === 7) return 'Every day';
  if (set.length === 0) return 'No days';
  const idx = set.map((d) => ORDER.indexOf(d));
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
  if (run && set.length >= 3) return `${SHORT[set[0]!]} to ${SHORT[set[set.length - 1]!]}`;
  return set.map((d) => SHORT[d]).join(', ');
}

/**
 * nightNote is the line beside Days for a start between midnight and noon: its days are the calendar days it
 * starts on, drawn on the page of the night before ("Starts at 2:00 am, so Wed is the night of Tue.").
 */
export function nightNote(d: Pick<TimedLookDraft, 'start' | 'days'>): string | null {
  const at = d.start.at;
  if (!at || (d.start.sunset !== undefined && d.start.sunset !== null)) return null;
  const [h] = at.split(':').map(Number);
  if ((h ?? 12) >= 12) return null;
  const first = ORDER.find((x) => d.days?.includes(x)) ?? 'wed';
  const before = ORDER[(ORDER.indexOf(first) + 6) % 7]!;
  return `Starts at ${clockOf(at)}, so ${SHORT[first]} is the night of ${SHORT[before]}.`;
}

/** What a timed look is doing on the page shown: its words in the list, and whether they need you (amber). */
export interface Status {
  /** The panel's heading for it: "On now" only for a run that is on (review 1, M6). */
  heading: 'On now' | 'What it is doing';
  words: string;
  warn: boolean;
  /** The panel's longer line: who took it off, why it was missed, what hides it. */
  detail: string | null;
  /**
   * The start its words name ("Starts at …", "First runs …", "Next: …"), or null: the run a reader of the list takes
   * for its next one, which the panel's own first run is compared with (review 2, R2-M2: the words differ by
   * status, the moment does not).
   */
  at: string | null;
  /** The page that holds the run its words name ("First runs …", "Next: …"); the panel steps there from another. */
  day: string | null;
  /**
   * Saved (or switched on) inside its own hours, now still inside them (FX5c, WR21): the panel says why it is not on
   * (detail) and where a look is put on now. Decided by the clock, whichever page is shown (review 1, M3).
   */
  inside: boolean;
}

/**
 * The page (a noon-to-noon night, named by its first date) that holds a moment: the house clock's date then, or the
 * date before when its clock reads before noon (schedule.NightOf's rule; review 1, M2: never elapsed hours, which a
 * clock change makes 11 or 13 of).
 */
export function nightDateOf(ms: number, zone: Zone): string {
  const w = wall(ms, zone);
  const date = `${w.year}-${pad(w.month)}-${pad(w.day)}`;
  return w.hour < 12 ? addDays(date, -1) : date;
}

/** A page's date in short: "Fri, Nov 13". */
export function dayOf(date: string): string {
  const a = dateWords(date);
  return `${a.weekday}, ${a.month} ${a.day}`;
}

/**
 * statusOf is what a timed look is doing, in Tonight's words: On now; On, hidden; On, not showing; Ran 7:00 to
 * 10:00 pm; Taken off at 8:12 pm; Starts at 9:30 pm; Next: Fri at 9:30 pm; First runs Wed at 5:32 pm; Does not
 * run; Switched off; Missed; Waiting: no location. From its run on the page (the record for what ran) and the
 * house topic's look for one that is on.
 */
export function statusOf(t: TimedLook, run: TimedRun | undefined, house: readonly HouseLook[], night: Pick<ScheduleNight, 'from'>, now: number, zone: Zone, located = true): Status {
  const { inside = false, ...s } = statusWords(t, run, house, night, now, zone, located);
  const ahead = /^(First runs|Next:) /.test(s.words);
  const at = s.words.startsWith('Starts at ') ? (run?.start ?? null) : ahead ? (t.next?.start ?? null) : null;
  return { heading: t.on && run?.status === 'on' ? 'On now' : 'What it is doing', ...s, at, day: ahead && at ? nightDateOf(Date.parse(at), zone) : null, inside };
}

/** Why a look saved inside its own hours is not on (FX5c, WR21), said once, in the panel: its start in the clock's words. */
export const insideWhy = (start: string) => `Saved or switched on after its ${start} start, so it first runs at the next one.`;

/** The start of the run whose hours hold now, when it was saved or switched on after that start (the server's inside). */
function insideStart(t: TimedLook, now: number): number | null {
  const r = t.inside;
  if (!r?.start || !r.end) return null;
  const [a, b] = [Date.parse(r.start), Date.parse(r.end)];
  return now >= a && now < b ? a : null;
}

function statusWords(t: TimedLook, run: TimedRun | undefined, house: readonly HouseLook[], night: Pick<ScheduleNight, 'from'>, now: number, zone: Zone, located: boolean): Omit<Status, 'heading' | 'at' | 'day' | 'inside'> & { inside?: boolean } {
  if (!t.on) return { words: 'Switched off', warn: false, detail: 'Off keeps it here and stops it starting.' };
  // Tied to sunset with no location (WS42, runWords's rule): it waits, and nothing is said of when it runs.
  if (waitsForLocation(t.start, located) || run?.status === 'waiting' || (!run && t.problem && t.start.sunset !== undefined && !t.next)) return { words: WAITING, warn: true, detail: t.problem ?? null };
  // Saved inside its own hours, which hold now (FX5c, WR21): the start that had passed is not made up. Whichever page
  // is shown (review 1, M3), unless that page's run is on or is a record of what was: its next start, and why.
  const inside = insideStart(t, now);
  if (inside !== null && t.next?.start && !t.problem && (!run || run.status === 'upcoming' || run.status === 'does_not_run')) {
    return { words: `First runs ${whenOf(Date.parse(t.next.start), now, zone)}`, warn: false, detail: insideWhy(timeOf(inside, zone)), inside: true };
  }
  if (run) {
    switch (run.status) {
      case 'on': {
        const look = house.find((l) => l.id === run.look);
        if (look?.showing === 'hidden') {
          const by = joinNames((look.hidden_by ?? []).map((h) => h.name));
          return { words: 'On, hidden', warn: true, detail: by ? `Hidden under ${by}` : 'Hidden under another look' };
        }
        if (look?.not_showing) return { words: 'On, not showing', warn: true, detail: `Not showing: ${look.not_showing.text}` };
        return { words: 'On now', warn: false, detail: null };
      }
      case 'off': {
        const range = run.start && run.end ? `${timeOf(Date.parse(run.start), zone)} to ${timeOf(Date.parse(run.end), zone)}` : '';
        if (run.off && run.off.what !== 'expire') return { words: `Taken off at ${timeOf(Date.parse(run.off.at), zone)}`, warn: false, detail: `By ${run.off.by.label}` };
        return { words: run.start && run.end && run.start !== run.end ? `Ran ${range}` : `Ran at ${run.start ? timeOf(Date.parse(run.start), zone) : ''}`, warn: false, detail: null };
      }
      case 'upcoming':
        return { words: run.start ? `Starts at ${whenOf(Date.parse(run.start), now, zone)}` : 'Starts later', warn: false, detail: null };
      case 'missed':
        return { words: 'Missed', warn: true, detail: run.why ? `Missed: ${run.why}` : null };
      case 'does_not_run':
        return { words: 'Does not run', warn: false, detail: run.why ? `Does not run: ${run.why}` : null };
      case 'switched_off':
        return { words: 'Switched off', warn: false, detail: null };
      case 'unknown':
        return { words: 'Not known', warn: false, detail: run.why ?? null };
    }
  }
  if (t.problem) return { words: 'Does not run', warn: true, detail: t.problem };
  if (t.next?.start) {
    const at = whenOf(Date.parse(t.next.start), now, zone);
    if (Date.parse(t.armed) <= Date.parse(night.from)) return { words: `Next: ${at}`, warn: false, detail: null };
    return { words: `First runs ${at}`, warn: false, detail: null };
  }
  return { words: 'Does not run', warn: false, detail: null };
}

/** The order of the list: by when each starts on the page shown (or next), by the clock from noon. */
export function listOrder(timed: readonly TimedLook[], night: Pick<ScheduleNight, 'runs'>, zone: Zone): TimedLook[] {
  const startOf = (t: TimedLook) => {
    const r = night.runs?.find((x) => x.timed === t.id && x.start);
    const s = r?.start ?? t.next?.start;
    if (!s) return Infinity;
    const w = wall(Date.parse(s), zone);
    return (w.hour * 60 + w.minute + 12 * 60) % (24 * 60);
  };
  return [...timed].sort((a, b) => startOf(a) - startOf(b));
}

/** The home-automation system's name, as the record says it (journal.HomeAutomation). */
export const AUTOMATION = 'Home Assistant';

/** A mark in the last row: changes less than a minute apart, as one. */
export interface Mark {
  at: number;
  /** Its words: the time, then the kinds in order: "5:33 pm · put on Standard look · dimmers to 100%". */
  words: string;
  /** The rest, on pointing: every change it folds, as the record says each. */
  detail: string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * marksOf folds the record's changes into marks: a change less than a minute after the one before it joins its
 * mark. Its words begin with the time and join the kinds in this order: looks put on, looks changed, looks taken
 * off, dimmers.
 */
export function marksOf(changes: readonly AutomationChange[], zone: Zone): Mark[] {
  const groups: AutomationChange[][] = [];
  let last = -Infinity;
  for (const c of [...changes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const at = Date.parse(c.at);
    if (at - last < MINUTE && groups.length > 0) groups[groups.length - 1]!.push(c);
    else groups.push([c]);
    last = at;
  }
  return groups.map((g) => {
    const names = (what: string) => [...new Set(g.filter((c) => c.what === what).flatMap((c) => c.looks ?? []))];
    const parts: string[] = [];
    const on = names('put_on');
    if (on.length) parts.push(`put on ${joinNames(on)}`);
    else if (g.some((c) => c.what === 'put_on')) parts.push('put a look on');
    const back = names('put_back');
    if (back.length) parts.push(`put back ${joinNames(back)}`);
    const changed = names('change');
    if (changed.length) parts.push(`changed ${joinNames(changed)}`);
    else if (g.some((c) => c.what === 'change')) parts.push('changed a look');
    const off = names('take_off');
    if (off.length) parts.push(`took off ${joinNames(off)}`);
    if (g.some((c) => c.what === 'take_off_all')) parts.push('took everything off');
    const dims = g.filter((c) => c.what === 'dimmer');
    if (dims.length) {
      // The level each dimmer ended at in this mark.
      const end = new Map<string, number | null>();
      for (const c of dims) end.set(c.zone ?? '', c.level ?? null);
      const levels = [...new Set([...end.values()].filter((v): v is number => v !== null).map(pct))];
      parts.push(levels.length === 1 ? `${end.size > 1 ? 'dimmers' : 'a dimmer'} to ${levels[0]}` : levels.length > 1 ? `dimmers to ${joinNames(levels)}` : 'dimmers changed');
    }
    const at = Date.parse(g[0]!.at);
    return { at, words: [timeOf(at, zone), ...parts].join(' · '), detail: g.map((c) => c.text).join('; ') };
  });
}

/** The form a timed look is set in: what the panel's controls hold. */
export interface Form {
  look: string;
  place: string;
  startKind: 'at' | 'sunset';
  /** "18:30" */
  startAt: string;
  /** minutes from sunset, -120 to 120 in steps of 5 */
  offset: number;
  endKind: 'at' | 'for';
  endAt: string;
  /** minutes, under 24 hours */
  length: number;
  days: string[];
  /** 0 to 1, or null for the look's own */
  brightness: number | null;
}

export const ALL_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * A new timed look's form: "Choose a look" where the look goes. Its start is sunset once the house's location is
 * set, and a time of day while it is not (FX3c, WS16, choice a): the form never opens in a state its own page marks
 * as a problem ("Waiting: no location").
 */
export function newForm(place: string, located = true): Form {
  return { look: '', place, startKind: located ? 'sunset' : 'at', startAt: '18:00', offset: 0, endKind: 'at', endAt: '23:00', length: 60, days: [...ALL_DAYS], brightness: null };
}

/** formOf is a timed look's form. */
export function formOf(d: TimedLookDraft): Form {
  const sunset = d.start.sunset !== undefined && d.start.sunset !== null;
  return {
    look: d.look, place: d.place,
    startKind: sunset ? 'sunset' : 'at', startAt: d.start.at ?? '18:00', offset: d.start.sunset ?? 0,
    endKind: d.end.for ? 'for' : 'at', endAt: d.end.at ?? '23:00', length: d.end.for ? (lengthOf(d.end.for) ?? 60) : 60,
    days: ALL_DAYS.filter((x) => d.days?.includes(x)), brightness: d.brightness ?? null,
  };
}

/** lengthText is a length as the server reads it: whole hours as "3 h", else minutes ("90 min"). */
export const lengthText = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);

/** draftOf is the timed look a form says, as schedule.save takes it. */
export function draftOf(f: Form): TimedLookDraft {
  return {
    look: f.look,
    place: f.place,
    start: f.startKind === 'sunset' ? { sunset: f.offset } : { at: f.startAt },
    end: f.endKind === 'for' ? { for: lengthText(f.length) } : { at: f.endAt },
    days: ALL_DAYS.filter((x) => f.days.includes(x)),
    brightness: f.brightness,
  };
}

/** saveOf is what Save sends: a new timed look, or the one shown changed, naming the version shown (decision 19). */
export function saveOf(f: Form, shown: Pick<TimedLook, 'id' | 'rev'> | null): ScheduleSave {
  return shown ? { timed: shown.id, expect: shown.rev, draft: draftOf(f) } : { draft: draftOf(f) };
}

/**
 * formAgainst is what an open form is against the timed look as it is now (review 1, M1; decision 19): 'shown'
 * (nothing typed, so it shows the timed look as it is), 'editing' (typed, on the version it was read from), or
 * 'moved' (typed, and another screen has saved the timed look since: said, with both ways on, and Save waits for
 * the choice; never the typed fields sent with the newer version).
 */
export function formAgainst(now: Pick<TimedLook, 'rev'> | null, typed: { form: Form; base: Pick<TimedLook, 'rev'> & TimedLookDraft } | null): 'shown' | 'editing' | 'moved' {
  if (!typed || !now || !typed.base) return typed ? 'editing' : 'shown';
  const changed = JSON.stringify(draftOf(typed.form)) !== JSON.stringify(draftOf(formOf(typed.base)));
  if (!changed) return 'shown';
  return typed.base.rev === now.rev ? 'editing' : 'moved';
}

/** formProblem is why Save is disabled before the server is asked, or null. */
export function formProblem(f: Form): string | null {
  if (!f.look) return 'Choose a look';
  if (!f.place) return 'Choose a place';
  if (f.days.length === 0) return 'Choose a day or more';
  if (f.endKind === 'for' && (f.length <= 0 || f.length >= 24 * 60)) return 'A length is under 24 hours';
  if (f.endKind === 'at' && f.startKind === 'at' && f.endAt === f.startAt) return 'It needs to end at a different time';
  return null;
}

/**
 * waitsForLocation says whether a timed look's start is tied to sunset at a house whose location is not set (FX3c,
 * WS42): it waits, and nothing is said about when it runs, on any day.
 */
export function waitsForLocation(start: { sunset?: number | null | undefined }, located: boolean): boolean {
  return start.sunset !== undefined && start.sunset !== null && !located;
}

/** WAITING is what a timed look tied to sunset says while the house's location is not set (the design's words). */
export const WAITING = 'Waiting: no location';

/** A stretch of days a timed look does not run, as the server's check gives it: its first and last date, and why. */
export interface Skip {
  from: string;
  to: string;
  /** The reason alone ("sunset is not before 8:00 pm"), no dates. */
  why: string;
}

/** What is known of when a timed look runs: its start, whether the house's location is set, and the server's check. */
export interface RunFacts {
  start: { sunset?: number | null | undefined; at?: string | null | undefined };
  located: boolean;
  /** Its first run's start, or none. */
  first: string | null | undefined;
  skips: readonly Skip[];
  /** The house's date the check looked ahead from, and how many days it looked (a year). */
  from: string;
  days: number;
}

/** What the page says of when a timed look runs: waiting, its first run, and the dates it does not run. */
export interface RunWords {
  /** Tied to sunset with no location: the only thing said (WAITING). */
  waiting: boolean;
  first: string | null;
  skips: string | null;
}

/** A date as the page writes it ("Apr 27"), with its year where a sentence's dates are in two years. */
const dayWords = (date: string, year: boolean) => {
  const w = dateWords(date);
  return year ? `${w.month} ${w.day}, ${date.slice(0, 4)}` : `${w.month} ${w.day}`;
};

/**
 * runWords is every sentence the timed look's panel and Save say about when it runs (FX3c, WS42). The list's words
 * are statusOf's, from the server's own run and next; the two share what decides waiting (waitsForLocation) and how
 * a time is written (whenOf), and the browser reads that a saved row and an equal open draft agree: with a start tied to sunset and no location, it waits and nothing else is said (no date, no time). A
 * stretch it does not run is written only when it is one: its first date not after its last, within the days the
 * check looked at; a stretch across a new year, or in a later year than the day looked from, gives its years. One that runs on every day it is set for, and one
 * that never runs in the year ahead, each have a sentence of their own.
 */
export function runWords(f: RunFacts, now: number, zone: Zone): RunWords {
  if (waitsForLocation(f.start, f.located)) return { waiting: true, first: null, skips: null };
  const first = f.first ? `First runs ${whenOf(Date.parse(f.first), now, zone)}` : null;
  const last = addDays(f.from, f.days - 1);
  const real = f.skips.filter((k) => k.from <= k.to && k.from >= f.from && k.to <= last);
  if (!f.first) {
    const why = real[0]?.why ?? f.skips[0]?.why;
    return { waiting: false, first: null, skips: why ? `It does not run on any of its days in the year ahead: ${why}.` : 'It does not run on any of its days in the year ahead.' };
  }
  // A stretch that is not one (backward, or outside the year looked at) is evidence of nothing: no claim is made of
  // the days it does not run (review 1's note on WS42), rather than "every day".
  if (real.length !== f.skips.length) return { waiting: false, first, skips: null };
  if (real.length === 0) return { waiting: false, first, skips: 'It runs on every day it is set for.' };
  const said = real.map((k) => {
    // Its years when it crosses a new year, or lies in a later year than the day looked from.
    const years = k.from.slice(0, 4) !== k.to.slice(0, 4) || k.from.slice(0, 4) !== f.from.slice(0, 4);
    const span = k.from === k.to ? `On ${dayWords(k.from, years)}` : `From ${dayWords(k.from, years)} to ${dayWords(k.to, years)}`;
    return `${span} ${k.why}, so it does not run then.`;
  });
  return { waiting: false, first, skips: said.join(' ') };
}

export const SCHEDULE = {
  says: 'Looks that go on and come off by themselves.',
  add: 'Add a timed look',
  empty: 'Nothing is timed yet. A timed look goes on and comes off by itself, at a time or at sunset.',
  noLocation: 'Set where the house is, to use sunset',
  noRecord: 'No record this far back.',
  nothingFrom: `Nothing from ${AUTOMATION}.`,
  changeFoot: 'A change here starts with the next start.',
  stays: (until: string) => `What is on now stays until ${until}.`,
  switchSays: 'Off keeps it here and stops it starting.',
  list: (n: number) => `Every timed look · ${n} · in the order they start`,
  today: 'Today',
  /** Where a look is put on now (FX5c, WR21): said, not done; this page puts no light on the house. */
  putOnNow: 'A look is put on now, for a time, from the studio or the phone.',
  /** The control beside "First runs …" that steps the page to that day. */
  goTo: (date: string) => `Go to ${dayOf(date)}`,
};

/** pad2 for times typed into a native time field. */
export const asClock = (h: number, m: number) => `${pad(h)}:${pad(m)}`;

/** A flag on the day's line: its line's place on the page (px), its drawn width (px), and how far its start sits left of its line (px). */
export interface FlagIn {
  key: string;
  x: number;
  width: number;
  /** Where its start is, left of its line, drawn to the right: the sun's icon is centered on its line (12). */
  lead: number;
  /** It stays where it is (the offer to set the location, at the line's start): only to the right, on the first row. */
  fixed?: boolean;
}

export interface FlagOut {
  key: string;
  side: 'right' | 'left';
  row: number;
  /** A fixed flag moved along its row (WS67): where its left edge goes, px; else it is at its own place. */
  at?: number;
}

/** The room kept between two flags, px. */
export const FLAG_GAP = 6;

/**
 * layFlags lays the flags of the day's line out so none is drawn over another and none leaves the page (WP18b): in
 * the order of their lines (a tie in the order given), each takes the first place where it touches nothing laid
 * out before it: to the right of its line on the first row, then to the left of it (the design: "Where they would
 * touch, the Now flag goes to the left of its line"), then the same on the next row down, and so on. A fixed one
 * keeps the first row's right. Pure; the page measures the widths and draws the rows.
 */
export function layFlags(flags: readonly FlagIn[], page: number): FlagOut[] {
  const placed: { row: number; from: number; to: number }[] = [];
  const out: FlagOut[] = [];
  // The flags of a line first (Now, Sunset), in their lines' order; a fixed one (the offer to set where the house is,
  // which belongs to no moment) after them, taking the first room on the first row: so Now keeps its place on the
  // line beside it and never hangs under it (FX3c, WS67).
  const order = flags.map((f, i) => ({ f, i })).sort((a, b) => Number(!!a.f.fixed) - Number(!!b.f.fixed) || a.f.x - b.f.x || a.i - b.i);
  const free = (row: number, from: number, to: number) => placed.every((p) => p.row !== row || to + FLAG_GAP <= p.from || from >= p.to + FLAG_GAP);
  for (const { f } of order) {
    const right = { from: f.x - f.lead, to: f.x - f.lead + f.width };
    const left = { from: f.x - f.width, to: f.x };
    const fits = (s: { from: number; to: number }) => s.from >= 0 && s.to <= page;
    let spot: FlagOut | null = null;
    for (let row = 0; !spot; row++) {
      // A fixed one may go along its row: from its own place, then just after each flag already there.
      const along = f.fixed ? placed.filter((p) => p.row === row).map((p) => ({ from: p.to + FLAG_GAP, to: p.to + FLAG_GAP + f.width })).sort((a, b) => a.from - b.from) : [];
      const tries: ['right' | 'left', { from: number; to: number }][] = f.fixed ? [['right', right], ...along.map((s): ['right', { from: number; to: number }] => ['right', s])] : [['right', right], ['left', left]];
      for (const [side, s] of tries) {
        if ((fits(s) || (f.fixed && row === 0 && s === right)) && free(row, s.from, s.to)) {
          spot = { key: f.key, side, row, ...(s !== right && s !== left ? { at: s.from } : {}) };
          placed.push({ row, ...s });
          break;
        }
      }
      if (!spot && row > flags.length) {
        // Wider than the page on either side: the side with more room, on a row of its own.
        const side = f.x > page / 2 ? 'left' : 'right';
        spot = { key: f.key, side, row: row + 1 };
        placed.push({ row: row + 1, ...(side === 'left' ? left : right) });
      }
    }
    out.push(spot);
  }
  return flags.map((f) => out.find((o) => o.key === f.key)!);
}

/**
 * A fixed "now" for the Schedule page, a test seam (WP18b): the end-to-end tests and the sweep set
 * window.__glowstackNow in the page before it loads, so what the page draws does not depend on when they run.
 * "from+60" is an hour after the page's noon; "sunset-20" twenty minutes before its sunset. Nothing a deployed page
 * is sent sets it, and a page with none reads the server's clock.
 */
export interface Pin {
  from: 'from' | 'sunset';
  minutes: number;
}

/** pinOf reads the seam's value: "from+60", "sunset", "sunset-20"; anything else is no pin. */
export function pinOf(raw: unknown): Pin | null {
  if (typeof raw !== 'string') return null;
  const m = /^(from|sunset)(?:([+-])(\d+))?$/.exec(raw.trim());
  if (!m) return null;
  return { from: m[1] as Pin['from'], minutes: m[3] ? Number(m[3]) * (m[2] === '-' ? -1 : 1) : 0 };
}

/** pinnedNow is the pin's moment on a night (null with no sunset for a sunset pin). */
export function pinnedNow(pin: Pin, night: Pick<ScheduleNight, 'from' | 'sunset'>): number | null {
  const base = pin.from === 'from' ? Date.parse(night.from) : night.sunset ? Date.parse(night.sunset) : NaN;
  return Number.isNaN(base) ? null : base + pin.minutes * MINUTE;
}

/**
 * readClock reads a time of day as a person writes it (FX3c, WS65): "6:30 pm", "6pm", "6.30 p.m.", "18:30", "1830",
 * "6", "noon", "midnight". It gives the time as the server takes it ("18:30"), or null for what is not a time. A bare
 * hour, or one without am or pm, is the 24-hour clock's.
 */
export function readClock(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (t === 'noon') return '12:00';
  if (t === 'midnight') return '00:00';
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))? ?(am|pm|a\.m\.|p\.m\.|a|p)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (min > 59) return null;
  const half = m[3]?.[0];
  if (half) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (half === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return asClock(h, min);
}

/** clockWords is a time the server keeps ("18:30") as every time on the page is written ("6:30 pm"). */
export const clockWords = (at: string): string => clockOf(at);

/**
 * readPair reads a house's location pasted as one pair (FX3c, WS44), latitude then longitude, in the common written
 * forms a map gives: "12.5, -34.25", "+12.5 -34.25", "(12.5, -34.25)", "12.5° N, 34.25° W", "N 12.5 W 34.25",
 * "12°30'00\"N 34°15'00\"W". North and east are positive; hemisphere letters may also say which figure is which.
 * Each figure keeps the sign it is written with, minus zero included (review 1, M5). Minutes and seconds are whole
 * parts under 60 of a whole degree; a figure with both a sign and a letter, or anything else malformed, is no pair.
 * It gives {latitude, longitude}, or null. Nothing is looked up.
 */
export function readPair(text: string): { latitude: number; longitude: number } | null {
  let t = text.trim().replace(/[′’']/g, "'").replace(/[″”"]/g, '"').replace(/\s+/g, ' ');
  const inParens = /^\((.*)\)$/.exec(t);
  if (inParens) t = inParens[1]!.trim();
  if (!t) return null;
  // A pair whose first letter comes first ("N 12.5 W 34.25") has a letter before each figure; otherwise after, if any.
  const lettersFirst = /^[NSEW]/i.test(t);
  const num = String.raw`([+-])?(\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*"\s*)?)?`;
  const one = lettersFirst ? String.raw`([NSEW])\s*${num}()` : String.raw`()${num}\s*([NSEW])?`;
  const m = new RegExp(String.raw`^${one}(?:\s*[,;]\s*|\s+)${one}$`, 'i').exec(t);
  if (!m) return null;
  const figure = (before: string | undefined, sign: string | undefined, deg: string, min: string | undefined, sec: string | undefined, after: string | undefined) => {
    const letter = (before || after || '').toUpperCase() || undefined;
    if (sign && letter) return null; // "-12.5 N": which is meant is not ours to guess
    if (min !== undefined && (deg.includes('.') || Number(min) >= 60)) return null;
    if (sec !== undefined && (min === undefined || min.includes('.') || Number(sec) >= 60)) return null;
    const size = Number(deg) + Number(min ?? 0) / 60 + Number(sec ?? 0) / 3600;
    const south = sign === '-' || letter === 'S' || letter === 'W';
    return { v: south ? -size : size, letter };
  };
  const a = figure(m[1], m[2], m[3]!, m[4], m[5], m[6]);
  const b = figure(m[7], m[8], m[9]!, m[10], m[11], m[12]);
  if (!a || !b) return null;
  // Letters say which is which ("E 5, N 52" is fine); without them, latitude comes first.
  const isLon = (l: string | undefined) => l === 'E' || l === 'W';
  const [lat, lon] = isLon(a.letter) && !isLon(b.letter) ? [b, a] : [a, b];
  if (isLon(lat.letter) || (lon.letter && !isLon(lon.letter))) return null;
  const round = (v: number) => Math.round(v * 1e6) / 1e6 || 0; // 1e6 is a tenth of a metre; no minus on zero
  const latitude = round(lat.v);
  const longitude = round(lon.v);
  if (Math.abs(lat.v) > 90 || Math.abs(lon.v) > 180) return null;
  return { latitude, longitude };
}
