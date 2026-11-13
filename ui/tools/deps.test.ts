// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DEV, RUNTIME, htmlProblems, importProblems, manifestProblems, offHost, packageOf, specifiers } from './deps.ts';

const list = (names: string[]) => Object.fromEntries(names.map((n) => [n, '1.0.0']));
const pkg = { dependencies: list(RUNTIME), devDependencies: list(DEV) };
const lock = { packages: { '': pkg } };

test('the listed dependencies pass', () => {
  assert.deepEqual(manifestProblems(pkg, lock), []);
});

test('a runtime dependency not on the list fails, in package.json or the lockfile', () => {
  const more = { ...pkg, dependencies: list([...RUNTIME, 'clsx']) };
  assert.equal(manifestProblems(more, lock).length, 1);
  assert.equal(manifestProblems(pkg, { packages: { '': more } }).length, 1);
  assert.match(manifestProblems(more, lock)[0] ?? '', /clsx is not on the list/);
});

test('a missing or extra dev dependency fails', () => {
  assert.match(manifestProblems({ ...pkg, devDependencies: list([...DEV, 'vitest']) }, lock)[0] ?? '', /vitest/);
  assert.match(manifestProblems({ ...pkg, devDependencies: list(DEV.slice(1)) }, lock)[0] ?? '', /missing/);
});

test('packageOf names the package, or null for a path', () => {
  assert.equal(packageOf('react-dom/client'), 'react-dom');
  assert.equal(packageOf('three/addons/loaders/GLTFLoader.js'), 'three');
  assert.equal(packageOf('@internationalized/date'), '@internationalized/date');
  assert.equal(packageOf('@react-aria/utils/dist/x.js'), '@react-aria/utils');
  for (const p of ['./base.ts', '../api/x.ts', '/abs.js', 'node:test', 'https://x.example/y.js', '.', '..']) {
    assert.equal(packageOf(p), null, p);
  }
});

test('every form of import is found', () => {
  const source = `
    import React from 'react';
    import { createRoot } from "react-dom/client";
    import type { X } from 'react-stately';
    import * as T from 'three';
    export { useId } from 'react-aria';
    export * from '@internationalized/date';
    import 'clsx';
    const lazy = () => import('three/addons/controls/OrbitControls.js');
    const other = import(\`left-pad\`);
    import {
      a,
      b,
    } from './local.ts';
  `;
  assert.deepEqual(specifiers(source).sort(), [
    './local.ts', '@internationalized/date', 'clsx', 'left-pad', 'react', 'react-aria',
    'react-dom/client', 'react-stately', 'three', 'three/addons/controls/OrbitControls.js',
  ]);
});

test('CSS @import counts', () => {
  assert.deepEqual(specifiers(`@import "./tokens.css"; @import url('some-pkg/x.css');`), ['./tokens.css', 'some-pkg/x.css']);
});

test('a test file may import a dev dependency; product code may not', () => {
  assert.deepEqual(importProblems('src/kit/x.test.tsx', `import { Window } from 'vite';`), []);
  assert.equal(importProblems('src/kit/x.tsx', `import { Window } from 'vite';`).length, 1);
  assert.equal(importProblems('src/kit/x.test.tsx', `import { y } from 'clsx';`).length, 1);
});

test('only the runtime dependencies and their subpaths may be imported', () => {
  assert.deepEqual(importProblems('a.tsx', `import { x } from 'react-aria-components'; import 'three/addons/x.js';`), []);
  for (const bad of ['react-aria', 'react-stately', '@internationalized/date', 'react-aria-components-extra']) {
    assert.equal(importProblems('a.tsx', `import { x } from '${bad}';`).length, 1, bad);
  }
});

// F1a review 2, N1: the ways past the check it found.
test('imports without spaces count', () => {
  assert.deepEqual(specifiers(`import{useId}from'react-aria'\nimport*as X from'react-stately'`).sort(), ['react-aria', 'react-stately']);
});

test('CSS url() without quotes counts', () => {
  assert.deepEqual(specifiers(`@import url(pkg/x.css);\n@import url( other/y.css );`), ['pkg/x.css', 'other/y.css']);
});

test('an inline module script in the page counts', () => {
  const html = `<script type="module">\n  import clsx from 'clsx';\n</script>`;
  assert.equal(importProblems('index.html', html).length, 1);
});

test('no dependency list other than the two', () => {
  for (const k of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
    assert.match(manifestProblems({ ...pkg, [k]: { clsx: '1.0.0' } }, lock)[0] ?? '', new RegExp(k), k);
    assert.match(manifestProblems(pkg, { packages: { '': { ...pkg, [k]: {} } } })[0] ?? '', new RegExp(k), k);
  }
});

test('a path into node_modules fails, relative or not', () => {
  for (const s of ['../node_modules/clsx/dist/clsx.mjs', '../../node_modules/react-aria/dist/x.js', 'node_modules/x']) {
    assert.match(importProblems('a.ts', `import x from '${s}';`)[0] ?? '', /node_modules/, s);
  }
});

// N2: words on the page are not imports.
test('quoted words after "from" or "import" in text are not imports', () => {
  assert.deepEqual(importProblems('a.tsx', `export function Help() { return <p>Pick a look from "Tonight" or make one.</p>; }`), []);
  assert.deepEqual(importProblems('a.tsx', `export const hint = <p>You can import 'looks' later.</p>;`), []);
});

// F1b review 1, S6: what the stricter pattern opened, and what was still ajar.
test('a comment inside an import clause or an import() hides nothing', () => {
  const src = `import {\n  useId, // the id hook\n} from 'react-aria';\nconst x = import(/* lazy */ 'react-stately');\nimport { a /* b */ } from "clsx";`;
  assert.deepEqual(specifiers(src).sort(), ['clsx', 'react-aria', 'react-stately']);
});

test('a commented-out import still counts', () => {
  assert.deepEqual(specifiers(`// import x from 'clsx';\n/* import 'left-pad'; */`).sort(), ['clsx', 'left-pad']);
});

test('an import after other code on its line counts', () => {
  assert.deepEqual(specifiers(`export const y = 1; import 'react-aria';`), ['react-aria']);
});

test('the page: an inline script on the tag line, and a script src', () => {
  assert.equal(htmlProblems('index.html', `<script type="module">import { clsx } from "clsx"; clsx();</script>`).length, 1);
  assert.equal(htmlProblems('index.html', `<script type="module" src="./node_modules/clsx/dist/clsx.mjs"></script>`).length, 1);
  assert.equal(htmlProblems('index.html', `<script type="module" src="https://cdn.example/x.js"></script>`).length, 1);
  assert.deepEqual(htmlProblems('index.html', `<script type="module" src="./src/main.tsx"></script>`), []);
});

test('any path into node_modules fails, import or not', () => {
  assert.equal(importProblems('a.ts', `const u = new URL('../../node_modules/clsx/x.js', import.meta.url);`).length, 1);
  assert.equal(importProblems('a.css', `.a { background: url(../node_modules/pkg/x.png); }`).length, 1);
});

test('overrides fail: they can alias one of the four to another package', () => {
  assert.match(manifestProblems({ ...pkg, overrides: { react: 'npm:preact@10' } }, lock)[0] ?? '', /overrides/);
});

// F1b review 2, S6: nothing from another host.
test('a stylesheet or a module from another host fails', () => {
  for (const src of [
    `@import url(https://fonts.googleapis.com/css2?family=Inter);`,
    `@import "https://cdn.example/x.css";`,
    `@font-face { font-family: X; src: url(https://cdn.example/x.woff2); }`,
    `.a { background: url(//cdn.example/x.png); }`,
    `import x from 'https://cdn.example/x.js';`,
    `const m = import('/abs/x.js');`,
  ]) assert.match(importProblems('a.css', src).join('\n'), /from this host/, src);
  assert.deepEqual(importProblems('a.css', `.a { mask-image: url("data:image/svg+xml,%3Csvg/%3E"); background: url(./x.png); }`), []);
  assert.deepEqual(importProblems('a.test.ts', `import test from 'node:test';`), []);
  assert.equal(offHost('node:fs'), false);
});

test('the page: a <link> or an unquoted src from another host fails', () => {
  for (const tag of [
    `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">`,
    `<link rel="modulepreload" href="//cdn.example/x.js">`,
    `<link rel="icon" href=/favicon.ico>`,
    `<script type="module" src=https://cdn.example/x.js></script>`,
  ]) assert.equal(htmlProblems('index.html', tag).length, 1, tag);
  assert.deepEqual(htmlProblems('index.html', `<link rel="icon" href="./favicon.svg"><link rel="manifest" href="./manifest.webmanifest">`), []);
});
