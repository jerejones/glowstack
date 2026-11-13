// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockWords, dayOf, endWords, houseTime, movedWords, siteDate } from './wallEnd.ts';

const end = (more = {}) => ({ clock: '23:30', words: '11:30 pm', day: 'today' as const, date: '2026-11-14', date_words: 'Nov 14', zone: 'Europe/Amsterdam', ...more });
// 20:15 at the house on Nov 14 (19:15 UTC), whatever zone runs the test.
const now = Date.UTC(2026, 10, 14, 19, 15);

test("the end is said on the house's clock, its day worked out on the server's clock in the house's zone", () => {
  assert.equal(siteDate(now, 'Europe/Amsterdam'), '2026-11-14');
  assert.equal(siteDate(now, 'Pacific/Auckland'), '2026-11-15', 'another zone, another date: the site\'s is used');
  assert.equal(endWords(end(), 'Europe/Amsterdam', now), '11:30 pm');
  assert.equal(endWords(end({ clock: '07:05', words: '7:05 am', date: '2026-11-15', date_words: 'Nov 15' }), 'Europe/Amsterdam', now), '7:05 am tomorrow');
  assert.equal(endWords(end({ date: '2026-11-16', date_words: 'Nov 16' }), 'Europe/Amsterdam', now), '11:30 pm on Nov 16');
  // Past the house's midnight, the same end that was tomorrow is today.
  assert.equal(dayOf(end({ date: '2026-11-15' }), now + 6 * 3600_000), 'today');
});

test('a phone in another zone is told the time is the house\'s, never shown its own', () => {
  assert.equal(houseTime(end(), 'America/New_York'), true);
  assert.equal(houseTime(end(), 'Europe/Amsterdam'), false);
  assert.equal(houseTime(end({ zone: '' }), 'America/New_York'), false, "the server's own unnamed zone");
  assert.equal(endWords(end(), 'America/New_York', now), '11:30 pm, house time');
  assert.equal(dayOf(end({ zone: '', day: 'tomorrow' }), now), 'tomorrow', 'with no zone named, the server\'s word');
});

test('a time of day the clocks skip is said moved', () => {
  assert.equal(clockWords('02:30'), '2:30 am');
  assert.equal(clockWords('00:05'), '12:05 am');
  assert.equal(clockWords('12:00'), '12:00 pm');
  assert.equal(movedWords({ moved: '02:30', words: '3:00 am' }), 'The clocks change that night and never read 2:30 am, so it ends at 3:00 am, when they jump past it.');
  assert.equal(movedWords({ words: '3:00 am' }), null);
});
