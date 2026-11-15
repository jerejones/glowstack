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
