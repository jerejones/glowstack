// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The router (router.ts) against a history played by the test: each entry
// a URL and a state, Back moving to the one before and firing popstate as
// a browser does. What shells' sheet-closing case and the tab bar's case
// read off a page: Back closes a sheet, a tap on the tab you are on adds
// no entry.
import test from 'node:test';
import assert from 'node:assert/strict';

const entries: { url: string; state: unknown }[] = [{ url: 'http://h/v2/', state: null }];
let at = 0;
const popped: (() => void)[] = [];
const g = globalThis as Record<string, unknown>;
const here = () => new URL(entries[at]!.url);
g.location = { get href() { return here().href; }, get search() { return here().search; } };
g.history = {
  scrollRestoration: 'auto',
  get state() { return entries[at]!.state; },
  get length() { return entries.length; },
  replaceState(state: unknown, _: string, url?: string) { entries[at] = { url: url ? new URL(url, here()).href : entries[at]!.url, state }; },
  pushState(state: unknown, _: string, url: string) { entries.splice(at + 1); entries.push({ url: new URL(url, here()).href, state }); at++; },
  back() { if (at > 0) { at--; for (const fn of popped) fn(); } },
};
g.scrollY = 0;
g.addEventListener = (kind: string, fn: () => void) => { if (kind === 'popstate') popped.push(fn); };
const { closeTo, currentLocation, navigate, onLocation, startRouter } = await import('./router.ts');
let base = '';
startRouter({ baseURI: 'http://h/v2/', querySelector: () => ({ setAttribute: (_: string, v: string) => (base = v) }) } as unknown as Document);

test('started: <base> pinned to the mount, the first entry marked', () => {
  assert.equal(base, 'http://h/v2/');
  assert.deepEqual(entries[0]!.state, { glowstack: { idx: 0, scroll: 0 } });
  assert.equal(currentLocation().how, 'load');
});

test('moving pushes an entry; a tap where the app already is adds none; Back follows popstate', () => {
  const seen: string[] = [];
  const off = onLocation(() => seen.push(`${currentLocation().how} ${currentLocation().path}`));
  navigate('looks');
  assert.equal(entries.length, 2);
  navigate('looks');
  assert.equal(entries.length, 2, 'no entry for the current tab');
  navigate('place/porch');
  assert.equal(entries.length, 3);
  assert.equal(currentLocation().idx, 2);
  closeTo(''); // a sheet this app opened: Back
  assert.equal(currentLocation().path, 'looks');
  assert.equal(currentLocation().how, 'pop');
  assert.equal(currentLocation().idx, 1);
  off();
  assert.deepEqual(seen, ['push looks', 'replace looks', 'push place/porch', 'pop looks']);
});

test('a sheet loaded on its own closes straight to its parent, in its own entry', () => {
  for (let i = 0; i < 5 && currentLocation().idx > 0; i++) closeTo('');
  assert.equal(currentLocation().idx, 0, 'Back to the first entry');
  navigate('dimmers', { replace: true });
  const n = entries.length;
  closeTo('');
  assert.equal(currentLocation().path, '');
  assert.equal(entries.length, n, 'replaced, not pushed');
});
