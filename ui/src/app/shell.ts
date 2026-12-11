// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whether a window is laid out as a phone or as a desk. There is one shell
// (pages/Shell.tsx); this only says how wide it spreads, which default a
// device gets for trying changes on first, and the components that still
// size themselves by it (the house's picture, the gate's line). Pure, so
// node --test runs it; useShell (app/useShell.ts) follows the window.
//
// A phone is a phone at any rotation (decision 6): a device whose main
// pointer is a finger and whose screen's shorter side is under 600 px. Any
// other window is a phone below 900 px wide or 560 px tall, else a desk.

import type { Shell } from './routes.ts';

/** DESKTOP_MIN and DESKTOP_MIN_HEIGHT are the smallest window laid out as a desk, in CSS px. */
export const DESKTOP_MIN = 900;
export const DESKTOP_MIN_HEIGHT = 560;

/** The media query for a desk-sized window, kept beside the numbers it is made from. */
export const DESKTOP_QUERY = `(min-width: ${DESKTOP_MIN}px) and (min-height: ${DESKTOP_MIN_HEIGHT}px)`;

/** PHONE_SIDE: a touch device whose shorter side is under this, in CSS px, is a phone at any rotation. */
export const PHONE_SIDE = 600;

/** The media query for a device whose main pointer is a finger. */
export const TOUCH_QUERY = '(pointer: coarse)';

/** Device is what the shell asks of the device besides the window's size. */
export interface Device {
  /** The main pointer is a finger. */
  touch: boolean;
  /** The screen's shorter side, in CSS px. */
  shortSide: number;
}

/** isPhone says whether a device is a phone at any rotation (decision 6). */
export function isPhone(d: Device | undefined): boolean {
  return d !== undefined && d.touch && d.shortSide < PHONE_SIDE;
}

/** chooseShell picks the layout for a window's width and height and the device. */
export function chooseShell(width: number, height: number, device?: Device): Shell {
  if (isPhone(device)) return 'phone';
  return width >= DESKTOP_MIN && height >= DESKTOP_MIN_HEIGHT ? 'desktop' : 'phone';
}
