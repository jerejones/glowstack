// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a save on Places or the Schedule says when it is not done (FX5c,
// WR7): in the words of what was being done, never a row "moved" for
// anything but a move. A refused save changed nothing (decision 25): it
// says what was not done, the server's reason, and what is still here. A
// save whose answer did not come is not known yet: it says so, and that it
// is being checked; once the server's account says (api/known.ts, review 1,
// M4), it was saved (nothing said: the editor finishes, as when done), or it
// stays not known (review 2, B3). Pure (saveWords.test.ts).

import type { Known } from '../api/client.ts';

/** Every save the two pages make, by what the person was doing. */
export type SaveAction =
  | 'timed.add' | 'timed.change' | 'timed.on' | 'timed.off' | 'timed.remove' | 'locate'
  | 'group.make' | 'group.change' | 'group.join' | 'group.delete' | 'rename' | 'rename.config' | 'also' | 'move';

interface Words {
  /** Refused: what was not done. */
  not: string;
  /** Not answered: what is not known. */
  unknown: string;
  /** Where the page shows what is kept, once the published value says. */
  where: string;
  /** What is still on the screen after a refusal, and how to send it again; none where nothing was typed. */
  kept: string | null;
}

const ENTERED = 'What you entered is still here, and Save sends it again.';
const TYPED = 'What you typed is still here, and Save sends it again.';

const WORDS: Readonly<Record<SaveAction, Words>> = {
  'timed.add': { not: 'The timed look was not added', unknown: 'We couldn’t confirm the timed look was added', where: 'The list shows it if it was: if it is not there, close this and add it again', kept: ENTERED },
  'timed.change': { not: 'The timed look was not changed', unknown: 'We couldn’t confirm the timed look was changed', where: 'The list shows it as it is kept', kept: ENTERED },
  'timed.on': { not: 'The timed look was not switched on', unknown: 'We couldn’t confirm the timed look was switched on', where: 'Its switch shows what is kept', kept: null },
  'timed.off': { not: 'The timed look was not switched off', unknown: 'We couldn’t confirm the timed look was switched off', where: 'Its switch shows what is kept', kept: null },
  'timed.remove': { not: 'The timed look was not removed', unknown: 'We couldn’t confirm the timed look was removed', where: 'The list shows what is kept', kept: null },
  locate: { not: 'Where the house is was not set', unknown: 'We couldn’t confirm where the house is was set', where: 'The day shows sunset once Glowstack has it', kept: ENTERED },
  'group.make': { not: 'The group was not made', unknown: 'We couldn’t confirm the group was made', where: 'The groups show it if it was: if it is not there, close this and make it again', kept: 'Its name and places are still here, and Save group sends them again.' },
  'group.change': { not: 'The group was not changed', unknown: 'We couldn’t confirm the group was changed', where: 'The groups show it as it is kept', kept: 'Its name and places are still here, and Save group sends them again.' },
  'group.join': { not: 'It was not added to the group', unknown: 'We couldn’t confirm it was added to the group', where: 'The groups show what is kept', kept: null },
  'group.delete': { not: 'The group was not deleted', unknown: 'We couldn’t confirm the group was deleted', where: 'The groups show what is kept', kept: null },
  rename: { not: 'It was not renamed', unknown: 'We couldn’t confirm it was renamed', where: 'The list shows the name that is kept', kept: TYPED },
  'rename.config': { not: 'Its name was not put back to the config’s', unknown: 'We couldn’t confirm its name was put back to the config’s', where: 'The list shows the name that is kept', kept: null },
  also: { not: 'Its other names were not changed', unknown: 'We couldn’t confirm its other names were changed', where: 'The list shows the names that are kept', kept: TYPED },
  move: { not: 'It was not moved', unknown: 'We couldn’t confirm it moved', where: 'The list shows what is kept now', kept: null },
};

/**
 * The saves that make a new thing (FX5c review 2, B3): when it is not known whether one was done, its form offers no
 * Save again (that could add it twice), only to close; the list shows it if it was. Every other save sets a thing to
 * a value, or removes a named one: sent again, it sets the same thing again (or is refused, the thing gone), so its
 * form keeps Save.
 */
const MAKES: ReadonlySet<SaveAction> = new Set(['timed.add', 'group.make']);

/** makes says whether a save makes a new thing (its form offers only to close when it is not known). */
export const makes = (action: SaveAction): boolean => MAKES.has(action);

/** notKnown says whether what is known of a save leaves it not known: no answer, or a restart before one. */
export const notKnown = (k: Known): boolean => k.kind === 'unconfirmed' || k.kind === 'not_known' || k.kind === 'restarted';

/** saveWords is what a save says when it is not done, or null when it is done. */
export function saveWords(action: SaveAction, out: Known): string | null {
  const w = WORDS[action];
  switch (out.kind) {
    case 'done':
    case 'saved':
      return null;
    case 'refused':
      return [`${w.not}: ${out.text}`, out.fix, w.kept].filter(Boolean).join(' ');
    // No answer, and none known (api/known.ts: only a write found or a refusal is an answer): not known. A save that
    // sets a thing keeps what was typed and Save; one that makes a thing says where it shows if it was.
    case 'unconfirmed':
    case 'not_known':
      return [`${w.unknown}.`, `${w.where}.`, MAKES.has(action) ? null : w.kept].filter(Boolean).join(' ');
    // No answer yet: being checked against the server's own account (api/known.ts, review 1, M4).
    case 'checking':
      return `${w.unknown}. Checking…`;
    case 'restarted':
      return [`Glowstack restarted before it answered, so it isn’t known.`, `${w.where}.`, MAKES.has(action) ? null : w.kept].filter(Boolean).join(' ');
  }
}
