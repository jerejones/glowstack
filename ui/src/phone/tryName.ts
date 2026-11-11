// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The name of a try-on in a line, in a module of its own: the cool bar
// above the tabs and putting.ts say it, and they are in the first load,
// which phone/tryon.ts is not.

/** tryOnName names a try-on in a line: "Aurora", "Aurora and Tide", "Aurora and 2 more". */
export function tryOnName(looks: readonly { name: string }[] | null | undefined): string {
  const l = looks ?? [];
  if (l.length === 0) return '';
  if (l.length === 1) return l[0]?.name ?? '';
  if (l.length === 2) return `${l[0]?.name} and ${l[1]?.name}`;
  return `${l[0]?.name} and ${l.length - 1} more`;
}
