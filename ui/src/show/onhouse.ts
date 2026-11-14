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
//   - It is on, in a version saved before the one on screen: the line
//     says the house still has the earlier version, and Put on returns.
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
}

export const ON_HOUSE_WORDS = {
  on: (name: string, place: string) => `${name} is on the house, on ${place}. These pictures are still the rehearsal.`,
  earlier: (name: string, place: string) => `${name} is on the house, on ${place}, as it was before its last save. These pictures are the rehearsal of the new one.`,
  already: (name: string) => `${name} is on the house as saved. Take it off first to put it on again.`,
  putting: 'Putting it on…',
  put: (name: string, place: string) => `Put ${name} on the house, on ${place}.`,
};

export function footWords({ show, name, saved, gate, looks, pending }: FootWordsOf, w = ON_HOUSE_WORDS): FootWords {
  const mine = looks.filter((l) => l.pattern === show && l.show_version);
  const same = saved ? mine.find((l) => l.show_version === saved) : undefined;
  const other = mine.find((l) => l.show_version !== saved);
  const on = same ?? other ?? null;
  const line = !on ? null : same ? w.on(name, on.place.name) : w.earlier(name, on.place.name);
  if (pending) return { why: null, busy: true, line, takeOff: on?.id ?? null };
  return { why: same ? w.already(name) : gate, busy: false, line, takeOff: on?.id ?? null };
}
