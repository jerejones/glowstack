// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// FX1: words the council quoted as wrong on a household screen are absent
// from what the app ships (D11, D15, D38), each by a line that can only be
// there to be shown. The server's are held the same way in Go
// (internal/uiapi/counts_test.go's neighbor, TestQuotedWordsAreGone).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;
const QUOTED = ['(above)', 'As the site sets it', 'comes from the config files', 'Why is this not known?', 'Type it in meters', 'The light stops at', "can't light yet"];

test('the words the council quoted as wrong are not shown (FX1, D11, D15)', () => {
  const found: string[] = [];
  for (const f of readdirSync(SRC, { recursive: true }) as string[]) {
    // The desk's and the Workshop's words are their own (the owner's screens); this is the household's.
    if (!/\.tsx?$/.test(f) || /\.test\.tsx?$/.test(f) || f.startsWith('workshop') || f.startsWith('studio')) continue;
    // What it says, not what its comments say about it.
    const text = readFileSync(join(SRC, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    for (const q of QUOTED) if (text.includes(q)) found.push(`${f}: ${q}`);
  }
  assert.deepEqual(found, []);
});
