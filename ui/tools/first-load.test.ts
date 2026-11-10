// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { firstLoadFiles, gzipSize, inRange, latinFonts } from './first-load.ts';

test('counts the entry, its preloads and stylesheets, once each', () => {
  const html = `<!doctype html><head>
    <base href="./">
    <link rel="icon" href="./favicon.svg">
    <script type="module" crossorigin src="./assets/index-a1.js"></script>
    <link rel="modulepreload" crossorigin href="./assets/react-b2.js">
    <link rel="modulepreload" crossorigin href="./assets/react-b2.js">
    <link rel="stylesheet" crossorigin href="./assets/index-c3.css">
    <link rel="preload" as="font" href="./assets/inter-d4.woff2">
  </head>`;
  assert.deepEqual(firstLoadFiles(html), ['./assets/index-a1.js', './assets/react-b2.js', './assets/index-c3.css']);
});

test('leaves out classic scripts and other origins', () => {
  const html = `<script src="./legacy.js"></script>
    <script type="module" src="https://cdn.example/x.js"></script>
    <link rel="stylesheet" href="//cdn.example/y.css">`;
  assert.deepEqual(firstLoadFiles(html), []);
});

test('measures gzipped size', () => {
  const size = gzipSize('a'.repeat(10_000));
  assert.ok(size > 0 && size < 200, `got ${size}`);
});

test('counts the fonts a stylesheet gives for Latin text, once each', () => {
  const css = `
    @font-face { font-family: 'Inter'; font-weight: 400; src: url('./inter-rest-1.woff2') format('woff2'); unicode-range: U+0100-024F, U+0400-04FF; }
    @font-face { font-family: 'Inter'; font-weight: 400; src: url(./inter-latin-2.woff2) format('woff2'); unicode-range: U+0000-00FF, U+2000-206F; }
    @font-face { font-family: 'Inter'; font-weight: 600; src: url("./inter-latin-3.woff2"); unicode-range: U+00??; }
    @font-face { font-family: 'Display'; src: url(./display-4.woff2) format('woff2'), url(data:font/woff2;base64,AAAA); }
    @font-face { font-family: 'Again'; src: url(./display-4.woff2); }
    .a { background: url(./not-a-font.png); }`;
  assert.deepEqual(latinFonts(css), ['./inter-latin-2.woff2', './inter-latin-3.woff2', './display-4.woff2']);
});

test('inRange reads unicode-range', () => {
  assert.equal(inRange(undefined, 0x41), true);
  assert.equal(inRange('U+0041', 0x41), true);
  assert.equal(inRange('U+0100-024F', 0x41), false);
  assert.equal(inRange('U+0100-024F, u+0020-007e', 0x41), true);
  assert.equal(inRange('U+00??', 0x41), true);
  assert.equal(inRange('U+01??', 0x41), false);
});
