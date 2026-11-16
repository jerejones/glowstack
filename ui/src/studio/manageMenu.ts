// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Looks panel's manage menu at a desk (D3c): the phone's actions for a
// library look (Manage looks, app/manage.ts), by its kind. Pure, so node
// --test runs it (manageMenu.test.ts).

import type { LibraryLook } from '../api/types.gen.ts';
import { facts, reasonLine } from '../app/manage.ts';
import type { MenuAction } from '../kit/menu.ts';

const SAY = {
  more: (name: string) => `Manage ${name}`,
  rename: 'Rename',
  renameSays: 'Only the name changes.',
  duplicate: 'Duplicate',
  duplicateSays: 'A copy, in Looks.',
  favorite: 'Make it a favorite',
  unfavorite: 'No longer a favorite',
  del: 'Delete',
  delSays: 'Asks first. Ctrl Z brings it back.',
  restore: 'Restore original',
  restoreSays: "Asks first. The config file's version comes back.",
  configWhy: "It comes from the config files, so it can't be deleted here.",
};

/** The manage menu's actions for a library look: the phone's, by its kind (app/manage.ts's facts). */
export function manageActions(l: Pick<LibraryLook, 'source' | 'shadows' | 'show' | 'original_changed' | 'favorite'>, on: readonly string[]): (MenuAction & { icon?: 'pencil' | 'layers' | 'star' | 'bin' | 'retry' })[] {
  const f = facts(l);
  const out: (MenuAction & { icon?: 'pencil' | 'layers' | 'star' | 'bin' | 'retry' })[] = [
    { id: 'rename', label: SAY.rename, says: SAY.renameSays, icon: 'pencil' },
    { id: 'duplicate', label: SAY.duplicate, says: SAY.duplicateSays, icon: 'layers' },
    { id: 'favorite', label: l.favorite ? SAY.unfavorite : SAY.favorite, icon: 'star' },
  ];
  // Delete, Restore original, or a Delete that cannot be, saying why: the phone's line goes with it.
  const why = reasonLine(l, on);
  if (f.fourth === 'delete') out.push({ id: 'delete', label: SAY.del, says: why ? `${SAY.delSays} ${why}` : SAY.delSays, icon: 'bin' });
  else if (f.fourth === 'restore') out.push({ id: 'restore', label: SAY.restore, says: why ? `${SAY.restoreSays} ${why}` : SAY.restoreSays, icon: 'retry' });
  else out.push({ id: 'delete', label: SAY.del, disabled: why ?? SAY.configWhy, icon: 'bin' });
  return out;
}


/** manageLabel is the menu button's spoken name. */
export const manageLabel = (name: string): string => SAY.more(name);
