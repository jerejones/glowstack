// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where this device's settings are kept (app/device.ts says what they
// are), read without the rest of that module: the first load reads two of
// them (the name every session carries, and whether a look's arrow tries
// it on first), and app/device.ts is not in it.

export const DEVICE_KEY = 'glowstack.device';

/** stored is this device's settings as kept, or {} when there are none or storage refuses. */
export function stored(): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(DEVICE_KEY) ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** storedName is the name this screen was given on This phone, or "". */
export function storedName(): string {
  const n = stored()['name'];
  return typeof n === 'string' ? n.slice(0, 40) : '';
}

/** storedTryFirst is whether this phone tries changes on screen first. */
export function storedTryFirst(): boolean {
  return stored()['tryFirst'] === true;
}

/** keepTools keeps ?tools=off (or on) from the address the app was opened at as this device's setting (main.tsx, once). */
export function keepTools(search: string): void {
  const v = new URLSearchParams(search).get('tools');
  if (v !== 'off' && v !== 'on') return;
  try {
    window.localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...stored(), tools: v === 'on' }));
  } catch {
    // Not kept: storage refuses (a private window).
  }
}
