// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose settings a settings screen edits, and so where its changes go
// (WP7 review 1, N1). One set of screens (More settings and a setting's
// own screen), two contexts:
//
//   a look that is on   warm: each change goes to the house as it is made
//                       (look.change, one undo step for the visit;
//                       useLookEdit.ts), at look/{id}/more and
//                       look/{id}/setting
//   a try-on's look     cool: each change goes to this screen's try-on only
//                       (tryon.change; useTryScreen.ts), nothing reaches the
//                       house until Put on, at try/more?item= and
//                       try/setting?item=
//
// Each hook names its own command where it presses it (decision 27's
// source rule: a command is never chosen by a value); this says where the
// screens are.
//
// Pure, so node --test runs it (subject.test.ts).

import { pathTo } from '../../app/routes.ts';

export type Subject = { kind: 'look'; id: string } | { kind: 'try'; item: string };

/** targetOf is what a subject's settings change (kit/useSetting.ts's SettingTarget): another ends their gestures. */
export const targetOf = (s: Subject) => (s.kind === 'look' ? `look:${s.id}` : `try:${s.item}`);

/** Where a subject's screens are: More settings, a setting's own screen (a band's color with band), and where More settings closes to. */
export interface Places {
  more: string;
  setting: (name: string, band?: number) => string;
  back: string;
}

export function placesOf(s: Subject): Places {
  if (s.kind === 'look') {
    return {
      more: pathTo('look-more', { look: s.id }),
      setting: (name, band) => pathTo('look-setting', { look: s.id }, band === undefined ? { name } : { name, band: String(band) }),
      back: pathTo('look', { look: s.id }),
    };
  }
  return {
    more: pathTo('try-more', {}, { item: s.item }),
    setting: (name, band) => pathTo('try-setting', {}, band === undefined ? { item: s.item, name } : { item: s.item, name, band: String(band) }),
    back: pathTo('try'),
  };
}

/** What a try-on's More settings leaves out: its brightness, which the sentence's strip sets (Adjust's own are shownOnAdjust). */
export const SHOWN_IN_SENTENCE: readonly string[] = ['brightness'];
