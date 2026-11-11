// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The docs claim exactly what the table proves (docs/architecture.md,
// F4c.2): every numbered guarantee names the rows of ui/e2e/sweep/plants.mjs
// that prove it, every row it names exists, and every row is named by
// some guarantee. Runs without a browser, from scripts/check.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVERYWHERE, LOADS, PLANTS, SCREENS } from './plants.mjs';
import { CHECKS } from './sweep.mjs';

const doc = readFileSync(new URL('../../../docs/architecture.md', import.meta.url), 'utf8');
const section = doc.slice(doc.indexOf('- **F4c.2.'), doc.indexOf('- **F4c.3.'));
// "  12. A control … Rows: `target`, `targetPhone`." → [[12, [target, targetPhone]], …]
const guarantees = [...section.matchAll(/^ {2}(\d+)\. ([\s\S]*?)(?=^ {2}\d+\. |^\s*$)/gm)].map(([, n, body]) => {
  const rows = /Rows:([\s\S]*)$/.exec(body);
  return { n: Number(n), rows: rows ? [...rows[1].matchAll(/`(\w+)`/g)].map((m) => m[1]) : [] };
});

test('F4c.2 is a numbered list, in order, each sentence naming its rows', () => {
  assert.ok(guarantees.length >= 10, `found ${guarantees.length} guarantees`);
  assert.deepEqual(guarantees.map((g) => g.n), guarantees.map((_, i) => i + 1));
  for (const g of guarantees) assert.ok(g.rows.length, `guarantee ${g.n} names no row`);
});

test('every row a guarantee names is in the table', () => {
  for (const g of guarantees) for (const r of g.rows) assert.ok(Object.hasOwn(PLANTS, r), `guarantee ${g.n} names ${r}, which is not a row`);
});

test('every row of the table is named by some guarantee', () => {
  const named = new Set(guarantees.flatMap((g) => g.rows));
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

// C3 review 1, S1: the check on the pictures shows that they agree;
// it does not prove that the pixels are the page as it is (a GPU fault
// can repeat the same wrong tile in each, docs/architecture.md, C3.1).
// The docs say what it shows and claim no more, here and in the code.
test('the check on the pictures is described as a consistency check, not as a proof of current pixels', () => {
  const c31 = doc.slice(doc.indexOf('- **C3.1.'), doc.indexOf('\n- **', doc.indexOf('- **C3.1.') + 1));
  const code = ['inspect.mjs', 'sweep.mjs'].map((f) => readFileSync(new URL('./' + f, import.meta.url), 'utf8')).join('\n');
  const overclaims = /proven current|proven to be the page|proves? (that )?the last (picture|screenshot)|proof|never from one that may be stale|never judged\s+(?:\*\s+)?from a picture that may be stale/i;
  for (const [where, text] of [['F4c.2', section], ['C3.1', c31], ['the sweep\'s code', code]]) {
    const m = overclaims.exec(text);
    assert.equal(m, null, `${where} claims more than the check shows: "${m?.[0]}"`);
  }
  assert.match(section, /consistency check/, 'F4c.2 names it a consistency check');
  assert.match(c31, /consistency check/, 'C3.1 names it a consistency check');
});
