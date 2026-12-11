// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, send } from './client.ts';
import { forgetSite, loadSite } from './site.ts';
import * as d from './drafts.ts';
import { NOT_SENT } from './http.ts';
import { store } from './store.ts';
import type { LibShow } from './types.gen.ts';

/** The requests sent, and the answers given in turn (200 with {} past the end). */
let sent: { method: string; path: string; body: unknown }[] = [];
let answers: { status: number; body: unknown }[] = [];
/** What a GET of a path answers, unrecorded. */
let gets: Record<string, unknown> = {};
const realFetch = globalThis.fetch;
// The page the requests are relative to.
(globalThis as { document?: unknown }).document = { baseURI: 'http://h.example/', querySelector: () => null };

beforeEach(() => {
  sent = [];
  answers = [];
  gets = {};
  d.resetDrafts();
  store.setWire('shows', []);
  store.setStatus({ kind: 'open' });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ method: init?.method ?? 'GET', path: new URL(url).pathname.replace('/api/v1/', ''), body: init?.body ? JSON.parse(init.body as string) : undefined });
    const path = new URL(url).pathname.replace('/api/v1/', '');
    if ((init?.method ?? 'GET') === 'GET' && path in gets) return new Response(JSON.stringify(gets[path]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const a = answers.shift() ?? { status: 200, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const show = (id: string, cues: LibShow['cues'] = [{ effect: 'solid', name: 'First' }]): LibShow => ({ id, name: id, cues, saved: true });

test('a write while the link is not open is not sent', async () => {
  store.setStatus({ kind: 'lost', since: 1 });
  const out = await send('dimmer.set', { zone: '', level: 0.5 }).outcome;
  assert.deepEqual(out, NOT_SENT);
  assert.equal(sent.length, 0);
  // A try-on is this screen's own: it needs no link.
  assert.equal((await send('tryon.start', { pattern: 'solid' }).outcome).kind, 'done');
});

test('put on drops each look from the try-on once it is on, so a refusal leaves only what is not on', async () => {
  const bottom = d.tryStart({ pattern: 'solid' });
  const top = d.tryStart({ pattern: 'rainbow' }, true);
  // The preview names each layer by its item, so the server keeps its state across edits.
  assert.deepEqual((d.previewFor('mine') as { layers: { id: string }[] }).layers.map((l) => l.id), [top.item, bottom.item]);
  answers = [{ status: 200, body: { id: 'L1' } }, { status: 409, body: { error: 'No.', code: 'refused' } }];
  const out = await send('tryon.put_on', {}).outcome;
  assert.equal(out.kind, 'refused');
  assert.deepEqual(sent.map((s) => [s.method, s.path, (s.body as { effect: string }).effect]), [['POST', 'layers', 'solid'], ['POST', 'layers', 'rainbow']]);
  assert.deepEqual(d.tryItems().map((x) => x.item), [top.item], 'the bottom one is on the house; only the top is still tried');
});

test('a first edit finds a library show\'s cue by the key its view gave it', async () => {
  store.setWire('shows', [show('dusk', [{ effect: 'solid', name: 'First' }, { effect: 'solid', name: 'Second' }])]);
  const out = await send('show.cue.change', { show: 'dusk', cue: '1', name: 'Renamed' }).outcome;
  assert.equal(out.kind, 'done');
  assert.deepEqual(d.showDraft('dusk')?.cues?.map((c) => c.name), ['First', 'Renamed']);
});

test('Save as makes a new show, never over one that is there; Save keeps the id', async () => {
  store.setWire('shows', [show('dusk'), show('evening')]);
  await send('show.set', { show: 'dusk', name: 'Dusk changed' }).outcome;
  await send('show.save', { show: 'dusk', expect: null, name: 'Evening' }).outcome;
  assert.deepEqual(sent.map((s) => [s.method, s.path]), [['PUT', 'shows/evening-2']]);
  assert.equal((sent[0]!.body as { id: string }).id, 'evening-2');
  sent = [];
  await send('show.set', { show: 'dusk', name: 'Dusk again' }).outcome;
  await send('show.save', { show: 'dusk', expect: null }).outcome;
  assert.deepEqual(sent.map((s) => [s.method, s.path]), [['PUT', 'shows/dusk']]);
});

test('Save saves first the changed shows it plays, then the show', async () => {
  store.setWire('shows', [show('outer', [{ effect: 'inner' }]), show('inner'), show('other')]);
  await send('show.set', { show: 'inner', name: 'Inner changed' }).outcome;
  await send('show.set', { show: 'outer', name: 'Outer changed' }).outcome;
  const out = await send('show.save', { show: 'outer', expect: [{ show: 'inner', version: '', saved: '' }, { show: 'other', version: '', saved: '' }] }).outcome;
  assert.equal(out.kind, 'done');
  // other has no draft: nothing to save for it.
  assert.deepEqual(sent.map((s) => [s.method, s.path, (s.body as { name: string }).name]), [['PUT', 'shows/inner', 'Inner changed'], ['PUT', 'shows/outer', 'Outer changed']]);
  assert.equal(d.showDraft('inner', true), null, 'the saved inner draft is let go');
});

test('the Workshop\'s moves and settings each reach their own endpoint, with what is taken kept from new ids', async () => {
  const travel = (id: string) => ({ id, name: id, fields: {} });
  gets = {
    travels: [travel('flow'), travel('sweep')],
    site: { gen: 1, lights: 0, controllers: [], strips: [], zones: [], travels: [], groups: [{ id: 'front', name: 'Front', zones: [] }, { id: 'back', name: 'Back', zones: [] }], also: {}, order: { zones: [], places: [], groups: ['front', 'back', 'side'] } },
  };
  forgetSite();
  await loadSite();
  const replies = [
    await send('travel.move', { travel: 'sweep', before: 'flow' }).outcome,
    await send('place.move', { place: 'back', before: 'front', expect: ['front', 'back'] }).outcome,
    await send('place.also', { place: 'front', also: ['Entry'] }).outcome,
    await send('schedule.locate', { location: { latitude: 1, longitude: 2 } }).outcome,
    await send('travel.save', { travel: '', name: 'Flow', def: {} }).outcome,
    await send('travel.duplicate', { travel: 'flow', name: 'Sweep' }).outcome,
    await send('place.group', { place: '', name: 'Front', places: [] }).outcome,
  ];
  assert.deepEqual(replies.map((o) => o.kind), Array(7).fill('done'));
  assert.deepEqual(sent.filter((s) => s.method !== 'GET').map((s) => [s.method, s.path, s.body]), [
    ['PUT', 'order/travels', ['sweep', 'flow']],
    ['PUT', 'order/groups', ['back', 'front', 'side']],
    ['PUT', 'places/front/also', ['Entry']],
    ['PUT', 'location', { latitude: 1, longitude: 2 }],
    ['PUT', 'travels/flow-2', { name: 'Flow' }],
    ['PUT', 'travels/sweep-2', { name: 'Sweep' }],
    ['PUT', 'zones/front-2', { id: 'front-2', name: 'Front', zones: [] }],
  ]);
});

test('when the travel list cannot be read, no new id is guessed and nothing is written', async () => {
  for (const [name, args] of [
    ['travel.save', { travel: '', name: 'Flow', def: {} }],
    ['travel.duplicate', { travel: 'flow', name: 'Sweep' }],
    ['travel.rename', { travel: 'flow', name: 'Sweep' }],
    ['travel.move', { travel: 'sweep', before: 'flow' }],
  ] as const) {
    sent = [];
    answers = [{ status: 500, body: { error: 'Down.' } }];
    const out = await send(name, args as never).outcome;
    assert.equal(out.kind, 'refused', name);
    assert.deepEqual(sent.map((s) => [s.method, s.path]), [['GET', 'travels']], name);
  }
});

test('clearing a config place\'s name takes the name given here back (DELETE); a group keeps its members', async () => {
  gets = { site: { gen: 1, lights: 0, controllers: [], strips: [], zones: [], travels: [], groups: [{ id: 'front', name: 'Front', zones: ['porch'] }] } };
  forgetSite();
  await loadSite();
  await send('place.rename', { place: 'porch', name: ' ', expect: 'Porch' }).outcome;
  await send('place.rename', { place: 'porch', name: 'Stoop', expect: 'Porch' }).outcome;
  await send('place.rename', { place: 'front', name: 'Way in', expect: 'Front' }).outcome;
  assert.deepEqual(sent.filter((s) => s.method !== 'GET').map((s) => [s.method, s.path, s.body]), [
    ['DELETE', 'zones/porch', undefined],
    ['PUT', 'zones/porch', { name: 'Stoop' }],
    ['PUT', 'zones/front', { name: 'Way in', zones: ['porch'] }],
  ]);
});

test('Save a look on the house saves it from its layer; with nothing tried on, nothing is sent; a try-on needs no wait', async () => {
  store.setWire('presets', []);
  await send('looks.save', { look: 'L1', name: 'Warm' }).outcome;
  assert.deepEqual(sent.map((s) => [s.method, s.path, s.body]), [['PUT', 'presets/warm', { from_layer: 'L1', name: 'Warm' }]]);
  sent = [];
  const out = await send('looks.save', { name: 'Empty' }).outcome;
  assert.deepEqual([out.kind, sent.length], ['refused', 0]);
  // A local request's outcome needs no next topic: it answers before the 300 ms wait.
  const first = await Promise.race([act('tryon.start', { pattern: 'solid' }).outcome, new Promise((r) => setTimeout(() => r('waited'), 200))]);
  assert.equal((first as { kind?: string }).kind, 'done');
});

test('an opened show is seen paused at its start before Play or a scrub; one with no cues leaves the house', () => {
  store.setWire('shows', [show('s1'), show('empty', [])]);
  assert.deepEqual(d.previewFor({ rehearsal: 's1' }), { type: 'preview', mode: 'show', show: 's1', at: 0, paused: true, speed: 1 });
  assert.deepEqual(d.previewFor({ rehearsal: 'empty' }), { type: 'preview', mode: 'house' });
});
