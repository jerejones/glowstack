// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FX1, D13: a count of things on a screen is written one way, with
// thousands separators (words.ts's count, or toLocaleString, or a helper
// that calls it: lights()), so "1250 of its 2040" beside "2,040 lights"
// cannot come back. The rule reads every source file the app ships for a
// value put straight before a word that counts ("${n} lights"); it is a
// lint over the words, and the screens' own reads hold what is drawn.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
const COUNTED = /\$\{([^}]*)\}\s+(lights?|strips?|places|looks|of its|of these|controllers)\b/g;
// Not counts: a tag's name before "looks" ("Holidays looks"), and a technical error no screen shows.
const NOT_COUNTS = [/\$\{f\.tag\} looks/, /The light table says/];

function files(dir: string): string[] {
  return (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => join(dir, f));
}

/** bareCounts lists the lines of a source whose words put a value straight before a counted word. */
export function bareCounts(source: string): string[] {
  const out: string[] = [];
  for (const line of source.split('\n')) {
    if (NOT_COUNTS.some((r) => r.test(line))) continue;
    for (const m of line.matchAll(COUNTED)) if (!/count\(|toLocaleString|lights\(/.test(m[1] ?? '')) out.push(line.trim());
  }
  return out;
}

test('a count on a screen is written one way (FX1, D13)', () => {
  assert.deepEqual(bareCounts('const a = `${n} lights`;'), ['const a = `${n} lights`;'], 'the planted fault is found');
  assert.deepEqual(bareCounts('const a = `${count(n)} of its ${count(m)} lights`;'), []);
  const found = files(SRC).flatMap((f) => bareCounts(readFileSync(f, 'utf8')).map((l) => `${f.slice(SRC.length)}: ${l}`));
  assert.deepEqual(found, []);
});
