// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkProblems, closure, imports } from './chunks.ts';

const html = `<script type="module" crossorigin src="./assets/index-a1.js"></script>
  <link rel="modulepreload" crossorigin href="./assets/Screens-b2.js">
  <link rel="stylesheet" href="./assets/index-c3.css">`;

/** A build as it should be: every later chunk reached only through import(), three.js only in the house's. */
const good = () =>
  new Map([
    ['index-a1.js', 'import{a}from"./Screens-b2.js";import"./control-d4.js";const D=()=>import(`./DesktopShell-e5.js`),K=()=>import("./KitPage-f6.js"),H=()=>import(`./house-g7.js`);'],
    ['Screens-b2.js', 'import{c}from"./control-d4.js";export const a=1;'],
    ['control-d4.js', 'export const c=1;'],
    ['DesktopShell-e5.js', 'import{a}from"./Screens-b2.js";const S=()=>import(`./ShowEditor-h8.js`),W=()=>import(`./WorkshopPage-i9.js`);'],
    ['ShowEditor-h8.js', 'import{c}from"./control-d4.js";'],
    ['WorkshopPage-i9.js', 'export default 1;'],
    ['KitPage-f6.js', 'export default 1;'],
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
  b.set('Screens-b2.js', 'import{c}from"./control-d4.js";import"./DesktopShell-e5.js";');
  assert.match(chunkProblems(b, html).join('\n'), /DesktopShell-e5\.js is in the first load/);
  const k = good();
  k.set('index-a1.js', 'import{x}from"./house-g7.js";import"./Screens-b2.js";');
  assert.match(chunkProblems(k, html).join('\n'), /house-g7\.js is in the first load/);
});

test('three.js anywhere but the house\'s chunk', () => {
  const b = good();
  b.set('control-d4.js', 'class R{constructor(){this.isWebGLRenderer=!0}}');
  assert.match(chunkProblems(b, html).join('\n'), /control-d4\.js holds three\.js/);
});

test('the desktop bringing the show editor, or the house, with it; the show editor bringing the house', () => {
  const b = good();
  b.set('DesktopShell-e5.js', 'import"./ShowEditor-h8.js";const W=()=>import(`./WorkshopPage-i9.js`);');
  assert.match(chunkProblems(b, html).join('\n'), /DesktopShell-e5\.js brings ShowEditor-h8\.js/);
  const h = good();
  h.set('ShowEditor-h8.js', 'import"./house-g7.js";');
  assert.match(chunkProblems(h, html).join('\n'), /ShowEditor-h8\.js brings house-g7\.js/);
});

test('a later module with no chunk of its own was built into another', () => {
  const b = good();
  b.delete('KitPage-f6.js');
  assert.match(chunkProblems(b, html).join('\n'), /no chunk of its own for KitPage/);
});
