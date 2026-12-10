// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { archProblems, specifiers } from './arch.ts';

function check(files: [string, string][], opts?: Parameters<typeof archProblems>[2]): string[] {
  const scripts = new Map(files.filter(([f]) => !f.endsWith('.css')));
  const css = new Map(files.filter(([f]) => f.endsWith('.css')));
  return archProblems(scripts, css, { shellMounts: {}, debtEdges: {}, ...opts });
}

test('specifiers reads static, re-export, type and dynamic imports, not ones in comments or templates', () => {
  const src = `import a from './a.ts';
import type { B } from "./b.ts";
import{foo}from "./compact.ts";
import './side.css';
import {
  c,
  type D,
} from '../c.tsx';
export { e } from './e.ts';
export * as f from './f.ts';
import x from 'react';
const g = lazy(() => import('./g.tsx'));
const gTpl = lazy(() => import(\`./tpl.tsx\`));
const dynamicTpl = import(\`./pages/\${"../studio/b"}.tsx\`);
const interp = \`before \${await import('./interp.ts')} \${\`nested \${(() => { return import('./nested.ts'); })()}\`} after\`;
// import h from './h.ts';
/* import('./i.ts') */
const j = \`import k from './k.ts'\`;
const l = 'import m from "./m.ts"';
export const n = './n.ts';
`;
  assert.deepEqual(specifiers(src), [
    './a.ts',
    './b.ts',
    './compact.ts',
    './side.css',
    '../c.tsx',
    './e.ts',
    './f.ts',
    './g.tsx',
    './tpl.tsx',
    './interp.ts',
    './nested.ts',
  ]);
});

test('arch: clean layered DAG passes', () => {
  const problems = check([
    ['src/styles/cx.ts', 'export const cx = () => "";'],
    ['src/api/client.ts', 'export const send = () => {};'],
    ['src/kit/Button.tsx', 'import { cx } from "../styles/cx.ts"; import { send } from "../api/client.ts"; export const Button = () => [cx, send];'],
    ['src/app/Page.tsx', 'import { Button } from "../kit/Button.tsx"; export const Page = () => Button;'],
    ['src/phone/Home.tsx', 'import { Page } from "../app/Page.tsx"; export const Home = () => Page;'],
  ]);
  assert.deepEqual(problems, []);
});

test('arch: detects static and dynamic circular dependencies', () => {
  const staticCycle = check([
    ['src/api/a.ts', 'import { b } from "./b.ts"; export const a = () => b;'],
    ['src/api/b.ts', 'import { a } from "./a.ts"; export const b = () => a;'],
  ]);
  assert.equal(staticCycle.length, 1);
  assert.match(staticCycle[0]!, /circular dependency: api\/a\.ts <-> api\/b\.ts/);

  const dynamicCycle = check([
    ['src/workshop/Router.tsx', 'export const go = () => import("./Page.tsx"); export const Side = 1;'],
    ['src/workshop/Page.tsx', 'import { Side } from "./Router.tsx"; export default Side;'],
  ]);
  assert.equal(dynamicCycle.length, 1);
  assert.match(dynamicCycle[0]!, /circular dependency: workshop\/Page\.tsx <-> workshop\/Router\.tsx/);
});

test('arch: enforces layer boundaries and feature isolation', () => {
  const problems = check([
    ['src/api/commands.ts', 'import { x } from "../kit/setting.ts"; export const c = x;'],
    ['src/kit/setting.ts', 'export const x = 1;'],
    ['src/studio/Panel.tsx', 'import { y } from "../phone/Adjust.tsx"; export const P = y;'],
    ['src/phone/Adjust.tsx', 'export const y = 2;'],
  ]);
  assert.equal(problems.length, 2);
  assert.match(problems[0]!, /api\/commands\.ts -> kit\/setting\.ts/);
  assert.match(problems[1]!, /studio\/Panel\.tsx -> phone\/Adjust\.tsx/);
});

test('arch: shrink-only allowlists reject stale entries', () => {
  const problems = check(
    [['src/api/a.ts', 'export const a = 1;']],
    { debtEdges: { 'studio/A.tsx -> phone/B.tsx': 'gone' } },
  );
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /DEBT_EDGES lists 'studio\/A\.tsx -> phone\/B\.tsx'/);
});
