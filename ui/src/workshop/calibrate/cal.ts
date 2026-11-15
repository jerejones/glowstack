// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Calibrate's words and what each of its screens shows (W3a, W3b, W8),
// from the calibration topic (E6's session, which every screen shares),
// the site document and the address. Pure, so node --test runs it
// (cal.test.ts); the screens draw what it says.
//
// The rules it holds:
//   - Every way in is idle: the start screen's warm button is the one press
//     that lights anything, and its words say so. What it starts on is the
//     point the address names ("Calibrate it", a corner in progress by
//     strip), else the point the session is aimed at, else the walk's next.
//   - It says what is lit, what is measured and what is estimated, and what
//     a press sets ("Saves Shed eave as 712 lights"), never what will light
//     (decision 20).
//   - Light numbers are the strip's own, from 1 where its data comes in.
//   - Every press that acts on the session names what its screen showed
//     (expect, decision 19), so a press on an old view does nothing.

import { MARKS, type MarkIcon } from '../../kit/marks.ts';
import type { Outcome } from '../../api/commands.ts';
import type { CalibrationTopic, CornerInfo, Cursor, Expect, GapProgress, ScreenOn, Site, State, StripProgress, Target, WalkStep } from '../../api/types.gen.ts';

export type Session = State;

const n = (x: number) => x.toLocaleString('en-US');
const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;

/** The words every Calibrate screen shares. */
export const SAY = {
  title: 'Calibrate',
  calibrating: 'Calibrating · this lights the real house',
  rulerOn: (strip: string) => `Calibrating · the ruler is on ${strip}`,
  practice: 'Practice mode · the real lights are not connected',
  blocks: 'The real house is lit in blocks',
  // Calibration's own light, not the house's looks, which may be on (review 2, N2). Whether anything else is lit is
  // the house's (WP21, F1): litLine says it from whether looks are on.
  nothingLit: 'Nothing is lit yet.', // the design's first arrival (FX5b, WR37), with nothing on the house
  nothingLitNow: 'Calibrate lights nothing now.',
  start: 'Start · lights the real house',
  passStop: 'Stop measuring again',
  confirm: 'It’s on the corner',
  confirmPractice: 'It’s on the corner (practice)',
  cantSee: 'Can’t see it',
  endsEarly: 'Strip ends early',
  skip: 'Skip',
  stop: 'Stop calibrating',
  keepGoing: 'Keep going',
  undo: 'Undo',
  back: 'Back',
  menu: 'Calibrate’s menu',
  progress: 'Progress by strip',
  photo: 'Wall photo mode · lights the strip in blocks',
  photoIdle: 'Start first: wall photo mode lights the real house.',
  turnOff: 'Turn the blocks off',
  blocksStop: 'They go off by themselves 10 minutes after the last touch.',
  // One sentence, in one element: the room rule never hides part of a sentence (FX6b, WT16).
  takePhoto: 'Take the photo with your camera, then come back.',
  lightUp: 'Light up',
  brightness: 'Brightness for the photo',
  everything: 'Everything',
  answersFoot: 'Each of these can be undone on the next screen.',
  writing: 'Saving…',
  tapCorner: 'Tap a corner to measure it again. The ruler moves there.',
  tapCornerIdle: 'Tap a corner to start there. Nothing lights until Start.',
  waitingWiring: 'It has to light before it can be measured.',
  straightLights: 'It is straight: there is no corner to measure. Its end can be measured.',
  instruction: 'Put the white light on the corner',
  instructionDead: 'Put the dark spot between the colors on the corner',
  instructionEnd: 'Put the white light on the last light that works',
  nothingPast: 'Nothing past here',
  confirmEnd: 'It’s the last light',
  confirmGap: 'That’s the gap',
  tryAgain: 'Try again',
  startGap: 'Start at the gap · lights the real house',
  notSaved: 'Not saved',
  sent: 'Sent',
  waiting: 'Waiting to hear what Glowstack holds',
  setNow: 'Set now:',
  link: 'Calibrate',
};

/**
 * retryWords is a save's button after a refusal (FX3b review 3, S1): one rule for every save, the gap's. Refused, it
 * says Try again, and pressing it sends the save again; otherwise its own words. Not known is not refused: there is
 * no Try again until it is known.
 */
export function retryWords(refused: boolean, words: string): string {
  return refused ? SAY.tryAgain : words;
}

/** stripName is a strip's name as the site document gives it, else its id. */
export function stripName(site: Site | null, run: string | undefined): string {
  if (!run) return '';
  return site?.strips?.find((s) => s.id === run)?.name ?? run;
}

/** The point a screen is on: a corner, a strip's end or a gap. */
export type Kind = 'corner' | 'end' | 'gap';

/** What the address asks Calibrate to start on (W2b's "Calibrate it", a tap in progress by strip): read, never sent. */
export interface Asked {
  strip?: string | undefined;
  corner?: string | undefined;
  end?: boolean;
  gap?: string | undefined;
  from?: 'walk' | 'corner' | 'progress';
}

/** askedOf reads the address's query. */
export function askedOf(q: Readonly<Record<string, string>>): Asked {
  const from = q.from === 'progress' || q.from === 'corner' || q.from === 'walk' ? q.from : undefined;
  return { strip: q.strip || undefined, corner: q.corner || undefined, end: q.end === '1', gap: q.gap || undefined, ...(from ? { from } : {}) };
}

/** pathFor is the address of the start screen aimed at a point, for a link (nothing is sent). */
export function pathFor(a: Asked): string {
  const q = new URLSearchParams();
  if (a.gap) q.set('gap', a.gap);
  if (a.strip) q.set('strip', a.strip);
  if (a.corner) q.set('corner', a.corner);
  if (a.end) q.set('end', '1');
  if (a.from) q.set('from', a.from);
  const s = q.toString();
  return s ? `workshop/calibrate?${s}` : 'workshop/calibrate';
}

/** gapKey is a gap's name in an address: its two nodes. */
/**
 * CAL_THINGS are what the server lists a change of the calibration session as touching (calibrate.Thing*; WP17
 * review 3, N1): the light ended, the session changed by a call, its anchors read again. Another hand's write of any
 * of them ends the pad's press (kit/members.ts, foreign).
 */
export const CAL_THINGS: readonly string[] = ['cal:light', 'cal:session', 'cal:anchors'];

export const gapKey = (t: Pick<Target, 'from' | 'to'>) => `${t.from ?? ''}~${t.to ?? ''}`;

/** The start screen's aim: the target the warm button starts, and its words. */
export interface StartAim {
  target: Target | null;
  from: 'walk' | 'corner' | 'progress';
  label: string;
  /** What it starts on, in a line ("Shed eave, corner 2"); null for the walk's next. */
  what: string | null;
  /** Why it cannot start there (a strip that cannot light), or null. */
  cannot: string | null;
  /** A line for a strip asked for whose corners are all measured ("Every corner of … is measured."). */
  note?: string;
  /** That strip, for a link to its list in progress by strip. */
  list?: string;
  /** A "measure all again" pass is open (WP21, F3): what it is, said above Start, which goes on with it. */
  pass?: string;
}

/** The far end of a strip, as the session's progress says it. */
function endOf(s: Session, run: string): string {
  return s.strips?.find((p) => p.run === run)?.end.end ?? 'last';
}

/** measuredNow says whether a point is measured now, as the session's progress says. */
export function measuredNow(s: Session, t: Target): boolean {
  if (t.kind === 'gap') return s.gaps?.find((g) => g.target.from === t.from && g.target.to === t.to)?.source === 'measured';
  const p = s.strips?.find((x) => x.run === t.run);
  if (t.kind === 'end') return p?.end.source === 'measured';
  return p?.corners?.find((c) => c.node === t.node)?.source === 'measured';
}

/**
 * whatNext is what is next to do, worked out from the session as the server holds it now (FX3b, WS10, WS60): the point
 * the session is aimed at, when it is not measured, else the walk's next, the first corner or gap not measured. It is
 * the one source of "next" for the start screen and the Workshop's Calibrate row; null when nothing is left.
 */
export function whatNext(s: Session, site: Site | null): { target: Target; what: string; from: 'walk' | 'corner' | 'progress'; aimed: boolean } | null {
  const t = s.target;
  if (t && (t.kind === 'anchor' || t.kind === 'end' || t.kind === 'gap') && !measuredNow(s, t)) {
    // Along a strip, a Start again comes from progress by strip, so its next confirm goes on along the strip.
    const from = s.origin === 'progress' || s.origin === 'strip' ? 'progress' : s.origin === 'corner' ? 'corner' : 'walk';
    return { target: t, what: pointName(s, site, t), from, aimed: true };
  }
  const w = s.walk?.[0];
  return w ? { target: w.target, what: walkName(w, site), from: 'walk', aimed: false } : null;
}

/** inSentence writes a name for the middle of a sentence: "The gap from …" becomes "the gap from …". */
export function inSentence(name: string): string {
  return name.replace(/^The /, 'the ').replace(/^Gap\b/, 'the gap');
}

/**
 * startAim is what the warm Start lights (FX3b, WS10): the address's point when it names one (a gap, a strip's end, a
 * corner: one measured is offered with the word "again"); a strip the address names, its first corner not measured
 * (every corner measured: it says so, and offers what is next, with the strip's list); else what is next (whatNext).
 * A measured point is never offered as the next thing to do without "again".
 */
export function startAim(s: Session, site: Site | null, asked: Asked): StartAim {
  // A pass open (WP21, F3): the session's target stays on its strip and the server refuses any other, so Start goes on
  // with the pass at its corner, whatever the address or the walk would aim at; a measured corner is offered "again".
  const open = passAim(s);
  if (open) return open;
  const from = asked.from ?? 'walk';
  const strip = (run: string) => s.strips?.find((p) => p.run === run);
  if (asked.gap) {
    const [a, b] = asked.gap.split('~');
    const g = s.gaps?.find((x) => x.target.from === a && x.target.to === b);
    // A gap's name is a sentence: the button says "the gap" and the line above names it (WS40, choice a).
    if (g) return { target: g.target, from, label: SAY.startGap, what: g.name, cannot: g.lights ? null : SAY.waitingWiring };
  }
  let note: string | undefined;
  let list: string | undefined;
  if (asked.strip) {
    const p = strip(asked.strip);
    const name = stripName(site, asked.strip);
    if (p) {
      const cannot = p.lights ? null : SAY.waitingWiring;
      if (asked.end) return { target: { kind: 'end', run: p.run, end: p.end.end }, from, label: `Start at the end of ${name} · lights the real house`, what: `The end of ${name}`, cannot };
      const named = asked.corner ? p.corners?.find((x) => x.node === asked.corner) : undefined;
      const c = named ?? p.corners?.find((x) => x.source !== 'measured');
      if (c) {
        const again = c.source === 'measured' ? ' again' : '';
        return { target: { kind: 'anchor', run: p.run, node: c.node }, from, label: `Start at ${name}, corner ${c.number}${again} · lights the real house`, what: `${name}, corner ${c.number}${again}`, cannot };
      }
      if ((p.corners?.length ?? 0) > 0) {
        note = `Every corner of ${name} is measured.`;
        list = p.run;
      } else {
        return { target: { kind: 'end', run: p.run, end: p.end.end }, from, label: `Start at the end of ${name} · lights the real house`, what: `The end of ${name}`, cannot: cannot ?? null };
      }
    }
  }
  const next = whatNext(s, site);
  const extra = { ...(note ? { note } : {}), ...(list ? { list } : {}) };
  if (!next) return { target: null, from: 'walk', label: SAY.start, what: null, cannot: null, ...extra };
  if (next.aimed) return { target: next.target, from: next.from, label: next.target.kind === 'gap' ? SAY.startGap : `Start at ${inSentence(next.what)} · lights the real house`, what: next.what, cannot: null, ...extra };
  return { target: next.target, from: 'walk', label: SAY.start, what: next.what, cannot: null, ...extra };
}

/** passAim is startAim for an open pass: its corner now (or its first still to do), with the line that says what is open. */
export function passAim(s: Session): StartAim | null {
  const p = s.pass;
  const cs = p?.corners ?? [];
  if (!p || cs.length === 0) return null;
  const c = cs.find((x) => x.number === p.at) ?? cs.find((x) => x.state === 'to_do') ?? cs[0]!;
  return {
    target: { kind: 'anchor', run: p.run, node: c.node },
    from: 'progress',
    label: `Start at ${p.name}, corner ${c.number} again · lights the real house`,
    what: `${p.name}, corner ${c.number} again`,
    cannot: null,
    pass: `Measuring all ${n(cs.length)} corners of ${p.name} again: nothing is saved until the last. Stop it to keep every old measurement.`,
  };
}

/**
 * litLine is what is lit while Calibrate lights nothing (WP21, F1): Calibrate knows only that its own light is off;
 * whether the house is dark is the house's. looksOn: whether any look is on the house (null: not known yet). With
 * looks on, they stay on (dimmed or not); with none, nothing is lit; not known, only Calibrate's own part is said.
 */
export function litLine(looksOn: boolean | null, first: boolean): string {
  if (looksOn === false) return first ? SAY.nothingLit : 'Nothing is lit.';
  const own = first ? 'Calibrate lights nothing yet.' : SAY.nothingLitNow;
  return looksOn ? `${own.slice(0, -1)}; the looks on the house stay on.` : own;
}

/** idleLine is the start screen's first words (FX3b, WS10): after a stop, that it stopped and what was kept; else what is lit (litLine). */
/**
 * here: the stop was seen on this arrival at Calibrate; aimed: the address aims the start screen at a point (a tap in
 * progress by strip). A stop seen here, with nothing new aimed at, is told as now; any other carries its time and
 * comes after what is left, so the aim below it is first (FX5b, WR3).
 */
export function idleLine(s: Session, { here = true, aimed = false, looksOn = null }: { here?: boolean; aimed?: boolean; looksOn?: boolean | null } = {}): { lead: string; rest: string } {
  // What is left today, and how many more wait for wiring, so the header's count of all corners adds up here (WS36).
  const waiting = counts(s).waiting;
  const left = `${leftLine(s)}.${waiting > 0 ? ` ${plural(waiting, 'more corner waits', 'more corners wait')} for wiring.` : ''}`;
  const st = s.stopped;
  if (!st) return { lead: litLine(looksOn, true), rest: left };
  const lit = litLine(looksOn, false);
  // The walk ended (nothing was left on it to light): the design's last screen, what is left and what was kept, in the
  // timed form; nobody stopped it, so never "Stopped." (FX5b, WR8).
  if (st.walk) return { lead: lit, rest: `${left} The walk ended at ${clockTime(st.at)}. ${keptLine(st)}` };
  if (here && !aimed) {
    const lead = st.lease ? `Stopped by itself, 10 minutes after the last touch. ${lit}` : `Stopped. ${lit}`;
    return { lead, rest: `${keptLine(st)} ${left}` };
  }
  const at = clockTime(st.at);
  const when = st.lease ? `Stopped by itself at ${at}, 10 minutes after the last touch.` : `Stopped at ${at}.`;
  return { lead: lit, rest: `${left} ${when} ${keptLine(st)}` };
}

/**
 * keptLine says what a lighting that has ended kept (FX5b, WR5), from what the session holds now: saved is worked out
 * from its steps (an Undo made after the stop counts, and a measurement confirmed as it was is held, so kept: review
 * 1, M1), made and undone are counted at the steps. It reads all three and infers nothing from a zero: "undone" only
 * when undone says so, and "Nothing measured is lost" only when nothing was undone.
 */
export function keptLine(st: Pick<NonNullable<Session['stopped']>, 'saved' | 'made' | 'undone'>): string {
  const kept = plural(st.saved, 'measurement', 'measurements');
  if (st.saved > 0) return st.undone > 0 ? `${kept} kept; ${plural(st.undone, 'step was', 'steps were')} undone.` : `${kept} kept; nothing measured is lost.`;
  if (st.made === 0) return 'Nothing was measured while it was lit.';
  if (st.undone === 0) return st.made === 1 ? 'The one step made changed nothing.' : `The ${st.made} steps made changed nothing.`;
  if (st.undone >= st.made) return st.made === 1 ? 'Nothing was kept: the one step made was undone.' : `Nothing was kept: the ${st.made} steps made were undone.`;
  return `Nothing was kept: ${st.undone} of the ${st.made} steps made ${st.undone === 1 ? 'was' : 'were'} undone.`;
}

function lowerGap(name: string): string {
  return name.replace(/^(The g|G)ap/, 'the gap');
}

/** pointName names a target in house terms: "Shed eave, corner 2", "The end of Shed eave", "Gap at the gate". */
export function pointName(s: Session, site: Site | null, t: Target): string {
  if (t.kind === 'gap') return s.gaps?.find((g) => g.target.from === t.from && g.target.to === t.to)?.name ?? 'The gap';
  const name = stripName(site, t.run);
  if (t.kind === 'end') return `The end of ${name}`;
  const c = s.strips?.find((p) => p.run === t.run)?.corners?.find((x) => x.node === t.node);
  return c ? `${name}, corner ${c.number}` : name;
}

function walkName(w: WalkStep, site: Site | null): string {
  if (w.kind === 'gap') return w.name;
  const name = stripName(site, w.strip ?? w.target.run);
  return w.corner ? `${name}, corner ${w.corner}` : name;
}

/** Counts for the start screen, the menu and progress by strip. */
export interface Counts {
  measured: number;
  corners: number;
  /** Corners on strips that can light, and how many of those are measured. */
  canLight: number;
  measuredCanLight: number;
  /** Corners on strips that cannot light yet, and how many strips those are. */
  waiting: number;
  waitingStrips: number;
  /** Gaps still at the config's figure. */
  gapsLeft: number;
  /** Corners left on strips that light (not measured). */
  cornersLeft: number;
}

export function counts(s: Session): Counts {
  const c: Counts = { measured: s.measured, corners: s.anchors, canLight: 0, measuredCanLight: 0, waiting: 0, waitingStrips: 0, gapsLeft: 0, cornersLeft: 0 };
  for (const p of s.strips ?? []) {
    if (p.total === 0) continue;
    if (p.lights) {
      c.canLight += p.total;
      c.measuredCanLight += p.measured;
      c.cornersLeft += p.total - p.measured;
    } else {
      c.waiting += p.total;
      c.waitingStrips++;
    }
  }
  for (const g of s.gaps ?? []) if (g.source !== 'measured' && g.lights) c.gapsLeft++;
  return c;
}

/** progressCount is the ring's figure: corners, never gaps ("12 of 26"). */
export function progressCount(s: Session): string {
  return `${n(s.measured)} of ${n(s.anchors)}`;
}

/** workshopLine is the Workshop's Calibrate row, in its three forms (W1). */
export function workshopLine(s: Session, site: Site | null): string {
  const c = counts(s);
  const head = `${n(c.measured)} of ${n(c.corners)} corners`;
  // What is next, from the one source the start screen reads (whatNext; FX3b, WS60).
  const next = whatNext(s, site);
  if (next) return `${head} · next: ${next.target.kind === 'gap' ? inSentence(next.what) : stripName(site, next.target.run)}`;
  if (c.gapsLeft > 0) return `${head} · ${plural(c.gapsLeft, 'gap', 'gaps')} left`;
  return 'Everything that can light is measured';
}

/** leftLine says what is left on the start screen: "12 corners and 2 gaps left to measure". */
export function leftLine(s: Session): string {
  const c = counts(s);
  const parts = [c.cornersLeft > 0 ? plural(c.cornersLeft, 'corner', 'corners') : null, c.gapsLeft > 0 ? plural(c.gapsLeft, 'gap', 'gaps') : null].filter((x): x is string => x !== null);
  if (parts.length === 0) return c.canLight > 0 ? `All ${n(c.canLight)} corners that can light are measured` : 'Nothing that can light has a corner to measure';
  return `${parts.join(' and ')} left to measure`;
}

/** What the screen shows: the start screen, the walk's point (a corner, an end, a gap), wall photo mode, or the walk's end. */
export type Screen = 'idle' | 'corner' | 'end' | 'gap' | 'photo' | 'finished';

export function screenOf(s: Session): Screen {
  if (s.photo) return 'photo';
  if (!s.lighting) return 'idle';
  const t = s.target;
  if (!t) return 'finished';
  if (t.kind === 'end') return 'end';
  if (t.kind === 'gap') return 'gap';
  return 'corner';
}

/** The warm line on the locator: what is lit now; cool in practice; null while nothing is lit. */
export function warmLine(s: Session, practice: boolean, site: Site | null, where: 'locator' | 'list'): { words: string; cool: boolean } | null {
  if (!s.lighting && !s.photo) return null;
  if (practice) return { words: SAY.practice, cool: true };
  if (s.photo) return { words: SAY.blocks, cool: false };
  if (where === 'list' && s.target?.run) return { words: SAY.rulerOn(stripName(site, s.target.run)), cool: false };
  // On a gap, the list names what is lit by the gap's short name (FX5b, WR17, WR39).
  if (where === 'list' && s.target?.kind === 'gap') return { words: `Calibrating · ${lowerGap(header(s, site).title)} is lit`, cool: false };
  return { words: SAY.calibrating, cool: false };
}

/** The mark: the cursor the pad moves. */
export function mark(s: Session): Cursor | null {
  return s.cursors?.[s.side] ?? null;
}

/** The corner being measured, from the strip's corners. */
export function corner(s: Session): CornerInfo | null {
  const t = s.target;
  if (t?.kind !== 'anchor') return null;
  return s.strip?.corners?.find((c) => c.node === t.node) ?? null;
}

/** The header: the strip (or gap), and which point of how many. */
/**
 * header is the phone's header (and the desk panel's title): the strip and which corner, or the gap. short, on the
 * phone, gives a gap the short title its row in progress by strip has ("Gap 1 of 2"): its long name is in the line
 * that says where to stand, and the header's copy of it is what gives way first (FX3b review 1, S1; WS62).
 */
export function header(s: Session, site: Site | null, short = false): { title: string; sub: string } {
  const t = s.target;
  if (!t) return { title: SAY.title, sub: '' };
  if (t.kind === 'gap') {
    const gaps = (s.gaps ?? []).filter((g) => g.lights);
    const i = gaps.findIndex((g) => g.target.from === t.from && g.target.to === t.to);
    const count = i >= 0 ? `Gap ${n(i + 1)} of ${n(gaps.length)}` : 'A gap';
    if (short) return { title: count, sub: '' };
    return { title: s.gaps?.find((g) => g.target.from === t.from && g.target.to === t.to)?.name ?? 'A gap', sub: i >= 0 ? count : '' };
  }
  const title = s.strip?.name ?? stripName(site, t.run);
  if (t.kind === 'end') return { title, sub: 'Where the strip ends' };
  const c = corner(s);
  const total = s.strip?.corners?.length ?? 0;
  if (!c) return { title, sub: '' };
  // Which of the two the owner is in (FX3b, WS5): along a strip from progress by strip, or a corner measured again
  // alone; "again" only for a corner measured before this arrival at it (the walk moves on from one just confirmed).
  // The header says which corner the light is on, and only that (FX6b, WT8, choice a; it takes back WR18's suffix):
  // what comes next is said in the line about the step just made (doneLine).
  const pass = s.pass && s.pass.run === t.run ? ' · measuring all again' : c.source === 'measured' ? ' · again' : '';
  return { title, sub: `Corner ${c.number} of ${total}${pass}` };
}

/**
 * alongNext says, along a strip from progress by strip (FX3b, WS5), what comes after this corner, in plain words
 * (FX5b, WR18): the strip's next corner not measured ("corner 3 is next"), or that this is the strip's last and the
 * list follows. As the server moves on (nextInStrip): the next not measured after this one, by number.
 */
export function alongNext(s: Session, number: number): string {
  const next = (s.strip?.corners ?? []).filter((c) => c.number > number && c.source !== 'measured').sort((a, b) => a.number - b.number)[0];
  return next ? `corner ${next.number} is next` : 'the strip\u2019s last, then the list';
}

/** standLine is the line under the locator: where to stand (strong) and what is known of the point. */
export function standLine(s: Session, site: Site | null): { lead: string; rest: string } | null {
  const t = s.target;
  const m = mark(s);
  if (!t) return null;
  // The gap's long description, by its two points' own names, is said here, once, on its own step (FX5b, WR17).
  if (t.kind === 'gap') return { lead: s.gap ? `Stand where you can see the gap between ${s.gap.from.name} and ${s.gap.to.name}.` : `Stand where you can see ${lowerGap(header(s, site).title)}.`, rest: 'One light is lit each side of it.' };
  const name = s.strip?.name ?? stripName(site, t.run);
  if (t.kind === 'end') {
    const cfg = s.strip?.config_lights ?? 0;
    return { lead: `Light ${n(m?.light ?? 0)}.`, rest: `The config says the last one is ${n(cfg)}.` };
  }
  const c = corner(s);
  // Each step's `next` is the leg from that step to the one after it: the walk's first step is the point shown.
  const here = s.walk?.[0];
  const next = here && sameTarget(here.target, t) && s.walk!.length > 1 ? here.next : undefined;
  const known = !c ? '' : c.source === 'measured' ? `It was measured at light ${n(c.light)}.` : `It is estimated at light ${n(c.light)}, from the config.`;
  const far = next && s.origin === 'walk' ? ` The next point is ${feet(next.meters)} away.` : '';
  return { lead: `Stand where you can see ${name}.`, rest: `${known}${far}` };
}

/** instruction is the one line (two at most) that says what to do. */
export function instruction(s: Session): string {
  const t = s.target;
  if (!t) return '';
  if (t.kind === 'gap') return s.gap?.instruction ? upperFirst(s.gap.instruction.replace(/\.$/, '')) : 'Measure from the green light to the pink light';
  if (t.kind === 'end') return SAY.instructionEnd;
  return mark(s)?.dead ? SAY.instructionDead : SAY.instruction;
}

function upperFirst(x: string): string {
  return x ? x[0]!.toUpperCase() + x.slice(1) : x;
}

/** ruler says which way each side of the ruler points in house terms (red toward light 1, green toward the end). */
export function ruler(s: Session): { before: string; after: string } {
  const st = s.strip;
  if (s.target?.kind === 'end') return { before: `Red: toward ${st?.red ?? 'its start'}`, after: SAY.nothingPast };
  return { before: `Red: toward ${st?.red ?? 'its start'}`, after: `Green: toward ${st?.green ?? 'its end'}` };
}

/** The pad's limits: the lowest and highest light the mark may reach, and why, said before the press. */
export interface PadLimits {
  lo: number;
  hi: number;
  loReason: string | null;
  hiReason: string | null;
}

export function padLimits(m: Cursor): PadLimits {
  const lo = m.lo?.light ?? 1;
  const hi = m.hi?.light ?? Math.max(lo, m.light);
  return { lo, hi, loReason: m.lo ? reasonText(m.lo.reason) : null, hiReason: m.hi ? reasonText(m.hi.reason) : null };
}

function reasonText(r: string): string {
  const t = upperFirst(r.trim());
  return t && !/[.!?]$/.test(t) ? `${t}.` : t;
}

/** step moves the mark by `by` lights as far as it can go: a press of 10 near a stop goes to the stop. */
export function step(light: number, by: number, lim: PadLimits): number {
  return Math.max(lim.lo, Math.min(lim.hi, light + by));
}

/** padReason is the line under the pad: why a button is disabled, only at its stop. */
export function padReason(light: number, lim: PadLimits): string | null {
  if (light <= lim.lo && lim.loReason) return lim.loReason;
  if (light >= lim.hi && lim.hiReason) return lim.hiReason;
  return null;
}

/** padWords are the four buttons' words: which way each moves, in house terms. */
export function padWords(s: Session): { less: string; more: string } {
  if (s.target?.kind === 'end') return { less: 'one light toward red', more: 'one light toward the end' };
  return { less: 'one light toward red', more: 'one light toward green' };
}

/**
 * padButton is one pad button's visible words and its spoken name, from one place so the two cannot part (FX5b,
 * WR19): the one-light buttons say "one light toward red" and are named so; the ten-light buttons show "lights" by
 * their 10 and are named "Ten lights toward red", "Ten lights toward green", or on a strip's end "toward the end".
 */
export function padButton(s: Session, dir: 1 | -1, ten: boolean): { words: string; name: string } {
  const w = padWords(s);
  const one = dir < 0 ? w.less : w.more;
  if (!ten) return { words: one, name: upperFirst(one) };
  return { words: 'lights', name: `Ten lights ${one.replace(/^one light /, '')}` };
}

/** endSays is the end screen's line under its button and its other buttons, in numbers before the press. */
export function endSays(s: Session, light: number): { line: string; keep: string | null; config: string | null; noChange: string } {
  const st = s.strip;
  const name = st?.name ?? '';
  const cfg = st?.config_lights ?? light;
  const saved = s.strips?.find((p) => p.run === st?.run)?.end;
  const measured = saved?.source === 'measured';
  const past = cfg - light;
  const line = past > 0 ? `Saves ${name} as ${plural(light, 'light', 'lights')}. The ${n(past)} past it ${past === 1 ? 'is' : 'are'} left dark, and its estimates are worked out again.` : `Saves ${name} as ${plural(light, 'light', 'lights')}, as many as the config says.`;
  return {
    line,
    keep: measured ? `Keep ${n(st?.lights ?? light)}` : null,
    config: measured ? `Use the config’s ${n(cfg)} again` : null,
    noChange: measured ? `Keep ${n(st?.lights ?? light)}` : `No change · it ends at ${n(cfg)}`,
  };
}

/** The answers to "Can't see it", each with what it records and what happens to the point, in the words of its case. */
export interface Answer {
  id: 'way' | 'out' | 'works' | 'dark';
  title: string;
  says: string;
  icon: 'hand' | MarkIcon | 'strip';
}

export function answers(s: Session): Answer[] {
  const c = corner(s);
  const m = mark(s);
  const inPass = !!s.pass && s.pass.run === s.target?.run;
  const name = s.strip?.name ?? '';
  const total = s.strip?.corners?.length ?? 0;
  const way = inPass
    ? 'Skips this corner in the pass. It keeps its old light if that still lies between its new neighbors.'
    : c?.source === 'measured'
      ? 'Skips this corner. It keeps its measurement.'
      : 'Skips this corner. It stays estimated and comes round again.';
  const light = n(m?.light ?? 0);
  const out: Answer = m?.dead
    ? { id: 'works', title: 'That light works after all', says: `Takes back the record that light ${light} is out.`, icon: MARKS.lightOut.icon }
    : { id: 'out', title: 'That light is out', says: `Records light ${light} as out. Then put the dark spot between the colors on the corner.`, icon: MARKS.lightOut.icon };
  return [
    { id: 'way', title: 'Something is in the way', says: way, icon: 'hand' },
    out,
    { id: 'dark', title: 'The whole strip is dark', says: `Leaves ${name}. ${total === 1 ? 'Its corner stays' : `Its ${n(total)} corners stay`} as they are.`, icon: 'strip' },
  ];
}

/** stopsLine is the last minute's line ("Calibrate stops in 40 s"), or null before it. */
export function stopsLine(secondsLeft: number | null): string | null {
  if (secondsLeft === null || secondsLeft > 60) return null;
  return `Calibrate stops in ${Math.max(0, Math.ceil(secondsLeft))} s`;
}

/** The expectation a press names (decision 19): the point shown, and for a confirm the light the mark was shown on. */
export function expectOf(s: Session, opts: { light?: boolean } = {}): Expect {
  const e: Expect = {};
  if (s.target) e.target = s.target;
  const m = mark(s);
  if (opts.light && m) e.light = m.light;
  return e;
}

export function sameTarget(a: Target, b: Target): boolean {
  return a.kind === b.kind && (a.run ?? '') === (b.run ?? '') && (a.node ?? '') === (b.node ?? '') && (a.end ?? '') === (b.end ?? '') && (a.from ?? '') === (b.from ?? '') && (a.to ?? '') === (b.to ?? '');
}

/** subjectOf is the point a screen's controls act on, as one key: another point is another instance (decision 31). */
export function subjectOf(s: Session): string {
  const t = s.target;
  if (!t) return 'none';
  return [t.kind, t.run ?? '', t.node ?? '', t.end ?? '', t.from ?? '', t.to ?? ''].join('|');
}

// Lengths, for a gap: feet and inches where the region uses them, else meters (the device remembers the other).

export type LengthUnit = 'ft' | 'm';

const FT = 0.3048;
const IN = FT / 12;

/** feet: "5 ft 4 in", "8 in". */
export function feet(m: number): string {
  const inches = Math.round(m / IN);
  const ft = Math.floor(inches / 12);
  const rest = inches % 12;
  if (ft === 0) return `${rest} in`;
  return rest ? `${ft} ft ${rest} in` : `${ft} ft`;
}

/** metersText: "1.62 m", to the centimeter. */
export function metersText(m: number): string {
  return `${(Math.round(m * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;
}

export function lengthText(m: number, unit: LengthUnit): string {
  return unit === 'ft' ? feet(m) : metersText(m);
}

/**
 * gapStep moves a length by one small step (an inch, a centimeter) or a big one (a foot, 10 cm), from the length as it
 * is shown (to the nearest small step): every press changes what is shown. From 2.00 m in feet (shown 6 ft 7 in, which
 * is 78.74 in), one inch longer is 6 ft 8 in; it was the next whole inch, 6 ft 7 in again, which looked like nothing
 * (FX6b: seen in the states' pictures, where a refused save's length typed and the one set then read the same).
 */
export function gapStep(m: number, unit: LengthUnit, dir: 1 | -1, big: boolean): number {
  const q = unit === 'ft' ? IN : 0.01;
  const to = Math.round(m / q) + dir * (big ? (unit === 'ft' ? 12 : 10) : 1);
  return Math.max(q, Math.round(to * q * 1e6) / 1e6);
}

/** readLength reads a typed length in the unit shown ("5 ft 4 in", "5'4\"", "53 in", "1.62", "1.62 m"); meters, or an error in words. */
export function readLength(typed: string, unit: LengthUnit): { value: number } | { error: string } {
  const t = typed.trim().toLowerCase();
  if (!t) return { error: 'Type a length.' };
  const ftIn = /^(\d+(?:\.\d+)?)\s*(?:ft|feet|foot|')\s*(?:(\d+(?:\.\d+)?)\s*(?:in|inches|inch|")?)?$/.exec(t);
  const inches = /^(\d+(?:\.\d+)?)\s*(?:in|inches|inch|")$/.exec(t);
  const meters = /^(\d+(?:\.\d+)?)\s*(?:m|meters|metres)?$/.exec(t);
  const cm = /^(\d+(?:\.\d+)?)\s*cm$/.exec(t);
  let v: number | null = null;
  if (ftIn) v = Number(ftIn[1]) * FT + Number(ftIn[2] ?? 0) * IN;
  else if (inches) v = Number(inches[1]) * IN;
  else if (cm) v = Number(cm[1]) / 100;
  else if (meters) v = unit === 'ft' && !/m/.test(t) ? Number(meters[1]) * FT : Number(meters[1]);
  if (v === null || !Number.isFinite(v)) return { error: unit === 'ft' ? 'Type it as 5 ft 4 in, or in meters as 1.62 m.' : 'Type it in meters, as 1.62.' };
  if (v <= 0) return { error: 'A gap is longer than nothing.' };
  if (v > 100) return { error: 'That is longer than a gap between two strips can be (100 m).' };
  return { value: v };
}

/** gapSays is the gap screen's words around its number. */
export function gapSays(s: Session, unit: LengthUnit, shown: number): { number: string; other: string; config: string; line: string; skip: string; restore: string | null } {
  const g = s.gap;
  const cfg = g?.config ?? shown;
  const name = lowerGap(header(s, null).title);
  const measured = g?.source === 'measured';
  const otherUnit: LengthUnit = unit === 'ft' ? 'm' : 'ft';
  return {
    number: lengthText(shown, unit),
    other: lengthText(shown, otherUnit),
    config: `the config says ${lengthText(cfg, unit)}`,
    line: `Changes how a pattern crosses ${name.replace(/^the gap /, '').replace(/^at /, 'at ')}. No corner moves.`.replace('crosses at ', 'crosses the gap at '),
    skip: measured ? `Skip · keep ${lengthText(g!.length, unit)}` : `Skip · keep the config’s ${lengthText(cfg, unit)}`,
    restore: measured ? `Use the config’s ${lengthText(cfg, unit)} again` : null,
  };
}

/** The rows of progress by strip, in its three groups (each left out when empty), with the straight strips last. */
export interface ProgressRows {
  left: StripProgress[];
  gapsLeft: GapProgress[];
  measured: StripProgress[];
  gapsMeasured: GapProgress[];
  waiting: StripProgress[];
  straight: StripProgress[];
}

export function progressRows(s: Session): ProgressRows {
  const by = (g: string) => (s.strips ?? []).filter((p) => p.group === g);
  const gaps = (s.gaps ?? []).filter((g) => g.lights);
  return {
    left: by('left'),
    gapsLeft: gaps.filter((g) => g.source !== 'measured'),
    measured: by('measured'),
    gapsMeasured: gaps.filter((g) => g.source === 'measured'),
    // A strip waiting for wiring with no corner has nothing to count: it is one of the straight strips.
    waiting: by('waiting').filter((p) => p.total > 0),
    straight: [...by('straight'), ...by('waiting').filter((p) => p.total === 0)],
  };
}

/** progressHead is progress by strip's header: the count and what it is made of. */
export function progressHead(s: Session): { title: string; sub: string } {
  const c = counts(s);
  const title = `${n(c.measured)} of ${n(c.corners)} corners measured`;
  const lit = c.canLight === c.measuredCanLight && c.canLight > 0 ? `All ${n(c.canLight)} that can light` : `${n(c.measuredCanLight)} of ${n(c.canLight)} that can light`;
  const sub = c.waiting > 0 ? `${lit} · ${n(c.waiting)} wait for wiring` : lit;
  return { title, sub };
}

/** cornerTile is a corner's button in an open row: "Corner 4", then "Light 103 · the top", or "Estimated". */
export function cornerTile(c: CornerInfo): { title: string; sub: string; estimated: boolean } {
  const where = c.name ? ` · ${c.name}` : '';
  if (c.held) return { title: `Corner ${c.number}`, sub: `Held at light ${n(c.held)}, not saved yet`, estimated: false };
  // The design's caption, on one line (WS40): "Estimated", or the light with the config's name for the point.
  if (c.source !== 'measured') return { title: `Corner ${c.number}`, sub: `Estimated${where}`, estimated: true };
  return { title: `Corner ${c.number}`, sub: `Light ${n(c.light)}${where}`, estimated: false };
}

/** endTile is a strip's "Its end" button: the light it ends at and where that comes from. */
export function endTile(p: StripProgress): { title: string; sub: string; config: boolean } {
  const cfg = p.end.source !== 'measured';
  return { title: 'Its end', sub: cfg ? `Light ${n(p.end.light)}, from config` : `Light ${n(p.end.light)}, measured`, config: cfg };
}

/** pipsOf are a strip's corners as pips: filled is measured, hollow estimated. */
export function pipsOf(p: StripProgress): boolean[] {
  return (p.corners ?? []).map((c) => c.source === 'measured');
}

/** photoRow is a strip's blocks in wall photo mode: "16 blocks and 20 lights". */
export function photoRow(blocks: number, rest: number): string {
  const b = plural(blocks, 'block', 'blocks');
  return rest > 0 ? `${b} and ${plural(rest, 'light', 'lights')}` : b;
}

/** doneLine is the line that says what was just done, with what Undo takes back; a pending confirmation inside a pass is not saved. */
/**
 * inUnit says a length the server wrote in both units, "3 ft 10 in (1.17 m)", in the one this device uses (FX3b, WS37):
 * feet and inches, or meters to the centimeter, as the gap's buttons move. Words with no such length are as they are.
 */
export function inUnit(words: string, unit: LengthUnit): string {
  return words.replace(/(\d+ ft(?: \d+ in)?|\d+ in) \((\d+\.\d{2}) m\)/g, (_, imp: string, m: string) => (unit === 'ft' ? imp : `${m} m`));
}

/**
 * doneLine is the line that says what was done, with its Undo (FX5b, WR3, WR9, WR37). It is the design's line, live,
 * only for a step made during the lighting that is on now (Done.lit, the server's); any other step, while idle, in
 * wall photo mode, or from an earlier lighting once the house is lit again, is a quiet row that says when it was made,
 * "Earlier, at 9:41 pm: …" (FX3b, WS14), until this lighting's first step takes its place. A corner's line names its
 * strip wherever the strip is not the one on the screen: in the quiet row always, on the start screen and progress by
 * strip, and live once the session is on another strip. The time is the step's own (Done.at), never the wall clock.
 * The Undo's visible word is always "Undo"; what it takes back is its spoken name (undo).
 */
export function doneLine(s: Session, unit: LengthUnit = 'ft', where: 'point' | 'list' | 'start' = 'point'): { text: string; quiet: boolean; drawn: { lead: string; tail: string } | null; next: string; undo: string | null; undoWords: string | null; step: number | null; back: string | null } | null {
  const d = s.done;
  if (!d) return null;
  const quiet = !s.lighting || !!s.photo || !d.lit;
  const inPass = !!s.pass;
  const strip = d.strip ? (s.strips?.find((p) => p.run === d.strip)?.name ?? null) : null;
  const named = !!strip && (quiet || where !== 'point' || s.target?.run !== d.strip);
  // Along a strip, the line about a corner just measured says what comes next (FX6b, WT8): alongNext is its source.
  const measured = /^Corner (\d+) measured\b/.exec(d.text);
  const next = !quiet && where === 'point' && s.origin === 'strip' && d.strip === s.target?.run && measured ? ` · ${alongNext(s, Number(measured[1]))}` : '';
  const words = inUnit(named ? withStrip(d.text, strip!) : d.text, unit) + next;
  return {
    text: quiet ? earlier(clockTime(d.at), words) : words,
    quiet,
    // Lit, the quiet row is drawn shortened and reordered: what was done, with its strip and corner first, then its time
    // last, so a cut can take only the time (FX6b, WT1). Its whole words (text) stay its spoken name.
    drawn: quiet && (s.lighting || !!s.photo) ? { lead: words.replace(' measured at light ', ' at light '), tail: ` · ${clockTime(d.at)}` } : null,
    next, // what comes next along the strip, the end of text: drawn unbroken (WT8)
    undo: s.undo ? inUnit(s.undo, unit) : null,
    undoWords: s.undo ? 'Undo' : null,
    step: s.undo_step ?? null,
    back: inPass && s.pass?.back ? s.pass.back : null,
  };
}

/** withStrip names a line's strip: "Corner 1 of Shed eave measured …", "Light 41 on Shed eave recorded as out". */
export function withStrip(text: string, strip: string): string {
  if (text.includes(strip)) return text;
  const corner = /^((?:Undone: )?[Cc]orner \d+)/.exec(text);
  if (corner) return `${corner[1]} of ${strip}${text.slice(corner[1]!.length)}`;
  const light = /^((?:Undone: )?[Ll]ight [\d,]+) (recorded as out|works after all)/.exec(text);
  if (light) return `${light[1]} on ${strip}${text.slice(light[1]!.length)}`;
  return text;
}

/** earlier is the quiet row: "Earlier, at 9:41 pm: Corner 1 …", or for an Undo "Earlier, at 9:41 pm, undone: corner 1 …" (WR37). */
function earlier(time: string, words: string): string {
  const undone = /^Undone: (.*)$/.exec(words);
  return undone ? `Earlier, at ${time}, undone: ${undone[1]}` : `Earlier, at ${time}: ${words}`;
}

/** topicPractice: whether the server is in practice mode (a confirm saves nothing). */
export function practiceOf(t: CalibrationTopic | undefined): boolean {
  return t?.practice ?? false;
}

/** calibrateIt is a strip card's "Calibrate it" (W2b): the start screen aimed at the strip (an address; it lights nothing), or why not. */
export function calibrateIt(p: Pick<StripProgress, 'run' | 'group' | 'total'> | undefined): { to: string | null; reason: string | null } {
  if (!p) return { to: null, reason: 'Calibrate has not said yet what this strip has to measure.' };
  if (p.group === 'waiting') return { to: null, reason: SAY.waitingWiring };
  if (p.total === 0) return { to: null, reason: 'It is straight: there is no corner to measure.' };
  // Every corner measured: its list of corners, where any can be done again (W2b; review 2, N2).
  if (p.group === 'measured') return { to: `workshop/calibrate/strips?strip=${encodeURIComponent(p.run)}`, reason: null };
  return { to: pathFor({ strip: p.run, from: 'progress' }), reason: null };
}

/**
 * returnsToList is whether the phone goes back to progress by strip after a press on a point is done: the session, as
 * the press left it, counts its point (or the point it just left) as opened from progress, and no pass is open.
 */
export function returnsToList(s: Session | undefined): boolean {
  return !!s && s.origin === 'progress' && !s.pass;
}

/**
 * boxOf is the box (meters, with a margin) around a strip's lights whose positions are known, sampling at most 64 of
 * them, or null when none is. Pure.
 */
export function boxOf(first: number, last: number, position: (pixel: number) => readonly [number, number, number] | null): [number, number, number, number, number, number] | null {
  const n = last - first + 1;
  const step = Math.max(1, Math.floor(n / 64));
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (let p = first; p <= last; p += step) {
    const at = position(p);
    if (!at) continue;
    any = true;
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, at[i]!);
      hi[i] = Math.max(hi[i]!, at[i]!);
    }
  }
  if (!any) return null;
  const pad = 1; // a meter round it, so the strip is seen in its place
  return [lo[0]! - pad, lo[1]! - pad, lo[2]! - pad, hi[0]! + pad, hi[1]! + pad, hi[2]! + pad];
}


/** lightsOut lists the lights Calibrate recorded as out, strip by strip, for the Strips detail: their key ("controller:index") and words. */
export function lightsOut(s: Session): { key: string; says: string }[] {
  const out: { key: string; says: string }[] = [];
  for (const p of s.strips ?? []) for (const o of p.out ?? []) out.push({ key: `${o.controller}:${o.index}`, says: `Light ${n(o.light)} on ${p.name}` });
  return out;
}

/**
 * markLine is the mark's light under the ruler (WS11): its number and how far it is from where it started, the corner's
 * estimate or its measured light (a strip's end: the config's or its measured end), as the session holds it, so it
 * moves with each press and each repeat of a hold that arrived. Null on a gap, or with no mark.
 */
export function markLine(s: Session): string | null {
  const m = mark(s);
  const t = s.target;
  if (!m || !t || t.kind === 'gap') return null;
  let from: number | null = null;
  let measured = false;
  if (t.kind === 'end') {
    const e = s.strips?.find((p) => p.run === t.run)?.end;
    if (e) {
      from = e.light;
      measured = e.source === 'measured';
    }
  } else {
    const c = corner(s);
    if (c) {
      from = c.light;
      measured = c.source === 'measured';
    }
  }
  const head = `Light ${n(m.light)}`;
  if (from === null) return head;
  const k = Math.abs(m.light - from);
  const where = t.kind === 'end' ? (measured ? 'where it was measured' : 'the config’s end') : measured ? 'where it was measured' : 'the estimate';
  return k === 0 ? `${head} · on ${where}` : `${head} · ${plural(k, 'light', 'lights')} from ${where}`;
}

/** clockTime is a time of day as the line says it, "9:41 pm", from an ISO time; "" for none. */
export function clockTime(iso: string | undefined): string {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return '';
  return t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s?AM$/, ' am').replace(/\s?PM$/, ' pm');
}

/** A save on Calibrate's screens (acts.ts): what is being saved, for what a save that was not done says. */
export type SaveKind = 'corner' | 'end' | 'gap' | 'out' | 'works' | 'config' | 'undo';

/** SaveRef is one save as the session would show it done: its point, and the value it saves. */
export type SaveRef =
  | { kind: 'corner'; run: string; node: string; light: number }
  | { kind: 'end'; run: string; light: number }
  | { kind: 'gap'; from: string; to: string; meters: number }
  | { kind: 'out' | 'works'; controller: string; index: number }
  | { kind: 'config'; end?: string; from?: string; to?: string }
  | { kind: 'undo'; step: number };

/**
 * savedNow reads, from a session as the server holds it, whether one save is done there, and what is set (FX3b review
 * 1, M1): when no answer came, the screen says what is set only from the session it reads afterwards, never from its
 * memory of before. set is a sentence's end ("light 140, estimated", "3 ft 9 in, the config’s", "not recorded as out").
 */
export function savedNow(r: SaveRef, s: Session, unit: LengthUnit = 'ft'): { done: boolean; set: string } {
  const strip = (run: string) => s.strips?.find((p) => p.run === run);
  const gap = (from: string, to: string) => s.gaps?.find((g) => g.target.from === from && g.target.to === to);
  const gapSet = (g: GapProgress) => `${lengthText(g.length, unit)}${g.source === 'measured' ? '' : ', the config\u2019s'}`;
  switch (r.kind) {
    case 'corner': {
      const c = strip(r.run)?.corners?.find((x) => x.node === r.node);
      if (!c) return { done: false, set: 'as it was' };
      return { done: c.source === 'measured' && c.light === r.light, set: `light ${n(c.light)}${c.source === 'measured' ? '' : ', estimated'}` };
    }
    case 'end': {
      const e = strip(r.run)?.end;
      if (!e) return { done: false, set: 'as it was' };
      return { done: e.source === 'measured' && e.light === r.light, set: `light ${n(e.light)}${e.source === 'measured' ? '' : ', from the config'}` };
    }
    case 'gap': {
      const g = gap(r.from, r.to);
      if (!g) return { done: false, set: 'as it was' };
      return { done: g.source === 'measured' && Math.abs(g.length - r.meters) < 0.0005, set: gapSet(g) };
    }
    case 'out':
    case 'works': {
      const listed = (s.strips ?? []).some((p) => (p.out ?? []).some((o) => o.controller === r.controller && o.index === r.index));
      const cur = (s.cursors ?? []).find((c) => c.controller === r.controller && c.index === r.index);
      const isOut = listed || !!cur?.dead;
      return { done: r.kind === 'out' ? isOut : !isOut, set: isOut ? 'recorded as out' : 'not recorded as out' };
    }
    case 'config': {
      if (r.from && r.to) {
        const g = gap(r.from, r.to);
        return g ? { done: g.source !== 'measured', set: gapSet(g) } : { done: false, set: 'as it was' };
      }
      const e = r.end ? strip(r.end)?.end : undefined;
      return e ? { done: e.source !== 'measured', set: `light ${n(e.light)}${e.source === 'measured' ? ', measured' : ', from the config'}` } : { done: false, set: 'as it was' };
    }
    case 'undo':
      return { done: (s.undo_step ?? 0) !== r.step, set: (s.undo_step ?? 0) !== r.step ? 'taken back' : 'not taken back' };
  }
}

/**
 * saveSays is what a save on these screens says when its answer was not "done" (WS3; FX3b review 1, M1), in its own
 * words; null when it was done. A refusal says what was refused, why, and what is set (found: the session the page
 * holds, which a refusal did not change). An answer that did not come says so, and says what is set only from the
 * session read from the server afterwards (found): while it is read, that it is being read; found done, that it was
 * done; found not done, what is set; unreadable (found null), that it cannot say. entered is the value being saved
 * ("light 141", "3 ft 10 in"). A save the server did not do by its deadline is never done afterwards (decision 25).
 */
export function saveSays(kind: SaveKind, out: Outcome, entered: string, found: { done: boolean; set: string } | null | undefined): string | null {
  if (out.kind === 'done') return null;
  const what: Record<SaveKind, string> = {
    corner: `the corner at ${entered}`,
    end: `the end at ${entered}`,
    gap: `the gap at ${entered}`,
    out: `recording ${entered} as out`,
    works: `taking back the record that ${entered} is out`,
    config: `going back to the config\u2019s ${entered}`,
    undo: `the Undo of ${entered}`,
  };
  const did = kind === 'out' || kind === 'works' || kind === 'undo';
  const now = (f: { set: string }) => (kind === 'out' || kind === 'works' ? `It is ${f.set}.` : kind === 'undo' ? `The step is ${f.set}.` : `It is set at ${f.set}.`);
  if (out.kind === 'refused') {
    const why = lowerFirst(out.text.replace(/[.\s]+$/, ''));
    return `${upper(what[kind])} ${did ? 'was not done' : 'was not saved'}: ${why}.${found ? ` ${now(found)}` : ''}`;
  }
  const lost = out.kind === 'restarted' ? 'Glowstack restarted before it answered' : 'No answer came';
  // Not known (FX3b review 2, M1): nothing here says saved or not saved, only that it is not known yet.
  const whether = `whether it ${did ? 'was done' : 'was saved'}`;
  if (found === undefined) return `${lost} for ${what[kind]}, so it is not known yet ${whether}. Reading what Glowstack holds now…`;
  if (found === null) return `${lost} for ${what[kind]}, and Glowstack has not answered a read of what it holds, so it is not known ${whether}. Nothing is sent again until it is.`;
  if (found.done) return `${lost}, but ${what[kind]} ${did ? 'was done' : 'was saved'}. ${now(found)}`;
  return `${lost}, and ${what[kind]} ${did ? 'was not done' : 'was not saved'}: Glowstack holds no such change. ${now(found)}`;
}

function upper(t: string): string {
  return t && t[0]!.toUpperCase() + t.slice(1);
}

function lowerFirst(t: string): string {
  return t && /^[A-Z][a-z]/.test(t) && !/^(Glowstack|Calibrate)\b/.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t;
}

/** outsMore is a line for each strip whose lights recorded as out are more than are listed (review 5, N1). */
export function outsMore(s: Session): string[] {
  return (s.strips ?? [])
    .filter((p) => (p.out_more ?? 0) > 0)
    .map((p) => `${plural(p.out_more ?? 0, 'more light', 'more lights')} on ${p.name} ${p.out_more === 1 ? 'is' : 'are'} recorded as out. Take one above back and the next is listed.`);
}

/**
 * othersOn is the desk's chip (W8: "who else is on it, and is there only when another screen is"): the other screens
 * whose press changed this session in the last ten minutes, or null for none. A screen is one by its public id (me is
 * this screen's, SessionReply.screen), never by its name, which is for display only and may be shared or changed
 * (review 5, S2). It says what it means: who pressed, not who is looking, which nothing a screen does by looking tells
 * the server (the watch hold is gone, review 1's ruling).
 */
export function othersOn(screens: readonly ScreenOn[] | null | undefined, me: string): string | null {
  const others = (screens ?? []).filter((x) => x.screen !== me).map((x) => x.label || 'A screen');
  if (others.length === 0) return null;
  const names = others.length <= 2 ? others.join(' and ') : `${others.slice(0, 2).join(', ')} and ${others.length - 2} more`;
  return `Also pressed in the last 10 minutes: ${names}`;
}
