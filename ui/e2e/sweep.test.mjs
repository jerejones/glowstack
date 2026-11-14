// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sweep (plan 3.5; section 1, rule 4): every route scripts/routes.sh
// lists, on the large fictional site with its twelve standard looks on,
// at 390, 768, 1024 and 1440 px, at 100% and 130% text, with and without
// reduced motion, and at the edges near those widths (320, 899, 900,
// 1279, 1280, 1920), through measure.js's checks and the sweep's own
// (ui/e2e/sweep/inspect.mjs). Any finding fails it, and the failure is the
// report: each finding once, with the widths and settings it was seen at.
// And from what each load requested and first drew: three.js on the show editor's page only in the house's
// chunk, for its two pictures at a desk, and none at a phone's width; and the phone's
// one navigation named Tabs on Tonight at each phone width it loads.
//
//   SWEEP_ROUTES=look/*,looks   only these routes (scripts/routes.sh's paths,
//                               exact or a prefix ending in *), for the inner loop
//   SWEEP_OUT=path/sweep        also write path/sweep.md and .json
//   SWEEP_JOBS=n                pages measured at once (default: half the threads, 2 to 8 a server)
//
// It runs on Chromium only; scripts/check.sh's last line says WebKit was
// not run when Playwright has none. One server, so at most eight pages at
// once (MAX_PAGES), two to a browser (PAGES_PER_BROWSER; C2.6, C3.1): every
// browser is a GPU process and a share of the driver's memory, and a step
// with dozens of them alive at once froze the desktop of the machine it ran
// on.
//
// The second pass, on a dark house, is sweep-dark.test.mjs.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { listRoutes, sources } from '../tools/routes.ts';
import { busy, chrome, paused, playwright, startGlowstack, within } from './harness.mjs';
import { appExpect, readHeld } from './sweep/app.mjs';
import { named, threeHome } from '../tools/chunks.ts';
import { NO_BOOT, WIDTHS, filterRoutes, findings, markdown, report, sweep } from './sweep/sweep.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

const SERVERS = 1;
let gs, all = [], browser;
before(async () => {
  if (skip) return;
  all = await Promise.all(Array.from({ length: SERVERS }, () => startGlowstack()));
  for (const s of all) busy(s.url);
  gs = all[0];
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await Promise.all(all.map((s) => s.stop()));
});

test('every route passes the sweep at every width and setting', { skip, timeout: 15 * 60_000 }, async (t) => {
  // The lister reads this server's documents as they are: the look on with the longest name, and the owner tools hidden.
  const listed = await listRoutes(gs.url);
  for (const r of ['/v2/look/busy-01', '/v2/?tools=off', '/v2/device?tools=off']) assert.ok(listed.includes(r), `routes.sh lists ${r}`);
  const routes = filterRoutes(listed, process.env.SWEEP_ROUTES);
  for (const s of all) assert.deepEqual(filterRoutes(await listRoutes(s.url), process.env.SWEEP_ROUTES), routes, 'every server shows the same site');
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  const result = await sweep(browser, all.map((s) => s.url), routes, { boots: NO_BOOT, expect: appExpect(site, '/v2/', (await sources(gs.url)).looks) }); // sweep.mjs, BOOT: why none
  if (process.env.SWEEP_OUT) {
    writeFileSync(process.env.SWEEP_OUT + '.md', markdown(result));
    writeFileSync(process.env.SWEEP_OUT + '.json', JSON.stringify(result, null, 2));
  }
  assert.ok(result.loads.some((l) => l.screens.length), 'the sweep measured no screen');
  // For the runner (run.mjs, account): the routes the server listed, those chosen and those measured.
  const measured = [...new Set(result.loads.filter((l) => l.screens.length).map((l) => l.route))];
  t.diagnostic('glowstack: sweep ' + JSON.stringify({ listed, routes, measured }));
  const text = report(result);
  console.log(text);
  assert.equal(findings(result).length, 0, '\n' + text);
  // three.js comes only with the house (the deleted shells case). The show editor draws two houses at a desk
  // (WP20, T1: both pictures draw the show's rehearsal), so there its page requests the house's chunk and no
  // other script the build's inventory places three.js in; below a desk's width it draws no picture and
  // requests none. The inventory is tools/chunks.ts's,
  // run in every check: it reads every script the build emitted, at any depth and with any script extension,
  // fails on one it cannot classify, and holds that a script bearing three.js (the deleted case's markers) is
  // at threeHome and nowhere else (review 10, finding 3). Here each requested script's path from the mount
  // is put to threeHome; no body is read, so what this reads is what the route's record holds (review 9,
  // finding 7). Each load's scripts are its own (measureLoad). At a desk the editor's own chunk must be among
  // them: the record is of the editor.
  const editor = result.loads.filter((l) => /^\/v2\/shows\/[^/?]+$/.test(l.route));
  if (routes.some((r) => /^\/v2\/shows\//.test(r))) assert.ok(editor.length, 'the sweep loaded the show editor');
  const fromMount = (path) => path.split('?')[0].replace(/^\/v2\//, '');
  const three = [];
  for (const l of editor) {
    if (l.width >= 900 && !l.scripts.some((s) => named(fromMount(s).split('/').pop(), 'ShowEditor'))) three.push(`${l.route} at ${l.width} px: no ShowEditor chunk among ${l.scripts.length} scripts`);
    const homes = l.scripts.filter((s) => threeHome(fromMount(s)));
    if (l.width < 900) for (const s of homes) three.push(`${l.route} at ${l.width} px: ${s}, where the build's inventory places three.js, with no picture drawn`);
    if (l.width >= 900 && !homes.length) three.push(`${l.route} at ${l.width} px: no house chunk among ${l.scripts.length} scripts, with two pictures to draw`);
  }
  assert.deepEqual(three, [], 'three.js on the show editor\'s page only in the house\'s chunk, and only at a desk');
  // The phone's one navigation landmark named Tabs, on Tonight as each fresh load at a phone's width first drew
  // it (the deleted shells case loaded at each width; review 9, finding 1). The sweep loads at 390 and 768; 320
  // and 899 are its edges, reached by resizing a load, so a fresh mount there is not read (the ledger says so).
  const tonight = result.loads.filter((l) => l.route === '/v2/' && l.width < 900 && !l.boot);
  if (routes.includes('/v2/')) assert.deepEqual(tonight.map((l) => l.width).sort((a, b) => a - b), [390, 768], 'Tonight loaded fresh at 390 and 768');
  for (const l of tonight) assert.deepEqual([l.landmarks?.navigation, l.landmarks?.['navigation:Tabs']], [1, 1], `Tonight loaded at ${l.width} px: [navigation landmarks, named Tabs] by Playwright's role and name, not one and one`);
});

// FX1b: every screen that shows Undo, read at its words' worst (E-words review 2, N1): a look named with the most
// a name may have (60 characters) on a place renamed to the most a place's name may have (40), both invented, and
// read in three states, each made by the page's own session (through the server: window.glowstack.send) before the
// screen is measured: after a change ("Undo: … changed: Brightness …"); after an undo that asked first, because
// another source changed the look since, and was confirmed, so Redo says what it will apply; and after that redo,
// so Undo says what the redo did. On Eyes up, whose Undo comes only with a change made there (FX1's D5), the change
// is one key on its surface. At 390 px, at 100% and 130% text with and without reduced motion, every check of the
// sweep and reach's (sweep.mjs): no control past the screen's or its card's edge, none under another at its center,
// the words not cut. The screens are the code's: Tonight, a place, one light, Manage looks, Eyes up and the
// dashboard card (every phone screen that draws app/UndoButton.tsx). A label has no fixed bound (E-words), so the
// row copes by its own rule (UndoButton's Fitted and undoing.ts's fitLabel).
test('every screen that shows Undo, its words at their longest, after a change, a confirmed inexact undo and its redo, at 390 px', { skip, timeout: 10 * 60_000 }, async () => {
  // Every raw request and every send is bounded and named (within; FX1b review 1, M2).
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const before = await get('/api/ui/v1/site');
  const longest = before.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => b.name.length - a.name.length)[0];
  const NAME = 'Slow amber lanterns drifting along each fence after the rain';
  const PLACE = 'Lantern walk beside the old cedar hedges';
  assert.deepEqual([NAME.length, PLACE.length], [60, 40], 'the longest names a look and a place may have');
  const put = (path, method, body) => within(null, `${method} ${path}`, fetch(gs.url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => {
    const text = await r.text();
    assert.ok(r.ok, `${method} ${path}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : {};
  }));
  // The rename is a screen's command, sent from a page of its own kept open to the end, which takes it back by its
  // own Undo: a rename back could not, since the site's own longest name may be longer than a rename allows.
  const renamer = await browser.newContext();
  const renamePage = await renamer.newPage();
  await renamePage.goto(gs.url + '/v2/', { waitUntil: 'load' });
  await renamePage.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null, null, { timeout: 20_000 });
  const renamed = await within(renamePage, 'the rename answered', renamePage.evaluate(([place, n]) => window.glowstack.send('place.rename', { place, name: n }), [longest.id, PLACE]));
  assert.equal(renamed.kind, 'done', `the place was renamed: ${JSON.stringify(renamed)}`);
  await put('/api/v1/presets/fx1b-longest', 'PUT', { name: NAME, effect: 'solid', params: { color: '#ffb060' } });
  const look = (await put('/api/v1/layers', 'POST', { preset: 'fx1b-longest', target: longest.id })).id;
  const site = await get('/api/ui/v1/site');
  const pixel = longest.spans[0][0];
  const routes = ['/v2/', `/v2/place/${encodeURIComponent(longest.id)}`, `/v2/light/${pixel}`, '/v2/looks/manage', `/v2/look/${look}/eyes-up`, '/v2/card'];
  // Each prepared load sets a brightness of its own: the same value again would change nothing and leave nothing to undo.
  let nth = 0;
  const prepare = (state) => async (page, route) => {
    const level = 0.4 + (nth++ % 25) / 100;
    await page.waitForFunction(() => window.glowstack?.session() && window.glowstack.looksOn().length > 0, null, { timeout: 20_000 });
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    if (route.endsWith('/eyes-up')) {
      await page.locator('[data-eyes-surface]').focus();
      await page.keyboard.press('ArrowDown');
      // The state is after a change, not the surface held by the keyboard: its focus ring is not part of it.
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForFunction(() => window.glowstack.mine()?.undo_step, null, { timeout: 20_000 });
    } else {
      const out = await send('look.change', { look, settings: { brightness: level } });
      assert.equal(out.kind, 'done', `the change was made: ${JSON.stringify(out)}`);
    }
    if (state !== 'changed') {
      // Another source changes the look since: the undo asks first, and is confirmed; Redo then applies that value.
      await put(`/api/v1/layers/${look}`, 'PATCH', { params: { brightness: 0.93 - (nth % 25) / 100 } });
      const step = await page.evaluate(() => window.glowstack.mine()?.undo_step);
      const asked = await send('undo', { step });
      assert.equal(asked.code, 'needs_confirm', `the undo asked first: ${JSON.stringify(asked)}`);
      const undone = await send('undo', { step }, { confirm: true });
      assert.equal(undone.kind, 'done', `the undo was confirmed: ${JSON.stringify(undone)}`);
      await page.waitForFunction(() => window.glowstack.mine()?.redo_step, null, { timeout: 20_000 });
      if (state === 'redone') {
        const redo = await send('redo', { step: await page.evaluate(() => window.glowstack.mine()?.redo_step) });
        assert.equal(redo.kind, 'done', `the redo was made: ${JSON.stringify(redo)}`);
      }
    }
    await page.locator('[data-undo] button').first().waitFor({ timeout: 20_000 });
    if (state === 'redo') await page.getByRole('button', { name: /^Redo: / }).waitFor({ timeout: 20_000 });
    // What the change set moving (a screen's own response to it) has finished before anything is measured.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 20_000 });
  };
  try {
    // One load at a time (jobs: 1): every page changes the one look, so a page's preparation and its whole read are
    // done before the next page's begin; concurrent, one page's change crossed another's undo, rightly answered
    // needs_confirm (FX1b review 1, M2).
    for (const state of ['changed', 'redo', 'redone']) {
      const result = await sweep(browser, gs.url, routes, { widths: [WIDTHS[0]], edges: false, boots: NO_BOOT, expect: appExpect(site, '/v2/', (await sources(gs.url)).looks), prepare: prepare(state), jobs: 1 });
      const text = report(result);
      console.log(`${state}:\n${text}`);
      assert.equal(findings(result).length, 0, `${state}:\n` + text);
    }
    // "Undone: …" says the full form, with the place, for a few seconds after a press (FX1's D14): read with the
    // page's clock stopped, at 390 px and 130% text, its words whole and its row the height Undo's was.
    const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
      await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
      await page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.looksOn().length > 0, null, { timeout: 20_000 });
      const out = await within(page, 'the change answered', page.evaluate((id) => window.glowstack.send('look.change', { look: id, settings: { brightness: 0.37 } }), look));
      assert.equal(out.kind, 'done', `the change was made: ${JSON.stringify(out)}`);
      const full = await page.evaluate(() => window.glowstack.mine()?.undo_full);
      assert.ok(full.includes(NAME) && full.includes(PLACE), `the full form names the look and the place: ${full}`);
      const row = page.locator('[data-undo]');
      await page.getByRole('button', { name: /^Undo: / }).waitFor({ timeout: 20_000 });
      const whole = (b) => [...b.querySelectorAll('span')].every((w) => w.scrollWidth <= w.clientWidth + 1 && w.scrollHeight <= w.clientHeight + 1);
      const height = await row.evaluate((e) => e.getBoundingClientRect().height);
      const undone = await paused(page, async () => {
        await page.getByRole('button', { name: /^Undo: / }).click();
        const b = page.getByRole('button', { name: /^Undone: / });
        await within(page, 'Undone said', b.waitFor({ timeout: 0 }));
        return { words: await b.innerText(), whole: await b.evaluate(whole), height: await row.evaluate((e) => e.getBoundingClientRect().height), inside: await b.evaluate((e) => e.getBoundingClientRect().right <= innerWidth) };
      }, { live: true });
      console.log('Undone at 390 px, 130% text:', JSON.stringify(undone));
      assert.deepEqual([undone.whole, undone.inside], [true, true], `"Undone" is whole and on the screen: ${JSON.stringify(undone)}`);
      assert.ok(undone.height <= height + 1, `"Undone" keeps Undo's row height or less (${undone.height} > ${height})`);
    } finally {
      await ctx.close();
    }
  } finally {
    await within(null, 'DELETE the look', fetch(gs.url + `/api/v1/layers/${look}`, { method: 'DELETE' }));
    await within(null, 'DELETE the preset', fetch(gs.url + '/api/v1/presets/fx1b-longest', { method: 'DELETE' }));
    const back = await within(renamePage, 'the rename taken back', renamePage.evaluate((step) => window.glowstack.send('undo', { step }, { confirm: true }), renamed.reply.undo_step));
    await renamer.close();
    assert.equal(back.kind, 'done', `the rename was taken back: ${JSON.stringify(back)}`);
  }
});

// FX1b (review 1, M3): on the lit house, the try-on routes read on purpose in their held state, at 390 px, every
// setting, the lock kept through the reads (sweep/app.mjs, readHeld; sweep-dark.test.mjs reads them on a dark house).
test('the try-on routes with their seed held, at 390 px', { skip, timeout: 5 * 60_000 }, async () => {
  const routes = (await listRoutes(gs.url)).filter((r) => /\/try\?/.test(r));
  assert.ok(routes.length > 0, 'the routes list try-ons');
  const held = [];
  for (const route of routes) held.push(await readHeld(browser, gs.url, route));
  for (const r of held) for (const x of r.reads) {
    const at = `${r.route} at ${x.setting.text * 100}% text, motion ${x.setting.motion}`;
    assert.ok(x.held, `${at}: Put on and Raise drawn disabled at the read itself`);
    assert.deepEqual(x.low.map((l) => `"${l.text}" ${l.ratio} to 1 (${l.color} on ${l.on})`), [], `${at}: every text readable while held`);
  }
});

// A held press on the phone's Redo does what Redo showed at its down (decision 34; the desk's read is FX2's, B4):
// the page's session makes three changes and undoes the newest, so Redo offers it; the pointer held on Redo, an older
// step is undone, so Redo offers another; the release names the step pressed, which the server refuses since it is
// no longer the newest. Never the step offered since. The same holds for Undo (the same button, its offer the step).
test("the phone's Redo, held while what it offers changes, sends the step pressed", { skip, timeout: 2 * 60_000 }, async () => {
  const look = (await (await fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: (await (await fetch(gs.url + '/api/ui/v1/site')).json()).places.find((p) => !p.everything && p.lights > 0).id, params: { color: '#40a0ff' } }) })).json()).id;
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
    await within(page, 'the page live, the look on', page.waitForFunction((id) => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.looksOn().includes(id), look, { timeout: 0 }));
    const send = (name, args, opts) => page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]);
    // Three changes: after the two undos below an older step is still offered, so Undo stays and Redo stays under the
    // held pointer (were Undo to go, Redo would move up from under it, and a release off it presses nothing).
    for (const b of [0.27, 0.31, 0.62]) assert.equal((await send('look.change', { look, settings: { brightness: b } })).kind, 'done', `the change to ${b}`);
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done', 'the newer change undone');
    const redo = page.locator('[data-undo] button', { hasText: /^Redo: / });
    await within(page, 'Redo offered, its answer taken', redo.and(page.locator(':not([data-pending])')).waitFor({ timeout: 0 }));
    const pressed = await page.evaluate(() => window.glowstack.mine().redo_step);
    const bodies = [];
    const onRedo = (r) => r.method() === 'POST' && r.url().endsWith('/do/redo') && bodies.push(JSON.parse(r.postData() ?? '{}'));
    page.on('request', onRedo);
    try {
      const box = await redo.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      // An older step undone under the held pointer: Redo now offers it.
      assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done', 'the older change undone');
      await within(page, 'Redo offers another step under the held pointer', page.waitForFunction((st) => { const m = window.glowstack.mine(); return !!m?.redo_step && m.redo_step !== st; }, pressed, { timeout: 0 }));
      const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/do/redo'), { timeout: 0 });
      await page.mouse.up();
      await within(page, 'the release sent its redo', sent);
      assert.equal(bodies.length, 1, 'one redo sent');
      assert.equal(bodies[0].step, pressed, `the release names the step pressed, never the one offered since (${JSON.stringify(bodies)})`);
    } finally {
      page.off('request', onRedo);
    }
  } finally {
    await ctx.close();
    await fetch(gs.url + `/api/v1/layers/${look}`, { method: 'DELETE' });
  }
});

// FX1b review 1, M4: on the dashboard card, the only step undone, the row stays: "Undone" said, then Redo offered;
// and opened again with a redo and no undo (a reload), Redo is there. The other parents mount the row by the same rule
// (app/undoRow.ts): a place and a light always, Tonight and Manage looks from its first word on, Eyes up after a
// change made there (D5).
test('the card keeps its Undo row after its only step is undone: Undone, then Redo, and Redo again after a reload', { skip, timeout: 2 * 60_000 }, async () => {
  const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  const look = (await (await fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: site.places.find((p) => !p.everything && p.lights > 0).id, params: { color: '#60c0a0' } }) })).json()).id;
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await page.goto(gs.url + '/v2/card', { waitUntil: 'load' });
    await within(page, 'the card live, the look on', page.waitForFunction((id) => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.looksOn().includes(id), look, { timeout: 0 }));
    const out = await within(page, 'the first change answered', page.evaluate((id) => window.glowstack.send('look.change', { look: id, settings: { brightness: 0.41 } }), look));
    assert.equal(out.kind, 'done', `the change: ${JSON.stringify(out)}`);
    const undo = page.locator('[data-undo] button', { hasText: /^Undo: / });
    await within(page, 'Undo offered, its answer taken', undo.and(page.locator(':not([data-pending])')).waitFor({ timeout: 0 }));
    const said = await paused(page, async () => {
      await undo.click();
      const done = page.locator('[data-undo] button', { hasText: /^Undone: / });
      await within(page, '"Undone" said after the only step', done.waitFor({ timeout: 0 }));
      return done.innerText();
    }, { live: true });
    assert.match(said, /^Undone: /, 'the row says what it undid');
    const redo = page.locator('[data-undo] button', { hasText: /^Redo: / });
    await within(page, 'Redo offered after the only step is undone', redo.waitFor({ timeout: 0 }));
    assert.equal(await page.locator('[data-undo] button', { hasText: /^Undo: / }).count(), 0, 'no undo left');
    await page.reload({ waitUntil: 'load' });
    await within(page, 'after a reload with a redo and no undo, Redo is there', redo.waitFor({ timeout: 0 }));
  } finally {
    await ctx.close();
    await fetch(gs.url + `/api/v1/layers/${look}`, { method: 'DELETE' });
  }
});
