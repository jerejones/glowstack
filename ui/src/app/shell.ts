// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Which shell a window gets (plan 3.4, "Widths"). Pure, so node --test
// runs it. One codebase, two shells: the phone is a remote, the desktop a
// studio.
//
//   under 900 px      the phone shell: a column at most 480 px wide,
//                     centered on the page background
//   900 to 1279 px    the desktop shell, narrow (the brand is its mark alone)
//   1280 px and up    the desktop shell, full
//
// A phone stays a phone when it is turned (decision 6): a touch device
// whose shorter side is under 600 px gets the phone shell at any
// rotation, so a large phone on its side (932 × 430) is still the remote.
// Width alone decides only for devices with a larger short side.
//
// ?shell=phone or ?shell=desktop overrides the width for the rest of the
// tab's session; ?shell=auto goes back to the width. The narrow and full
// arrangements are the same components under a media query, so only the
// 900 px line is decided here.

import type { Shell } from './routes.ts';

/** DESKTOP_MIN is the narrowest window that gets the desktop shell, in CSS px. */
export const DESKTOP_MIN = 900;

/** The media query for the desktop shell, kept beside the number it is made from. */
export const DESKTOP_QUERY = `(min-width: ${DESKTOP_MIN}px)`;

export type Override = Shell | null;

/** readOverride reads ?shell= from a query string: a shell, "auto" (clear), or undefined (no word on it). */
export function readOverride(search: string): Override | undefined {
  const v = new URLSearchParams(search).get('shell');
  if (v === 'phone' || v === 'desktop') return v;
  if (v === 'auto') return null;
  return undefined;
}

/** OVERRIDE_KEY is where the tab's session keeps ?shell=. */
export const OVERRIDE_KEY = 'glowstack.shell';

/**
 * keepOverride takes ?shell= from the address the app was opened at and
 * keeps it for the tab's session (storage, sessionStorage), so it survives
 * moving around and a reload; ?shell=auto forgets it. Storage that refuses
 * is not an error: the override then lasts until the page is reloaded.
 */
export function keepOverride(search: string, storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Override {
  const asked = readOverride(search);
  try {
    const kept = storage();
    if (asked === null) kept.removeItem(OVERRIDE_KEY);
    else if (asked) kept.setItem(OVERRIDE_KEY, asked);
    const v = kept.getItem(OVERRIDE_KEY);
    return v === 'phone' || v === 'desktop' ? v : null;
  } catch {
    return asked ?? null;
  }
}

/** PHONE_SIDE: a touch device whose shorter side is under this, in CSS px, is a phone at any rotation. */
export const PHONE_SIDE = 600;

/** The media query for a device whose main pointer is a finger. */
export const TOUCH_QUERY = '(pointer: coarse)';

/** Device is what the shell asks of the device besides the window's width. */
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

/** chooseShell picks the shell for a window width, an override and the device. */
export function chooseShell(width: number, override: Override, device?: Device): Shell {
  if (override) return override;
  if (isPhone(device)) return 'phone';
  return width >= DESKTOP_MIN ? 'desktop' : 'phone';
}
