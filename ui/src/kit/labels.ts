// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// A setting's name in words: the design's word for the engine's setting,
// else the setting's own name made readable. Apart from settings.ts so the
// route table, which names a setting's own screen, carries only this into
// the phone's first load. Pure, so node --test runs it (settings.test.ts).

import { SETTING_LABELS } from '../api/types.gen.ts';

/** The design's names for the engine's settings, by the setting's own name (the last part of a part's): one dictionary, kept in Go (uiapi.SettingLabels) and written to types.gen.ts, which the engine's words read too. */
export const LABELS: Readonly<Record<string, string>> = SETTING_LABELS;

/** humanize names a setting from its own name: "spill_tail" is "Spill tail", "act-01-ground" is "Act 01 ground". */
export function humanize(id: string): string {
  const t = id.replace(/[_-]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** labelFor is a setting's name in words (the last part of a part's setting). */
export function labelFor(name: string): string {
  const last = name.slice(name.lastIndexOf('.') + 1);
  return LABELS[last] ?? humanize(last);
}

