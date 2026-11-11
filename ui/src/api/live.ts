// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The screen's commands, for components: main.tsx makes them once
// (api/commands.ts) and hands them here; a screen that changes the lights
// reads them with commands(). Null before main has run (a unit test).

import type { Commands } from './commands.ts';

let current: Commands | null = null;

/** setCommands is main's: the one set of commands this screen sends with. */
export function setCommands(c: Commands): void {
  current = c;
}

/** commands is this screen's commands, or null when none were made. */
export function commands(): Commands | null {
  return current;
}
