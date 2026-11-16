// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a link to try a look does to a try-on open here (FX1, D3), as a
// rule useSeed.ts follows. Pure, so node --test runs it (seedRule.test.ts).

import type { TryOnLook } from '../api/types.gen.ts';
import { choiceOf, sameAs } from './placeAddress.ts';

type Item = Pick<TryOnLook, 'look' | 'pattern' | 'edit' | 'place' | 'settings' | 'lifetime'>;

/**
 * linkMeets says what a plain link (?look= or ?pattern=, maybe ?on=) does
 * to the try-on open here: "met" when its one sentence is already what the
 * link asks for; "wins" when its one sentence is an untouched copy of the
 * same look (no setting and no time of its own; its place is what the link
 * names afresh); else "ask". Pure.
 */
export function linkMeets(items: readonly Item[], link: { look?: string | undefined; pattern?: string | undefined; on?: string | undefined }): 'met' | 'wins' | 'ask' {
  if (items.length !== 1) return 'ask';
  const it = items[0] as Item;
  const same = !it.edit && (link.look ? it.look === link.look : it.pattern === link.pattern && !it.look);
  if (!same) return 'ask';
  // The link's place, one or a set (placeAddress.ts), against the sentence's, by its places whatever their order.
  const has = { targets: (it.place.targets ?? []).map((r) => r.id), except: (it.place.except ?? []).map((r) => r.id) };
  if (link.on === undefined || sameAs(choiceOf(link.on), has)) return 'met';
  const untouched = Object.keys(it.settings ?? {}).length === 0 && !it.lifetime;
  return untouched ? 'wins' : 'ask';
}

