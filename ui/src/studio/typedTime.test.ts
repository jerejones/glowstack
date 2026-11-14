// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { TIME_HINT, typedTime } from './typedTime.ts';

// S18, S30: any length or end time, typed in the bar's own forms; anything else says what it takes.
test('a typed length or end time is read as the bar reads it (S30)', () => {
  const now = new Date(2026, 10, 14, 18, 30);
  const tonight = new Date(2026, 10, 14, 22, 0).toISOString();
  const rows: [string, ReturnType<typeof typedTime>][] = [
    ['', null],
    ['45 min', { lifetime: { for: '45 min' }, words: 'for 45 minutes' }],
    ['for 2 hours', { lifetime: { for: '2 h' }, words: 'for 2 hours' }],
    ['1h', { lifetime: { for: '1 h' }, words: 'for 1 hour' }],
    ['until 10pm', { lifetime: { until: tonight }, words: 'until 10 pm' }],
    ['until 22:00', { lifetime: { until: tonight }, words: 'until 10 pm' }],
    ['0 min', { error: 'How long? A time is more than 0, like 10 min.' }],
    ['45', { error: '45 what? Type 45 min or 45%.' }],
    ['soon', { error: TIME_HINT }],
    ['40%', { error: TIME_HINT }],
  ];
  for (const [typed, want] of rows) assert.deepEqual(typedTime(typed, now), want, typed);
});
