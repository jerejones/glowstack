// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What Tonight shows, worked out from the topics: which looks are full
// cards and which fold to one line, the time a look has left, the
// favorites row. Pure, so node --test runs it (tonight.test.ts).

import type { LibraryLook } from '../api/types.gen.ts';
import { count } from '../words.ts';

/** How many looks stay full cards once the rest fold (the design's "the newest two"). */
export const FULL = 2;
/** Up to this many, every look is a full card (p-tonight draws three). */
export const ALL_FULL = 3;

/** fold splits the looks on the house, top first, into full cards and folded lines. */
export function fold<T>(looks: readonly T[]): { full: T[]; folded: T[] } {
  if (looks.length <= ALL_FULL) return { full: [...looks], folded: [] };
  return { full: looks.slice(0, FULL), folded: looks.slice(FULL) };
}

/**
 * stack is the cards as Tonight draws them, top first: each look, whether
 * it is a full card or a folded line, and the words drawn above it, the
 * stack's order said in place: "on top of" between full cards, "on top of
 * N more" above the first folded line, and nothing above the first look.
 */
export function stack<T>(looks: readonly T[], overlaps: (above: T, below: T) => boolean = () => true): { look: T; kind: 'card' | 'line'; over: string | null }[] {
  const { full, folded } = fold(looks);
  return [
    // "on top of" joins a card to the one above only where their places share lights (FX1, D17): two looks on
    // places apart are not one over the other.
    ...full.map((look, i) => ({ look, kind: 'card' as const, over: i > 0 && overlaps(full[i - 1] as T, look) ? 'on top of' : null })),
    ...folded.map((look, i) => ({ look, kind: 'line' as const, over: i === 0 ? `on top of ${folded.length} more` : null })),
  ];
}

/** timeLeft writes how long a look with an end has left: "9 min left", "1 h 20 min left", "ends at 11:30 pm". */
export function timeLeft(until: string | null, now: number, clock: (ms: number) => string): string | null {
  if (!until) return null;
  const end = Date.parse(until);
  if (Number.isNaN(end)) return null;
  const min = Math.round((end - now) / 60000);
  if (min < 1) return 'ending now';
  if (min < 60) return `${min} min left`;
  if (min < 12 * 60) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m === 0 ? `${h} h left` : `${h} h ${m} min left`;
  }
  return `ends at ${clock(end)}`;
}

/** looksCount is the heading over the cards: the count once there are more than the cards show whole. */
export function onTheHouse(n: number): string {
  return n > ALL_FULL ? `On the house · ${count(n)} looks` : 'On the house';
}

/** percent writes a fraction (0 to 1) as a whole percent. */
export function percent(x: number): string {
  return `${Math.round(Math.max(0, Math.min(1, x)) * 100)}%`;
}

/**
 * favorites is what the favorites row holds: the favorites, or with none,
 * the first six looks under the title "Looks" (plan 3.7), ending with
 * "Choose favorites".
 */
export function favoritesRow(looks: readonly LibraryLook[] | null | undefined): { title: 'Favorites' | 'Looks'; looks: LibraryLook[]; choose: boolean } {
  const all = looks ?? [];
  const favs = all.filter((l) => l.favorite);
  if (favs.length > 0) return { title: 'Favorites', looks: favs, choose: false };
  return { title: 'Looks', looks: all.slice(0, 6), choose: true };
}

/**
 * CardForm is how a look on the house is drawn (the design's "A look that
 * cannot show says so in one line"):
 *
 *   card     its card, with its brightness
 *   amber    its card, with one amber line in place of its place ("Not
 *            showing: Porch is at 0%"), which opens the light path
 *   unwired  one line: "… · not wired yet · Why?"
 *   hidden   one line: "… · hidden under … · Take off"
 *
 * It keeps its place in the stack either way.
 */
export type CardForm = { kind: 'card' } | { kind: 'amber'; text: string } | { kind: 'unwired' } | { kind: 'hidden'; text: string };

export function cardForm(l: { showing: string; not_showing: { step: string; cause: string; text: string } | null }): CardForm {
  const ns = l.not_showing;
  if (!ns) return { kind: 'card' };
  if (ns.step === 'look' && ns.cause === 'covered') return l.showing === 'hidden' ? { kind: 'hidden', text: ns.text } : { kind: 'card' };
  if (ns.step === 'strips' && ns.cause === 'not_wired') return { kind: 'unwired' };
  return { kind: 'amber', text: ns.text };
}

/**
 * partDark is Tonight's one line under the house (FX1, D27): for the top
 * look that shows in part while some of its lights cannot (the server's
 * cant_light, a fact about the house), what stops them and what that
 * leaves, in decision 20's words: dark for a strip that cannot light, not
 * known for a controller that does not answer. Null when no look has it.
 */
export function partDark(looks: readonly { id: string; name: string; cant_light?: { step: string; cause?: string; text: string } | null }[] | null | undefined): { look: string; says: string; mark: 'not_wired' | 'repair' | 'replace' | 'unanswered' } | null {
  const l = (looks ?? []).find((x) => x.cant_light);
  if (!l?.cant_light) return null;
  const leaves = l.cant_light.step === 'strips' ? `so part of ${l.name} stays dark` : `so what part of ${l.name} shows is not known`;
  // The key's own mark for what the line says (FX1b, P18).
  const cause = l.cant_light.cause;
  const mark = l.cant_light.step !== 'strips' ? 'unanswered' : cause === 'repair' || cause === 'replace' ? cause : 'not_wired';
  return { look: l.id, says: `${l.cant_light.text}, ${leaves}.`, mark };
}

/** spansMeet says whether two places, as their spans, share any light. */
export function spansMeet(a: readonly (readonly [number, number])[] | null | undefined, b: readonly (readonly [number, number])[] | null | undefined): boolean {
  return (a ?? []).some(([lo, hi]) => (b ?? []).some(([p, q]) => lo <= q && hi >= p));
}

/**
 * fitStage is the height Tonight gives the picture (FX1b, P8, P38): as tall
 * as `most`, but short enough that the newest card ends `gap` above the tab
 * bar on the first screen, never under `least` (120 px: FX1b review 1, S1, the busy house at 100% text). All in px, in the page's
 * own coordinates: where the picture starts, how much stands between its
 * bottom and the newest card's, and where the tab bar starts.
 */
export function fitStage(m: { stageTop: number; below: number; barTop: number }, least = 120, most = 260, gap = 8): number {
  return Math.round(Math.max(least, Math.min(most, m.barTop - gap - m.stageTop - m.below)));
}

/**
 * barTopAtFirst is where the tab bar starts on the first screen (scrolled to the top), in the page's coordinates,
 * from the bar's box as it is drawn now, scrolled by scrollY in a window innerHeight tall. The bar is sticky at the
 * window's foot (TabBar.module.css): scrolled, its box stays there while the page moves, so its top plus scrollY is
 * not where it starts on the first screen; read so, the picture took its full height whenever Tonight was measured
 * scrolled, and the cards under a thumb moved down by what it gained (T-frame). On the first screen the bar stands at
 * the window's foot, or higher where the page ends above it. With no bar, the window's foot.
 */
export function barTopAtFirst(bar: { top: number; height: number } | null, scrollY: number, innerHeight: number): number {
  if (!bar) return innerHeight;
  return Math.min(innerHeight - bar.height, bar.top + scrollY);
}

/** heldRoom is the min-height a screen keeps so the page never ends above what is on screen (holdEnd, T-frame). */
export function heldRoom(m: { scrollY: number; innerHeight: number; screenTop: number; after: number; docHeight: number }): number {
  // Past the end (a rubber-band overscroll) the page's end is what counts, never more.
  const y = Math.max(0, Math.min(m.scrollY, m.docHeight - m.innerHeight));
  return Math.max(0, Math.round(y + m.innerHeight - m.screenTop - m.after));
}
