// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptProblems, threeHome, chunkProblems, closure, imports } from './chunks.ts';

const html = `<script type="module" crossorigin src="./assets/index-a1.js"></script>
  <link rel="modulepreload" crossorigin href="./assets/Screens-b2.js">
  <link rel="stylesheet" href="./assets/index-c3.css">`;

/** A build as it should be: every later chunk reached only through import(), three.js only in the house's. */
const good = () =>
  new Map([
    ['index-a1.js', 'import{a}from"./Screens-b2.js";import"./control-d4.js";const D=()=>import(`./Desk-e5.js`),C=()=>import(`./DashCard-j1.js`),S=()=>import(`./ShowEditor-h8.js`),W=()=>import(`./Workshop-i9.js`),H=()=>import(`./house-g7.js`);'],
    ['Screens-b2.js', 'import{c}from"./control-d4.js";export const a=1;'],
    ['control-d4.js', 'export const c=1;'],
    ['Desk-e5.js', 'import{a}from"./Screens-b2.js";'],
    ['DashCard-j1.js', 'import{c}from"./control-d4.js";const H=()=>import(`./house-g7.js`);'],
    ['ShowEditor-h8.js', 'import{c}from"./control-d4.js";'],
    ['Workshop-i9.js', 'export default 1;'],
    ['house-g7.js', 'class R{constructor(){this.isWebGLRenderer=!0}}class G{constructor(){this.isBufferGeometry=!0}}'],
  ]);

test('imports reads a built chunk\'s static and dynamic imports, by file name', () => {
  assert.deepEqual(imports('import{a as b}from"./x-1.js";import"./y-2.js";import {c} from \'./z-3.js\';const l=()=>import(`./l-4.js`),m=()=>import("./m-5.js");'), {
    static: ['x-1.js', 'y-2.js', 'z-3.js'],
    dynamic: ['l-4.js', 'm-5.js'],
  });
});

test('closure follows static imports only', () => {
  assert.deepEqual([...closure(good(), ['index-a1.js'])].sort(), ['Screens-b2.js', 'control-d4.js', 'index-a1.js']);
});

test('a build whose later chunks load only when used passes', () => {
  assert.deepEqual(chunkProblems(good(), html), []);
});

test('a later chunk imported statically is in the first load', () => {
  const b = good();
  b.set('Screens-b2.js', 'import{c}from"./control-d4.js";import"./Desk-e5.js";');
  assert.match(chunkProblems(b, html).join('\n'), /Desk-e5\.js is in the first load/);
  const k = good();
  k.set('index-a1.js', 'import{x}from"./house-g7.js";import"./Screens-b2.js";');
  assert.match(chunkProblems(k, html).join('\n'), /house-g7\.js is in the first load/);
});

test('three.js anywhere but the house\'s chunk', () => {
  const b = good();
  b.set('control-d4.js', 'class R{constructor(){this.isWebGLRenderer=!0}}');
  assert.match(chunkProblems(b, html).join('\n'), /control-d4\.js holds three\.js/);
});

test('the stack pane or the card bringing the show editor, the Workshop or the house with it; the show editor bringing the house', () => {
  const b = good();
  b.set('Desk-e5.js', 'import"./ShowEditor-h8.js";');
  assert.match(chunkProblems(b, html).join('\n'), /Desk-e5\.js brings ShowEditor-h8\.js/);
  const c = good();
  c.set('DashCard-j1.js', 'import"./Workshop-i9.js";import"./house-g7.js";');
  assert.match(chunkProblems(c, html).join('\n'), /DashCard-j1\.js brings Workshop-i9\.js[\s\S]*DashCard-j1\.js brings house-g7\.js/);
  const h = good();
  h.set('ShowEditor-h8.js', 'import"./house-g7.js";');
  assert.match(chunkProblems(h, html).join('\n'), /ShowEditor-h8\.js brings house-g7\.js/);
});

test('a later module with no chunk of its own was built into another', () => {
  const b = good();
  b.delete('Workshop-i9.js');
  assert.match(chunkProblems(b, html).join('\n'), /no chunk of its own for Workshop/);
});

// Review 10, finding 3: the inventory reads every script the build emitted, at any depth and with any
// script extension, and fails closed on one it cannot classify.
test('a script outside the chunks\' place, or three.js anywhere but the house\'s chunk, at any depth', () => {
  const three = 'class X { isWebGLRenderer = true }';
  const ok = new Map([['assets/index-a1.js', 'x'], ['assets/house-g7.js', three]]);
  assert.deepEqual(scriptProblems(ok), []);
  assert.match(scriptProblems(new Map([...ok, ['assets/vendor/three-b2.js', three]])).join('\n'), /assets\/vendor\/three-b2\.js: a script where the chunk check cannot classify it[\s\S]*assets\/vendor\/three-b2\.js holds three\.js/);
  assert.match(scriptProblems(new Map([...ok, ['assets/three-b2.mjs', three]])).join('\n'), /assets\/three-b2\.mjs: a script where the chunk check cannot classify it/);
  assert.match(scriptProblems(new Map([...ok, ['sw.js', 'x']])).join('\n'), /sw\.js: a script where the chunk check cannot classify it/);
  assert.match(scriptProblems(new Map([['assets/index-a1.js', three]])).join('\n'), /no house chunk/);
  assert.equal(threeHome('assets/house-g7.js'), true);
  assert.equal(threeHome('assets/vendor/house-g7.js'), false);
});
