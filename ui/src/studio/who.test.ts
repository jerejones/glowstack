// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, whoOf } from './who.ts';

const screen = (s: string) => ({ screen: s, label: '', device: 'desktop' });
const hand = (label: string, at: string) => ({ by: { kind: 'automation' as const, label, screen: '' }, at });

test('whoOf: the screens, then the latest other hand; only this screen says so', () => {
  assert.equal(whoOf({ screens: [screen('Desktop 1')], others: [] }, 'Desktop 1').line, 'Only this screen');
  const w = whoOf({ screens: [screen('Desktop 1'), screen('Phone 3')], others: [hand('Home Assistant', '2026-11-14T10:00:00Z'), hand('Command line', '2026-11-14T10:05:00Z')] }, 'Desktop 1');
  assert.equal(w.line, '2 screens · Command line +1');
  assert.equal(w.count, 3);
  assert.equal(w.label, '2 screens · Command line +1 (3 others). Who else is here: 2 screens, Command line, Home Assistant');
  assert.deepEqual(w.screens, [{ name: 'Desktop 1', mine: true }, { name: 'Phone 3', mine: false }]);
  assert.deepEqual(w.others.map((o) => o.name), ['Command line', 'Home Assistant'], 'latest first');
  const once = whoOf({ screens: [screen('Desktop 1')], others: [hand('Home Assistant', '2026-11-14T09:00:00Z'), hand('Home Assistant', '2026-11-14T10:00:00Z')] }, 'Desktop 1');
  assert.equal(once.line, 'Home Assistant', 'one hand once');
  assert.deepEqual(once.others, [{ name: 'Home Assistant', at: '2026-11-14T10:00:00Z' }], 'with its latest change');
  assert.equal(whoOf(undefined, 'x').line, 'Only this screen');
});

test('ago: just now, then minutes', () => {
  const at = '2026-11-14T10:00:00Z';
  assert.equal(ago(at, Date.parse(at) + 30_000), 'just now');
  assert.equal(ago(at, Date.parse(at) + 4 * 60_000 + 1), '4 min ago');
});

// WS49 (WCAG 2.5.3): the button's spoken name contains what it shows in every state: it begins with its words (the
// wide top bar), and holds its count (the narrow top bar shows the count in their place).
test('whoOf: the spoken name begins with the words shown and holds the count shown', () => {
  const cases = [
    whoOf({ screens: [screen('Desktop 1')], others: [] }, 'Desktop 1'),
    whoOf(undefined, 'x'),
    whoOf({ screens: [screen('Desktop 1'), screen('Phone 3')], others: [] }, 'Desktop 1'),
    whoOf({ screens: [screen('Desktop 1')], others: [hand('Home Assistant', '2026-11-14T10:00:00Z')] }, 'Desktop 1'),
    whoOf({ screens: [screen('Desktop 1'), screen('Phone 3')], others: [hand('Home Assistant', '2026-11-14T10:00:00Z'), hand('Command line', '2026-11-14T10:05:00Z')] }, 'Desktop 1'),
  ];
  for (const w of cases) {
    assert.ok(w.label.startsWith(w.line), `begins with the words shown: ${JSON.stringify([w.line, w.label])}`);
    assert.match(w.label, new RegExp(`\\(${w.count} others?\\)`), `holds the count shown: ${JSON.stringify([w.count, w.label])}`);
  }
  assert.equal(cases[0]?.label, 'Only this screen (0 others)');
  assert.equal(cases[3]?.label, 'Home Assistant (1 other). Who else is here: 1 screen, Home Assistant');
});
