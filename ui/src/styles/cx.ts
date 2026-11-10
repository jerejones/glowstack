// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// cx joins class names, skipping the missing and the false:
//
//   className={cx(text.b, styles.bar, on && styles.on)}
//
// A CSS module's class reads as `string | undefined` under the strict
// index rule, so a component passes it through cx() to a prop that wants
// a string.

export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}
