// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What the light path and a place draw of the server's claim (why.ts; WP4
// review 2, R1 and R2). That the words are the server's at each version is
// claim.ts's (claim.test.ts) and the server's (internal/uiapi, the claims);
// that the screens draw them is tryon.test.mjs's WP4 case.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowTo, placeLine, placeStrips, whyHeading } from './why.ts';
import type { Why } from '../api/types.gen.ts';

const why = (over: Partial<Why>): Why =>
  ({ gen: 1, version: '1.2.3', kind: 'place', id: 'porch', name: 'Porch', shows: 'all', says: 'It isn\'t dark: all of its lights are lit.', looks: [], lights: 10, lit: 10, unknown: 0, first: -1, steps: [], dark_strips: [], unknown_strips: [], ...over }) as Why;

test('R2: the warm line flows only on a measured answer: through every step when all is lit, to the step that stops it, never while not known', () => {
  assert.equal(flowTo({ shows: 'all', first: -1 }, 6), -1, 'lit: all of it');
  assert.equal(flowTo({ shows: 'none', first: 1 }, 6), 1, 'stopped at the dimmers');
  assert.equal(flowTo({ shows: 'part', first: 4 }, 6), 4);
  assert.equal(flowTo({ shows: 'none', first: -1 }, 6), 5, 'dark, no step to blame: to the house, no further');
  // The answer after a fix, before a measurement of it: no step blocks, and still nothing is drawn lit.
  assert.equal(flowTo({ shows: 'unknown', first: -1 }, 6), 0);
  assert.equal(flowTo({ shows: 'unknown', first: 4 }, 6), 0);
});

test('R1: a place\'s line is the server\'s sentence, never worked out here, with the light path of a dark strip or of one not known', () => {
  assert.deepEqual(placeLine({ kind: 'checking' }), { kind: 'checking' });
  assert.deepEqual(placeLine({ kind: 'failed' }), { kind: 'checking' });
  assert.deepEqual(placeLine({ kind: 'ok', why: why({}) }), { kind: 'none' }, 'all lit: no line');
  const dark = why({ shows: 'none', says: 'None of its lights is lit. The light stops at one step: Dimmers: Porch is at 0%.', dark_strips: ['porch-rail'] });
  assert.deepEqual(placeLine({ kind: 'ok', why: dark }), { kind: 'dark', says: dark.says, version: '1.2.3', why: { strip: 'porch-rail', asks: 'dark' }, warn: false });
  const part = why({ shows: 'part', says: '30 of its 40 lights are lit, 10 not known. The light stops at one step: Strips: Steps isn\'t wired yet.', unknown_strips: ['steps'] });
  assert.deepEqual(placeLine({ kind: 'ok', why: part }), { kind: 'part', says: part.says, version: '1.2.3', why: { strip: 'steps', asks: 'dark' }, warn: false });
  // Not known: said as not known, with the path that says why, never called dark.
  const unknown = why({ shows: 'unknown', says: 'What it shows is not known: it is on strips that can\'t light yet.', unknown_strips: ['steps'] });
  assert.deepEqual(placeLine({ kind: 'ok', why: unknown }), { kind: 'unknown', says: unknown.says, version: '1.2.3', why: { strip: 'steps', asks: 'unknown' }, warn: false });
  // Amber only for what is unexpectedly wrong (FX1, D20): a controller not answering, not a dimmer at 0% or a strip not wired yet.
  const step = (cause: string) => ({ step: 'controllers', status: 'blocking', cause, title: '', text: '', lights: 1, fix: null });
  assert.equal((placeLine({ kind: 'ok', why: why({ shows: 'none', steps: [step('not_answering')] as never }) }) as { warn: boolean }).warn, true);
  assert.equal((placeLine({ kind: 'ok', why: why({ shows: 'none', steps: [step('zone_dimmer'), step('not_wired'), step('no_look')] as never }) }) as { warn: boolean }).warn, false);
});

test('the light path is headed by what is true of its subject (FX1, D11)', () => {
  assert.equal(whyHeading('Porch', 'all'), 'Porch is lit');
  assert.equal(whyHeading('Porch', 'part'), 'Why is part of Porch dark?');
  assert.equal(whyHeading('Porch', 'none'), 'Why is Porch dark?');
  assert.equal(whyHeading('Porch', 'unknown'), 'What Porch shows is not known');
});

test('a place\'s light path counts its strips by state and names each (FX1, D18)', () => {
  const s = (id: string, condition = 'working') => ({ id, name: id.toUpperCase(), condition });
  const all = placeStrips([s('a', 'not_wired'), s('b', 'not_wired')], why({}));
  assert.equal(all?.line, '2 of its 2 strips: not wired yet');
  const mixed = placeStrips([s('a', 'not_wired'), s('b'), s('c'), s('d')], why({ dark_strips: ['c'], unknown_strips: ['d'] }));
  assert.equal(mixed?.line, 'Of its 4 strips: 1 not wired yet, 1 dark, 1 not known, 1 lit');
  assert.deepEqual(mixed?.rows.map((r) => [r.name, r.state]), [['A', 'not_wired'], ['B', 'lit'], ['C', 'dark'], ['D', 'unknown']]);
  assert.equal(placeStrips([s('a')], why({})), null, 'a place of one strip is that strip');
});

test('the heading says dark when a confirmed cause stops every light, for a look, a place and a strip; not known only with nothing confirmed (FX1b, P3)', () => {
  const step = (s: string, status = 'blocking') => ({ step: s, status, cause: '', title: '', text: '', lights: 1, fix: null });
  const at = (shows: string, lit: number, first: number, steps: ReturnType<typeof step>[]) => ({ shows, lit, first, steps }) as never;
  const path = (first: string) => [step('look', first === 'look' ? 'blocking' : 'fine'), step('dimmers', first === 'dimmers' ? 'blocking' : 'fine'), step('power', 'fine'), step('controllers', 'not_checked'), step('strips', first === 'strips' ? 'blocking' : 'fine'), step('house')];
  for (const name of ['Ember glow', 'Porch', 'Gable east south']) {
    assert.equal(whyHeading(name, at('unknown', 0, 1, path('dimmers'))), `Why is ${name} dark?`, `${name}: a dimmer at 0% stops every light, the rest not measured`);
    assert.equal(whyHeading(name, at('none', 0, 0, path('look'))), `Why is ${name} dark?`, `${name}: no look`);
    assert.equal(whyHeading(name, at('unknown', 0, 4, path('strips'))), `What ${name} shows is not known`, `${name}: nothing confirmed, only strips that cannot light`);
    assert.equal(whyHeading(name, at('part', 3, 1, path('dimmers'))), `Why is part of ${name} dark?`, `${name}: a cause that stops some`);
  }
});

test('the heading says dark for a look or a place none of whose strips is wired yet (or working): its cause is known (FX2b, SB18)', () => {
  const step = (s: string, status = 'blocking', cause = '') => ({ step: s, status, cause, title: '', text: '', lights: 1, fix: null });
  const at = (shows: string, lit: number, first: number, steps: ReturnType<typeof step>[]) => ({ shows, lit, first, steps }) as never;
  const path = (cause: string, controllers = 'fine') => [step('look', 'fine'), step('dimmers', 'fine'), step('power', 'fine'), step('controllers', controllers, controllers === 'blocking' ? 'not_answering' : ''), step('strips', 'blocking', cause), step('house', 'blocking', 'unknown')];
  for (const name of ['Ember glow', 'Porch']) {
    assert.equal(whyHeading(name, at('unknown', 0, 4, path('not_wired'))), `Why is ${name} dark?`, `${name}: every strip not wired yet`);
    assert.equal(whyHeading(name, at('unknown', 0, 3, path('not_wired', 'blocking'))), `What ${name} shows is not known`, `${name}: a controller not answering comes first, and what it shows is not known`);
    assert.equal(whyHeading(name, at('unknown', 0, 4, path('repair'))), `Why is ${name} dark?`, `${name}: strips recorded as needing repair`);
    assert.equal(whyHeading(name, at('unknown', 0, 4, path(''))), `What ${name} shows is not known`, `${name}: a strips step with no cause named (FX1b's table)`);
    assert.equal(whyHeading(name, at('part', 2, 4, path('not_wired'))), `Why is part of ${name} dark?`, `${name}: some lit`);
    // A mixture, the strips step given first (as a largest cause may be): the controller's lights could light and are
    // not measured, so the heading stays not known (FX2b, review 1, M6).
    assert.equal(whyHeading(name, at('unknown', 0, 4, path('not_wired', 'blocking'))), `What ${name} shows is not known`, `${name}: strips first, a controller not answering too`);
  }
});

// FX1c, PT5: lights on strips that cannot light are never "not known". For a look, a place and a strip: every strip unable
// to light, with a look on (the strips step stops it, nothing lit): dark; some unable and the rest lit: part dark; some
// unable and the rest not measured (the controllers step stops it first: lights that could light are not measured): not
// known, the one case where that heading is true.
test('a thing whose unlit lights are all on strips that cannot light is headed dark; not known only for unmeasured lights (FX1c, PT5)', () => {
  const step = (s: string, cause: string, status = 'blocking') => ({ step: s, status, cause, title: '', text: '', lights: 1, fix: null });
  const fine = (s: string) => ({ step: s, status: 'fine', cause: '', title: '', text: '', lights: 0, fix: null });
  const path = (first: number, steps: unknown[]) => ({ first, steps }) as Record<string, unknown>;
  for (const name of ['Sample look', 'Sample place', 'Sample strip']) {
    const unableAll = { shows: 'unknown', lit: 0, ...path(4, [fine('look'), fine('dimmers'), fine('power'), fine('controllers'), step('strips', 'not_wired'), fine('house')]) };
    assert.equal(whyHeading(name, unableAll as never), `Why is ${name} dark?`, `${name}: every strip unable to light`);
    const unableSomeLit = { shows: 'part', lit: 40, ...path(4, [fine('look'), fine('dimmers'), fine('power'), fine('controllers'), step('strips', 'not_wired'), fine('house')]) };
    assert.equal(whyHeading(name, unableSomeLit as never), `Why is part of ${name} dark?`, `${name}: some unable, the rest lit`);
    const unableSomeUnmeasured = { shows: 'unknown', lit: 0, ...path(3, [fine('look'), fine('dimmers'), fine('power'), step('controllers', 'not_answering'), step('strips', 'not_wired'), fine('house')]) };
    assert.equal(whyHeading(name, unableSomeUnmeasured as never), `What ${name} shows is not known`, `${name}: some unable, the rest not measured`);
  }
});
