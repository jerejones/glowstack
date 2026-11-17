// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeChoice, choiceFor, choose, differs, isShown, kept, layerLabel, NOT_WIRED, parseChoices, type ModelLayer } from './layers.ts';
import { device, setDevice } from './device.ts';
import { DEVICE_KEY } from './deviceStore.ts';

// A model of both kinds, one layer the config hides.
const MODEL: ModelLayer[] = [
  { name: 'walls lines', kind: 'lines' },
  { name: 'walls faces', kind: 'surfaces', visible: true },
  { name: 'trim', kind: 'lines', visible: false },
];
const shown = (layers: readonly ModelLayer[], c: Record<string, boolean>) => layers.filter((l) => isShown(l, c)).map((l) => l.name);

test('no choice: every layer as the config marks it (visible: false hidden, anything else shown)', () => {
  assert.deepEqual(shown(MODEL, {}), ['walls lines', 'walls faces']);
  assert.equal(differs(MODEL, {}), false);
});

test('a choice is kept only where it differs from the marking, and a hidden layer can be switched on', () => {
  let c = choose(MODEL, {}, 'walls faces', false);
  assert.deepEqual(c, { 'walls faces': false });
  c = choose(MODEL, c, 'trim', true);
  assert.deepEqual(c, { 'walls faces': false, trim: true });
  assert.deepEqual(shown(MODEL, c), ['walls lines', 'trim']);
  assert.equal(differs(MODEL, c), true);
  // Switched back to the marking: forgotten, and nothing differs.
  c = choose(MODEL, choose(MODEL, c, 'walls faces', true), 'trim', false);
  assert.deepEqual(c, {});
  assert.equal(differs(MODEL, c), false);
});

test('a layer the model no longer has is forgotten; a layer new to the model is as the config marks it', () => {
  const c = { 'walls faces': false, gone: true };
  const now: ModelLayer[] = [...MODEL, { name: 'porch', kind: 'surfaces' }, { name: 'detail', kind: 'lines', visible: false }];
  assert.deepEqual(kept(now, c), { 'walls faces': false });
  assert.deepEqual(shown(now, kept(now, c)), ['walls lines', 'porch']);
  // Nothing to drop: the same choice back, so a picture redraws nothing for it.
  const same = { 'walls faces': false };
  assert.equal(kept(MODEL, same), same);
});

test('the config changes under a stored choice: a choice it now agrees with is forgotten, and the layer follows the config from there', () => {
  // The device hid the walls' surfaces; then the config hides them too.
  const c = choose(MODEL, {}, 'walls faces', false);
  const hiddenNow = MODEL.map((l) => (l.name === 'walls faces' ? { ...l, visible: false } : l));
  assert.deepEqual(kept(hiddenNow, c), {});
  // The config shows them again: the device does too, its old choice not held against it.
  assert.deepEqual(shown(MODEL, kept(hiddenNow, c)), ['walls lines', 'walls faces']);
  // A choice the config does not agree with stands through its change of another layer.
  const d = choose(MODEL, {}, 'walls lines', false);
  const trimShown = MODEL.map((l) => (l.name === 'trim' ? { ...l, visible: true } : l));
  assert.deepEqual(shown(trimShown, kept(trimShown, d)), ['walls faces', 'trim']);
});

test('a layer reads as a person says it: its kind in words, never a raw id with dashes (D)', () => {
  assert.equal(layerLabel('walls lines', 'lines'), 'Walls outline');
  assert.equal(layerLabel('walls faces', 'surfaces'), 'Walls surfaces');
  assert.equal(layerLabel('walls-lines', 'lines'), 'Walls outline');
  assert.equal(layerLabel('shed outline', 'lines'), 'Shed outline');
  assert.equal(layerLabel('shed roof', 'surfaces'), 'Shed roof surfaces');
  assert.equal(layerLabel('fence_posts', 'lines'), 'Fence posts outline');
  assert.equal(layerLabel('back-yard.fence', 'lines'), 'Back yard fence outline');
  assert.equal(layerLabel('detail', 'lines'), 'Fine detail outline');
  assert.equal(layerLabel('site-faces', 'surfaces'), 'Site surfaces');
  assert.equal(layerLabel('--', 'surfaces'), 'Unnamed surfaces');
});

test('the kept record: each site\'s choice, anything that is not a true or false dropped', () => {
  assert.deepEqual(parseChoices(undefined), {});
  assert.deepEqual(parseChoices([1]), {});
  assert.deepEqual(parseChoices({ a: { x: true, y: 'no' }, b: 3, c: { z: null } }), { a: { x: true } });
});

test('kept in the device\'s record beside its other settings, per site: a change of either keeps the other', () => {
  const mem = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g['window'] = {
    localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) },
    addEventListener() {},
    removeEventListener() {},
  };
  try {
    setDevice({ name: 'Den tablet' });
    changeChoice('http://a.example/api/ui/v1/', (c) => choose(MODEL, c, 'walls faces', false));
    changeChoice('http://b.example/api/ui/v1/', (c) => choose(MODEL, c, 'trim', true));
    setDevice({ tryFirst: true });
    const rec = JSON.parse(mem.get(DEVICE_KEY)!);
    assert.deepEqual(rec.layers, { 'http://a.example/api/ui/v1/': { 'walls faces': false }, 'http://b.example/api/ui/v1/': { trim: true } });
    assert.equal(rec.name, 'Den tablet');
    assert.equal(device().tryFirst, true);
    // One site's choice put back leaves the other's.
    changeChoice('http://a.example/api/ui/v1/', () => ({}));
    assert.deepEqual(JSON.parse(mem.get(DEVICE_KEY)!).layers, { 'http://b.example/api/ui/v1/': { trim: true } });
    assert.deepEqual(choiceFor('http://a.example/api/ui/v1/'), {});
    assert.equal(JSON.parse(mem.get(DEVICE_KEY)!).name, 'Den tablet');
  } finally {
    delete g['window'];
  }
});

test('review 1, M1: a page with no picture still hears another window, and a switch changes the choice storage holds, never an older copy', () => {
  const SITE = 'http://c.example/api/ui/v1/';
  const mem = new Map<string, string>();
  const heard: ((e: { key: string | null }) => void)[] = [];
  let refuse = false;
  const g = globalThis as unknown as Record<string, unknown>;
  g['window'] = {
    get localStorage() {
      if (refuse) throw new Error('refused');
      return { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    },
    addEventListener: (type: string, fn: (e: { key: string | null }) => void) => { if (type === 'storage') heard.push(fn); },
    removeEventListener() {},
  };
  const layersNow = () => JSON.parse(mem.get(DEVICE_KEY)!).layers;
  const otherWindow = (layers: unknown, told: boolean) => {
    mem.set(DEVICE_KEY, JSON.stringify({ ...JSON.parse(mem.get(DEVICE_KEY) ?? '{}'), layers }));
    if (told) for (const fn of heard) fn({ key: DEVICE_KEY });
  };
  try {
    changeChoice(SITE, (c) => choose(MODEL, c, 'walls faces', false));
    assert.deepEqual(choiceFor(SITE), { 'walls faces': false });
    // No picture or list here now (nothing subscribed): another window shows the walls again, and this page hears it.
    otherWindow({}, true);
    assert.deepEqual(choiceFor(SITE), {}, 'heard with nothing subscribed');
    // Another window's change whose event this page never had: a switch here changes that choice, it does not write the
    // old one back.
    otherWindow({ [SITE]: { trim: true } }, false);
    changeChoice(SITE, (c) => choose(MODEL, c, 'walls lines', false));
    assert.deepEqual(layersNow(), { [SITE]: { trim: true, 'walls lines': false } }, 'the other window\'s choice changed, not written over');
    assert.deepEqual(choiceFor(SITE), { trim: true, 'walls lines': false });
    // Storage refuses: the choice is kept for this visit, from what this page last read.
    refuse = true;
    changeChoice(SITE, (c) => choose(MODEL, c, 'trim', false));
    assert.deepEqual(choiceFor(SITE), { 'walls lines': false });
  } finally {
    delete g['window'];
  }
});

test('FX13: the runs not wired yet are one more switch: shown with no choice, hidden kept with the layers (never forgotten as a layer the model lacks), and put back with them', () => {
  assert.equal(isShown(NOT_WIRED, {}), true, 'shown by default');
  const c = choose(MODEL, {}, NOT_WIRED.name, false);
  assert.deepEqual(c, { [NOT_WIRED.name]: false });
  assert.equal(isShown(NOT_WIRED, c), false);
  assert.equal(kept(MODEL, c), c, 'kept against the model as it is');
  assert.equal(kept([], c), c, 'and with no model layers at all');
  assert.equal(differs(MODEL, c), true, 'so "Show as the site has it" is offered');
  assert.deepEqual(choose(MODEL, c, NOT_WIRED.name, true), {}, 'shown again: nothing kept');
});
