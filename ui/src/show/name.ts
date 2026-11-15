// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the show's Name field says (FX4b, TB20, TB15; choices 4 and 5):
//
//   - An empty name: refused at the field, in words (the field's own check);
//     never replaced by another name unseen.
//   - A new show still under the engine's placeholder: nothing, until its
//     first Save asks for a name, once; then a line to name it. The next
//     press on Save saves under whatever is there.
//   - A name another show or look already has: said at the field, with one
//     press that takes the name with a number after it. Saving under it is not
//     refused (whether two may share a name is not decided).
//   - Its own name, or a fresh one: nothing.
//
// Pure, so node --test runs it as a table (name.test.ts).

export const NAME_WORDS = {
  placeholder: 'New show',
  blank: 'A name needs at least one letter.',
  nameIt: 'Give it a name, then press Save again. Saved as it is, it is called New show.',
  inUse: (name: string) => `Another show or look is already called ${name}.`,
  useOffer: (name: string) => `Call it ${name}`,
};

export interface NameSays {
  /** The line under the field, or null. */
  line: string | null;
  /** A name with a number, offered in one press, or null. */
  offer: string | null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** nextFree is name with the lowest number after it that no other has: "Kites 2", "Kites 3". */
export function nextFree(name: string, taken: readonly string[]): string {
  const base = name.trim().replace(/\s+\d+$/, '');
  for (let n = 2; ; n++) if (!taken.some((t) => same(t, `${base} ${n}`))) return `${base} ${n}`;
}

/**
 * nameSays is what the Name field says of name (as the show has it), for a show whose source is source, asked once
 * for a name or not, with the names every other show and look has (taken: never this show's own).
 */
export function nameSays({ name, source, asked, taken }: { name: string; source: 'config' | 'saved' | 'new'; asked: boolean; taken: readonly string[] }, w = NAME_WORDS): NameSays {
  if (!name.trim()) return { line: w.blank, offer: null };
  if (source === 'new' && name === w.placeholder) return { line: asked ? w.nameIt : null, offer: null };
  if (taken.some((t) => same(t, name))) return { line: w.inUse(name.trim()), offer: nextFree(name, taken) };
  return { line: null, offer: null };
}

/** unnamed says whether a show's first Save should ask for a name: a new show still under the placeholder. */
export const unnamed = (v: { name: string; source: 'config' | 'saved' | 'new' }, w = NAME_WORDS): boolean => v.source === 'new' && v.name === w.placeholder;
