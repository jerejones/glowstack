// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The top bar's slot, where the studio puts its command bar (D4): the
// shell owns the top bar, the studio owns the bar's reading, so the shell
// hands the studio the element and the studio draws the field into it.

import { createContext } from 'react';

/** BarSlot is the top bar's slot element while the studio is the screen, else null. */
export const BarSlot = createContext<HTMLElement | null>(null);
