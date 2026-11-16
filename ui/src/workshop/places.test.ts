// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Site } from '../api/types.gen.ts';
import { deleteQuestion, dropAt, listThings, footLines, groupFigure, groupProblem, lightsLine, menuOf, moveTo, newGroupWhere, nameProblem, PLACES, treeOf, type Row } from './places.ts';

// A small made-up site in the large fictional site's words: two zones (Shed, Porch), a strip in no place, a
// place of whole strips that is no column, a part of a strip, a place across both zones, a group made here and
// one from the config files.
const strip = (id: string, name: string, place: string, first: number, lights: number, condition = 'working') =>
  ({ id, name, place, first, last: first + lights - 1, lights, condition, controller: 0, zone: '', ladder: [], dead: 0, length: 1, drawn: true });
const place = (id: string, name: string, strips: number[], spans: [number, number][], zones: string[], more: Record<string, unknown> = {}) =>
  ({ id, name, strips, spans, zones, partial: [], lights: spans.reduce((n, [a, b]) => n + b - a + 1, 0), ...more });
const SITE = {
  places: [
    place('everything', 'Everything', [0, 1, 2, 3, 4], [[0, 499]], ['shed', 'porch'], { everything: true }),
    place('shed', 'Shed', [0, 1, 2], [[0, 299]], ['shed'], { zone: 'shed' }),
    place('shed-eave', 'Shed eave', [0, 1], [[0, 199]], ['shed']),
    place('loft', 'Loft', [0], [[0, 99]], ['shed']),
    place('door-top', 'Door top', [2], [[200, 249]], ['shed'], { partial: [2] }),
    place('porch', 'Porch', [3, 4], [[300, 499]], ['porch'], { zone: 'porch' }),
    place('porch-rail', 'Porch rail', [3], [[300, 399]], ['porch'], { renamed: true, config_name: 'Rail' }),
    place('porch-steps', 'Porch steps', [4], [[400, 499]], ['porch']),
    place('both-steps', 'Both steps', [2, 4], [[200, 299], [400, 499]], ['shed', 'porch']),
    place('rail-and-steps', 'Rail and steps', [3, 4], [[300, 499]], ['porch']),
  ],
  groups: [
    { id: 'group:way-in', name: 'Way in', places: ['porch-steps', 'loft'], lights: 200, spans: [[0, 99], [400, 499]], renamed: true },
    { id: 'rail-and-steps', name: 'Rail and steps', places: ['porch-rail', 'porch-steps'], config: true, lights: 200, spans: [[300, 499]] },
  ],
  zones: [
    { id: 'shed', name: 'Shed', place: 'shed', strips: [0, 1, 2], columns: [{ place: 'shed-eave', name: 'Shed eave', strips: [0, 1] }, { place: 'run:door', name: 'Door', strips: [2] }] },
    { id: 'porch', name: 'Porch', place: 'porch', strips: [3, 4], columns: [{ place: 'porch-rail', name: 'Porch rail', strips: [3] }, { place: 'porch-steps', name: 'Porch steps', strips: [4] }] },
  ],
  strips: [strip('s1', 'Eave west', 'run:s1', 0, 100), strip('s2', 'Eave east', 'run:s2', 100, 100, 'not_wired'), strip('door', 'Door', 'run:door', 200, 100), strip('rail', 'Rail', 'porch-rail', 300, 100), strip('steps', 'Steps', 'porch-steps', 400, 100)],
} as unknown as Site;

const find = (rows: readonly Row[], id: string): Row => {
  for (const r of rows) {
    if (r.id === id) return r;
    const c = r.children.find((x) => x.id === id);
    if (c) return c;
  }
  throw new Error(`no row ${id}`);
};

test('the tree: Everything, the groups, each zone with its columns first, then the places that are not, then across zones', () => {
  const t = treeOf(SITE);
  assert.equal(t.everything?.name, 'Everything');
  assert.deepEqual(t.groups.map((g) => [g.name, g.line, g.fromConfig]), [['Way in', 'Porch steps, Loft', false], ['Rail and steps', 'Porch rail, Porch steps', true]]);
  const shed = t.zones[0]!;
  assert.deepEqual(shed.children.map((r) => [r.name, r.kind, r.column, r.line]), [
    ['Shed eave', 'place', true, null],
    ['Door', 'strip', true, null], // a strip in no place is a column of its own
    ['Loft', 'place', false, 'Not a column'],
    ['Door top', 'place', false, 'Part of Door · not a column'],
  ]);
  // A place of several strips opens to them; a strip not wired says so.
  assert.deepEqual(find(shed.children, 'shed-eave').children.map((r) => [r.name, r.notWired]), [['Eave west', false], ['Eave east', true]]);
  assert.deepEqual(t.across.map((r) => [r.name, r.line]), [['Both steps', 'Not a column']]);
  assert.deepEqual(t.notColumn, { whole: true, part: true });
  // A config group is listed under Groups only, never again as a zone's place.
  assert.ok(!t.zones[1]!.children.some((r) => r.id === 'rail-and-steps'));
  assert.equal(lightsLine(shed), '4 places · 300 lights');
  assert.equal(lightsLine(find(shed.children, 'shed-eave')), '2 strips · 200 lights');
  assert.equal(lightsLine(find(shed.children, 'loft')), '100 lights');
});

test('rows that move name the list they move in, as shown; Everything, a strip and a part of a strip do not', () => {
  const t = treeOf(SITE);
  assert.deepEqual(t.lists, {
    groups: ['group:way-in', 'rail-and-steps'],
    zones: ['shed', 'porch'],
    'zone:shed/columns': ['shed-eave'],
    'zone:shed/others': ['loft'],
    'zone:porch/columns': ['porch-rail', 'porch-steps'],
    'across:shed+porch': ['both-steps'],
  });
  assert.equal(t.everything?.list, null);
  assert.equal(find(t.zones[0]!.children, 'run:door').list, null);
  assert.equal(find(t.zones[0]!.children, 'door-top').list, null);
});

test('a menu lists only what can be done', () => {
  const t = treeOf(SITE);
  const ids = (r: Row) => menuOf(r, t, true).items.map((i) => i.id);
  assert.deepEqual(ids(t.everything!), []);
  assert.deepEqual(ids(t.groups[0]!), ['rename', 'down', 'change', 'delete']);
  // A group from the config: no Change its places, no Delete group, and the menu says why in one line.
  assert.deepEqual(ids(t.groups[1]!), ['rename', 'up']);
  assert.equal(menuOf(t.groups[1]!, t).title, PLACES.configGroup);
  assert.deepEqual(ids(t.zones[0]!), ['rename', 'also', 'down', 'add:group:way-in', 'new-group']);
  // A renamed place offers its config name back.
  assert.deepEqual(ids(find(t.zones[1]!.children, 'porch-rail')), ['rename', 'also', 'down', 'add:group:way-in', 'new-group', 'config-name']);
  // A strip: Rename, and nothing that moves it or groups it.
  assert.deepEqual(ids(find(t.zones[0]!.children, 'run:door')), ['rename']);
  // With the reorder on (WP18c) the menu moves; switched off, it offers none.
  assert.deepEqual(menuOf(t.groups[0]!, t).items.map((i) => i.id), ['rename', 'down', 'change', 'delete']);
  assert.deepEqual(menuOf(t.groups[0]!, t, false).items.map((i) => i.id), ['rename', 'change', 'delete']);
  // While the order shown lags the server's (fenced), a move is there, disabled with the reason.
  assert.deepEqual(menuOf(t.groups[0]!, t, true, 'being read again').items.find((i) => i.id === 'down'), { id: 'down', label: 'Move down', disabled: 'being read again' });
});

test('Move up and Move down name the row shown before which it goes', () => {
  const t = treeOf(SITE);
  const rail = find(t.zones[1]!.children, 'porch-rail');
  const steps = find(t.zones[1]!.children, 'porch-steps');
  assert.deepEqual(moveTo(t, steps, 'up'), { before: 'porch-rail' });
  assert.deepEqual(moveTo(t, rail, 'down'), { before: '' }); // the last of its list: last
  assert.equal(moveTo(t, rail, 'up'), null);
  assert.deepEqual(moveTo(t, t.zones[0]!, 'down'), { before: '' });
  // A drop: a line only where the row would land somewhere else.
  const list = ['a', 'b', 'c'];
  assert.deepEqual([0, 1, 2, 3].map((slot) => dropAt(list, 'b', slot)), [{ before: 'a' }, null, null, { before: '' }]);
  assert.equal(dropAt(list, 'x', 0), null);
});

test('a name: 1 to 40 characters, no other place, group or zone’s, whatever the capitals, nor Everything; strips may share one', () => {
  assert.equal(nameProblem(SITE, 'loft', '  ', false), 'A name needs at least one character.');
  assert.equal(nameProblem(SITE, 'loft', 'x'.repeat(41), false), 'A name is at most 40 characters.');
  assert.equal(nameProblem(SITE, 'loft', 'x'.repeat(40), false), null);
  assert.equal(nameProblem(SITE, 'loft', 'everything', false), 'Another place is called Everything.');
  assert.equal(nameProblem(SITE, 'loft', 'porch RAIL', false), 'Another place is called Porch rail.');
  assert.equal(nameProblem(SITE, 'loft', 'way in', false), 'Another place is called Way in.');
  assert.equal(nameProblem(SITE, 'loft', 'shed', false), 'Another place is called Shed.');
  assert.equal(nameProblem(SITE, 'loft', 'LOFT', false), null); // its own name in other capitals
  assert.equal(nameProblem(SITE, 'run:door', 'Porch rail', true), null);
});

test('Save group is disabled with the reason: the name, two places or more counting a zone as its places, not a place already there', () => {
  assert.equal(groupProblem(SITE, '', '', ['loft', 'porch-steps']), 'A name needs at least one character.');
  assert.equal(groupProblem(SITE, '', 'Front', ['loft']), 'A group needs two places or more.');
  assert.equal(groupProblem(SITE, '', 'Front', ['shed']), 'That is all of Shed, which is already a place.'); // a zone counts as its places
  assert.equal(groupProblem(SITE, '', 'Front', ['porch-rail', 'porch-steps']), 'That is all of Porch, which is already a place.');
  assert.equal(groupProblem(SITE, '', 'Front', ['shed', 'porch']), 'That is all of Everything, which is already a place.');
  assert.equal(groupProblem(SITE, '', 'Front', ['loft', 'porch-steps']), 'That is all of Way in, which is already a group.');
  assert.equal(groupProblem(SITE, 'group:way-in', 'Way in', ['loft', 'porch-steps']), null); // itself
  assert.equal(groupProblem(SITE, '', 'Front', ['loft', 'porch-rail']), null);
  assert.equal(groupFigure(SITE, ['loft', 'porch-rail']), '2 places, 200 lights');
});

// FX5c, WR41: the design's second line, as the design writes it; the clause about a row that is no column only while
// such a row is in the tree, in the words that row says of itself. (Plant: the clause always said fails "none".)
test('the foot’s lines: what the config decides, the design’s order line, and a clause only for a row that is no column', () => {
  const without = (...ids: string[]) => treeOf({ ...SITE, places: (SITE.places ?? []).filter((p) => !ids.includes(p.id)) } as Site);
  const order = 'The places under a zone are the stack’s columns, in this order.';
  const rows: [string, ReturnType<typeof treeOf>, string, string | null][] = [
    ['a whole place and a part that are no column', treeOf(SITE), `${order} A row marked “Not a column” adds no column.`, 'Not a column'],
    ['a part only', without('loft'), `${order} A row marked “not a column” adds no column.`, 'Part of Door · not a column'],
    ['none', without('loft', 'door-top'), order, null],
  ];
  for (const [name, tree, line, says] of rows) {
    const [config, second] = footLines(tree);
    assert.equal(config, PLACES.configLine, name);
    assert.equal(second, line, name);
    // The clause's words are on a row in the tree, as that row says them.
    const lines = tree.zones.flatMap((z) => z.children.map((r) => r.line)).filter((l): l is string => !!l && /not a column/i.test(l));
    if (says) assert.ok(lines.includes(says), `${name}: a row says “${says}”: ${lines}`);
    else assert.deepEqual(lines, [], name);
  }
});

test('Delete group asks first and names what names it', () => {
  const g = { id: 'group:way-in', name: 'Way in' };
  assert.equal(deleteQuestion(g, []), 'Delete Way in? Nothing else names it. Looks that are on keep the places they are on.');
  assert.equal(
    deleteQuestion(g, [{ place: 'group:way-in', look_name: 'Quiet blue' }, { place: 'porch', look_name: 'Hearth glow' }]),
    'Delete Way in? Quiet blue, a timed look, names Way in; it has no place then, and its starts are missed until it is given one. Looks that are on keep the places they are on. Ctrl Z brings the group back.',
  );
});

test('a move and a group change name what the screen showed: the server’s order of the kind, the group whole', async () => {
  const { siblingsOf, shownGroup, sameGroup } = await import('./places.ts');
  assert.deepEqual(siblingsOf(SITE, 'porch-rail'), ['porch-rail', 'porch-steps']); // the config group is a group, not a sibling
  assert.deepEqual(siblingsOf(SITE, 'loft'), ['shed-eave', 'loft']); // a column and a place that is not one: the server's one list
  assert.deepEqual(siblingsOf(SITE, 'shed'), ['shed', 'porch']);
  assert.deepEqual(siblingsOf(SITE, 'group:way-in'), ['group:way-in', 'rail-and-steps']);
  assert.equal(siblingsOf(SITE, 'door-top'), null);
  assert.equal(siblingsOf(SITE, 'everything'), null);
  assert.deepEqual(shownGroup(SITE, 'group:way-in'), { name: 'Way in', places: ['porch-steps', 'loft'] });
  assert.equal(sameGroup({ name: 'A', places: ['x', 'y'] }, { name: 'A', places: ['y', 'x'] }), false);
  assert.equal(sameGroup({ name: 'A', places: ['x'] }, { name: 'A', places: ['x'] }), true);
});

test('a place’s other names (FX1’s also): shown on its row, typed separated by commas, under the name’s rules', async () => {
  const { alsoLine, alsoOf, alsoProblem } = await import('./places.ts');
  assert.equal(alsoLine(['Garden', 'Lawn']), 'Also found as Garden, Lawn');
  assert.equal(alsoLine([]), null);
  assert.deepEqual(alsoOf(' Garden, , Lawn ,'), ['Garden', 'Lawn']);
  assert.equal(alsoProblem(SITE, ['Garden', 'Lawn']), null);
  assert.equal(alsoProblem(SITE, ['Lawn', 'LAWN']), 'LAWN is in the list twice.');
  assert.equal(alsoProblem(SITE, ['x'.repeat(41)]), 'An other name is at most 40 characters.');
  assert.equal(alsoProblem(SITE, ['porch rail']), 'A place is called Porch rail, so it can’t be another name.');
  assert.equal(alsoProblem(SITE, ['everything']), 'A place is called Everything, so it can’t be another name.');
  const t = treeOf({ ...SITE, places: (SITE.places ?? []).map((p) => (p.id === 'loft' ? { ...p, also: ['Hayloft'] } : p)) } as Site);
  assert.deepEqual(find(t.zones[0]!.children, 'loft').also, ['Hayloft']);
  assert.equal(menuOf(find(t.zones[0]!.children, 'loft'), t).items[1]?.label, 'Change its other names');
});

// K2d (decision 34; review 1, S2's WP18 row): what each list of the tree is, as the server's writes name it
// (internal/uiapi/values.go: orderThing, and a group's existence), so another hand's reorder of it is foreign.
test("each of the tree's lists names what the server's writes of it touch, and the places overlay read again", () => {
  const site = { places: [{ id: 'porch-rail', zones: ['porch'] }, { id: 'gate', zones: ['porch', 'yard'] }] } as unknown as Site;
  assert.deepEqual(listThings(site, 'groups', ['g1', 'g2']).sort(), ['group:g1', 'group:g1/*', 'group:g2', 'group:g2/*', 'order:group', 'reload:places']);
  assert.deepEqual(listThings(site, 'zones', ['porch', 'yard']).sort(), ['order:zone', 'reload:places']);
  assert.deepEqual(listThings(site, 'zone:porch/columns', ['porch-rail']).sort(), ['order:place/porch', 'reload:places']);
  assert.deepEqual(listThings(site, 'across:porch+yard', ['gate']).sort(), ['order:place/porch,yard', 'reload:places']);
});

test('WP18c: a reorder waits while the tree shown lags another screen’s write of an order it shows', async () => {
  const { fencedWhile, treeThings } = await import('./places.ts');
  // noticed at the document shown then; the document shown now; the server's generation now.
  assert.equal(fencedWhile(null, 7, 8), false, 'no notice: this screen’s own write, whose echo keeps the interaction');
  assert.equal(fencedWhile(7, 7, 8), true, 'noticed, the server moved on, the document not yet read again');
  assert.equal(fencedWhile(7, 7, 7), false, 'noticed, but the write moved no generation (a gap): nothing to wait for');
  assert.equal(fencedWhile(7, 8, 8), false, 'the document read after it is drawn');
  assert.equal(fencedWhile(7, 8, 9), true, 'a document drawn the server is still past (an older request’s answer): it waits on (review 1, M3)');
  const t = treeOf(SITE);
  assert.deepEqual(treeThings(SITE, t).sort(), ['group:group:way-in', 'group:group:way-in/*', 'group:rail-and-steps', 'group:rail-and-steps/*', 'order:group', 'order:place/porch', 'order:place/shed', 'order:place/shed,porch', 'order:zone', 'reload:places']);
});

// The hub's rule (34369454, K2d review 2): a write's topics are built in the pass that takes its touch and it is listed
// with its value; a write landing during a build is listed twice, early (its value may not be in that message) and
// again with its value. The page's fence through each, the generation shown and the server's as each message leaves
// them. A press is free where fenced is false; what it names then is the order shown, which the server's expect
// refuses if it is stale (internal/uiapi/wp18_test.go).
test('WP18c: the fence through the hub’s listings: once with its value, or early and again; the document after both', async () => {
  const { fenceAt, noticeIn } = await import('./places.ts');
  const run = (steps: ({ notice: true } | { shown: number; server: number })[]) => {
    let f = { noticed: null as number | null, epoch: 0 };
    let shown = 0;
    const out: { fenced: boolean; epoch: number }[] = [];
    for (const s of steps) {
      if ('notice' in s) f = noticeIn(f, shown);
      else {
        shown = s.shown;
        const at = fenceAt(f, s.shown, s.server);
        f = at.fence;
        out.push({ fenced: at.fenced, epoch: f.epoch });
      }
    }
    return out;
  };
  // Listed with its value: the server is past the tree shown; the reorder waits until the document is drawn, which
  // remounts every list.
  assert.deepEqual(run([{ shown: 7, server: 7 }, { notice: true }, { shown: 7, server: 8 }, { shown: 8, server: 8 }]), [
    { fenced: false, epoch: 0 },
    { fenced: true, epoch: 0 },
    { fenced: false, epoch: 1 },
  ]);
  // Landed during a build: the early listing comes before the server's generation moves. It ends what was under way
  // (every list remounts) and fences nothing; a fresh down between the two listings is free, and names the order
  // shown, which the server refuses if the write changed it. The listing with its value fences until the document,
  // fetched after both, is drawn; that remounts every list again.
  assert.deepEqual(
    run([{ shown: 7, server: 7 }, { notice: true }, { shown: 7, server: 7 }, { notice: true }, { shown: 7, server: 8 }, { shown: 7, server: 8 }, { shown: 8, server: 8 }]),
    [
      { fenced: false, epoch: 0 },
      { fenced: false, epoch: 1 },
      { fenced: true, epoch: 1 },
      { fenced: true, epoch: 1 },
      { fenced: false, epoch: 2 },
    ],
  );
  // Both listings before the page draws: one notice, kept at the generation shown, fenced until the document.
  assert.deepEqual(run([{ shown: 7, server: 7 }, { notice: true }, { notice: true }, { shown: 7, server: 8 }, { shown: 8, server: 8 }]), [
    { fenced: false, epoch: 0 },
    { fenced: true, epoch: 0 },
    { fenced: false, epoch: 1 },
  ]);
  // An equal value, or a gap, moves no generation: it ends what was under way and fences nothing.
  assert.deepEqual(run([{ shown: 7, server: 7 }, { notice: true }, { shown: 7, server: 7 }]), [
    { fenced: false, epoch: 0 },
    { fenced: false, epoch: 1 },
  ]);
  // No notice (this screen's own echo, or a write of nothing shown): the server moves on, nothing remounts, nothing waits.
  assert.deepEqual(run([{ shown: 7, server: 7 }, { shown: 7, server: 8 }, { shown: 8, server: 8 }]), [
    { fenced: false, epoch: 0 },
    { fenced: false, epoch: 0 },
    { fenced: false, epoch: 0 },
  ]);
});

// WP18c review 1, M2: what the real group commands list (written by internal/uiapi/wp18c_test.go from the server's
// own messages, the group made written G): each is another hand's write of the groups' list that shows G, so a drag
// there ends; a change of G's places or name is no write of a list that does not show G, nor of the zones.
test('WP18c: every real group command another screen makes ends what is under way in the groups shown', async () => {
  const { readFileSync } = await import('node:fs');
  const { foreign } = await import('../kit/members.ts');
  const listed = JSON.parse(readFileSync(new URL('./testdata/group-touches.json', import.meta.url).pathname, 'utf8')) as Record<string, string[]>;
  assert.deepEqual(Object.keys(listed).sort(), ['delete', 'make', 'order', 'places', 'rename']);
  const site = { places: [] } as unknown as Site;
  const id = 'group:entrance';
  const groups = listThings(site, 'groups', [id, 'group:side']);
  const others = listThings(site, 'groups', ['group:side']);
  const zones = listThings(site, 'zones', ['porch', 'yard']);
  for (const [what, things] of Object.entries(listed)) {
    const touch = [{ by: { kind: 'screen', screen: 'Desk B' }, things: things.map((t) => t.replaceAll('G', id)) }] as never;
    assert.equal(foreign(touch, false, groups, 'Desk A'), true, `${what}: another screen's, in the groups that show it`);
    assert.equal(foreign(touch, false, groups, 'Desk B'), false, `${what}: this screen's own echo keeps it`);
    assert.equal(foreign(touch, false, zones, 'Desk A'), false, `${what}: no write of the zones`);
    if (what === 'places' || what === 'rename') assert.equal(foreign(touch, false, others, 'Desk A'), false, `${what}: no write of groups that do not show it`);
  }
});

// FX3c, WS4 and WS46: the n-th zone's mark on the Places page is the Places view's (its color and its shape), for
// every zone the design covers, through the ninth (where the colors start again and the shapes shift by one); a
// place named on the house carries its zone's.
test('WS4, WS46: a zone has one color and one shape on the Places page and in the Places view', async () => {
  const { zoneMarksOf, markOfPlace } = await import('./places.ts');
  const { zoneMark } = await import('./views/places.ts');
  const zones = Array.from({ length: 10 }, (_, i) => ({ id: `z${i}`, name: `Zone ${i}`, place: `zone-${i}`, strips: [i], columns: [{ place: `col-${i}`, name: `Column ${i}`, strips: [i] }] }));
  const site = { zones, strips: zones.map((_, i) => ({ place: `col-${i}`, zone: `z${i}`, first: i * 10, last: i * 10 + 9, lights: 10 })), places: [{ id: 'col-3', zones: ['z3'] }] } as unknown as Site;
  const marks = zoneMarksOf(site);
  for (let i = 0; i < 10; i++) assert.deepEqual(marks.get(`zone-${i}`), zoneMark(i), `zone ${i + 1}`);
  assert.deepEqual(markOfPlace(site, marks, 'col-3'), zoneMark(3), 'a place in a zone: its zone’s mark');
  assert.deepEqual(markOfPlace(site, marks, 'zone-8'), zoneMark(8), 'a zone: its own');
  assert.equal(markOfPlace(site, marks, 'nowhere'), null);
  // Reordered: the zones' order is the stack's, so the first zone now has the first mark.
  const turned = zoneMarksOf({ ...site, zones: [zones[1]!, zones[0]!, ...zones.slice(2)] } as unknown as Site);
  assert.deepEqual(turned.get('zone-1'), zoneMark(0));
});

test('WS45: every row that cannot be added to the group being made says why, in its own words', async () => {
  const { joinReason } = await import('./places.ts');
  const site = { zones: [{ id: 'z1', place: 'zone-1' }], places: [{ id: 'col-1', zones: ['z1'] }, { id: 'loose', zones: [] }] } as unknown as Site;
  assert.equal(joinReason(site, { kind: 'strip', id: 'strip-1' }, []), 'Its place is added, not the strip');
  assert.equal(joinReason(site, { kind: 'group', id: 'group:a' }, []), 'A group is not added to a group');
  assert.equal(joinReason(site, { kind: 'everything', id: 'everything' }, []), 'Everything is every place');
  assert.equal(joinReason(site, { kind: 'place', id: 'col-1' }, []), null, 'a place can be added');
  assert.equal(joinReason(site, { kind: 'place', id: 'col-1' }, ['zone-1']), 'In the group through its zone');
  assert.equal(joinReason(site, { kind: 'place', id: 'col-1' }, ['zone-1', 'col-1']), null, 'in itself: In the group');
  assert.equal(joinReason(site, { kind: 'zone', id: 'zone-1' }, []), null, 'a zone can be added');
});

// FX3c, WS50: Places says a strip's own condition in the Workshop's words for it ("Not wired yet", FX3a's
// CONDITION_WORDS), and nothing about which controller feeds it ("no controller yet" is Health's, where controllers are
// the subject; "Not assigned to a controller" the Wiring view's).
test('WS50: Places says a strip not wired as its condition, in the one phrase, and nothing of controllers', async () => {
  const { CONDITION_WORDS } = await import('./health.ts');
  assert.equal(PLACES.notWired, CONDITION_WORDS.not_wired);
  assert.equal(PLACES.notWired, 'Not wired yet');
  const site = {
    zones: [{ id: 'z1', name: 'Yard', place: 'yard', strips: [0, 1], columns: [{ place: 'yard-a', name: 'Yard A', strips: [0] }, { place: 'yard-b', name: 'Yard B', strips: [1] }] }],
    places: [{ id: 'yard', name: 'Yard', zones: ['z1'], strips: [0, 1] }, { id: 'yard-a', name: 'Yard A', zones: ['z1'], strips: [0] }, { id: 'yard-b', name: 'Yard B', zones: ['z1'], strips: [1] }],
    strips: [
      { id: 's0', name: 'Yard A', place: 'yard-a', zone: 'z1', first: 0, last: 9, lights: 10, condition: 'not_wired' },
      { id: 'unassigned-s1', name: 'Yard B', place: 'yard-b', zone: 'z1', first: 10, last: 19, lights: 10, condition: 'working', unassigned: true },
    ],
    groups: [],
  } as unknown as Site;
  const rows = treeOf(site).zones.flatMap((z) => [z, ...z.children]);
  const by = (id: string) => rows.find((r) => r.id === id)!;
  assert.equal(by('yard-a').notWired, true, 'its condition: not wired');
  assert.equal(by('yard-b').notWired, false, 'a strip no controller feeds, working: no condition to say');
  for (const [k, v] of Object.entries(PLACES)) if (typeof v === 'string') assert.ok(!/controller|assigned/i.test(v), `PLACES.${k}: ${v}`);
});

// FX5c, WR7: every save on Places, when it is not done, says what was being done: only a move says "moved".
test('WR7: a Places save not done says what was being done; only a move says it moved', async () => {
  const { saveWords } = await import('./saveWords.ts');
  const refused = { kind: 'refused', code: 'changed', text: 'It changed on another screen.' } as const;
  const lost = { kind: 'unconfirmed' } as const;
  const table: [Parameters<typeof saveWords>[0], string, string][] = [
    ['group.make', 'The group was not made: It changed on another screen. Its name and places are still here, and Save group sends them again.', 'We couldn’t confirm the group was made. The groups show it if it was: if it is not there, close this and make it again.'],
    ['group.change', 'The group was not changed: It changed on another screen. Its name and places are still here, and Save group sends them again.', 'We couldn’t confirm the group was changed. The groups show it as it is kept. Its name and places are still here, and Save group sends them again.'],
    ['group.join', 'It was not added to the group: It changed on another screen.', 'We couldn’t confirm it was added to the group. The groups show what is kept.'],
    ['group.delete', 'The group was not deleted: It changed on another screen.', 'We couldn’t confirm the group was deleted. The groups show what is kept.'],
    ['rename', 'It was not renamed: It changed on another screen. What you typed is still here, and Save sends it again.', 'We couldn’t confirm it was renamed. The list shows the name that is kept. What you typed is still here, and Save sends it again.'],
    ['rename.config', 'Its name was not put back to the config’s: It changed on another screen.', 'We couldn’t confirm its name was put back to the config’s. The list shows the name that is kept.'],
    ['also', 'Its other names were not changed: It changed on another screen. What you typed is still here, and Save sends it again.', 'We couldn’t confirm its other names were changed. The list shows the names that are kept. What you typed is still here, and Save sends it again.'],
    ['move', 'It was not moved: It changed on another screen.', 'We couldn’t confirm it moved. The list shows what is kept now.'],
  ];
  for (const [action, no, unknown] of table) {
    assert.equal(saveWords(action, refused), no, `${action} refused`);
    assert.equal(saveWords(action, lost), unknown, `${action} not answered`);
    assert.equal(saveWords(action, { kind: 'done', reply: {} as never }), null, `${action} done`);
    if (action !== 'move') for (const out of [refused, lost, { kind: 'restarted' } as const]) assert.ok(!/\bmoved\b/.test(saveWords(action, out)!), `${action}: never "moved"`);
  }
});

// FX5c review 1, M4: no answer is first being checked, then known (api/known.ts): found saved says nothing (the
// editor finishes). Review 2, B3: not found is not known: a save that sets a thing keeps what was typed and Save; one
// that makes a new thing says where it shows if it was, and its form offers only to close.
test('M4: a save with no answer says it is checking, then what is known', async () => {
  const { saveWords } = await import('./saveWords.ts');
  assert.equal(saveWords('rename', { kind: 'checking' }), 'We couldn’t confirm it was renamed. Checking…');
  assert.equal(saveWords('rename', { kind: 'saved', things: [] }), null);
  assert.equal(saveWords('rename', { kind: 'not_known' }), 'We couldn’t confirm it was renamed. The list shows the name that is kept. What you typed is still here, and Save sends it again.');
  assert.equal(saveWords('group.delete', { kind: 'not_known' }), 'We couldn’t confirm the group was deleted. The groups show what is kept.');
  assert.equal(saveWords('timed.add', { kind: 'not_known' }), 'We couldn’t confirm the timed look was added. The list shows it if it was: if it is not there, close this and add it again.');
  assert.equal(saveWords('group.make', { kind: 'restarted' }), 'Glowstack restarted before it answered, so it isn’t known. The groups show it if it was: if it is not there, close this and make it again.');
  const { makes } = await import('./saveWords.ts');
  const all = ['timed.add', 'timed.change', 'timed.on', 'timed.off', 'timed.remove', 'locate', 'group.make', 'group.change', 'group.join', 'group.delete', 'rename', 'rename.config', 'also', 'move'] as const;
  assert.deepEqual(all.filter(makes), ['timed.add', 'group.make'], 'the two that make a new thing; the twelve others set one');
  assert.equal(saveWords('move', { kind: 'checking' }), 'We couldn’t confirm it moved. Checking…');
});

test('where a new group goes is what the server says, in the list’s words (FX6c, WT2)', () => {
  const site = (after: string, ids: string[]) => ({ groups: ids.map((id) => ({ id, name: id.toUpperCase(), places: [] })), new_group_after: after }) as unknown as Parameters<typeof newGroupWhere>[0];
  assert.deepEqual(newGroupWhere(site('', ['a', 'b'])), { after: null, words: 'first among the groups' });
  assert.deepEqual(newGroupWhere(site('a', ['a', 'b'])), { after: 'a', words: 'after A' });
  assert.deepEqual(newGroupWhere(site('b', ['a', 'b'])), { after: 'b', words: 'last among the groups' });
  assert.deepEqual(newGroupWhere(site('', [])), { after: null, words: 'first among the groups' });
});
