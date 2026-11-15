// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Cursor, Site, StripProgress } from '../../api/types.gen.ts';
import {
  answers, boxOf, header, leftLine, litLine, padButton, calibrateIt, clockTime, savedNow, type SaveRef, idleLine, inUnit, whatNext, lightsOut, markLine, outsMore, othersOn, saveSays, returnsToList, standLine, doneLine, endSays, feet, gapStep, padLimits, padReason, progressRows, readLength, screenOf, startAim, step, stopsLine, workshopLine, type Session,
} from './cal.ts';
import { pointKey, targetOf } from './acts.ts';
import { CAL_THINGS, retryWords } from './cal.ts';
import { foreign } from '../../kit/members.ts';
import type { Touch } from '../../api/types.gen.ts';

const site = { strips: [{ id: 'shed-eave', name: 'Shed eave', first: 100, last: 599 }, { id: 'fence-w7', name: 'Fence w7', first: 600, last: 699 }] } as unknown as Site;

function strip(run: string, name: string, over: Partial<StripProgress> = {}): StripProgress {
  return {
    run, name, group: 'left', lights: true, measured: 0, total: 2,
    corners: [
      { node: `${run}-a`, number: 1, light: 120, index: 119, source: 'measured' },
      { node: `${run}-b`, number: 2, light: 300, index: 299, source: 'estimated' },
    ],
    end: { end: 'last', light: 500, config: 500, source: 'config' },
    ...over,
  };
}

function session(over: Partial<Session> = {}): Session {
  return {
    active: false, lighting: false, side: 0, progress: [], measured: 1, anchors: 4,
    walk: [{ target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' }, kind: 'corner', strip: 'shed-eave', name: 'Corner 2', corner: 2 }],
    left: [], gaps: [{ target: { kind: 'gap', from: 'gate-w', to: 'gate-e' }, name: 'The gap at the gate', length: 1.3, config: 1.3, source: 'config', lights: true }],
    strips: [strip('shed-eave', 'Shed eave'), strip('fence-w7', 'Fence w7', { group: 'waiting', lights: false })],
    ...over,
  } as Session;
}

test('the warm Start: what it lights, from the address, else the aim, else the walk; it says it lights the real house', () => {
  const s = session();
  const cases: [string, Record<string, string>, Session, string, string | null][] = [
    ['the walk’s next', {}, s, 'Start · lights the real house', null],
    ['a corner the address names, measured: again', { strip: 'shed-eave', corner: 'shed-eave-a' }, s, 'Start at Shed eave, corner 1 again · lights the real house', null],
    ['a strip alone: its first corner not measured', { strip: 'shed-eave' }, s, 'Start at Shed eave, corner 2 · lights the real house', null],
    ['a strip’s end', { strip: 'shed-eave', end: '1' }, s, 'Start at the end of Shed eave · lights the real house', null],
    ['a gap: the button says the gap, the line above names it (WS40)', { gap: 'gate-w~gate-e' }, s, 'Start at the gap · lights the real house', null],
    ['a strip that cannot light', { strip: 'fence-w7' }, s, 'Start at Fence w7, corner 2 · lights the real house', 'It has to light before it can be measured.'],
    ['the point the session is aimed at, not measured', {}, session({ target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' } }), 'Start at Shed eave, corner 2 · lights the real house', null],
    ['the session aimed at a corner just measured: the walk\u2019s next', {}, session({ target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-a' } }), 'Start · lights the real house', null],
  ];
  for (const [what, q, ss, label, cannot] of cases) {
    const a = startAim(ss, site, { strip: q.strip, corner: q.corner, end: q.end === '1', gap: q.gap });
    assert.equal(a.label, label, what);
    assert.equal(a.cannot, cannot, what);
  }
  assert.equal(startAim(session({ walk: [] }), site, {}).target, null, 'nothing left: no Start');
});

test('the Workshop’s Calibrate row has three forms', () => {
  assert.equal(workshopLine(session(), site), '1 of 4 corners · next: Shed eave');
  assert.equal(workshopLine(session({ walk: [] }), site), '1 of 4 corners · 1 gap left');
  assert.equal(workshopLine(session({ walk: [], gaps: [] }), site), 'Everything that can light is measured');
});

test('which screen: idle until lit, then the point the session is on', () => {
  const t = (kind: string) => ({ kind, run: 'shed-eave' });
  assert.equal(screenOf(session()), 'idle');
  assert.equal(screenOf(session({ target: t('anchor') })), 'idle', 'aimed, not lit');
  assert.equal(screenOf(session({ lighting: true, target: t('anchor') })), 'corner');
  assert.equal(screenOf(session({ lighting: true, target: t('end') })), 'end');
  assert.equal(screenOf(session({ lighting: true, target: t('gap') })), 'gap');
  assert.equal(screenOf(session({ lighting: true, photo: { scope: 'strip', name: 'x', bright: 0.4, strips: [] } })), 'photo');
  assert.equal(screenOf(session({ lighting: true })), 'finished');
});

test('the pad: a press of 10 goes as far as it can, and a button is disabled only at its stop, with the reason', () => {
  const m = { light: 140, lo: { light: 131, reason: 'Corner 1 is measured at light 130' }, hi: { light: 141, reason: 'Corner 3 is measured at light 142. To move them all, use Measure all 5 again.' } } as unknown as Cursor;
  const lim = padLimits(m);
  assert.deepEqual([step(140, 10, lim), step(140, -10, lim), step(140, 1, lim), step(135, -1, lim)], [141, 131, 141, 134]);
  assert.equal(padReason(135, lim), null, 'between the stops: no reason');
  assert.equal(padReason(141, lim), 'Corner 3 is measured at light 142. To move them all, use Measure all 5 again.');
  assert.equal(padReason(131, lim), 'Corner 1 is measured at light 130.', 'a reason ends as a sentence');
});

test('a strip’s end says what it saves in numbers before the press, and its buttons say what they do', () => {
  const s = session({ lighting: true, target: { kind: 'end', run: 'shed-eave', end: 'last' }, strip: { run: 'shed-eave', name: 'Shed eave', lights: 720, config_lights: 720 } as NonNullable<Session['strip']> });
  const e = endSays(s, 712);
  assert.equal(e.line, 'Saves Shed eave as 712 lights. The 8 past it are left dark, and its estimates are worked out again.');
  assert.equal(e.noChange, 'No change · it ends at 720');
  assert.equal(e.config, null);
  const saved = session({ ...s, strip: { ...s.strip!, lights: 712 }, strips: [strip('shed-eave', 'Shed eave', { end: { end: 'last', light: 712, config: 720, source: 'measured' } })] });
  const e2 = endSays(saved, 712);
  assert.deepEqual([e2.noChange, e2.config], ['Keep 712', 'Use the config’s 720 again']);
});

test('Can’t see it: each answer’s second line says what happens to this corner in its case', () => {
  const at = (node: string, extra: Partial<Session> = {}) =>
    session({ lighting: true, target: { kind: 'anchor', run: 'shed-eave', node }, cursors: [{ light: 120, dead: false } as Cursor], strip: { name: 'Shed eave', corners: strip('shed-eave', 'Shed eave').corners } as NonNullable<Session['strip']>, ...extra });
  assert.equal(answers(at('shed-eave-b'))[0]!.says, 'Skips this corner. It stays estimated and comes round again.');
  assert.equal(answers(at('shed-eave-a'))[0]!.says, 'Skips this corner. It keeps its measurement.');
  assert.match(answers(at('shed-eave-a', { pass: { run: 'shed-eave', name: 'x', corners: [], at: 0, unresolved: [] } }))[0]!.says, /in the pass/);
  assert.deepEqual(answers(at('shed-eave-a')).map((a) => a.title), ['Something is in the way', 'That light is out', 'The whole strip is dark']);
  const dead = at('shed-eave-a', { cursors: [{ light: 120, dead: true } as Cursor] });
  assert.equal(answers(dead)[1]!.title, 'That light works after all', 'on a light recorded as out');
  assert.equal(answers(dead)[2]!.says, 'Leaves Shed eave. Its 2 corners stay as they are.');
});

test('the line that says what was done: Undo is always the word Undo, and its spoken name says what it takes back (FX5b, WR9)', () => {
  const own = doneLine(session({ done: { seq: 3, text: 'Light 352 recorded as out', by: 'Phone', at: '', saved: true }, undo: 'Take back: light 352 recorded as out', undo_step: 3 }))!;
  assert.deepEqual([own.undoWords, own.step, own.undo], ['Undo', 3, 'Take back: light 352 recorded as out']);
  const other = doneLine(session({ done: { seq: 4, text: 'Calibrate stopped by itself; nothing measured was lost', by: 'Calibration', at: '', saved: false }, undo: 'Take back: light 352 recorded as out', undo_step: 3 }))!;
  assert.deepEqual([other.undoWords, other.undo], ['Undo', 'Take back: light 352 recorded as out']);
  assert.equal(doneLine(session())?.undoWords ?? null, null);
});

test('a gap’s length: every press moves what is shown by one step; feet and inches, or meters', () => {
  const m = 1.58; // the config's: 5 ft 2 in to the nearest inch
  assert.equal(feet(m), '5 ft 2 in');
  const one = gapStep(m, 'ft', 1, false);
  assert.equal(feet(one), '5 ft 3 in');
  assert.equal(feet(gapStep(one, 'ft', 1, false)), '5 ft 4 in');
  assert.equal(feet(gapStep(one, 'ft', 1, true)), '6 ft 3 in', 'a foot');
  // From a length shown rounded up (2.00 m is 78.74 in, shown 6 ft 7 in), a press is still a step on the screen (FX6b).
  assert.equal(feet(2), '6 ft 7 in');
  assert.equal(feet(gapStep(2, 'ft', 1, false)), '6 ft 8 in', 'one inch longer than shown');
  assert.equal(feet(gapStep(2, 'ft', -1, false)), '6 ft 6 in', 'one inch shorter than shown');
  assert.equal(feet(gapStep(1.58, 'ft', -1, false)), '5 ft 1 in', 'shown rounded down, one inch shorter than shown');
  assert.equal(gapStep(1.624, 'm', -1, false), 1.61, 'one centimeter shorter than the 1.62 m shown');
  assert.equal(gapStep(1.626, 'm', 1, false), 1.64, 'one centimeter longer than the 1.63 m shown');
  assert.equal(gapStep(0.01, 'm', -1, false), 0.01, 'never nothing');
  assert.deepEqual(readLength('5 ft 4 in', 'ft'), { value: 5 * 0.3048 + 4 * 0.0254 });
  assert.deepEqual(readLength('1.62 m', 'ft'), { value: 1.62 });
  assert.ok('error' in readLength('soon', 'm'));
  assert.ok('error' in readLength('0', 'm'));
});

test('the last minute’s line', () => {
  assert.equal(stopsLine(null), null);
  assert.equal(stopsLine(61), null);
  assert.equal(stopsLine(39.2), 'Calibrate stops in 40 s');
});

test('progress by strip: a strip waiting for wiring with no corner is counted with the straight strips', () => {
  const r = progressRows(session({ strips: [strip('a', 'A'), strip('b', 'B', { group: 'waiting', lights: false, total: 0, corners: [] }), strip('c', 'C', { group: 'measured', measured: 2 })] }));
  assert.deepEqual([r.left, r.measured, r.waiting, r.straight].map((x) => x.map((p) => p.run)), [['a'], ['c'], [], ['b']]);
  assert.equal(r.gapsLeft.length, 1);
});

test('"Calibrate it" on a strip’s card: an address, or why not', () => {
  assert.deepEqual(calibrateIt({ run: 'shed-eave', group: 'left', total: 2 }), { to: 'workshop/calibrate?strip=shed-eave&from=progress', reason: null });
  assert.deepEqual(calibrateIt({ run: 'shed-eave', group: 'measured', total: 2 }), { to: 'workshop/calibrate/strips?strip=shed-eave', reason: null }, 'every corner measured: its list of corners');
  assert.equal(calibrateIt({ run: 'x', group: 'waiting', total: 2 }).reason, 'It has to light before it can be measured.');
  assert.equal(calibrateIt({ run: 'x', group: 'straight', total: 0 }).reason, 'It is straight: there is no corner to measure.');
});

test('a point’s key is its subject: read back whole', () => {
  const t = { kind: 'gap', from: 'gate-w', to: 'gate-e' };
  assert.deepEqual(targetOf(pointKey(t, 'progress')), { target: t, from: 'progress' });
  assert.equal(targetOf(pointKey(null)), null);
});

test('where to stand says how far the next point is: the leg from the point shown, not the one after it (review 1, S3)', () => {
  const t1 = { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-a' };
  const t2 = { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' };
  const leg = (meters: number) => ({ meters, dx: 0, dy: 0, dz: 0 });
  const s = session({
    lighting: true, target: t1, origin: 'walk', strip: { name: 'Shed eave', corners: strip('shed-eave', 'Shed eave').corners } as NonNullable<Session['strip']>,
    walk: [{ target: t1, kind: 'corner', name: 'Corner 1', next: leg(11.08) }, { target: t2, kind: 'corner', name: 'Corner 2', next: leg(0.97) }],
  });
  assert.equal(standLine(s, site)?.rest, 'It was measured at light 120. The next point is 36 ft 4 in away.');
  assert.equal(standLine({ ...s, walk: [s.walk![0]!] }, site)?.rest, 'It was measured at light 120.', 'the last point: no next');
});

test('after a press, the phone goes back to the list when the session, as the press left it, came from progress (review 2, S2)', () => {
  const pass = { run: 'shed-eave', name: 'Shed eave', corners: [], at: 0, unresolved: [] };
  assert.equal(returnsToList(session({ origin: 'progress' })), true, 'a corner from progress, saved; or skipped (no target)');
  assert.equal(returnsToList(session({ origin: 'progress', pass })), false, 'inside a pass: on to its next corner');
  assert.equal(returnsToList(session({ origin: 'pass', pass })), false, 'a pass corner held');
  assert.equal(returnsToList(session({ origin: 'walk' })), false, 'the walk goes on');
  assert.equal(returnsToList(session({ origin: 'corner' })), false, 'an end returns to its corner');
  assert.equal(returnsToList(undefined), false);
});

test('the locator frames the strip being measured: the box round its known lights, a meter out (N2)', () => {
  const at = (p: number): [number, number, number] | null => (p === 12 ? null : [p, 2 * p, 1]);
  assert.deepEqual(boxOf(10, 14, at), [9, 19, 0, 15, 29, 2]);
  assert.equal(boxOf(12, 12, at), null, 'no light with a known position');
});

test('the Strips detail lists the lights Calibrate recorded as out, keyed by controller and index (N2)', () => {
  const s = session({ strips: [strip('shed-eave', 'Shed eave', { out: [{ light: 1352, controller: 'shed', index: 1450 }] }), strip('fence-w7', 'Fence w7')] });
  assert.deepEqual(lightsOut(s), [{ key: 'shed:1450', says: 'Light 1,352 on Shed eave' }]);
  assert.deepEqual(lightsOut(session()), []);
  // Past twenty a strip, how many more (review 5, N1).
  const many = session({ strips: [strip('shed-eave', 'Shed eave', { out: [{ light: 1, controller: 'shed', index: 99 }], out_more: 5 }), strip('fence-w7', 'Fence w7', { out_more: 1 })] });
  assert.deepEqual(outsMore(many), ['5 more lights on Shed eave are recorded as out. Take one above back and the next is listed.', '1 more light on Fence w7 is recorded as out. Take one above back and the next is listed.']);
  assert.deepEqual(outsMore(s), []);
});

test('the desk\'s chip names the other screens that pressed in the session, by their public id, and is there only when one did (W8, N2; review 5, S2)', () => {
  const on = (screen: string, label: string) => ({ screen, label });
  // A desk that pressed alone: its own label is not its id, and it is still not "another".
  assert.equal(othersOn([on('s6', 'Desktop 6')], 's6'), null);
  assert.equal(othersOn(undefined, 's6'), null);
  assert.equal(othersOn([on('s1', 'Phone 1'), on('s6', 'Desktop 6')], 's6'), 'Also pressed in the last 10 minutes: Phone 1');
  // Two screens with one name are two; this one, with the same name, is still left out.
  assert.equal(othersOn([on('s1', 'Phone'), on('s2', 'Phone'), on('s3', 'Phone')], 's3'), 'Also pressed in the last 10 minutes: Phone and Phone');
  assert.equal(othersOn([on('s1', 'Phone 2'), on('s2', 'Phone 3'), on('s6', 'Desk'), on('s4', 'Kitchen tablet'), on('s5', '')], 's6'), 'Also pressed in the last 10 minutes: Phone 2, Phone 3 and 2 more');
});

test('the pad ends on another hand\'s change of the session, never on this screen\'s own (decision 34; review 3, N1)', () => {
  const t = (things: string[], by: Partial<Touch['by']>): Touch => ({ v: 1, by: { kind: 'screen', label: 'x', ...by }, things });
  const ends = (w: Touch[], gap = false) => foreign(w, gap, CAL_THINGS, 'Phone');
  assert.equal(ends([t(['cal:light'], { screen: 'Desk' })]), true, "another screen's Stop");
  assert.equal(ends([t(['cal:light'], { screen: 'Phone' })]), false, "this screen's own Stop");
  assert.equal(ends([t(['cal:light'], { kind: 'calibration', label: 'Calibration' })]), true, 'the lease running out');
  assert.equal(ends([t(['cal:anchors'], { kind: 'system', label: 'Config reload' })]), true, 'a reload');
  assert.equal(ends([t(['cal:session'], { screen: 'Desk' })]), true, "another screen's press");
  assert.equal(ends([t(['cal:session'], { screen: 'Phone' })]), false, "this screen's own press");
  assert.equal(ends([t(['look:L/settings/color'], { screen: 'Desk' })]), false, 'a write of something else');
  assert.equal(ends([], true), true, 'a gap: writes no longer listed');
});

test('a save whose answer was not "done" says so in its own words; with no answer, what is set only from the read after (WS3; FX3b review 1, M1)', () => {
  const done = { kind: 'done', reply: {} } as never;
  const refused = { kind: 'refused', code: 'changed', text: 'Calibrate moved on before this press arrived; nothing was done.' } as const;
  const lost = { kind: 'unconfirmed' } as const;
  const restarted = { kind: 'restarted' } as const;
  for (const k of ['corner', 'end', 'gap', 'out', 'works', 'config', 'undo'] as const) assert.equal(saveSays(k, done, 'x', { done: false, set: 'y' }), null);
  const table: [Parameters<typeof saveSays>, string][] = [
    // A refusal: what was refused, why, and what is set (the session held; a refusal changed nothing).
    [['gap', refused, '3 ft 10 in', { done: false, set: '3 ft 9 in' }], 'The gap at 3 ft 10 in was not saved: Calibrate moved on before this press arrived; nothing was done. It is set at 3 ft 9 in.'],
    [['works', refused, 'light 140', { done: false, set: 'recorded as out' }], 'Taking back the record that light 140 is out was not done: Calibrate moved on before this press arrived; nothing was done. It is recorded as out.'],
    // No answer, while the session is read: nothing said of what is set.
    [['corner', lost, 'light 141', undefined], 'No answer came for the corner at light 141, so it is not known yet whether it was saved. Reading what Glowstack holds now…'],
    // No answer, read: found done.
    [['out', lost, 'light 140', { done: true, set: 'recorded as out' }], 'No answer came, but recording light 140 as out was done. It is recorded as out.'],
    [['gap', lost, '3 ft 10 in', { done: true, set: '3 ft 10 in' }], 'No answer came, but the gap at 3 ft 10 in was saved. It is set at 3 ft 10 in.'],
    // No answer, read: found not done.
    [['works', lost, 'light 140', { done: false, set: 'recorded as out' }], 'No answer came, and taking back the record that light 140 is out was not done: Glowstack holds no such change. It is recorded as out.'],
    [['end', lost, 'light 400', { done: false, set: 'light 420, from the config' }], 'No answer came, and the end at light 400 was not saved: Glowstack holds no such change. It is set at light 420, from the config.'],
    [['config', restarted, '420 lights', { done: false, set: 'light 400, measured' }], 'Glowstack restarted before it answered, and going back to the config’s 420 lights was not saved: Glowstack holds no such change. It is set at light 400, measured.'],
    [['undo', lost, '"Corner 2 measured at light 140"', { done: true, set: 'taken back' }], 'No answer came, but the Undo of "Corner 2 measured at light 140" was done. The step is taken back.'],
    // No answer, and the server could not be read.
    [['corner', lost, 'light 141', null], 'No answer came for the corner at light 141, and Glowstack has not answered a read of what it holds, so it is not known whether it was saved. Nothing is sent again until it is.'],
  ];
  for (const [args, want] of table) assert.equal(saveSays(...args), want, String(args[0]) + ' ' + args[1].kind);
  for (const [args] of table) assert.ok(!/shows what is set now/.test(saveSays(...args) ?? ''), 'never the generic line');
});

test('a write applied before its reply was lost is found done in the session read after, for every save (FX3b review 1, M1)', () => {
  const corners = (b: 'measured' | 'estimated', light: number) => [
    { node: 'shed-eave-a', number: 1, light: 120, index: 119, source: 'measured' },
    { node: 'shed-eave-b', number: 2, light, index: light - 1, source: b },
  ];
  const at = (over: Partial<StripProgress>, extra: Partial<Session> = {}) => session({ strips: [strip('shed-eave', 'Shed eave', over)], ...extra });
  const gapAt = (length: number, source: string) => [{ target: { kind: 'gap', from: 'gate-w', to: 'gate-e' }, name: 'The gap at the gate', length, config: 1.3, source, lights: true }] as never;
  const rows: [string, SaveRef, Session, Session, string][] = [
    // what, the save, the session before it, the session after it was applied, what is set after
    ['a corner', { kind: 'corner', run: 'shed-eave', node: 'shed-eave-b', light: 310 }, at({ corners: corners('estimated', 300) as never }), at({ corners: corners('measured', 310) as never }), 'light 310'],
    ['a strip’s end', { kind: 'end', run: 'shed-eave', light: 480 }, at({}), at({ end: { end: 'last', light: 480, config: 500, source: 'measured' } }), 'light 480'],
    ['a gap', { kind: 'gap', from: 'gate-w', to: 'gate-e', meters: 1.1684 }, session({ gaps: gapAt(1.3, 'config') }), session({ gaps: gapAt(1.1684, 'measured') }), '3 ft 10 in'],
    ['that light is out', { kind: 'out', controller: 'shed', index: 299 }, at({}), at({ out: [{ light: 300, controller: 'shed', index: 299 }] }), 'recorded as out'],
    ['that light works after all', { kind: 'works', controller: 'shed', index: 299 }, at({ out: [{ light: 300, controller: 'shed', index: 299 }] }), at({}), 'not recorded as out'],
    ['the config’s end again', { kind: 'config', end: 'shed-eave' }, at({ end: { end: 'last', light: 480, config: 500, source: 'measured' } }), at({}), 'light 500, from the config'],
    ['the config’s length again', { kind: 'config', from: 'gate-w', to: 'gate-e' }, session({ gaps: gapAt(1.1684, 'measured') }), session({ gaps: gapAt(1.3, 'config') }), ''],
    ['the session’s Undo', { kind: 'undo', step: 7 }, session({ undo_step: 7 }), session({ undo_step: 6 }), 'taken back'],
  ];
  for (const [what, ref, before, after, set] of rows) {
    assert.equal(savedNow(ref, before).done, false, `${what}: not done before`);
    const now = savedNow(ref, after);
    assert.equal(now.done, true, `${what}: found done after`);
    if (set) assert.equal(now.set, set, `${what}: what is set`);
  }
});

test('the mark\'s light under the ruler: its number and how far from where it started, as the session holds it (WS11)', () => {
  const at = (light: number, node: string, extra: Partial<Session> = {}) =>
    session({
      lighting: true, side: 0, cursors: [{ light, index: light - 1, controller: 'shed', run: 'shed-eave', dead: false }] as never,
      target: { kind: 'anchor', run: 'shed-eave', node },
      strip: { run: 'shed-eave', name: 'Shed eave', corners: strip('shed-eave', 'Shed eave').corners } as never,
      ...extra,
    });
  const est = strip('shed-eave', 'Shed eave').corners!.find((c) => c.source !== 'measured')!;
  const meas = strip('shed-eave', 'Shed eave').corners!.find((c) => c.source === 'measured');
  assert.equal(markLine(at(est.light, est.node)), `Light ${est.light} · on the estimate`);
  assert.equal(markLine(at(est.light + 3, est.node)), `Light ${est.light + 3} · 3 lights from the estimate`);
  assert.equal(markLine(at(est.light - 1, est.node)), `Light ${est.light - 1} · 1 light from the estimate`);
  if (meas) assert.equal(markLine(at(meas.light + 2, meas.node)), `Light ${meas.light + 2} · 2 lights from where it was measured`);
  // A strip's end: from the config's end.
  const end = session({
    lighting: true, side: 0, cursors: [{ light: 490, index: 489, controller: 'shed', run: 'shed-eave', dead: false }] as never,
    target: { kind: 'end', run: 'shed-eave', end: 'last' },
    strips: [strip('shed-eave', 'Shed eave')],
  });
  assert.equal(markLine(end), 'Light 490 · 10 lights from the config’s end');
  // A gap, or no mark: nothing.
  assert.equal(markLine(session({ lighting: true, target: { kind: 'gap', from: 'gate-w', to: 'gate-e' } })), null);
  assert.equal(markLine(session()), null);
});

test('what the start screen aims at and says, from the session as it is now (FX3b, WS10)', () => {
  // The fixture's strip: corner 1 measured, corner 2 estimated; one gap estimated; the walk's next is corner 2.
  const two = { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' };
  const measuredBoth = [strip('shed-eave', 'Shed eave', { measured: 2, corners: [
    { node: 'shed-eave-a', number: 1, light: 120, index: 119, source: 'measured' },
    { node: 'shed-eave-b', number: 2, light: 300, index: 299, source: 'measured' },
  ] }), strip('fence-w7', 'Fence w7', { group: 'waiting', lights: false })];
  const onlyGap = [{ target: { kind: 'gap', from: 'gate-w', to: 'gate-e' }, kind: 'gap', name: 'The gap at the gate' }];
  const cases: [string, Session, Record<string, string>, string, string | null, string][] = [
    // what, session, address, the button, the line above it ("It starts at …"), the idle line's lead
    ['a first arrival', session(), {}, 'Start · lights the real house', 'Shed eave, corner 2', 'Nothing is lit yet.'],
    ['an arrival for a strip', session(), { strip: 'shed-eave' }, 'Start at Shed eave, corner 2 · lights the real house', 'Shed eave, corner 2', 'Nothing is lit yet.'],
    ['after one confirm (aimed at the next, not measured)', session({ target: two, stopped: { at: '', by: 'Phone', saved: 1, made: 1, undone: 0 } }), {}, 'Start at Shed eave, corner 2 · lights the real house', 'Shed eave, corner 2', 'Stopped. Nothing is lit.'],
    ['after the strip\u2019s last, for that strip', session({ strips: measuredBoth, walk: onlyGap, target: two, stopped: { at: '', by: 'Phone', saved: 2, made: 2, undone: 0 } }), { strip: 'shed-eave' }, 'Start · lights the real house', 'The gap at the gate', 'Stopped. Nothing is lit.'],
    ['after a stop, aimed at a corner just measured', session({ strips: measuredBoth, walk: onlyGap, target: two, stopped: { at: '', by: 'Phone', saved: 2, made: 2, undone: 0 } }), {}, 'Start · lights the real house', 'The gap at the gate', 'Stopped. Nothing is lit.'],
    ['after the ten minutes', session({ stopped: { at: '', by: 'Calibration', saved: 0, made: 0, undone: 0, lease: true } }), {}, 'Start · lights the real house', 'Shed eave, corner 2', 'Stopped by itself, 10 minutes after the last touch. Nothing is lit.'],
    ['only gaps left', session({ strips: measuredBoth, walk: onlyGap }), {}, 'Start · lights the real house', 'The gap at the gate', 'Nothing is lit yet.'],
  ];
  for (const [what, ss, q, label, line, lead] of cases) {
    const a = startAim(ss, site, { strip: q.strip, corner: q.corner, end: q.end === '1', gap: q.gap });
    assert.equal(a.label, label, what);
    assert.equal(a.what, line, what);
    assert.equal(idleLine(ss, { looksOn: false }).lead, lead, what);
    // A measured point is never offered without "again".
    assert.ok(!a.target || a.target.kind !== 'anchor' || !/corner/.test(a.what ?? '') || /again/.test(a.what ?? '') || ss.strips?.find((p) => p.run === a.target!.run)?.corners?.find((c) => c.node === a.target!.node)?.source !== 'measured', what);
  }
  // The strip asked for, every corner measured: it says so, and offers its list.
  const all = startAim(session({ strips: measuredBoth, walk: onlyGap }), site, { strip: 'shed-eave' });
  assert.equal(all.note, 'Every corner of Shed eave is measured.');
  assert.equal(all.list, 'shed-eave');
  // What was kept after a stop.
  assert.equal(idleLine(session({ stopped: { at: '', by: 'Phone', saved: 2, made: 2, undone: 0 } }), { looksOn: false }).rest, '2 measurements kept; nothing measured is lost. 2 corners and 1 gap left to measure. 2 more corners wait for wiring.');
  // Nothing left: no Start; and the start screen and the Workshop's row read one source (WS60).
  assert.equal(startAim(session({ strips: measuredBoth, walk: [], gaps: [] }), site, {}).target, null);
  assert.equal(whatNext(session(), site)?.what, 'Shed eave, corner 2');
});

test('a gap\'s length in the line is said in this device\'s unit, to the step its buttons move in (WS37)', () => {
  assert.equal(inUnit('The gap at the gate saved as 3 ft 10 in (1.17 m)', 'ft'), 'The gap at the gate saved as 3 ft 10 in');
  assert.equal(inUnit('The gap at the gate saved as 3 ft 10 in (1.17 m)', 'm'), 'The gap at the gate saved as 1.17 m');
  assert.equal(inUnit('Undone: the gap at the gate saved as 7 in (0.18 m)', 'm'), 'Undone: the gap at the gate saved as 0.18 m');
  assert.equal(inUnit('Corner 2 measured at light 140', 'm'), 'Corner 2 measured at light 140');
});

test('the line that says what was done is the design\'s while the walk is live, and a quiet row that says when once idle (WS14)', () => {
  const done = { seq: 3, text: 'Corner 2 measured at light 140', by: 'Phone', at: '2026-01-02T03:04:00Z', saved: true, strip: 'shed-eave', lit: true };
  const live = doneLine(session({ lighting: true, target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' }, done, undo: 'Take back: Corner 2 measured at light 140', undo_step: 3 }))!;
  assert.equal(live.text, 'Corner 2 measured at light 140');
  assert.equal(live.quiet, false);
  assert.equal(live.undoWords, 'Undo');
  const idle = doneLine(session({ lighting: false, done, undo: 'Take back: Corner 2 measured at light 140', undo_step: 3 }))!;
  assert.match(idle.text, /^Earlier, at \d{1,2}:\d{2} (am|pm): Corner 2 of Shed eave measured at light 140$/);
  assert.equal(idle.quiet, true);
  assert.equal(idle.step, 3, 'its Undo stays');
  const photo = doneLine(session({ lighting: true, photo: { scope: 'strip' } as never, done }))!;
  assert.equal(photo.quiet, true, 'in wall photo mode it stays quiet');
  // Lit, the quiet row is drawn with its strip and corner first and its time last, so a cut takes only the time; its
  // whole words stay its text, the spoken name (FX6b, WT1). Idle and live, it is drawn as its text.
  assert.deepEqual(photo.drawn, { lead: 'Corner 2 of Shed eave at light 140', tail: ` · ${clockTime(done.at)}` });
  assert.match(photo.text, /^Earlier, at .+: Corner 2 of Shed eave measured at light 140$/);
  const earlierLit = doneLine(session({ lighting: true, target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' }, done: { ...done, lit: false } }))!;
  assert.equal(earlierLit.drawn?.lead, 'Corner 2 of Shed eave at light 140', 'a step of the lighting before, on a lit corner');
  const undone = doneLine(session({ lighting: true, done: { ...done, text: 'Undone: corner 2 measured at light 140', lit: false } }))!;
  assert.equal(undone.drawn?.lead, 'Undone: corner 2 of Shed eave at light 140');
  assert.equal(idle.drawn, null);
  assert.equal(live.drawn, null);
  assert.equal(clockTime(undefined), '');
});

test('a refused save says Try again, every kind alike; not known is not refused (FX3b review 3, S1)', () => {
  assert.equal(retryWords(true, 'It’s the last light'), 'Try again');
  assert.equal(retryWords(false, 'It’s the last light'), 'It’s the last light');
});

test('a pad button\'s spoken name says which way in the screen\'s own words, from one function (FX5b, WR19)', () => {
  const corner = session({ lighting: true, target: { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' } });
  const end = session({ lighting: true, target: { kind: 'end', run: 'shed-eave' } });
  assert.deepEqual(padButton(corner, -1, false), { words: 'one light toward red', name: 'One light toward red' });
  assert.deepEqual(padButton(corner, 1, false), { words: 'one light toward green', name: 'One light toward green' });
  assert.deepEqual(padButton(corner, -1, true), { words: 'lights', name: 'Ten lights toward red' });
  assert.deepEqual(padButton(corner, 1, true), { words: 'lights', name: 'Ten lights toward green' });
  assert.deepEqual(padButton(end, 1, true), { words: 'lights', name: 'Ten lights toward the end' });
});

test('what the stopped screen says was kept is what is still held, from one function (FX5b, WR5)', () => {
  const st = (saved: number, made: number, undone: number) => ({ at: '', by: 'Phone', saved, made, undone });
  const table: [string, ReturnType<typeof st>, string][] = [
    ['one saved', st(1, 1, 0), '1 measurement kept; nothing measured is lost.'],
    ['two saved', st(2, 2, 0), '2 measurements kept; nothing measured is lost.'],
    ['one saved and undone', st(0, 1, 1), 'Nothing was kept: the one step made was undone.'],
    ['three saved, all undone', st(0, 3, 3), 'Nothing was kept: the 3 steps made were undone.'],
    ['two saved, one undone', st(1, 2, 1), '1 measurement kept; 1 step was undone.'],
    ['three saved, two undone', st(1, 3, 2), '1 measurement kept; 2 steps were undone.'],
    ['nothing saved (a skip, an answer that records nothing)', st(0, 0, 0), 'Nothing was measured while it was lit.'],
    // Confirmed as it was, alone in its lighting (review 1, M1): the server counts the measurement it holds as kept.
    ['a corner or a gap confirmed unchanged', st(1, 1, 0), '1 measurement kept; nothing measured is lost.'],
    ['a whole pass confirmed unchanged', st(4, 1, 0), '4 measurements kept; nothing measured is lost.'],
    // Every count read, nothing inferred from a zero.
    ['two made, one undone, nothing held', st(0, 2, 1), 'Nothing was kept: 1 of the 2 steps made was undone.'],
    ['a step that changed nothing and held nothing', st(0, 1, 0), 'The one step made changed nothing.'],
  ];
  for (const [what, stopped, want] of table) {
    const rest = idleLine(session({ stopped }), { looksOn: false }).rest;
    assert.ok(rest.startsWith(want + ' '), `${what}: ${rest}`);
    // "Nothing measured is lost" only when it is the whole truth: never beside a count with an undone step.
    if (stopped.undone > 0) assert.ok(!/nothing measured is lost/i.test(rest), what);
    if (stopped.undone === 0) assert.ok(!/undone/.test(rest), `${what}: nothing undone is never said undone`);
    assert.ok(!/steps? saved while it was lit/.test(rest), what);
  }
});

test('the line\'s form is this lighting\'s step live, and any other step quiet with its time and its strip (FX5b, WR3, WR37)', () => {
  const at = '2026-01-02T03:04:00Z';
  const onB = { kind: 'anchor', run: 'shed-eave', node: 'shed-eave-b' };
  const onFence = { kind: 'anchor', run: 'fence-w7', node: 'fence-w7-b' };
  const corner = (over: Record<string, unknown> = {}) => ({ seq: 3, text: 'Corner 1 measured at light 40', by: 'Phone', at, saved: true, strip: 'shed-eave', ...over });
  const time = '\\d{1,2}:\\d{2} (am|pm)';
  type Row = [string, Session, 'point' | 'list' | 'start', string | RegExp, boolean];
  const rows: Row[] = [
    ['live, this lighting\'s, on its strip', session({ lighting: true, target: onB, done: corner({ lit: true }) }), 'point', 'Corner 1 measured at light 40', false],
    ['live, this lighting\'s, the session moved to another strip', session({ lighting: true, target: onFence, done: corner({ lit: true }) }), 'point', 'Corner 1 of Shed eave measured at light 40', false],
    ['live, this lighting\'s, on progress by strip', session({ lighting: true, target: onB, done: corner({ lit: true }) }), 'list', 'Corner 1 of Shed eave measured at light 40', false],
    ['lit again, a step of an earlier lighting, on another strip', session({ lighting: true, target: onFence, done: corner({ lit: false }) }), 'point', new RegExp(`^Earlier, at ${time}: Corner 1 of Shed eave measured at light 40$`), true],
    ['lit again, an earlier lighting\'s undo', session({ lighting: true, target: onFence, done: corner({ lit: false, text: 'Undone: corner 1 measured at light 40' }) }), 'point', new RegExp(`^Earlier, at ${time}, undone: corner 1 of Shed eave measured at light 40$`), true],
    ['idle', session({ lighting: false, target: onB, done: corner() }), 'start', new RegExp(`^Earlier, at ${time}: Corner 1 of Shed eave measured at light 40$`), true],
    ['wall photo mode', session({ lighting: true, target: onB, photo: { scope: 'strip' } as never, done: corner({ lit: true }) }), 'point', new RegExp(`^Earlier, at ${time}: Corner 1 of Shed eave measured at light 40$`), true],
    ['a light recorded as out, idle', session({ done: corner({ text: 'Light 41 recorded as out' }) }), 'start', new RegExp(`^Earlier, at ${time}: Light 41 on Shed eave recorded as out$`), true],
    ['a gap\'s step: no strip to name', session({ lighting: true, target: onB, done: corner({ lit: true, strip: undefined, text: 'The gap at the gate saved as 1.30 m' }) }), 'point', 'The gap at the gate saved as 1.30 m', false],
  ];
  for (const [what, ss, where, text, quiet] of rows) {
    const d = doneLine(ss, 'm', where)!;
    if (typeof text === 'string') assert.equal(d.text, text, what);
    else assert.match(d.text, text, what);
    assert.equal(d.quiet, quiet, what);
  }
});

test('the idle sentence about the last stop is this arrival\'s, or carries its time after what is left (FX5b, WR3)', () => {
  const at = '2026-01-02T03:04:00Z';
  const stopped = { at, by: 'Phone', saved: 1, made: 1, undone: 0 };
  const time = clockTime(at);
  const here = idleLine(session({ stopped }), { here: true, looksOn: false });
  assert.equal(here.lead, 'Stopped. Nothing is lit.');
  const later = idleLine(session({ stopped }), { here: false, looksOn: false });
  assert.equal(later.lead, 'Nothing is lit.');
  assert.equal(later.rest, `2 corners and 1 gap left to measure. 2 more corners wait for wiring. Stopped at ${time}. 1 measurement kept; nothing measured is lost.`);
  const aimed = idleLine(session({ stopped }), { here: true, aimed: true, looksOn: false });
  assert.equal(aimed.lead, 'Nothing is lit.', 'a new aim from progress by strip: the stop carries its time');
  const lease = idleLine(session({ stopped: { ...stopped, by: 'Calibration', lease: true } }), { here: false, looksOn: false });
  assert.ok(lease.rest.includes(`Stopped by itself at ${time}, 10 minutes after the last touch.`), lease.rest);
});

test('along a strip, the header says which corner the light is on, and the line about the step just made says what is next (FX6b, WT8)', () => {
  const corners = [
    { node: 'shed-eave-a', number: 1, light: 120, index: 119, source: 'estimated' },
    { node: 'shed-eave-b', number: 2, light: 300, index: 299, source: 'measured' },
    { node: 'shed-eave-c', number: 3, light: 400, index: 399, source: 'estimated' },
  ];
  const along = (node: string) => session({ lighting: true, origin: 'strip', target: { kind: 'anchor', run: 'shed-eave', node }, strip: { run: 'shed-eave', name: 'Shed eave', corners } as never });
  assert.equal(header(along('shed-eave-a'), site).sub, 'Corner 1 of 3', 'the header: which corner, and only that');
  assert.equal(header(along('shed-eave-c'), site).sub, 'Corner 3 of 3', 'on the strip\'s last too');
  // The line about the step just made says what comes next, after its own words: past a corner measured.
  const stepped = { ...along('shed-eave-a'), done: { seq: 3, text: 'Corner 1 measured at light 40', by: 'Phone', at: '', saved: true, strip: 'shed-eave', lit: true } } as Session;
  assert.equal(doneLine(stepped, 'ft', 'point')!.text, 'Corner 1 measured at light 40 · corner 3 is next');
  assert.equal(doneLine(stepped, 'ft', 'point')!.next, ' · corner 3 is next', 'what is next, drawn unbroken');
  assert.equal(doneLine(stepped, 'ft', 'list')!.next, '');
  // Not on the list, not quiet, and not when the session is not going along the strip.
  assert.equal(doneLine(stepped, 'ft', 'list')!.text, 'Corner 1 of Shed eave measured at light 40');
  assert.equal(doneLine({ ...stepped, origin: 'walk' } as Session, 'ft', 'point')!.text, 'Corner 1 measured at light 40');
});

test('a gap\'s long description is said once, on its own step, where to stand (FX5b, WR17)', () => {
  const g = session({ lighting: true, target: { kind: 'gap', from: 'gate-w', to: 'gate-e' }, gap: { from: { node: 'gate-w', name: 'The west gate post' }, to: { node: 'gate-e', name: 'The east gate post' } } as never });
  assert.equal(standLine(g, site)?.lead, 'Stand where you can see the gap between The west gate post and The east gate post.');
});

test('after a walk that lit and finished, the idle sentence says the walk ended, what was kept and what is left (FX5b, WR8)', () => {
  const at = '2026-01-02T03:04:00Z';
  const time = clockTime(at);
  const walked = { at, by: 'Phone', saved: 3, made: 3, undone: 0, walk: true };
  for (const here of [true, false]) {
    const all = idleLine(session({ walk: [], gaps: [], stopped: walked }), { here, looksOn: false });
    assert.equal(all.lead, 'Nothing is lit.', `here ${here}`);
    assert.equal(all.rest, `Everything that can light is measured. 2 more corners wait for wiring. The walk ended at ${time}. 3 measurements kept; nothing measured is lost.`.replace('Everything that can light is measured', leftLine(session({ walk: [], gaps: [] }))), `here ${here}`);
    assert.ok(!/yet|Stopped\./.test(all.lead + all.rest), `never the first arrival's words, never "Stopped." (here ${here})`);
  }
  const left = idleLine(session({ stopped: walked }), { looksOn: false });
  assert.ok(left.rest.startsWith('2 corners and 1 gap left to measure.'), left.rest);
});

test('WP21, F1: what is lit while Calibrate lights nothing is the house\'s: nothing on, a look on (dimmed or not), not known', () => {
  const stopped = { at: '', by: 'Phone', saved: 2, made: 2, undone: 0 };
  for (const [what, looksOn, first, after] of [
    ['nothing on the house', false, 'Nothing is lit yet.', 'Stopped. Nothing is lit.'],
    ['a look on the house', true, 'Calibrate lights nothing yet; the looks on the house stay on.', 'Stopped. Calibrate lights nothing now; the looks on the house stay on.'],
    ['the house not known yet', null, 'Calibrate lights nothing yet.', 'Stopped. Calibrate lights nothing now.'],
  ] as const) {
    assert.equal(idleLine(session({}), { looksOn }).lead, first, `first arrival, ${what}`);
    assert.equal(idleLine(session({ stopped }), { here: true, looksOn }).lead, after, `after a stop, ${what}`);
    assert.equal(litLine(looksOn, false), after.slice('Stopped. '.length), what);
  }
});

test('WP21, F3: with a "measure all again" pass open, Start goes on with it at its corner, whatever the address or the walk; the screen says so', () => {
  const pass = { run: 'fence-w1', name: 'Fence w1', at: 2, unresolved: [], corners: [
    { node: 'a', number: 1, old: 10, source: 'measured', state: 'held', light: 11 },
    { node: 'b', number: 2, old: 40, source: 'measured', state: 'to_do' },
  ] };
  const s = session({ pass } as Partial<Session>);
  for (const asked of [{}, { strip: 'shed-eave-south' }, { strip: 'fence-w1', corner: 'a' }]) {
    const aim = startAim(s, null, asked);
    assert.deepEqual(aim.target, { kind: 'anchor', run: 'fence-w1', node: 'b' }, `asked ${JSON.stringify(asked)}`);
    assert.equal(aim.label, 'Start at Fence w1, corner 2 again · lights the real house');
    assert.equal(aim.pass, 'Measuring all 2 corners of Fence w1 again: nothing is saved until the last. Stop it to keep every old measurement.');
  }
  assert.equal(startAim(session({}), null, {}).pass, undefined, 'no pass, nothing said of one');
});
