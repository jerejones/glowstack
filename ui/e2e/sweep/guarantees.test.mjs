// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every numbered guarantee in GUARANTEES (ui/e2e/sweep/plants.mjs) names the
// rows of PLANTS that verify it, every row it names exists, and every row is
// named by some guarantee. Runs without a browser, from scripts/check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVERYWHERE, GUARANTEES, LOADS, PLANTS, SCREENS } from './plants.mjs';
import { CHECKS } from './sweep.mjs';

test('GUARANTEES is a numbered list, in order, each entry naming its rows', () => {
  assert.ok(GUARANTEES.length >= 10, `found ${GUARANTEES.length} guarantees`);
  assert.deepEqual(GUARANTEES.map((g) => g.id), GUARANTEES.map((_, i) => i + 1));
  for (const g of GUARANTEES) assert.ok(g.rows.length, `guarantee ${g.id} names no row`);
});

test('every row a guarantee names is in the table', () => {
  for (const g of GUARANTEES) for (const r of g.rows) assert.ok(Object.hasOwn(PLANTS, r), `guarantee ${g.id} names ${r}, which is not a row`);
});

test('every row of the table is named by some guarantee', () => {
  const named = new Set(GUARANTEES.flatMap((g) => g.rows));
  assert.deepEqual(Object.keys(PLANTS).filter((r) => !named.has(r)), []);
});

test('every row expects real checks at real screens', () => {
  const checks = new Set(CHECKS.map(([c]) => c));
  for (const [name, plant] of Object.entries(PLANTS)) {
    for (const [check, at] of Object.entries(plant.expect)) {
      assert.ok(checks.has(check), `${name}: no check ${check}`);
      assert.ok(at.length, `${name}: ${check} at no screen`);
      const universe = check === 'errors' || check === 'restFonts' ? LOADS : SCREENS;
      for (const l of at) assert.ok(universe.includes(l), `${name}: ${check} at ${l}, which the sweep does not measure`);
    }
  }
  assert.equal(EVERYWHERE.length, 30, 'four widths in four settings, six edges in two, two loads from the start');
});

test('the check on the pictures is described as a consistency check, not as a proof of current pixels', () => {
  const code = ['inspect.mjs', 'sweep.mjs', 'plants.mjs'].map((f) => readFileSync(new URL('./' + f, import.meta.url), 'utf8')).join('\n');
  const overclaims = /proven current|proven to be the page|proves? (that )?the last (picture|screenshot)|never from one that may be stale|never judged\s+(?:\*\s+)?from a picture that may be stale/i;
  const m = overclaims.exec(code);
  assert.equal(m, null, `sweep code claims more than the check shows: "${m?.[0]}"`);
  assert.match(GUARANTEES.find((g) => g.id === 18)?.summary ?? '', /consistency check/, 'guarantee 18 names it a consistency check');
});
