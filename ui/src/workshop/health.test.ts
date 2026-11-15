// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Site } from '../api/types.gen.ts';
import { CONDITION_WHERE, POWER_SETTING, POWER_WHERE, WHERE_SET, keyWords, LEAVES, NOT_LATELY, rowWords, STRIP_LIST_PLAIN, stripList, setupLine, slowWords, overWords, SLOW_MEANS, shareWords, solid, stateLineFor, type ControllerHealth, type Health, age, amps, ampsOf, controllerLines, controllersTile, controllerValue, detail, framesTile, perSecond, nameList, needCard, NEVER, openRow, powerTile, stateLine, stripsTile, tileOf } from './health.ts';

const NOW = Date.parse('2026-11-14T21:41:00Z');
const at = (minAgo: number) => new Date(NOW - minAgo * 60000).toISOString();

function ctl(id: string, name: string, c: Partial<ControllerHealth>): ControllerHealth {
  return {
    id, name, state: 'lighting', answers: true, sending: true, since: at(60), last_answered: at(0), notes: [], reboots: 0, problems: [],
    host: '192.0.2.1', lights: 100, strips: [], working: 0, lit: null, power: null, frames: null, last: null, ...c,
  };
}

const awning = ctl('awning', 'Awning', {
  state: 'not_answering', answers: false, since: at(4), last_answered: at(4), light_unknown: true, can_mark: true,
  strips: [0, 1], working: 2, lights: 3357, board: '0.15.0-fake', host: '192.0.2.109',
  last: { at: at(4), fps: 20, power: { known: true, drawn_ma: 2500, max_ma: 3000, held: false, outputs: [], strips: [] } },
});
const porch = ctl('porch', 'Porch', {
  strips: [2], working: 1, lit: 1, lights: 2040,
  power: { known: true, drawn_ma: 11000, max_ma: 11000, held: true, outputs: [{ output: 1, drawn_ma: 5500, max_ma: 5500, held: true, full_ma: 0 }, { output: 2, drawn_ma: 5500, max_ma: 8000, held: false, full_ma: 0 }], strips: [] },
  frames: { fps: 20, max: 40, dropped: 3, late: 5, late_hour: 2, sent_hour: 4000 },
});
const shedHigh = ctl('shed-high', 'Shed high', { state: 'idle', strips: [], power: { known: true, drawn_ma: 0, max_ma: 12500, held: false, outputs: [], strips: [] }, frames: { fps: 20, max: 30, dropped: 0, late: 0, late_hour: 0, sent_hour: 3000 } });
const hoops = ctl('hoops', 'Hoops', { state: 'powered_off', why: 'no_working_strip', answers: false, light_unknown: true, strips: [3], working: 0, notes: ['not_sent'] });
const tower = ctl('tower-top', 'Tower top', { state: 'powered_off', why: 'expected', answers: false, light_unknown: true, expected: true, can_mark: true, strips: [4], working: 1 });

const HEALTH: Health = {
  needs: [
    { kind: 'not_answering', tile: 'controllers', controller: 'awning', since: at(4), text: 'Awning is not answering' },
    { kind: 'at_limit', tile: 'power', controller: 'porch', text: 'Porch is at its power limit' },
    { kind: 'light_out', tile: 'strips', strip: 2, text: 'A light is out on Porch rail' },
  ],
  controllers: [awning, porch, shedHigh, tower, hoops],
  unassigned: { strips: [5, 6], lights: 900 },
  strips: [
    { condition: 'working', strips: [0, 1, 2, 4], lights: 4000 },
    { condition: 'not_wired', strips: [3, 5, 6], lights: 1500 },
    { condition: 'repair', strips: [7], lights: 100 },
  ],
  frames: { fps: 20, target: 20, late_hour: 3, late: 9, drawn_hour: 6000, hour: [] },
};

const strip = (id: string, name: string, condition: string) => ({ id, name, condition }) as unknown as NonNullable<Site['strips']>[number];
const SITE = {
  strips: [strip('awning-front', 'Awning front', 'working'), strip('awning-side', 'Awning side', 'working'), strip('porch-rail', 'Porch rail', 'working'),
    strip('hoop-1', 'Hoop 1', 'not_wired'), strip('tower-ring', 'Tower ring', 'working')],
  controllers: [{ id: 'awning', outputs: [{ output: 1, start: 0, count: 2000 }, { output: 2, start: 2000, count: 1357 }], strips: [] }],
} as unknown as Site;

test('figures as a person reads them', () => {
  assert.equal(amps(2400), '2.4 A');
  assert.equal(amps(11000), '11 A');
  assert.equal(amps(0), '0 A');
  assert.equal(ampsOf(25000, 30000), '25 of 30 A');
  assert.equal(ampsOf(13700, 11000), '13.7 of 11 A');
  assert.equal(age(30_000), 'less than a minute');
  assert.equal(age(4 * 60000 + 59_000), '4 min');
  assert.equal(age(125 * 60000), '2 h 5 min');
  assert.equal(age(60 * 60000), '1 h');
  assert.equal(age(50 * 3600000), '2 days');
  assert.equal(tileOf('power'), 'power');
  assert.equal(tileOf('constructor'), null);
});

test('a list of names: six whole, more as the first five and "and N more"', () => {
  assert.deepEqual(nameList(['a', 'b', 'c', 'd', 'e', 'f']), { names: ['a', 'b', 'c', 'd', 'e', 'f'], more: 0 });
  assert.deepEqual(nameList(['a', 'b', 'c', 'd', 'e', 'f', 'g']), { names: ['a', 'b', 'c', 'd', 'e'], more: 2 });
});

test('the four tiles', () => {
  const c = controllersTile(HEALTH);
  assert.equal(c.lighting, 1);
  assert.equal(c.of, 5);
  assert.equal(c.line, '1 not answering · 1 lighting · 1 idle · 2 off');
  assert.deepEqual(c.marks, ['not_answering', 'lighting', 'idle', 'powered_off', 'powered_off']);
  // FX3a, WS2: the tile counts the controllers' slow sends (porch's 2 of 7,000 sent), never the house's own figure; no
  // verdict where no rule makes one (review 1, M3).
  assert.equal(framesTile(HEALTH).line, 'Last hour · 2 slow sends, under 0.1% of 7,000 sent');
  assert.equal(framesTile({ ...HEALTH, controllers: [] }).line, 'Last hour · no slow sends');
  assert.equal(framesTile({ ...HEALTH, needs: [...HEALTH.needs, { kind: 'late_frames', tile: 'frames', controller: 'porch', text: 'Porch\'s sends are slow' }] }).line, 'Last hour · 2 slow sends, under 0.1% of 7,000 sent · enough to be a need');
  const p = powerTile(HEALTH);
  assert.deepEqual([p.known, p.drawnMA, p.maxMA, p.held, p.line], [true, 11000, 23500, 1, 'One supply at its limit']);
  assert.equal(powerTile({ ...HEALTH, controllers: [hoops] }).line, 'No figures: the config files do not say what a light draws');
  const s = stripsTile(HEALTH);
  assert.deepEqual([s.working, s.of, s.line], [4, 8, '4 working · 3 not wired yet · 1 needs repair']);
});

test('a needs-you card opens the detail it belongs to, with its row open', () => {
  const cards = HEALTH.needs.map((nd) => needCard(nd, HEALTH, SITE, NOW));
  assert.deepEqual(cards.map((c) => c.to), ['workshop/health/controllers?row=awning', 'workshop/health/power?row=porch', 'workshop/health/strips?row=working']);
  assert.equal(cards[0]!.detail, `For 4 min · last answered ${new Date(NOW - 240000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()}`);
  assert.equal(cards[1]!.detail, 'Draws 11 of 11 A · its supply holds it back');
  assert.equal(cards[2]!.detail, 'On Porch rail · recorded by Calibrate');
});

test("a controller's line says its state, why a powered-off one is quiet, and its notes", () => {
  assert.equal(stateLine(awning, NOW), 'Not answering for 4 min');
  assert.equal(stateLine(porch, NOW), 'Lighting 1 strip');
  assert.equal(stateLine(shedHigh, NOW), 'Answering, idle · no strips connected');
  // FX3a, WS1: answering and sent nothing lit is idle, in the owner's words; lighting counts the strips lit, not those working.
  assert.equal(stateLine({ ...porch, state: 'idle', lit: 0 }, NOW), 'Answering, nothing lit');
  assert.equal(stateLine({ ...porch, state: 'idle', lit: null }, NOW), 'Answering; what it is sent hasn’t been measured lately', 'not known: no claim of dark, nor of lit (review 1, M4; review 2)');
  assert.equal(stateLine({ ...porch, working: 4, lit: 2 }, NOW), 'Lighting 2 strips');
  assert.equal(stateLine(hoops, NOW), 'Powered off · no strip of its own lights yet');
  assert.equal(stateLine(tower, NOW), 'Powered off · expected');
  assert.equal(stateLine({ ...porch, notes: ['expected_off', 'rebooted'], reboots: 2, expected: true }, NOW), 'Lighting 1 strip · expected to be off · restarted 2 times');
});

test("a row's value: power now, a stopped controller's last figure with its age, nothing for one that is off", () => {
  assert.deepEqual(controllerValue(porch, NOW), { text: '11 of 11 A', held: true, then: false });
  assert.deepEqual(controllerValue(awning, NOW), { text: '2.5 A, 4 min ago', held: false, then: true });
  assert.equal(controllerValue(hoops, NOW), null);
});

test('a controller that stopped answering: when it last answered, its figures then, the strips it feeds, light state unknown; never dark', () => {
  const lines = controllerLines(awning, SITE, NOW);
  assert.deepEqual(lines.map((l) => l.label), ['Last answered', 'Power then', 'Sending then', 'Board', 'Reached at', 'Lights', 'Strips it feeds', 'Their lights']);
  const v = Object.fromEntries(lines.map((l) => [l.label, l.value]));
  assert.equal(v['Power then'], '2.5 of 3 A');
  assert.equal(v['Sending then'], '20 frames a second');
  assert.equal(v['Lights'], '3,357 on 2 outputs');
  assert.equal(v['Strips it feeds'], 'Awning front, Awning side');
  assert.equal(v['Their lights'], 'Light state unknown');
  // Nothing on a stopped controller's row, card, line or value says its lights are dark.
  const words = [...lines.flatMap((l) => [l.label, l.value]), stateLine(awning, NOW), controllerValue(awning, NOW)!.text, needCard(HEALTH.needs[0]!, HEALTH, SITE, NOW).detail,
    ...detail('controllers', HEALTH, SITE, NOW).rows.flatMap((r) => [r.line, ...r.lines.map((l) => l.value)])];
  for (const w of words) assert.ok(!NEVER.test(w), w);
});

test('a controller held back by its supply leads with Power and its bar', () => {
  const lines = controllerLines(porch, SITE, NOW);
  assert.equal(lines[0]!.label, 'Power');
  assert.deepEqual(lines[0]!.bar, { share: 1, held: true });
  assert.equal(lines[1]!.value, '20 frames a second');
});

test('a rate of frames in words: one frame, else frames; the open row says it so', () => {
  for (const [x, words] of [[1, '1 frame a second'], [0, '0 frames a second'], [0.5, '0.5 frames a second'], [2, '2 frames a second'], [1500, '1,500 frames a second']] as const) assert.equal(perSecond(x), words);
  const one = { ...porch, frames: { ...porch.frames!, fps: 1 } };
  assert.equal(controllerLines(one, SITE, NOW).find((l) => l.label === 'Sending')!.value, '1 frame a second');
});

test('each detail: rows, order, figure, key, last row', () => {
  const c = detail('controllers', HEALTH, SITE, NOW);
  assert.deepEqual(c.rows.map((r) => r.id), ['awning', 'porch', 'shed-high', 'tower-top', 'hoops']);
  assert.deepEqual([c.figure, c.word], ['1 of 5', 'lighting']);
  assert.deepEqual(c.key, ['not_answering', 'lighting', 'idle', 'powered_off']);
  assert.deepEqual(c.last, { text: '2 strips have no controller yet', to: 'workshop/health/strips?row=not_wired', mark: 'noController' }); // the kit's mark for the meaning (FX6a, WT21)
  // The key names only the states on the screen.
  assert.deepEqual(detail('controllers', { ...HEALTH, controllers: [porch, hoops] }, SITE, NOW).key, ['lighting', 'powered_off']);
  assert.equal(detail('controllers', { ...HEALTH, controllers: [], unassigned: { strips: [], lights: 0 } }, SITE, NOW).last?.text, 'No controllers yet. They are set in the config files.');

  const f = detail('frames', HEALTH, SITE, NOW);
  // FX3a, WS2: a row's slow sends are read closed; open, their share, and what a slow send is (and is not) as help text.
  assert.deepEqual(f.rows.map((r) => [r.id, r.value?.text]), [['porch', '20 a second · 2 slow sends'], ['shed-high', '20 a second · no slow sends']]);
  assert.deepEqual(f.rows[0]!.lines.map((l) => [l.label, l.value, !!l.help]), [
    ['Sent', '20 frames a second, of the 40 it takes at most', false],
    ['Slow sends, about the last hour', '2 slow sends, under 0.1% of 4,000 sent', false],
    ['Slow sends mean', SLOW_MEANS, true],
    ['Replaced by a newer one before sending', '3 since Glowstack started', false],
  ]);
  // WS23: the house's figure is its own, named apart, never a total of the rows.
  assert.equal(f.last?.text, 'Glowstack draws 20 of 20 frames a second for the whole house · its drawing ran over its frame time 3 times in about the last hour');

  const p = detail('power', HEALTH, SITE, NOW);
  assert.deepEqual(p.rows.map((r) => r.id), ['porch', 'shed-high'], 'held back first, then by amps');
  assert.deepEqual(p.rows[0]!.lines.map((l) => l.value), ['5.5 of 5.5 A · held back', '5.5 of 8 A']);

  const s = detail('strips', HEALTH, SITE, NOW);
  assert.deepEqual(s.rows.map((r) => [r.name, r.line, r.value?.text]), [['Working', '4 strips', '4,000 lights'], ['Not wired yet', '3 strips', '1,500 lights'], ['Needs repair', '1 strip', '100 lights']]);
});

test('the row a detail opens on: the address names it, else the only row, else none', () => {
  const c = detail('controllers', HEALTH, SITE, NOW);
  assert.equal(openRow(c, 'porch'), 'porch');
  assert.equal(openRow(c, 'nope'), null);
  assert.equal(openRow(c, null), null);
  assert.equal(openRow(detail('controllers', { ...HEALTH, controllers: [porch] }, SITE, NOW), null), 'porch');
});

test('the wire may send null for an empty list: solid makes every list present', () => {
  const h = solid({ needs: null, controllers: [{ ...hoops, notes: null, problems: null, strips: null, power: { known: true, drawn_ma: 0, max_ma: 0, held: false, outputs: null, strips: null } }], unassigned: { strips: null, lights: 0 }, strips: null, frames: { ...HEALTH.frames, hour: null } });
  assert.deepEqual([h.needs, h.controllers[0]!.notes, h.controllers[0]!.strips, h.controllers[0]!.power!.outputs, h.unassigned.strips, h.strips, h.frames.hour], [[], [], [], [], [], [], []]);
});

test('one line for a controller in every state, the same on Health and in Wiring (review 1, M1)', () => {
  const marked = { ...awning, state: 'powered_off' as const, why: 'expected' as const, expected: true };
  const answeringMarked = { ...porch, expected: true, notes: ['expected_off'] };
  const rebooted = { ...porch, reboots: 1, notes: ['rebooted'] };
  const cases: [ControllerHealth, string][] = [
    [porch, 'Lighting 1 strip'],
    [shedHigh, 'Answering, idle · no strips connected'],
    [awning, 'Not answering for 4 min'],
    [hoops, 'Powered off · no strip of its own lights yet'],
    [marked, 'Powered off · expected'],
    [answeringMarked, 'Lighting 1 strip · expected to be off'],
    [rebooted, 'Lighting 1 strip · restarted once'],
  ];
  for (const [c, want] of cases) {
    const h = { ...HEALTH, controllers: [c] };
    assert.equal(stateLine(c, NOW), want, c.id);
    // Wiring's rows read the same function, by id (views/PhoneWiring.tsx, views/DeskView.tsx).
    assert.equal(stateLineFor(h, c.id, NOW), want, `${c.id} in Wiring`);
  }
  assert.equal(stateLineFor(null, 'porch', NOW), 'Not known yet');
});

test('FX3a, WS2: slow sends say their share of what was sent, and a need only where the server made one; a slow-sends need is a card that opens Frames on its row', () => {
  for (const [slow, of, need, want] of [
    [0, 4000, false, 'No slow sends'],
    [1, 4000, false, '1 slow send, under 0.1% of 4,000 sent'],
    [80, 4000, false, '80 slow sends, 2% of 4,000 sent'],
    [800, 4000, true, '800 slow sends, 20% of 4,000 sent · enough to be a need'],
  ] as const) assert.equal(slowWords(slow, of, need), want, `${slow} of ${of}`);
  // The house's own figure has no rule, so no verdict, however large (review 1, M3).
  assert.deepEqual([overWords(0), overWords(1), overWords(200)], [
    'its drawing never ran over its frame time in about the last hour',
    'its drawing ran over its frame time once in about the last hour',
    'its drawing ran over its frame time 200 times in about the last hour',
  ]);
  assert.deepEqual([shareWords(0, 0), shareWords(1, 3), shareWords(1, 2000), shareWords(45, 100)], ['0%', '33%', 'under 0.1%', '45%']);
  const slow = { ...porch, frames: { ...porch.frames!, late_hour: 900, sent_hour: 4000 } };
  const h = { ...HEALTH, controllers: [slow], needs: [{ kind: 'late_frames' as const, tile: 'frames' as const, controller: 'porch', text: 'Porch\'s sends are slow' }] };
  const card = needCard(h.needs[0]!, h, SITE, NOW);
  // The hour's history, not a reading of now (review 1, N1).
  assert.deepEqual([card.title, card.detail, card.to], ['Porch\'s sends are slow', '900 slow sends, 23% of 4,000 sent in about the last hour · it clears as that hour passes', 'workshop/health/frames?row=porch']);
  assert.equal(detail('frames', h, SITE, NOW).rows[0]!.value?.held, true, 'its row is marked as the need');
});

test('FX3a, WS26: under "Nothing needs you.", what is still to set up, opening its list; nothing when nothing is', () => {
  const notWired = { ...HEALTH, strips: [{ condition: 'not_wired' as const, strips: [4, 5, 6], lights: 300 }] };
  assert.deepEqual(setupLine(notWired), { text: 'Still to set up: 3 strips not wired yet', to: 'workshop/health/strips?row=not_wired' });
  const noFigures = { ...notWired, controllers: [{ ...porch, power: { ...porch.power!, known: false } }] };
  assert.equal(setupLine(noFigures)?.text, 'Still to set up: 3 strips not wired yet · no power figures in the config files');
  assert.deepEqual(setupLine({ ...noFigures, strips: [] }), { text: 'Still to set up: no power figures in the config files', to: 'workshop/health/power' });
  assert.equal(setupLine({ ...HEALTH, strips: [] }), null);
});

test("FX3a, WS19: a condition's strips are rows in the house's order, grouped by place when there are many, never a paragraph", () => {
  const rung = (name: string) => [{ place: name.toLowerCase(), name, strip: true, lights: 1, also: [] }, { place: `p-${name}`, name: `Place ${name.at(-1)}`, lights: 2, also: [] }];
  const site = { strips: Array.from({ length: 20 }, (_, k) => ({ id: `s${k}`, name: `Strip ${k}`, ladder: rung(k < 10 ? 'A' : 'B') })) } as never;
  assert.deepEqual(stripList([3, 1, 2], site), [{ name: null, items: [{ name: 'Strip 1', i: 1 }, { name: 'Strip 2', i: 2 }, { name: 'Strip 3', i: 0 }] }], 'short: one list, the house\'s order');
  const many = stripList(Array.from({ length: STRIP_LIST_PLAIN + 3 }, (_, i) => 19 - i), site);
  assert.deepEqual(many.map((g) => [g.name, g.items.length]), [['Place A', 5], ['Place B', 10]], 'long: grouped by place, places in the house\'s order');
  assert.deepEqual(many[0]!.items.map((x) => x.name), ['Strip 5', 'Strip 6', 'Strip 7', 'Strip 8', 'Strip 9']);
});

// FX3a review 1, M3: what Frames says in three cases its counters see differently, each with the figures the sender's and
// the ticker's own tests give for it (ddp's TestWhatASlowSendDoesNotCount, clock's TestALongOverrunIsOneTime).
test('FX3a review 1, M3: a worker or a producer stalled is no slow send, and the screen says what that does not mean; a long overrun is one time', () => {
  const quiet = { ...porch, frames: { ...porch.frames!, late: 0, late_hour: 0, sent_hour: 4000 } };
  const h = { ...HEALTH, controllers: [quiet], needs: [], frames: { ...HEALTH.frames, late_hour: 0 } };
  const row = detail('frames', h, SITE, NOW).rows[0]!;
  // A worker held 150 ms before its send, or frames given 150 ms apart to an uncapped controller: no slow send ...
  assert.equal(row.value?.text, '20 a second · no slow sends');
  // ... and the help under it says that is not "no stutter".
  const help = row.lines.find((l) => l.help)?.value ?? '';
  for (const part of ['Only the sending is timed', 'A frame waiting to be sent', 'a frame drawn late', 'none does not mean the lights never stuttered']) assert.ok(help.includes(part), part);
  // The house's drawing over by ten frame times: one overrun, said as one time, never as ten frames or as normal.
  const over = detail('frames', { ...h, frames: { ...h.frames, late_hour: 1 } }, SITE, NOW).last?.text ?? '';
  assert.match(over, /ran over its frame time once in about the last hour$/);
  assert.ok(!/normal|skipped/.test(over), over);
});

// FX3a review 2, M4: an answering controller whose lit strips are not known is said so in one phrase on every surface:
// its line, the tile (counted apart from the idle ones) and the key's idle entry; no fifth shape.
test('FX3a review 2, M4: not measured lately, in words on the line, the tile and the key', () => {
  const unknown = { ...porch, state: 'idle' as const, lit: null };
  const dark = { ...porch, id: 'dark', state: 'idle' as const, lit: 0 };
  const h = { ...HEALTH, controllers: [unknown, dark, shedHigh] };
  assert.equal(stateLine(unknown, NOW), NOT_LATELY);
  const t = controllersTile(h);
  assert.deepEqual([t.line, t.unknown, t.marks], ['2 idle · 1 not measured lately', 1, ['idle', 'idle', 'idle']]);
  assert.equal(keyWords('idle', true), 'Answering, idle, or what it is sent hasn’t been measured lately');
  assert.equal(keyWords('idle', false), 'Answering, idle');
  assert.equal(controllersTile({ ...HEALTH, controllers: [dark] }).line, '1 idle', 'none unknown: as before');
});

// FX5a, WR15: a narrow row's words, placed: one short value on the right, the value's other parts on the line.
test('FX5a, WR15: one short value on the right, the rest of it on the line, the words kept', () => {
  assert.deepEqual(rowWords('Answering, nothing lit', '20 a second · no slow sends'), { line: ['Answering, nothing lit', 'no slow sends'], value: '20 a second' });
  assert.deepEqual(rowWords('Lighting 4 strips · rebooted', '3.0 of 4.5 A'), { line: ['Lighting 4 strips', 'rebooted'], value: '3.0 of 4.5 A' });
  assert.deepEqual(rowWords('Powered off', null), { line: ['Powered off'], value: null });
});

// FX5a, WR27: the list "Still to set up" opens says what brings a strip out of it, above the list.
test('FX5a, WR27: a condition\'s list says what brings a strip out of it; a working strip\'s has no such line', () => {
  const h = { ...HEALTH, strips: [{ condition: 'not_wired' as const, strips: [4, 5], lights: 200 }, { condition: 'working' as const, strips: [0], lights: 900 }] };
  const d = detail('strips', h, SITE, NOW);
  const nw = d.rows.find((r) => r.id === 'not_wired')!;
  assert.deepEqual(nw.lines.map((l) => [l.label, !!l.help, !!l.where]), [['What brings a strip out', true, false], [WHERE_SET, false, true], ['Its strips', false, false]]);
  assert.equal(nw.lines[0]!.value, LEAVES.not_wired);
  assert.equal(nw.lines[1]!.value, CONDITION_WHERE);
  // Review 1, M3: what takes a strip out is its condition marked working where it is recorded, and the three lines say
  // it alike; a controller, an output or its corners are named as jobs of their own, never as what takes it out.
  // FX6a, WT7: the steps come first, in order, in the owner's words, one to a sentence, and name no file; where it is
  // set is the quieter line under them, and it names the files.
  const FILE = /\.(?:glb|ya?ml|json)\b|layout|controllers\.|led_ma|scene file|run’s status/;
  for (const [c, first] of [['not_wired', 'Wire the strip.'], ['repair', 'Mend the strip.'], ['replace', 'Replace the strip.']] as const) {
    const steps = LEAVES[c]!.split(/(?<=\.) /);
    assert.equal(steps[0], first, `${c}: what is done to the strip itself, first`);
    assert.equal(steps[1], 'Then mark it working in the house’s model, which is changed outside Glowstack.', `${c}: where its condition is recorded, and that this is outside Glowstack`);
    assert.equal(steps[2], 'The list changes when Glowstack reads its setup again: when it is reloaded or restarted.', `${c}: when the list changes`);
    assert.ok(!FILE.test(LEAVES[c]!), `${c}: no file or field named in the steps`);
  }
  assert.match(CONDITION_WHERE, /\.glb/);
  assert.match(CONDITION_WHERE, /layout\.yaml/);
  assert.ok(!FILE.test(POWER_SETTING), 'Power: what is missing and what it would give, with no file');
  assert.match(POWER_WHERE, /led_ma[\s\S]*controllers\.yaml|controllers\.yaml[\s\S]*led_ma/, 'Power: where it is set names the file and the field');
  assert.ok(!/leaves this list once|Wire the strip\.[^.]*(controller|output|Calibrate)/.test(LEAVES.not_wired!.split(/(?<=\.) /).slice(0, 3).join(' ')), 'a controller, an output or Calibrate never take it out');
  assert.match(LEAVES.not_wired!, /Giving it a controller and an output, if it has none, and measuring its corners in Calibrate are jobs of their own\.$/);
  assert.deepEqual(d.rows.find((r) => r.id === 'working')!.lines.map((l) => l.label), ['Its strips']);
});

// FX5a review 1, M3: a strip that has a controller and an output and is still recorded not wired is in the list, and the
// line over it does not promise that a controller or an output takes it out.
test('FX5a review 1, M3: a strip with a controller and an output, still not wired, is in the list under the true line', () => {
  // A strip on a controller with outputs, its condition recorded as not wired: Health lists it there.
  const fed = { strips: [{ ...SITE.strips![0]!, id: 'gate-arch', name: 'Gate arch', condition: 'not_wired', controller: 0, first: 0, last: 299, ladder: [] }],
    controllers: [{ id: 'gate', name: 'Gate', first: 0, outputs: [{ output: 1, start: 0, count: 150 }, { output: 2, start: 150, count: 150 }], strips: [0] }] } as unknown as Site;
  const h = { ...HEALTH, strips: [{ condition: 'not_wired' as const, strips: [0], lights: 300 }] };
  const row = detail('strips', h, fed, NOW).rows.find((r) => r.id === 'not_wired')!;
  assert.deepEqual(row.lines.find((l) => l.list)!.list!.flatMap((g) => g.items.map((i) => i.name)), ['Gate arch']);
  assert.equal(row.lines[0]!.value, LEAVES.not_wired);
  assert.ok(!/(controller|output)/.test(String(row.lines[0]!.value).split(/(?<=\.) /).slice(0, 3).join(' ')), 'the steps do not promise a controller or an output takes it out');
});
