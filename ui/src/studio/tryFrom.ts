// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Where a try-on begun from Looks goes back to (FX2c, the show editor's TB10): a look pressed in Looks on the shows is
// tried at /try?from=shows, and Discard or Escape go back to Looks on the shows, its chosen chip in view; any other
// try-on goes back to the studio.

import { pathTo } from '../app/routes.ts';

/** backFromTry is where a try-on left by Discard or Escape goes, from its address's query (with its "?", or ""). */
export function backFromTry(search: string): string {
  return new URLSearchParams(search).get('from') === 'shows' ? pathTo('looks', {}, { only: 'shows' }) : '';
}
