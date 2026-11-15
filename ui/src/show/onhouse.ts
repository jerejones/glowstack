// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the show editor's foot says of the house (FX4, T1 and T20). It is
// read from the house as the server publishes it (the house topic's looks,
// each with the saved version of the show it plays), never from a memory
// of a press: opened again later, or put on from another screen, it says
// the same; taken off anywhere, it goes.
//
//   - The show the editor was opened for is on the house, as saved: the
//     line says so, in the tone of real light, beside "Take it off"; Put
//     on is not offered for a second copy, and says why.
//   - It is on in another saved version than the one saved now: the line
//     says "a different saved version" (FX4, review 1, M3). Two versions'
//     ids being unequal says they differ, never which is older: a second
//     screen may have put a newer one on, and the library's Undo taken
//     this one back. Put on returns.
//   - Whichever: the line says what the pictures rehearse, this screen's
//     changes not saved, or the version saved now, apart from the house.
//   - It is not on: no line; Put on is as the gate says.
//   - A press unanswered: the button says so and cannot be pressed again.
//
// The pictures stay a rehearsal either way, and the line says so. Pure, so
// node --test runs it as a table (onhouse.test.ts).

/** A look on the house, as the house topic has it (the fields read here). */
export interface OnHouseLook {
  id: string;
  pattern: string;
  show_version?: string | undefined;
  place: { name: string };
  /** Its name, and the newer looks that hide it, as the house publishes them (FX4b, TB14: what the show covers). */
  name?: string;
  hidden_by?: readonly { id: string; name: string }[] | null;
}

export interface FootWords {
  /** Why Put on cannot be pressed, or null; busy while a press is unanswered. */
  why: string | null;
  busy: boolean;
  /** The line beside it while the show is on the house, or null. */
  line: string | null;
  /** The house's look "Take it off" takes off, or null. */
  takeOff: string | null;
}

export interface FootWordsOf {
  /** The opened show's id and name, and its saved version as shown (null: never saved). */
  show: string;
  name: string;
  saved: string | null;
  /** Why the engine's condition holds Put on, in words, or null when it may be pressed (closure.ts, putOnGate). */
  gate: string | null;
  looks: readonly OnHouseLook[];
  pending: boolean;
  /** The opened show on this screen has changes not saved (the pictures rehearse them). */
  unsaved?: boolean;
}

export const ON_HOUSE_WORDS = {
  on: (name: string, place: string, unsaved = false) => `${name} is on the house, on ${place}. ${unsaved ? 'These pictures rehearse this screen\'s changes, not saved.' : 'These pictures are still the rehearsal.'}`,
  different: (name: string, place: string, unsaved = false) =>
    `${name} is on the house, on ${place}, in a different saved version from the one saved now. ${unsaved ? 'These pictures rehearse this screen\'s changes, not saved.' : 'These pictures rehearse the version saved now.'}`,
  already: (name: string) => `${name} is on the house as saved. Take it off first to put it on again.`,
  putting: 'Putting it on…',
  put: (name: string, place: string) => `Put ${name} on the house, on ${place}.`,
  // FX4b, TB8: the statement when it shares the foot (changes waiting, a refusal), each at most two lines.
  onShort: (name: string, place: string) => `${name} is on the house, on ${place}.`,
  onWaiting: (name: string, place: string) => `${name} is on the house, on ${place}. Save to put these changes on.`,
  differentShort: (name: string, place: string) => `${name} is on the house, on ${place}, in a different saved version.`,
  putAfterSave: 'Put the show on the house once it is saved.',
  // FX4b, TB14: what the show covers on the house, from the house as published (the studio's word: "covered").
  covers: (names: string) => ` It covers ${names}.`,
  // Before the press: it goes on top, over what is there (the studio's try-on: "on top of everything and cover it").
  willCover: (top: string, more: number) => `Goes on top, over ${top}${more ? ` and ${more} more` : ''}.`,
  /** Two named, then how many more: the statement stays within the foot's bound. */
  andMore: (two: readonly string[], more: number) => `${two.join(', ')} and ${more} more ${more === 1 ? 'look' : 'looks'}`,
};

export function footWords({ show, name, saved, gate, looks, pending, unsaved = false }: FootWordsOf, w = ON_HOUSE_WORDS): FootWords {
  const mine = looks.filter((l) => l.pattern === show && l.show_version);
  const same = saved ? mine.find((l) => l.show_version === saved) : undefined;
  const other = mine.find((l) => l.show_version !== saved);
  const on = same ?? other ?? null;
  const line = !on ? null : same ? w.on(name, on.place.name, unsaved) : w.different(name, on.place.name, unsaved);
  if (pending) return { why: null, busy: true, line, takeOff: on?.id ?? null };
  return { why: same ? w.already(name) : gate, busy: false, line, takeOff: on?.id ?? null };
}

/** Why Put on waits, as the gate says it (closure.ts, putOnGate): its kind, and its words. */
export interface FootGate {
  kind: 'new' | 'unsaved' | 'unsaved-unknown' | 'gone' | 'moved' | 'problem';
  text: string;
}

export interface FootOf extends Omit<FootWordsOf, 'gate'> {
  /** Why Put on waits, or null when it may be pressed. */
  gate: FootGate | null;
  /** The link's reason nothing can be pressed, or null. */
  live: string | null;
  /** Save's words while there is something to save, or null. */
  save: string | null;
  /** What the last press on Save said (a refusal, a wait), or null. */
  saveSaid: string | null;
  /** What the last press on Put on or Take it off said, or null. */
  putSaid: string | null;
  /** The looks a show put on now would go over, top first, as the house publishes them (House.under_put_on). */
  under?: readonly { id: string; name: string }[] | null;
  /** The editor is inside a show inside a show: Put on puts on the one opened. */
  inside: boolean;
}

/** What the foot holds (FX4b, TB8): each thing once, from the house as published. */
export interface Foot {
  /** Save's words, the prominent control while there is something to save; null: no Save. */
  save: string | null;
  saveSaid: string | null;
  /** The statement that the show is on the house, with Take it off on its line; null when it is not. */
  statement: { text: string; takeOff: string } | null;
  /** Put on: the warm button, or one quiet line saying why it waits, in its place; null when it is not offered. */
  put: { kind: 'button'; busy: boolean } | { kind: 'why'; text: string } | null;
  putSaid: string | null;
  /** Before the press, what Put on will go over, one quiet line under it; null when nothing (FX4b, TB14). */
  putCovers: string | null;
  /** The line naming the show Put on puts on, inside a show inside a show (only beside the button). */
  putsOnRoot: boolean;
}

const SAVE_FIRST = new Set<FootGate['kind']>(['new', 'unsaved', 'unsaved-unknown']);

/**
 * footOf is the foot's whole content in every state (FX4b, TB8), one pure function, tested as a table
 * (onhouse.test.ts). The statement is the long one when it is alone and the short one when it shares the foot; while
 * Save is there, a Put on that waits only for the save says so in one short line, or in the statement; a show on the
 * house as saved, with nothing to save, offers no second copy and says so once.
 */
export function footOf(f: FootOf, w = ON_HOUSE_WORDS): Foot {
  const words = footWords({ ...f, gate: f.live ?? f.gate?.text ?? null }, w);
  const mine = f.looks.filter((l) => l.pattern === f.show && l.show_version);
  const same = f.saved ? mine.some((l) => l.show_version === f.saved) : false;
  const place = words.takeOff ? (f.looks.find((l) => l.id === words.takeOff)?.place.name ?? '') : '';
  const crowded = f.save !== null || f.saveSaid !== null || f.putSaid !== null;
  const waitsForSave = f.live === null && f.gate !== null && SAVE_FIRST.has(f.gate.kind) && f.save !== null;
  let statement: Foot['statement'] = null;
  if (words.takeOff) {
    const on = words.takeOff;
    // The looks the house says this one hides (hidden_by), said when the statement has the foot to itself.
    const under = f.looks.filter((l) => l.id !== on && (l.hidden_by ?? []).some((h) => h.id === on)).map((l) => l.name ?? '').filter(Boolean);
    const covers = !crowded && under.length ? w.covers(under.length > 2 ? w.andMore(under.slice(0, 2), under.length - 2) : joinAnd(under)) : '';
    const text = (same ? (waitsForSave ? w.onWaiting(f.name, place) : crowded ? w.onShort(f.name, place) : w.on(f.name, place, f.unsaved)) : crowded ? w.differentShort(f.name, place) : w.different(f.name, place, f.unsaved)) + covers;
    statement = { text, takeOff: on };
  }
  let put: Foot['put'];
  if (words.busy) put = { kind: 'button', busy: true };
  else if (f.live !== null) put = { kind: 'why', text: f.live };
  else if (same && f.gate === null) put = null; // on as saved: the statement says so; no second copy
  else if (f.gate === null) put = { kind: 'button', busy: false };
  else if (waitsForSave) put = same ? null : { kind: 'why', text: w.putAfterSave };
  else put = { kind: 'why', text: f.gate.text };
  // Before the press, what it will go over: the house's own list, the show's own look left out (it is never under itself).
  const mineIds = new Set(mine.map((l) => l.id));
  const over = (f.under ?? []).filter((l) => !mineIds.has(l.id)).map((l) => l.name);
  // One line: the top one named, then how many more (the foot keeps TB1's lines and Brightness whole).
  const putCovers = put?.kind === 'button' && !put.busy && !f.putSaid && over.length ? w.willCover(over[0] as string, over.length - 1) : null;
  return { save: f.save, saveSaid: f.saveSaid, statement, put, putSaid: f.putSaid, putsOnRoot: f.inside && put?.kind === 'button', putCovers };
}

/** joinAnd joins names as a sentence does: "A", "A and B", "A, B and C". */
function joinAnd(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
