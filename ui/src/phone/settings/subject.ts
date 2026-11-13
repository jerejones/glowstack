// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Whose settings a settings screen edits, and so where its changes go
// (WP7 review 1, N1). One set of screens (More settings and a setting's
// own screen), two contexts:
//
//   a look that is on   warm: each change goes to the house as it is made
//                       (look.change, one undo step for the visit), at
//                       look/{id}/more and look/{id}/setting
//   a try-on's look     cool: each change goes to this screen's try-on only
//                       (tryon.change), nothing reaches the house until Put
//                       on, at try/more?item= and try/setting?item=
//
// Pure, so node --test runs it (subject.test.ts).

import { pathTo } from '../../app/routes.ts';
import type { Values } from './lookSender.ts';

export type Subject = { kind: 'look'; id: string } | { kind: 'try'; item: string };

/** The command a change of settings is, in a subject's context. */
export type Change = { name: 'look.change'; args: { look: string; settings: Values } } | { name: 'tryon.change'; args: { item: string; settings: Values } };

/** changeOf is the command that sets values on the subject: the house's look, or the try-on's item, and nothing else. */
export function changeOf(s: Subject, settings: Values): Change {
  return s.kind === 'look' ? { name: 'look.change', args: { look: s.id, settings } } : { name: 'tryon.change', args: { item: s.item, settings } };
}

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
