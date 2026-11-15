// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The renderer when the browser makes no WebGL context: createHouse says
// so, and the picture stands down for the list of places with the line
// that says why (what gl.test.mjs's WebGL-disabled case read off a page).
// The canvas is a stand-in whose getContext answers nothing, as a
// browser's does with WebGL turned off; no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WHY_WORDS } from '../app/loads.ts';
import { createHouse, WebGLUnavailable, whyNoHouse } from './house.ts';

/** noWebGL is a canvas whose browser makes no context of any kind. */
function noWebGL(): HTMLCanvasElement {
  const c = Object.assign(new EventTarget(), { width: 300, height: 150, style: {}, getContext: () => null });
  return c as unknown as HTMLCanvasElement;
}

test('with no WebGL context, createHouse throws WebGLUnavailable, and the list says the picture needs WebGL', () => {
  const warn = console.error;
  console.error = () => {}; // three.js says so too
  let err: unknown;
  try {
    createHouse(noWebGL(), { tolerance: 1 });
  } catch (e) {
    err = e;
  } finally {
    console.error = warn;
  }
  assert.ok(err instanceof WebGLUnavailable, String(err));
  assert.equal(whyNoHouse(err), 'webgl');
  assert.match(WHY_WORDS[whyNoHouse(err)], /needs WebGL/);
});

test('any other failure making the renderer is a failure, said as one', () => {
  assert.equal(whyNoHouse(new Error('The house needs the token --screen.')), 'failed');
  assert.equal(whyNoHouse('thrown'), 'failed');
  assert.equal(new Set(Object.values(WHY_WORDS)).size, Object.keys(WHY_WORDS).length, 'each reason has its own line');
  assert.ok(!/WebGL/.test(WHY_WORDS.failed));
});
