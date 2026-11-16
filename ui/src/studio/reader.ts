// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The command bar's reader (D4; decisions.md, section 4): a pure function
// from what was typed and the site's names to one of four results, and
// nothing else decides what the bar does.
//
//   resolved    the whole action is known: what Enter will do, said in full
//   incomplete  a part is missing ("Put … on Porch"): the button says what
//   ambiguous   a word fits several names and nothing settles it: "Which porch?"
//   invalid     a red line naming the word and the kind looked for
//
// (and "empty", nothing typed). It never guesses between names: list
// order, favorites and "a look beats a place" settle nothing. Two things
// do: fewer pieces (a name that holds two typed words is one name, not
// two), and a name typed in full over names only started.
//
// How a sentence is read, on every key, whole:
//
//   1. Split into words, keeping a number's % and a clock's colon.
//   2. The act: "take off", "dim" or "undo" as the first words, or "put"
//      (and "put on"). Otherwise the act is put on.
//   3. Times and levels out, by fixed forms only: a number with %; a whole
//      number and a time unit, with or without a space; "until" and a
//      clock time; a bare number right after "at" or "to". Any other number
//      stays a word, so a name with a number in it can be typed.
//   4. The small words typed whole out: on, for, at, to, until, the. The
//      words after "on" can only be a place; if they read as no place, the
//      sentence is read again with that "on" ignored.
//   5. What is left is runs of words. A run is cut into pieces, each one
//      name: a piece fits a name when each of its words starts a different
//      word of the name, in any order. A reading names every piece, with at
//      most one look and one place. "house" typed whole is Everything.
//   6. The readings with the fewest pieces, then the most names typed in
//      full, are the best. One best reading is resolved; several are
//      ambiguous, asked at the first piece where they differ.
//
// A name written by Tab or a click is pinned: its words are one piece with
// that name and are not read again. The table of sentences it is held to
// is reader.test.ts.

/** A look in the library, or a quick light (White, Dark). */
export interface LookName {
  id: string;
  name: string;
  favorite?: boolean;
  /** A quick light: sent as quick_light, not tried on. */
  quick?: 'white' | 'dark';
}

/** A place: Everything, a zone's place, a group, or a named place. */
export interface PlaceName {
  id: string;
  name: string;
  kind: 'everything' | 'zone' | 'group' | 'place';
  /** A zone's dimmer: the zone's id ('' for Everything). */
  dimmer?: string;
  /** Its lights, as inclusive ranges of global ids. */
  spans?: readonly (readonly [number, number])[] | null;
  lights?: number;
  /** A set of places chosen on the house (FX7): what a look goes on, its targets less its exceptions. Its id is its address's. */
  set?: { targets: readonly string[]; except: readonly string[] };
}

/** A look that is on the house, in the stack's order (top first). */
export interface OnLook {
  /** The house look's id. */
  id: string;
  name: string;
  spans?: readonly (readonly [number, number])[] | null;
}

export interface Names {
  looks: readonly LookName[];
  places: readonly PlaceName[];
  on: readonly OnLook[];
  /** The chosen place, if one is chosen: what a put-on with no place typed is put on. */
  chosen?: string | null;
  /** The chosen place when it is not one of places (a strip's own, chosen on the house): it cannot be typed. */
  chosenPlace?: PlaceName | null;
}

export type Kind = 'look' | 'place' | 'on';

/** A name fixed in the bar by Tab or a click, by where it is in the text. */
export interface Pin {
  start: number;
  end: number;
  kind: Kind;
  id: string;
}

export type Act = 'put' | 'takeOff' | 'dim' | 'undo' | 'why';

export type Time = { for: number; unit: 'min' | 'h' } | { until: { h: number; m: number } };

/** A name read from what was typed: where it is, and what it names. */
export interface Piece {
  start: number;
  end: number;
  kind: Kind;
  id: string;
  name: string;
  /** Typed in full (or pinned). */
  full: boolean;
}

export interface Reading {
  act: Act;
  look: LookName | null;
  on: OnLook | null;
  place: PlaceName | null;
  /** Where the place came from: typed, the chosen place, or Everything by default. */
  placeFrom: 'typed' | 'chosen' | 'everything';
  time: Time | null;
  level: number | null;
  pieces: Piece[];
}

export type Result =
  | { kind: 'empty' }
  | { kind: 'resolved'; reading: Reading }
  | { kind: 'incomplete'; reading: Reading; ask: string }
  | { kind: 'ambiguous'; reading: Reading; ask: string; start: number; end: number; candidates: Piece[]; others: Reading[] }
  | { kind: 'invalid'; line: string; start: number; end: number };

// ---- step 1: words ----

type TokKind = 'word' | 'num' | 'level' | 'span' | 'clock' | 'pin';

interface Tok {
  kind: TokKind;
  w: string;
  start: number;
  end: number;
  /** level: the percent; span: the minutes; clock: minutes after midnight; num: the number. */
  n?: number;
  unit?: 'min' | 'h';
  pin?: Pin;
  /** A small word typed whole (on, for, at, to, until, the): part of a name that has it, or dropped between names. */
  small?: boolean;
}

const UNITS: Record<string, 'min' | 'h'> = {
  m: 'min', min: 'min', mins: 'min', minute: 'min', minutes: 'min',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
};
const SMALL = new Set(['on', 'for', 'at', 'to', 'until', 'the']);
/** Words around the name after "why" that are read as nothing (S1): "why is the garage dark". */
const WHY_FILLER = new Set(['is', 'isnt', 'dark', 'lit', 'not']);
/** The words that begin an act, for a first word still being typed (S61). */
const ACT_WORDS = ['take', 'dim', 'undo', 'why'] as const;

/** words splits what was typed into words with where each is, pinned names whole. */
function words(text: string, pins: readonly Pin[]): Tok[] {
  const out: Tok[] = [];
  const sorted = [...pins].sort((a, b) => a.start - b.start);
  const push = (from: number, to: number) => {
    const re = /\S+/g;
    const part = text.slice(from, to);
    for (let m = re.exec(part); m; m = re.exec(part)) {
      const raw = m[0].toLowerCase();
      const at = from + m.index;
      // Keep a level's % and a clock's colon (they would go with punctuation).
      const core = /^[^\p{L}\p{N}]*(.*?)[^\p{L}\p{N}%]*$/u.exec(raw)?.[1] ?? raw;
      const lead = raw.indexOf(core);
      const s = at + Math.max(0, lead);
      // A minus sign right before a number is kept with it, so a value below zero is refused, not read as its
      // size (review 1, S3). Other punctuation around words still goes.
      const sign = lead > 0 && /[-−]/.test(raw[lead - 1] as string) && /^\d/.test(core) ? -1 : 1;
      const lvl = /^(\d+(?:\.\d+)?)%$/.exec(core);
      if (lvl) {
        out.push({ kind: 'level', w: sign < 0 ? `-${core}` : core, start: sign < 0 ? s - 1 : s, end: s + core.length, n: sign * Number(lvl[1]) });
        continue;
      }
      const clock = /^(\d{1,2}):(\d{2})(am|pm)?$/.exec(core);
      if (clock) {
        out.push({ kind: 'clock', w: core, start: s, end: s + core.length, n: clockOf(Number(clock[1]), Number(clock[2]), clock[3]) ?? -1 });
        continue;
      }
      const wre = /[\p{L}\p{N}]+/gu;
      let first = true;
      for (let x = wre.exec(raw); x; x = wre.exec(raw)) {
        const w = x[0];
        const ws = at + x.index;
        const t: Tok = { kind: 'word', w, start: ws, end: ws + w.length };
        const glued = /^(\d+)([a-z]+)$/.exec(w);
        const signed = first && sign < 0 ? -1 : 1;
        first = false;
        if (/^\d+$/.test(w)) {
          t.kind = 'num';
          t.n = signed * Number(w);
          if (signed < 0) t.start -= 1;
        } else if (glued && UNITS[glued[2] as string]) {
          t.kind = 'span';
          t.n = signed * Number(glued[1]);
          if (signed < 0) t.start -= 1;
          t.unit = UNITS[glued[2] as string] as 'min' | 'h';
        } else if (glued && (glued[2] === 'am' || glued[2] === 'pm')) {
          t.kind = 'clock';
          t.n = clockOf(Number(glued[1]), 0, glued[2]) ?? -1;
        }
        out.push(t);
      }
    }
  };
  let at = 0;
  for (const p of sorted) {
    if (p.start < at || p.end > text.length || p.end <= p.start) continue;
    push(at, p.start);
    out.push({ kind: 'pin', w: text.slice(p.start, p.end).toLowerCase(), start: p.start, end: p.end, pin: p });
    at = p.end;
  }
  push(at, text.length);
  return out;
}

/** clockOf is minutes after midnight, or null for a time of day that is not one. */
function clockOf(h: number, m: number, ampm: string | undefined): number | null {
  if (m > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    return ((h % 12) + (ampm === 'pm' ? 12 : 0)) * 60 + m;
  }
  if (h > 23) return null;
  return h * 60 + m;
}

// ---- matching a piece to a name ----

const wordsOf = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** fit says whether each typed word starts a different word of the name (any order), and whether all are the name in full. */
export function fit(typed: readonly string[], name: readonly string[]): { fits: boolean; full: boolean } {
  return fitWords(typed.map((w) => ({ w, small: false })), name);
}

/**
 * fitWords is fit for the words of a piece, whose small words (typed whole) must each be a word of the name
 * itself. A name is typed in full when each of its words but the small ones is typed whole: "lanterns drifting
 * past far cart gate" is that name in full, with or without its "the" (review 1, M3).
 */
function fitWords(typed: readonly { w: string; small?: boolean | undefined }[], name: readonly string[]): { fits: boolean; full: boolean } {
  const match = (eq: boolean): boolean => {
    const used = new Array<boolean>(name.length).fill(false);
    const go = (i: number): boolean => {
      if (i === typed.length) return true;
      const t = typed[i] as { w: string; small?: boolean | undefined };
      for (let j = 0; j < name.length; j++) {
        if (used[j]) continue;
        const n = name[j] as string;
        if (eq || t.small ? n === t.w : n.startsWith(t.w)) {
          used[j] = true;
          if (go(i + 1)) return true;
          used[j] = false;
        }
      }
      return false;
    };
    return go(0);
  };
  if (typed.length === 0 || typed.length > name.length) return { fits: false, full: false };
  const fits = match(false);
  const full = fits && match(true) && name.every((n) => SMALL.has(n) || typed.some((t) => t.w === n));
  return { fits, full };
}

interface Entry {
  kind: Kind;
  id: string;
  name: string;
  words: string[];
  /** Matches only typed whole ("house" for Everything). */
  whole?: boolean;
}

function entries(names: Names): Entry[] {
  const out: Entry[] = [];
  for (const l of names.looks) out.push({ kind: 'look', id: l.id, name: l.name, words: wordsOf(l.name) });
  for (const p of names.places) {
    out.push({ kind: 'place', id: p.id, name: p.name, words: wordsOf(p.name) });
    if (p.kind === 'everything') out.push({ kind: 'place', id: p.id, name: p.name, words: ['house'], whole: true });
  }
  for (const o of names.on) out.push({ kind: 'on', id: o.id, name: o.name, words: wordsOf(o.name) });
  return out;
}

// ---- the reader ----

interface Run {
  toks: Tok[];
  /** Right after an "on" (across a time or a level): its first name is a place only. */
  place: boolean;
}

/** A piece of a run: its words, small ones inside it included, and whether an "on" came right before it. */
interface Cut {
  toks: Tok[];
  place: boolean;
}

interface Filter {
  tag: string;
  ok: (e: Entry) => boolean;
}

interface Fault {
  at: number;
  end: number;
  line: string;
}

const quote = (w: string) => `“${w}”`;

/** gonePin is the red line for a name fixed in the bar that no longer names anything this act reads. */
function gonePin(p: Pin, written: string, act: Act): string {
  if (p.kind === 'on' || (act === 'takeOff' && p.kind === 'look')) return `${written} is not on the house now. Type the look again.`;
  if (p.kind === 'place') return act === 'dim' ? `${written} is not a zone now. Type the house or a zone.` : `There is no place ${written} now. Type the place again.`;
  return `There is no look ${written} now. Type the look again.`;
}

/** read reads what was typed (decisions.md, section 4). */
export function read(text: string, names: Names, pins: readonly Pin[] = []): Result {
  const toks = words(text, pins);
  if (toks.length === 0) return { kind: 'empty' };
  const faults: Fault[] = [];
  const fault = (t: { start: number; end: number }, line: string) => faults.push({ at: t.start, end: t.end, line });

  // Step 2: the act.
  let act: Act = 'put';
  let i = 0;
  const first = toks[0] as Tok;
  const second = toks[1];
  if (first.kind === 'word' && first.w === 'take' && second?.kind === 'word' && second.w === 'off') {
    act = 'takeOff';
    i = 2;
  } else if (first.kind === 'word' && first.w === 'dim') {
    act = 'dim';
    i = 1;
  } else if (first.kind === 'word' && first.w === 'undo') {
    act = 'undo';
    i = 1;
  } else if (first.kind === 'word' && first.w === 'why') {
    // S1: "why" and a place or a look on the house opens the light path for it; "is", "dark" and "lit" around the
    // name are what a person types ("why is the garage dark") and are read as nothing.
    act = 'why';
    i = 1;
  } else if (first.kind === 'word' && first.w === 'take' && toks.slice(2).some((t) => t.kind === 'word' && t.w === 'off')) {
    // S27: "take {look} off {place}", the order the app's own Undo label uses: the "off" reads as "on" does, so the
    // words after it can only be a place.
    act = 'takeOff';
    i = 1;
  } else if (first.kind === 'word' && first.w === 'put') {
    i = second?.kind === 'word' && second.w === 'on' ? 2 : 1;
  }
  const offAt = act === 'takeOff' && i === 1 ? toks.findIndex((t, k) => k > 1 && t.kind === 'word' && t.w === 'off') : -1;
  const rest = toks
    .slice(i)
    .map((t) => (toks.indexOf(t) === offAt ? { ...t, w: 'on' } : t))
    .filter((t) => !(act === 'why' && t.kind === 'word' && WHY_FILLER.has(t.w)));

  if (act === 'undo') {
    if (rest.length > 0) return invalid([{ at: (rest[0] as Tok).start, end: (rest[rest.length - 1] as Tok).end, line: 'Undo takes no other words.' }]);
    return { kind: 'resolved', reading: { act, look: null, on: null, place: null, placeFrom: 'everything', time: null, level: null, pieces: [] } };
  }

  // Step 3: times and levels, by their fixed forms.
  let time: Time | null = null;
  let level: number | null = null;
  const gone = new Set<Tok>();
  const setTime = (t: Time, at: Tok, end: Tok) => {
    if (time) fault({ start: at.start, end: end.end }, 'One time at a time.');
    // As the server refuses it: a time is more than nothing.
    else if ('for' in t && !(t.for > 0)) fault({ start: at.start, end: end.end }, 'How long? A time is more than 0, like 10 min.');
    else time = t;
  };
  const setLevel = (n: number, at: Tok, end: Tok) => {
    if (level !== null) fault({ start: at.start, end: end.end }, 'One level at a time.');
    else if (n < 0 || n > 100) fault({ start: at.start, end: end.end }, 'A level is 0 to 100%.');
    else level = n;
  };
  for (let k = 0; k < rest.length; k++) {
    const t = rest[k] as Tok;
    const next = rest[k + 1];
    if (t.kind === 'level') {
      setLevel(t.n as number, t, t);
      gone.add(t);
    } else if (t.kind === 'span') {
      setTime({ for: t.n as number, unit: t.unit as 'min' | 'h' }, t, t);
      gone.add(t);
    } else if (t.kind === 'num' && next?.kind === 'word' && UNITS[next.w]) {
      setTime({ for: t.n as number, unit: UNITS[next.w] as 'min' | 'h' }, t, next);
      gone.add(t).add(next);
      k++;
    } else if (t.kind === 'word' && t.w === 'until' && next) {
      const ampm = rest[k + 2];
      let mins: number | null = null;
      let end = next;
      if (next.kind === 'clock') mins = (next.n as number) >= 0 ? (next.n as number) : null;
      else if (next.kind === 'num' && ampm?.kind === 'word' && (ampm.w === 'am' || ampm.w === 'pm')) {
        mins = clockOf(next.n as number, 0, ampm.w);
        end = ampm;
      }
      if (next.kind === 'clock' || end !== next) {
        if (mins === null) fault({ start: t.start, end: end.end }, 'Until when? Type until 10pm or until 22:00.');
        else setTime({ until: { h: Math.floor(mins / 60), m: mins % 60 } }, t, end);
        gone.add(t).add(next).add(end);
        k += end === next ? 1 : 2;
      }
    } else if (t.kind === 'word' && (t.w === 'at' || t.w === 'to') && next?.kind === 'num') {
      setLevel(next.n as number, t, next);
      gone.add(t).add(next);
      k++;
    }
  }
  for (const t of rest) {
    if (gone.has(t)) continue;
    if (t.kind === 'clock') fault(t, `${t.w} what? Type until ${t.w}.`);
    if (t.kind === 'word' && t.w === 'until') fault(t, 'Until when? Type until 10pm or until 22:00.');
  }

  // Step 4: what is left is runs, broken by a time, a level or a fixed name. A small word typed whole stays in its
  // run, marked: it is part of a name that has that word, or it is dropped between two names (review 1, M3).
  const runs: Run[] = [];
  let cur: Run | null = null;
  let lastOn = false;
  for (const t of rest) {
    if (gone.has(t) || t.kind === 'clock') {
      cur = null;
      continue;
    }
    if (t.kind === 'pin') {
      runs.push({ toks: [t], place: false });
      cur = null;
      lastOn = false;
      continue;
    }
    if (t.kind === 'word' && SMALL.has(t.w)) t.small = true;
    if (!cur) {
      cur = { toks: [], place: lastOn };
      runs.push(cur);
    }
    cur.toks.push(t);
    lastOn = !!t.small && (t.w === 'on' || (t.w === 'the' && lastOn));
  }

  // What each act may name.
  const all = entries(names);
  const kinds: Record<Act, { look: Kind | null; place: boolean }> = {
    put: { look: 'look', place: true },
    takeOff: { look: 'on', place: true },
    dim: { look: null, place: true },
    undo: { look: null, place: false },
    why: { look: 'on', place: true },
  };
  const may = kinds[act];
  const allowed: Filter = { tag: 'act', ok: (e) => (e.kind === 'place' ? may.place : e.kind === may.look) };
  const looksAndPlaces: Filter = { tag: 'any', ok: (e) => e.kind === 'look' || e.kind === 'place' };

  // A word no name of the kinds looked for starts: the red line names it and the kind.
  const lookWord = act === 'takeOff' || act === 'why' ? 'look on the house' : 'look';
  for (const r of runs) {
    let onBefore = r.place;
    for (const t of r.toks) {
      const afterOn = onBefore;
      onBefore = !!t.small && (t.w === 'on' || (t.w === 'the' && onBefore));
      if (t.small) continue;
      if (t.kind === 'pin') {
        // A name fixed by Tab is read by its id and nothing else (review 1, M2): when that id is gone (a reload
        // took the place or the look away, the look came off the house) or is not a kind this act reads, it is a
        // fault named as it was written, never dropped and never found again by its name.
        const p = t.pin as Pin;
        if (!all.some((e) => e.kind === p.kind && e.id === p.id && allowed.ok(e))) fault(t, gonePin(p, text.slice(p.start, p.end), act));
        continue;
      }
      const any = (pred: (e: Entry) => boolean) => all.some((e) => pred(e) && !e.whole && e.words.some((w) => w.startsWith(t.w))) || all.some((e) => pred(e) && e.whole && e.words[0] === t.w);
      const place = any((e) => e.kind === 'place');
      const look = may.look ? any((e) => e.kind === may.look) : false;
      if (place || look) continue;
      // A look that is not on, or a look given to dim: said below, by what it is.
      if ((act === 'takeOff' || act === 'dim' || act === 'why') && any((e) => e.kind === 'look')) continue;
      if (t.kind === 'num') fault(t, `${t.w} what? Type ${t.w} min or ${t.w}%.`);
      else if (afterOn || act === 'dim') fault(t, `No place starts with ${quote(t.w)}.`);
      else fault(t, `No ${may.look ? `${lookWord} or place` : 'place'} starts with ${quote(t.w)}.`);
    }
  }
  // S61: a first word still being typed that begins an act ("di", "ta") is not a fault: the red line is for a
  // sentence that cannot be read, not for one not finished.
  if (faults.length && toks.length === 1 && first.kind === 'word') {
    const act = ACT_WORDS.find((w) => w !== first.w && w.startsWith(first.w));
    if (act) return { kind: 'incomplete', reading: { act: 'put', look: null, on: null, place: null, placeFrom: 'everything', time: null, level: null, pieces: [] }, ask: `Keep typing: “${act}”…` };
  }
  if (faults.length) return invalid(faults);

  // Steps 5 and 6.
  const cache = new Map<string, Piece[]>();
  const candidates = (toks: Tok[], placeOnly: boolean, kindsOK: Filter): Piece[] => {
    const key = `${toks[0]?.start}-${toks[toks.length - 1]?.end}-${placeOnly}-${kindsOK.tag}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const typed = toks.map((t) => ({ w: t.w, small: t.small }));
    const start = (toks[0] as Tok).start;
    const end = (toks[toks.length - 1] as Tok).end;
    const out: Piece[] = [];
    const seen = new Set<string>();
    for (const e of all) {
      if (!kindsOK.ok(e) || (placeOnly && e.kind !== 'place')) continue;
      const f = e.whole ? { fits: typed.length === 1 && typed[0]?.w === e.words[0], full: true } : fitWords(typed, e.words);
      if (!f.fits) continue;
      const k = `${e.kind}:${e.id}`;
      const was = out.findIndex((p) => `${p.kind}:${p.id}` === k);
      if (was >= 0) {
        if (f.full) (out[was] as Piece).full = true;
        continue;
      }
      seen.add(k);
      out.push({ start, end, kind: e.kind, id: e.id, name: e.name, full: f.full });
    }
    cache.set(key, out);
    return out;
  };

  const readings = (useOn: boolean, kindsOK: Filter, limit: number): Piece[][] => {
    const found: Piece[][] = [];
    const pinned: Piece[] = [];
    const loose: Run[] = [];
    for (const r of runs) {
      const p = r.toks[0]?.pin;
      if (p) {
        const e = all.find((x) => x.kind === p.kind && x.id === p.id);
        if (e) pinned.push({ start: p.start, end: p.end, kind: e.kind, id: e.id, name: e.name, full: true });
      } else loose.push(r);
    }
    // Every way to cut the runs into pieces, no more than limit in all. A piece starts and ends on a word that
    // is not small; a small word between pieces is dropped, and an "on" dropped (with any "the" after it) makes the
    // next piece a place only.
    const cuts: Cut[][] = [];
    const cut = (ri: number, acc: Cut[]) => {
      if (acc.length + pinned.length > limit) return;
      if (ri === loose.length) {
        cuts.push(acc);
        return;
      }
      const run = loose[ri] as Run;
      const toks = run.toks;
      const parts = (from: number, got: Cut[], onBefore: boolean) => {
        if (acc.length + got.length + pinned.length > limit) return;
        if (from === toks.length) return cut(ri + 1, [...acc, ...got]);
        const t = toks[from] as Tok;
        if (t.small) return parts(from + 1, got, t.w === 'on' || (t.w === 'the' && onBefore));
        for (let to = from; to < toks.length; to++) {
          if ((toks[to] as Tok).small) continue;
          parts(to + 1, [...got, { toks: toks.slice(from, to + 1), place: onBefore }], false);
        }
      };
      parts(0, [], run.place);
    };
    cut(0, []);
    for (const c of cuts) {
      const options = c.map((x) => candidates(x.toks, useOn && x.place, kindsOK));
      if (options.some((o) => o.length === 0)) continue;
      const pick = (k: number, acc: Piece[]) => {
        if (k === options.length) {
          const got = [...pinned, ...acc];
          const ids = (kind: (p: Piece) => boolean) => new Set(got.filter(kind).map((p) => p.id)).size;
          if (limit === 2 && (ids((p) => p.kind !== 'place') > 1 || ids((p) => p.kind === 'place') > 1)) return;
          found.push(got);
          return;
        }
        for (const p of options[k] as Piece[]) pick(k + 1, [...acc, p]);
      };
      pick(0, []);
    }
    return found;
  };

  let found = readings(true, allowed, 2);
  // The words after an "on" read as no place: read again with that "on" ignored.
  if (found.length === 0) found = readings(false, allowed, 2);

  if (found.length === 0) {
    // No reading. Say why, about the first fault by position.
    if (act === 'takeOff' || act === 'why') {
      // A look that is not on the house.
      const lib = readings(false, looksAndPlaces, 2).find((r) => r.some((p) => p.kind === 'look'));
      const l = lib?.find((p) => p.kind === 'look');
      if (l) return invalid([{ at: l.start, end: l.end, line: `${l.name} is not on the house.` }]);
    }
    if (act === 'dim') {
      const any = readings(false, looksAndPlaces, 4);
      const p = any[0]?.find((x) => x.kind === 'look');
      if (p && !any.some((r) => r.every((x) => x.kind === 'place'))) return invalid([{ at: p.start, end: p.end, line: 'Dimmers are for the house and the zones.' }]);
    }
    const loose = readings(false, allowed, 4);
    const best = bestOf(loose)[0];
    if (best) {
      const looks = best.filter((p) => p.kind !== 'place');
      const places = best.filter((p) => p.kind === 'place');
      const two = (ps: Piece[], what: string) => invalid([{ at: (ps[1] as Piece).start, end: (ps[1] as Piece).end, line: `One ${what} at a time: ${(ps[0] as Piece).name} or ${(ps[1] as Piece).name}.` }]);
      if (act === 'dim' && places.length > 1) return two(places, 'place');
      if (looks.length > 1 && (places.length < 2 || (looks[1] as Piece).start < (places[1] as Piece).start)) return two(looks, 'look');
      if (places.length > 1) return two(places, 'place');
    }
    const r = runs[0]?.toks[0];
    return invalid([{ at: r?.start ?? 0, end: runs[runs.length - 1]?.toks.at(-1)?.end ?? text.length, line: may.look ? 'No look and place fit those words together.' : 'No place fits those words.' }]);
  }

  const best = bestOf(found);
  const readingOf = (ps: Piece[]): Reading => {
    const lp = ps.find((p) => p.kind === 'look');
    const op = ps.find((p) => p.kind === 'on');
    const pp = ps.find((p) => p.kind === 'place');
    const place = pp ? (names.places.find((x) => x.id === pp.id) ?? null) : null;
    const chosen = names.chosen ? (names.places.find((x) => x.id === names.chosen) ?? (names.chosenPlace?.id === names.chosen ? names.chosenPlace : null)) : null;
    const everything = names.places.find((x) => x.kind === 'everything') ?? null;
    return {
      act,
      look: lp ? (names.looks.find((x) => x.id === lp.id) ?? null) : null,
      on: op ? (names.on.find((x) => x.id === op.id) ?? null) : null,
      place: place ?? (act === 'put' ? (chosen ?? everything) : null),
      placeFrom: place ? 'typed' : chosen && act === 'put' ? 'chosen' : 'everything',
      time,
      level,
      pieces: [...ps].sort((a, b) => a.start - b.start),
    };
  };
  const top = readingOf(best[0] as Piece[]);
  if (best.length > 1) {
    // Several readings tie: ask, at the first piece where they differ.
    const all2 = best.map(readingOf);
    const at = differs(all2);
    const cands: Piece[] = [];
    for (const r of all2) {
      const p = r.pieces.find((x) => x.start === at.start && x.end === at.end) ?? r.pieces.find((x) => x.start <= at.start && x.end >= at.start);
      if (p && !cands.some((c) => c.kind === p.kind && c.id === p.id)) cands.push(p);
    }
    const typed = text.slice(at.start, at.end);
    return { kind: 'ambiguous', reading: top, ask: `Which ${typed}?`, start: at.start, end: at.end, candidates: cands, others: all2 };
  }
  return judge(top, names);
}

/** bestOf is the readings with the fewest pieces, then the most names typed in full, each once. */
function bestOf(found: Piece[][]): Piece[][] {
  const full = (ps: Piece[]) => ps.filter((p) => p.full).length;
  let min = Infinity;
  let max = -1;
  for (const r of found) min = Math.min(min, r.length);
  let few = found.filter((r) => r.length === min);
  for (const r of few) max = Math.max(max, full(r));
  few = few.filter((r) => full(r) === max);
  const seen = new Set<string>();
  return few.filter((r) => {
    const k = r.map((p) => `${p.kind}:${p.id}`).sort().join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** differs is the first piece, by position, where tied readings name different things. */
function differs(rs: Reading[]): { start: number; end: number } {
  const spans = rs.flatMap((r) => r.pieces).sort((a, b) => a.start - b.start || a.end - b.end);
  for (const s of spans) {
    const names = new Set(rs.map((r) => {
      const p = r.pieces.find((x) => x.start === s.start && x.end === s.end);
      return p ? `${p.kind}:${p.id}` : '-';
    }));
    if (names.size > 1) return { start: s.start, end: s.end };
  }
  const p = spans[0] as Piece;
  return { start: p.start, end: p.end };
}

function invalid(faults: Fault[]): Result {
  const f = [...faults].sort((a, b) => a.at - b.at)[0] as Fault;
  return { kind: 'invalid', line: f.line, start: f.at, end: f.end };
}

const overlaps = (a: readonly (readonly [number, number])[] | null | undefined, b: readonly (readonly [number, number])[] | null | undefined) =>
  !!a && !!b && a.some(([s, e]) => b.some(([s2, e2]) => s <= e2 && s2 <= e));

/** judge turns the one reading into what it asks or does. */
function judge(r: Reading, names: Names): Result {
  const piece = (kind: Kind) => r.pieces.find((p) => p.kind === kind);
  const at = (p: Piece | undefined, line: string): Result => ({ kind: 'invalid', line, start: p?.start ?? 0, end: p?.end ?? 0 });
  switch (r.act) {
    case 'put':
      if (r.look?.quick && r.level !== null) return at(piece('look'), `${r.look.name} is a quick light: it has no level.`);
      if (!r.look) return { kind: 'incomplete', reading: r, ask: 'Which look?' };
      return { kind: 'resolved', reading: r };
    case 'takeOff': {
      if (r.time || r.level !== null) return at(r.pieces[0], 'Take off takes no time or level.');
      // Not yet a look: still being typed, so asked, not red (S61).
      if (!r.on) return { kind: 'incomplete', reading: r, ask: 'Take off which look?' };
      if (r.place && r.place.kind !== 'everything' && !overlaps(r.on.spans, r.place.spans)) return at(piece('place'), `${r.on.name} is not on ${r.place.name}.`);
      return { kind: 'resolved', reading: r };
    }
    case 'dim': {
      const p = piece('place');
      if (r.time) return at(r.pieces[0] ?? p, 'A dimmer takes no time.');
      if (!r.place) return { kind: 'incomplete', reading: r, ask: 'Dim what? The house or a zone.' };
      if (r.place.kind !== 'everything' && r.place.kind !== 'zone') return at(p, 'Dimmers are for the house and the zones.');
      if (r.level === null) return at(p, `Dim ${r.place.kind === 'everything' ? 'the house' : r.place.name} to what? Type a level, like 40%.`);
      return { kind: 'resolved', reading: r };
    }
    case 'undo':
      return { kind: 'resolved', reading: r };
    case 'why':
      if (r.time || r.level !== null) return at(r.pieces[0], 'Why takes no time or level: type a place or a look.');
      if (!r.on && !r.place) return { kind: 'incomplete', reading: r, ask: 'Why is which place or look dark?' };
      return { kind: 'resolved', reading: r };
  }
  void names;
}
