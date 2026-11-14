// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every Suspense boundary's fallback counts as loading while it is shown,
// whatever it draws (app/ready.ts; review 2 of WP8, R1): a loading Shape
// (which counts itself), or anything with Waiting (which draws nothing and
// counts) beside it. A fallback of null,
// or anything else, would let a screen whose lazy part has not arrived be
// taken for ready: the sweep and the shots would record the screen under it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/', import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.tsx$/.test(f) && !/\.test\./.test(f)).map((f) => join(dir, f));
}

/** fallbacks lists each <Suspense …>'s fallback expression in source (its braces balanced), with its line; null for none. */
export function fallbacks(source: string): { line: number; fallback: string | null }[] {
  const out: { line: number; fallback: string | null }[] = [];
  const re = /<Suspense\b/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const line = source.slice(0, m.index).split('\n').length;
    // The opening tag ends at the first '>' outside braces.
    let depth = 0, at = m.index + m[0].length, end = -1;
    for (; at < source.length; at++) {
      const c = source[at];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) { end = at; break; }
    }
    const tag = source.slice(m.index, end < 0 ? source.length : end);
    const k = tag.indexOf('fallback={');
    if (k < 0) {
      out.push({ line, fallback: null });
      continue;
    }
    let d = 0, i = k + 'fallback='.length;
    const from = i + 1;
    for (; i < tag.length; i++) {
      if (tag[i] === '{') d++;
      else if (tag[i] === '}' && --d === 0) break;
    }
    out.push({ line, fallback: tag.slice(from, i).trim() });
  }
  return out;
}

const counts = (f: string | null) => f !== null && ((/^<Shape\b/.test(f) && !/\bstill\b/.test(f)) || /<Waiting \/>/.test(f));

test('the rule: a Shape that is not still, or Waiting; never null, nothing or something else', () => {
  assert.ok(counts('<Shape kind="list" />'));
  assert.ok(counts('<Waiting />'));
  assert.ok(!counts('null'));
  assert.ok(!counts(null));
  assert.ok(!counts('<Shape kind="list" still />'));
  assert.ok(!counts('<p>Loading</p>'));
  assert.ok(counts('<>\n<Waiting />\n<HouseLoading />\n</>'), 'something drawn, with Waiting beside it');
  assert.ok(!counts('<HouseLoading />'), 'a drawing that does not count');
  assert.deepEqual(fallbacks('a\n<Suspense fallback={null}>\n<Suspense fallback={<Shape kind={m.route.phoneShape} />}>'), [{ line: 2, fallback: 'null' }, { line: 3, fallback: '<Shape kind={m.route.phoneShape} />' }]);
});

test('every Suspense boundary in the app counts while it waits', () => {
  const bad: string[] = [];
  let n = 0;
  for (const f of files(SRC)) {
    for (const b of fallbacks(readFileSync(f, 'utf8'))) {
      n++;
      if (!counts(b.fallback)) bad.push(`${f.slice(SRC.length)}:${b.line}: fallback ${b.fallback ?? '(none)'}`);
    }
  }
  assert.ok(n > 10, `found ${n} boundaries`);
  assert.deepEqual(bad, []);
});
