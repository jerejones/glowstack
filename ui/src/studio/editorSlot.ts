// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where the show editor draws in the top bar (WP20): its trail in the
// screen's slot, and its own Undo where the house's stands everywhere else.
// Undo in the editor is the editor's (the draft's own list) and never the
// house's (plan 3.4, rule 6), so the desktop shell leaves that place empty
// for it. Null while the shell has not drawn them.

import { createContext } from 'react';

export const EditorSlot = createContext<{ trail: HTMLElement | null; undo: HTMLElement | null }>({ trail: null, undo: null });
