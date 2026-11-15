// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { openScroll } from './listOpen.ts';

// Rows 56 px tall from y = 500 (under the head, the picture and the search), the head 120 px, the window 844.
const rows = Array.from({ length: 30 }, (_, i) => ({ top: 500 + i * 56, bottom: 556 + i * 56 }));
const at = (chosen: number, above = chosen) => openScroll({ head: 120, view: 844, rows, chosen, above });

test('a list of places opens with a whole row at the head\'s edge, the containing places above the chosen one (FX1c, PT10, PT12)', () => {
  // In view at the top: not scrolled, the picture whole.
  assert.equal(at(0), 0);
  assert.equal(at(5), 0, 'row 5 ends at 836, in view');
  // Further down: its zone's row (12) starts at the head's edge, the chosen one (14) under it.
  assert.equal(at(14, 12), 500 + 12 * 56 - 120);
  // Every scroll it gives puts a row's top exactly at the head's edge: no text crosses it.
  for (const [c, a] of [[9, 9], [14, 12], [29, 20], [20, 3]] as const) {
    const y = at(c, a);
    assert.ok(rows.some((r) => r.top - y === 120), `chosen ${c}: a row starts at the head's edge`);
    assert.ok(rows[c]!.bottom - y <= 844 && rows[c]!.top - y >= 120, `chosen ${c}: in view under the head`);
  }
  // A containing place too far above to keep both in view: the nearest row that keeps the chosen one in view.
  const y = at(20, 3);
  assert.equal(rows[20]!.bottom - y <= 844, true);
  assert.equal(y, 500 + 9 * 56 - 120, 'rows 9 to 20 fill the room (12 rows of 56 in 724 px)');
  // Near the list's end: rows from the first one the page can scroll to, not the chosen one alone over empty room.
  const most = rows[29]!.bottom + 24 - 844; // the page ends 24 px under the last row
  const end = openScroll({ head: 120, view: 844, rows, chosen: 27, above: 27, most });
  assert.equal(end, 500 + 18 * 56 - 120, 'row 18 is the first at or past where the page scrolls to');
  assert.ok(rows.some((r) => r.top - end === 120) && rows[27]!.bottom - end <= 844, 'a whole row at the edge; the chosen one in view');
  // No chosen row: not scrolled.
  assert.equal(openScroll({ head: 120, view: 844, rows, chosen: -1, above: -1 }), 0);
});
