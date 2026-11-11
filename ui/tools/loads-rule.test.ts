// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule that one place decides what the picture of the house shows
// (docs/architecture.md, F4b.11), checked in the source:
//
//   - In the renderer (ui/src/house/house.ts), a site is attached to the
//     scene only in commit(), and taken out only by clearModel(), which
//     only commit() and dispose() call. prepare() builds off screen and
//     attaches nothing to the scene.
//   - In the stage (ui/src/app/HouseStage.tsx), what is shown (the view:
//     the picture, the list of places, why) is set only by the loads'
//     show callback, sites reach the renderer only through the loads'
//     commit and release, setSite is not used, and every frame given to
//     the renderer is first checked with accepts() against the view.
//
// The loads themselves (ui/src/app/loads.ts) are checked over every order
// of outcomes by loads.test.ts.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(import.meta.dirname, '..', 'src');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');

/**
 * enclosing gives, for each line, the names of the functions it is inside,
 * outermost first: function declarations, arrow functions bound to a
 * name, and methods (`name(…) {`). Braces in strings and comments are
 * rare enough in these files not to matter; the test fails loudly if the
 * nesting does not close.
 */
export function enclosing(source: string): string[][] {
  const out: string[][] = [];
  const stack: { name: string; depth: number }[] = [];
  let depth = 0;
  const header = /(?:function\s+(\w+)\s*[(<])|(?:(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]+)?=>\s*\{)|(?:^\s*(?:async\s+)?(\w+)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$)|(?:^\s*(\w+):\s*(?:async\s*)?\(?[^)]*\)?\s*=>\s*\{)/;
  for (const line of source.split('\n')) {
    const code = line.replace(/\/\/.*$/, '');
    const m = header.exec(code);
    const name = m ? (m[1] ?? m[2] ?? m[3] ?? m[4]) : undefined;
    if (name && !['if', 'for', 'while', 'switch', 'catch'].includes(name)) stack.push({ name, depth });
    out.push(stack.map((s) => s.name));
    for (const ch of code) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        while (stack.length && stack[stack.length - 1]!.depth >= depth) stack.pop();
      }
    }
  }
  assert.equal(depth, 0, 'the braces close');
  return out;
}

/** where lists, for every line matching re, the line number and the functions it is inside. */
function where(source: string, re: RegExp): { line: number; text: string; inside: string[] }[] {
  const scopes = enclosing(source);
  return source
    .split('\n')
    .map((text, i) => ({ line: i + 1, text: text.trim(), inside: scopes[i]! }))
    .filter((l) => re.test(l.text.replace(/\/\/.*$/, '')));
}

test('the renderer attaches a site to the scene only in commit, and takes one out only through clearModel', () => {
  const src = read('house/house.ts');
  const adds = where(src, /\bmodel\.add\(/);
  assert.equal(adds.length, 1, `model.add: ${JSON.stringify(adds)}`);
  assert.ok(adds[0]!.inside.includes('commit'), `model.add outside commit: ${JSON.stringify(adds[0])}`);
  for (const r of where(src, /\bmodel\.remove\(/)) assert.ok(r.inside.includes('clearModel'), `model.remove outside clearModel: ${JSON.stringify(r)}`);
  for (const c of where(src, /\bclearModel\(\)/)) {
    if (/function clearModel/.test(c.text)) continue;
    assert.ok(c.inside.includes('commit') || c.inside.includes('dispose'), `clearModel called outside commit and dispose: ${JSON.stringify(c)}`);
  }
  // The scene's own passes are put in once, when the house is made; nothing a load does adds to them.
  for (const a of where(src, /\b(world|scene)\.(add|remove)\(/)) {
    assert.deepEqual(a.inside, ['createHouse'], `the scene changed outside the house's making: ${JSON.stringify(a)}`);
  }
  // prepare builds off screen: it touches neither the scene's model nor what is drawn.
  const prepareLines = src.split('\n').filter((_, i) => enclosing(src)[i]!.includes('prepare'));
  const touched = prepareLines.filter((l) => /\b(model|world)\.(add|remove)\(|\bgeo\s*=|\bsite\s*=|\bcamera\s*=|buildLights\(|rebuildStrips\(|invalidate\(/.test(l));
  assert.deepEqual(touched, [], 'prepare changes nothing on screen');
});

test('the stage changes what is shown only through the loads, and draws only frames the view accepts', () => {
  const src = read('app/HouseStage.tsx');
  const sets = where(src, /\bsetView\(/);
  assert.equal(sets.length, 1, `setView: ${JSON.stringify(sets)}`);
  const writes = where(src, /\bviewRef\.current\s*=[^=]/);
  assert.equal(writes.length, 1, `viewRef written: ${JSON.stringify(writes)}`);
  // Both inside the loads' show callback: the first argument of createLoads.
  const lines = src.split('\n');
  const start = lines.findIndex((l) => /createLoads<Site, Ready>\(/.test(l) && !/typeof/.test(l));
  assert.ok(start >= 0, 'the stage makes its loads');
  for (const s of [...sets, ...writes]) assert.ok(s.line > start + 1 && s.line < start + 6, `set outside the loads' show callback: ${JSON.stringify(s)}`);
  // Sites reach the renderer only through the loads' commit and release.
  for (const c of where(src, /\.(commit|release)\(/)) assert.ok(c.line > start && c.line < start + 20, `commit or release outside the loads: ${JSON.stringify(c)}`);
  assert.deepEqual(where(src, /\.setSite\(/), [], 'the stage never calls setSite: loads prepare, and only the loads commit');
  // Every frame given to the renderer is checked against the view first.
  for (const f of where(src, /\.setFrame\(/)) {
    const near = lines.slice(Math.max(0, f.line - 4), f.line).join('\n');
    assert.match(near, /accepts\(/, `a frame drawn without accepts(): line ${f.line}`);
  }
  // The list of places and the picture follow the view, and nothing else.
  for (const f of where(src, /<Fallback /)) assert.match(f.text, /view\.kind === 'fallback'/, `the list shown from something other than the view: ${f.text}`);
});

test('enclosing finds functions, methods and arrows', () => {
  const s = ['function a() {', '  const b = () => {', '    x();', '  };', '}', 'const o = {', '  m(p) {', '    y();', '  },', '};'].join('\n');
  const e = enclosing(s);
  assert.deepEqual(e[2], ['a', 'b']);
  assert.deepEqual(e[7], ['m']);
});
