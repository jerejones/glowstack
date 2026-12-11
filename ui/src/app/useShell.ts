// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// useShell follows the window: phone or desk (app/shell.ts), redrawn when
// the window crosses a line or the main pointer changes.

import { useSyncExternalStore } from 'react';
import { chooseShell, DESKTOP_QUERY, isPhone, TOUCH_QUERY, type Device } from './shell.ts';
import type { Shell } from './routes.ts';

const wide = typeof matchMedia === 'undefined' ? null : matchMedia(DESKTOP_QUERY);
const touch = typeof matchMedia === 'undefined' ? null : matchMedia(TOUCH_QUERY);

function device(): Device {
  return { touch: touch?.matches ?? false, shortSide: typeof screen === 'undefined' ? 0 : Math.min(screen.width, screen.height) };
}

/** shellNow is the layout for the window as it is now. */
export function shellNow(): Shell {
  return wide?.matches ? chooseShell(Infinity, Infinity, device()) : 'phone';
}

/** phoneNow says whether this device is a phone at any rotation (decision 6): it tries changes live by default. */
export function phoneNow(): boolean {
  return isPhone(device());
}

function subscribe(fn: () => void) {
  wide?.addEventListener('change', fn);
  touch?.addEventListener('change', fn);
  return () => {
    wide?.removeEventListener('change', fn);
    touch?.removeEventListener('change', fn);
  };
}

export function useShell(): Shell {
  return useSyncExternalStore(subscribe, shellNow);
}
