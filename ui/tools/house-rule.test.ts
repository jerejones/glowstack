// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The rule that one place decides what the picture shows, checked in the
// source (tools/house-rule.ts says what it enforces and what it does not).
// The real sources keep it; each patch below breaks it and must be caught:
// review 5's (a commit from prepare), and others of the same kinds.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, blank, functions, houseProblems, stageProblems } from './house-rule.ts';

const SRC = join(import.meta.dirname, '..', 'src');
const house = readFileSync(join(SRC, 'house/house.ts'), 'utf8');
const stage = readFileSync(join(SRC, 'app/HouseStage.tsx'), 'utf8');

/** patch replaces one exact piece of a source, which must be there once. */
function patch(src: string, from: string, to: string): string {
  assert.equal(src.split(from).length, 2, `the patch's anchor is in the source once: ${from}`);
  return src.replace(from, to);
}

test('the renderer and the stage keep the rule', () => {
  assert.deepEqual(houseProblems(house), []);
  assert.deepEqual(stageProblems(stage), []);
});

const RETURN_PREPARED = `      const p: PreparedSite = { kind: 'prepared', geometry: g, scene: sc, site: s, built, used: false };
      return p;`;

const HOUSE_PATCHES: [string, string, string][] = [
  // Review 5's own, exactly: a load publishes before the deciding function accepts it.
  ['review 5: commit called from prepare', RETURN_PREPARED, RETURN_PREPARED.replace('      return p;', '      api.commit(p); // mutation: a load publishes before token acceptance\n      return p;')],
  ['commit read through an alias in prepare', RETURN_PREPARED, RETURN_PREPARED.replace('      return p;', '      const publish = api.commit;\n      publish(p);\n      return p;')],
  ['the model attached by a helper prepare calls', '    turn.add(...keep);', '    turn.add(...keep);\n    model.add(turn);'],
  ['the site\'s state set by a helper prepare calls', '    turn.add(...keep);', '    turn.add(...keep);\n    geo = null;'],
  ['apply without its check', '    if (disposed || link !== \'live\' || !still()) {', '    if (disposed || link !== \'live\') {'],
  ['a held frame drawn without its check', '            if (h) apply(h.rgb, h.ranges, h.still);', '            if (h) apply(h.rgb, h.ranges, () => true as boolean, );\n            if (h) apply(h.rgb, h.ranges);'],
  ['clearModel called outside commit', '    setStrips(states) {\n      stripStates = states;', '    setStrips(states) {\n      clearModel();\n      stripStates = states;'],
];

for (const [name, from, to] of HOUSE_PATCHES) {
  test(`caught in the renderer: ${name}`, () => {
    const problems = houseProblems(patch(house, from, to));
    assert.ok(problems.length > 0, 'not caught');
  });
}

const DRAW_LAST = `    if (last && linkRef.current === 'live') drawFrame(h, last.frame.rgb, last.watching.ranges ?? [], last.watching.gen);`;

const STAGE_PATCHES: [string, string, string][] = [
  ['a frame given to the renderer without drawFrame', DRAW_LAST, `    if (last && linkRef.current === 'live') h.setFrame(last.frame.rgb, last.watching.ranges ?? []);`],
  ['a frame drawn without accepts', '    if (!accepts(v, gen)) return false;\n', ''],
  ['the view set outside the show callback', DRAW_LAST, `${DRAW_LAST}\n    setView({ kind: 'loading' });`],
  ['a site committed outside the loads', DRAW_LAST, `${DRAW_LAST}\n    h.commit(null as never);`],
  ['setSite called by the stage', DRAW_LAST, `${DRAW_LAST}\n    void h.setSite(null as never, null as never, null as never);`],
];

for (const [name, from, to] of STAGE_PATCHES) {
  test(`caught in the stage: ${name}`, () => {
    const problems = stageProblems(patch(stage, from, to));
    assert.ok(problems.length > 0, 'not caught');
  });
}

test('the scanner: comments and strings blanked, functions and arguments found', () => {
  const code = blank(`const a = 'x(){'; // y() {\nfunction f(p) { const g = (q) => { h(q, [1, 2]); }; }\nconst o = { m(z) { return 1; } };`);
  assert.ok(!code.includes('x(){') && !code.includes('y() {'));
  assert.deepEqual(functions(code).map((f) => f.name), ['f', 'g', 'm']);
  const at = code.indexOf('h(') + 1;
  assert.equal(args(code, at).length, 2);
});
