// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The catalog (WP5): the generated settings screen has one control for
// every setting of every pattern, and reads every saved look's values.
// The catalog is the large fictional site's, as the server gives it,
// written to testdata/catalog.json by internal/uiapi's
// TestCatalogFixtureIsCurrent, which fails when it is not current.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pattern, Setting } from '../api/types.gen.ts';
import { covered, read, sections } from './settings.ts';

const catalog = JSON.parse(readFileSync(join(import.meta.dirname, 'testdata/catalog.json'), 'utf8')) as {
  patterns: Pattern[];
  common_settings: Setting[];
  looks: { id: string; name?: string; effect: string; params?: Record<string, unknown> }[];
};
const common = catalog.common_settings;

test('every setting of every pattern has one control', () => {
  assert.ok(catalog.patterns.length > 0);
  for (const p of catalog.patterns) {
    const names = [...(p.settings ?? []), ...common].map((s) => s.name).sort();
    assert.deepEqual(covered(sections(p.name, p.settings ?? [], common)).sort(), names, p.id);
  }
});

test("every saved look's values are settings its pattern has, and each control reads its value", () => {
  for (const l of catalog.looks) {
    const p = catalog.patterns.find((x) => x.id === l.effect);
    assert.ok(p, `${l.id}: no pattern ${l.effect}`);
    const schema = [...(p.settings ?? []), ...common];
    for (const k of Object.keys(l.params ?? {})) assert.ok(schema.some((s) => s.name === k), `${l.id}: ${k} has no control`);
    for (const row of sections(l.name ?? l.id, p.settings ?? [], common).flatMap((s) => s.rows)) {
      const v = read(row, l.params ?? {}, schema, 60);
      assert.notEqual(v.kind, 'unreadable', `${l.id}: ${row.key} = ${JSON.stringify(l.params?.[row.key])}`);
    }
  }
  assert.ok(catalog.looks.length >= 200, `${catalog.looks.length} looks`);
});
