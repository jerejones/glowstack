// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Loading a thumbnail (thumbs.ts, loadSprite) up to the decoding, which
// needs a browser: the path asked for each kind, no sprite for a look the
// server has no thumbnail for (asked once, as a sprite is, however many
// pictures show it), and a failed request forgotten so the next picture
// asks again. The server's answers are played by the test.

import test from 'node:test';
import assert from 'node:assert/strict';

(globalThis as { document?: unknown }).document = { querySelector: () => null, baseURI: 'http://h/v2/looks' };
const asked: string[] = [];
let answer: () => Promise<Response> = () => Promise.resolve(new Response(null, { status: 404 }));
globalThis.fetch = ((url: string) => {
  asked.push(String(url));
  return answer();
}) as typeof fetch;

const { loadSprite } = await import('./thumbs.ts');

test('a look or a pattern with no thumbnail on the server has no sprite, asked for once', async () => {
  assert.equal(await loadSprite({ look: 'quiet blue' }), null);
  assert.equal(await loadSprite({ pattern: 'Ripple' }), null);
  assert.equal(await loadSprite({ look: 'quiet blue' }), null, 'a second picture of it');
  assert.deepEqual(asked.splice(0), ['http://h/api/ui/v1/looks/quiet%20blue/thumb.png', 'http://h/api/ui/v1/patterns/Ripple/thumb.png']);
});

test('a request that failed is forgotten: the next picture of that look asks again', async () => {
  answer = () => Promise.reject(new TypeError('fetch failed'));
  assert.equal(await loadSprite({ look: 'warm-white' }), null);
  answer = () => Promise.resolve(new Response(null, { status: 404 }));
  assert.equal(await loadSprite({ look: 'warm-white' }), null);
  assert.equal(asked.splice(0).length, 2, 'asked twice');
});
