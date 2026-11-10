// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { firstLoadFiles, gzipSize } from './first-load.ts';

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
