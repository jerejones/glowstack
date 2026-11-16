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
import { busy, chrome, commandAnswer, goto, holdAnswer, leave, paused, playwright, proxy, startGlowstack, within } from './harness.mjs';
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
  await goto(renamePage, gs.url + '/v2/', { waitUntil: 'load' });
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
      // Sent confirmed, as the person's yes to its question would be (the question itself, a 409, would be a page
      // error to the sweep; tryon.test.mjs reads the question).
      const step = await page.evaluate(() => window.glowstack.mine()?.undo_step);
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
      await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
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
    await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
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
    await goto(page, gs.url + '/v2/card', { waitUntil: 'load' });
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
    await leave(page, () => page.reload({ waitUntil: 'load' }));
    await within(page, 'after a reload with a redo and no undo, Redo is there', redo.waitFor({ timeout: 0 }));
  } finally {
    await ctx.close();
    await fetch(gs.url + `/api/v1/layers/${look}`, { method: 'DELETE' });
  }
});

// FX1b review 1, S1: what Tonight promises of its newest card, in one rendered read against the tab bar. At 100% text
// after one change (Undo alone), the newest card and its slider are whole above the tabs on the first screen (the
// picture gives up height down to its floor, fitStage). At the worst state (130% text, a look named at 60 characters
// on the site's longest-named place, Redo under Undo) the picture is at its floor and that cannot hold: the promise
// there is that nothing is cut under the tabs: the newest card's slider, scrolled into view, is clear of them, and the
// page's end clears them. Eyes up's Done and the card's Open, on screens that do not scroll, are on screen and on top
// at their centers in that worst state.
test("Tonight's newest card and its slider against the tab bar; Done and Open on screen, at 390 px", { skip, timeout: 3 * 60_000 }, async () => {
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const call = (path, method, body) => within(null, `${method} ${path}`, fetch(gs.url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => {
    const t = await r.text();
    assert.ok(r.ok, `${method} ${path}: ${r.status} ${t}`);
    return t ? JSON.parse(t) : {};
  }));
  const site = await get('/api/ui/v1/site');
  const place = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => b.name.length - a.name.length)[0];
  await call('/api/v1/presets/fx1b-s1', 'PUT', { name: 'Slow amber lanterns drifting along each fence after the rain', effect: 'solid', params: { color: '#ffb060' } });
  const look = (await call('/api/v1/layers', 'POST', { preset: 'fx1b-s1', target: place.id })).id;
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const open = async (path) => {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path} live, the look on`, page.waitForFunction((id) => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.looksOn().includes(id) && window.glowstack.ready(), look, { timeout: 0 }));
    };
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    // The newest card's slider and the tab bar, as drawn, in the page's coordinates now.
    const rects = () => page.evaluate(() => {
      const r = (e) => (e ? (({ top, bottom }) => ({ top: Math.round(top), bottom: Math.round(bottom) }))(e.getBoundingClientRect()) : null);
      const card = document.querySelector('ol li[data-look]');
      return { slider: r(card?.querySelector('input[type="range"], [role="slider"]') ?? null), tabs: r(document.querySelector('nav[data-tabs]')), stage: r(document.querySelector('section[data-house]')) };
    });
    // ready() is not a layout-settled signal (review 2, R2-M1): the picture's fit is applied from a ResizeObserver after
    // it. So the rectangles are read once the stage, the newest card and the tabs have held still for 8 frames running.
    const settled = () => within(page, "Tonight's picture and newest card settled", page.waitForFunction(() => new Promise((ok) => {
      const key = () => ['section[data-house]', 'ol li[data-look]', 'nav[data-tabs]'].map((q) => { const e = document.querySelector(q); return e ? Math.round(e.getBoundingClientRect().top) + ':' + Math.round(e.getBoundingClientRect().bottom) : '-'; }).join('|');
      let last = key(), still = 0, frames = 0;
      const f = () => {
        const k = key();
        still = k === last ? still + 1 : 0;
        last = k;
        if (still >= 8) ok(true);
        else if (++frames > 240) ok(false);
        else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }), null, { timeout: 0 }));
    // (a) 100% text, one change: Undo alone.
    await open('/v2/');
    assert.equal((await send('look.change', { look, settings: { brightness: 0.45 } })).kind, 'done');
    await within(page, 'Undo shown', page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }));
    await within(page, 'Tonight at rest', page.waitForFunction(() => window.glowstack.ready(), null, { timeout: 0 }));
    await settled();
    const a = await rects();
    console.log('S1 (a) 100%, Undo alone:', JSON.stringify(a));
    assert.ok(a.slider && a.tabs && a.slider.bottom <= a.tabs.top, `the newest card's slider whole above the tabs on the first screen: ${JSON.stringify(a)}`);
    // (b) 130% text, Redo under Undo.
    assert.equal((await send('look.change', { look, settings: { brightness: 0.55 } })).kind, 'done');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done');
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    await within(page, 'Undo and Redo shown', Promise.all([page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }), page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 })]));
    await within(page, 'Tonight at rest at 130%', page.waitForFunction(() => window.glowstack.ready(), null, { timeout: 0 }));
    await settled();
    const b = await rects();
    console.log('S1 (b) 130%, Undo and Redo, first screen:', JSON.stringify(b));
    await page.locator('ol li[data-look]').first().getByRole('slider').first().scrollIntoViewIfNeeded();
    await settled();
    const b2 = await rects();
    assert.ok(b2.slider.bottom <= b2.tabs.top, `scrolled into view, the newest card's slider is clear of the tabs: ${JSON.stringify(b2)}`);
    const end = await page.evaluate(() => {
      window.scrollTo(0, document.scrollingElement.scrollHeight);
      const tabs = document.querySelector('nav[data-tabs]').getBoundingClientRect().top;
      const last = [...document.querySelectorAll('main *')].filter((e) => e.matches('button, a, input, [role="slider"]')).map((e) => e.getBoundingClientRect().bottom);
      return { tabs: Math.round(tabs), lastControl: Math.round(Math.max(...last)) };
    });
    assert.ok(end.lastControl <= end.tabs, `the page's end clears the tabs: ${JSON.stringify(end)}`);
    // Done and Open, on screens that do not scroll, in that worst state.
    const onTop = (name) => page.getByRole(name.role, { name: name.name, exact: true }).first().evaluate((e) => {
      const r = e.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, top: !!hit && (hit === e || e.contains(hit)), rect: [Math.round(r.top), Math.round(r.bottom)] };
    });
    await open(`/v2/look/${look}/eyes-up`);
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    const stepBefore = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? null);
    await page.locator('[data-eyes-surface]').focus();
    await page.keyboard.press('ArrowDown');
    await page.evaluate(() => document.activeElement?.blur());
    // Read once this change's own step is in (T-corner): the session's Undo is a step other than the one before the
    // press, the Redo it discards is gone, and the row shows that Undo alone. Any Undo button is not enough: the row
    // appears at the press, with the previous step's Undo and the pending Redo until the change's state comes, two
    // buttons that pushed Done 14 px under the window (forced: slices/T-corner, "Eyes up's Done under the window").
    // That moment is no longer read here; it is the phone's thread's (FX1c), whose read holds Eyes up with Undo and
    // Redo both at 130% text and Done inside the window.
    await within(page, "Eyes up: its own change's Undo", page.waitForFunction((before) => {
      const m = window.glowstack.mine();
      const row = [...document.querySelectorAll('[data-undo] button')].map((b) => b.textContent.trim());
      return !!m && m.undo_step !== null && m.undo_step !== before && m.redo_step === null && row.length > 0 && row.every((t) => t.startsWith('Undo'));
    }, stepBefore, { timeout: 0 }));
    const done = await onTop({ role: 'button', name: 'Done' });
    assert.deepEqual([done.inside, done.top], [true, true], `Eyes up's Done on screen and on top: ${JSON.stringify(done)}`);
    await open('/v2/card');
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    await within(page, 'the card: Undo shown', page.locator('[data-undo] button').first().waitFor({ timeout: 0 }));
    const openLink = await onTop({ role: 'link', name: 'Open Glowstack' });
    assert.deepEqual([openLink.inside, openLink.top], [true, true], `the card's Open on screen and on top: ${JSON.stringify(openLink)}`);
  } finally {
    await ctx.close();
    await within(null, 'DELETE the look', fetch(gs.url + `/api/v1/layers/${look}`, { method: 'DELETE' }));
    await within(null, 'DELETE the preset', fetch(gs.url + '/api/v1/presets/fx1b-s1', { method: 'DELETE' }));
  }
});

// FX1b review 1, N3: rendered reads of P7, P40 and P39 at 390 px. P6 and P10 (a chosen place's ring in the picture) have
// no rendered read: it needs each light's place on the canvas, which the house does not give the page; they were looked
// at by eye (review 2, N2).
// P7: a look's list of places scrolled to its end keeps its top (title, Close and the line saying which form it is) on
// screen. P40: White pressed at the foot of a place's screen, the look it puts on lengthening the list above it, is
// still on screen once the list has it. P39: a place arrives as a sheet: a top edge, a handle, and a slide up that
// takes --dur-sheet with motion and none under reduced motion.
test('P7, P40 and P39 as drawn: a list keeps its top, a pressed quick light stays in view, a place is a sheet', { skip, timeout: 3 * 60_000 }, async () => {
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const site = await get('/api/ui/v1/site');
  const looksOn = (await get('/api/v1/layers')).layers ?? [];
  assert.ok(looksOn.length > 0, 'a look on the house');
  const place = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => a.name.length - b.name.length)[0];
  for (const motion of ['no-preference', 'reduce']) {
    const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true, reducedMotion: motion });
    try {
      const page = await ctx.newPage();
      const open = async (path) => {
        await goto(page, gs.url + path, { waitUntil: 'load' });
        await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.ready(), null, { timeout: 0 }));
      };
      // P39: the place's sheet.
      await open(`/v2/place/${encodeURIComponent(place.id)}`);
      const sheet = await page.locator('[data-place-actions]').evaluate((e) => {
        let s = e.parentElement;
        while (s && getComputedStyle(s, '::before').width !== '36px') s = s.parentElement;
        if (!s) return null;
        const c = getComputedStyle(s);
        return { edge: c.borderTopWidth, edgeColor: c.borderTopColor, handle: getComputedStyle(s, '::before').height, slide: c.transitionDuration, radius: c.borderTopLeftRadius };
      });
      assert.ok(sheet, 'the place is drawn in a sheet with a handle');
      assert.equal(sheet.edge, '1px', `a sheet's top edge: ${JSON.stringify(sheet)}`);
      assert.equal(sheet.handle, '5px', 'its handle');
      assert.equal(sheet.slide, motion === 'reduce' ? '0s' : '0.24s', `it slides up with motion, not under reduced motion (${motion}): ${JSON.stringify(sheet)}`);
      if (motion === 'reduce') continue;
      // P40: White pressed at the foot of the screen; the list above it grows; White still on screen.
      const white = page.getByRole('button', { name: new RegExp(`^White on `) }).first();
      await white.evaluate((e) => e.scrollIntoView({ block: 'end' }));
      // The looks on the place (folded past the newest two: FX1c, M4), as its list says how many.
      const rowsBefore = await page.evaluate(() => Number(document.querySelector('[data-looks]')?.dataset.looks ?? document.querySelectorAll('[data-look]').length));
      await white.click();
      await within(page, 'the list has the look White put on', page.waitForFunction((n) => Number(document.querySelector('[data-looks]')?.dataset.looks ?? document.querySelectorAll('[data-look]').length) > n, rowsBefore, { timeout: 0 }));
      // The keeping's own end (app/keepInView.ts marks the button while it keeps it in view, a second after the row
      // arrives): read before it, a correction still to come would be read as a failure (review 2, R2-M1).
      await within(page, "White's keeping ended", page.waitForFunction(() => { const w = [...document.querySelectorAll('button')].find((b) => /^White on /.test(b.getAttribute('aria-label') ?? '')); return !!w && !w.hasAttribute('data-keeping'); }, null, { timeout: 0 }));
      const after = await white.evaluate((e) => { const r = e.getBoundingClientRect(); const tabs = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? innerHeight; return { top: Math.round(r.top), bottom: Math.round(r.bottom), above: Math.round(tabs) }; });
      assert.ok(after.top >= 0 && after.bottom <= after.above, `White still on screen, above the tabs, once the list has its look: ${JSON.stringify(after)}`);
      // P7: a look's list of places, scrolled to its end: its top still on screen.
      await open(`/v2/look/${encodeURIComponent(looksOn[0].id)}/place`);
      const top = await page.evaluate(() => {
        const box = (e) => (e ? (({ top, bottom }) => ({ top: Math.round(top), bottom: Math.round(bottom) }))(e.getBoundingClientRect()) : null);
        for (const e of [document.scrollingElement, ...document.querySelectorAll('*')]) if (e && e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
        window.scrollTo(0, document.scrollingElement.scrollHeight);
        const sticky = [...document.querySelectorAll('*')].find((e) => getComputedStyle(e).position === 'sticky' && e.querySelector('button'));
        const close = sticky?.querySelector('button');
        const title = sticky?.querySelector('h1, h2, [data-heading]');
        return { sticky: box(sticky), close: box(close), title: box(title), form: sticky?.textContent.trim().slice(0, 80) ?? null, vh: innerHeight };
      });
      assert.ok(top.sticky && top.close && top.title, `the list's top, its Close and its title: ${JSON.stringify(top)}`);
      for (const k of ['sticky', 'close', 'title']) assert.ok(top[k].top >= 0 && top[k].bottom <= top.vh, `scrolled to its end, the list's ${k} is on screen: ${JSON.stringify(top)}`);
    } finally {
      await ctx.close();
    }
  }
});

// FX1b, WS47, WS48 and WS22 (the council's Workshop review): the row that hides owner tools says where This phone
// is, truly (at the top of Tonight, where its header draws it); one tap lands on Tonight, which says what happened and
// where to bring them back, with an Undo that does; and at a desk /device says the setting is a phone's.
test("hiding owner tools says where This phone is, says it on Tonight with an Undo; at a desk /device says it is a phone's", { skip, timeout: 2 * 60_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/workshop?tools=on', { waitUntil: 'load' });
    const row = page.getByRole('button', { name: /^Hide owner tools on this phone/ });
    await within(page, 'the Workshop on the phone, its row', row.waitFor({ timeout: 0 }));
    assert.match(await row.innerText(), /This phone, at the top of Tonight, brings the Workshop back/, 'the row says where This phone is');
    await row.click();
    const notice = page.getByText(/^Owner tools are hidden on this phone\. This phone, at the top of Tonight, brings them back\.$/);
    await within(page, 'Tonight, saying what happened', notice.waitFor({ timeout: 0 }));
    assert.equal(await page.getByRole('link', { name: 'Workshop' }).count(), 0, 'the Workshop tab hidden');
    // This phone is where the sentences say: in Tonight's header, above the picture of the house, once the picture (a
    // lazy part: its gray outline holds its place until it comes) is there to measure against.
    await within(page, "Tonight's picture", page.locator('section[data-house]').waitFor({ timeout: 0 }));
    const where = await page.evaluate(() => {
      const link = [...document.querySelectorAll('header a')].find((a) => a.textContent.trim() === 'This phone');
      const house = document.querySelector('section[data-house]');
      return link && house ? { link: Math.round(link.getBoundingClientRect().bottom), house: Math.round(house.getBoundingClientRect().top) } : null;
    });
    assert.ok(where && where.link <= where.house, `This phone at the top of Tonight: ${JSON.stringify(where)}`);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await within(page, 'the Workshop tab back', page.getByRole('link', { name: 'Workshop' }).waitFor({ timeout: 0 }));
    assert.equal(await notice.count(), 0, 'the notice gone once undone');
  } finally {
    await ctx.close();
  }
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await desk.newPage();
    await goto(page, gs.url + '/v2/device', { waitUntil: 'load' });
    const says = page.getByText(/^Owner tools are a setting of a phone/);
    await within(page, '/device at a desk says the setting is a phone\'s', says.waitFor({ timeout: 0 }));
    assert.equal(await page.getByText(/not built at the desk yet/).count(), 0, 'no promise of a desk setting');
  } finally {
    await desk.close();
  }
});

// FX1b review 2, R2-S1: the person first. The reviewer's schedule, forced: what the server sends the page held (the
// prefix proxy's hold, so the quick light's own request is answered but the state with its new row waits); White
// tapped; a finger put down and the page scrolled with it, the finger still down; then the held state let through, so
// the row arrives. The keeping gave way at the touch: it never keeps, and the page is not scrolled to bring White into view.
test('a quick light pressed, then the page touched before its row arrives: the page stays where the person put it', { skip, timeout: 2 * 60_000 }, async () => {
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const site = await get('/api/ui/v1/site');
  const place = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => a.name.length - b.name.length)[1];
  const px = await proxy(gs.url, '/prefix');
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, `${px.url}/prefix/v2/place/${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
    await within(page, 'the place, live', page.waitForFunction(() => window.glowstack?.ready() && window.glowstack.stamp() !== null, null, { timeout: 0 }));
    const white = page.getByRole('button', { name: /^White on / }).first();
    await white.evaluate((e) => e.scrollIntoView({ block: 'end' }));
    const rows = await page.evaluate(() => Number(document.querySelector('[data-looks]')?.dataset.looks ?? document.querySelectorAll('[data-look]').length)); // folded past two (FX1c, M4): the list's count
    const answered = page.waitForResponse((r) => r.url().endsWith('/do/quick_light'), { timeout: 0 });
    px.hold(); // what the server sends the page waits from here: the new row with it
    await white.tap();
    await within(page, 'the quick light answered', answered);
    // A finger down, the page scrolled up with it, the finger kept down.
    const cdp = await ctx.newCDPSession(page);
    const box = await page.evaluate(() => ({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.4) }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x, y: box.y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x, y: box.y + i * 30 }] });
    // Where White is on screen as the finger left the page, and every state its keeping takes from here: the row
    // arrives above what is on screen, so the browser's scroll anchoring moves scrollY by the row's height to keep
    // what is shown still (that is the person's view kept, not the keeping): what is read is where White is shown.
    const put = await page.evaluate(() => {
      const w = [...document.querySelectorAll('button')].find((b) => /^White on /.test(b.getAttribute('aria-label') ?? ''));
      window.__keepingStates = [w.getAttribute('data-keeping')];
      new MutationObserver(() => window.__keepingStates.push(w.getAttribute('data-keeping'))).observe(w, { attributes: true, attributeFilter: ['data-keeping'] });
      return Math.round(w.getBoundingClientRect().top);
    });
    px.unhold(); // the row arrives
    await within(page, 'the row arrived', page.waitForFunction((n) => Number(document.querySelector('[data-looks]')?.dataset.looks ?? document.querySelectorAll('[data-look]').length) > n, rows, { timeout: 0 }));
    // As long as a keeping would have kept it: the settle a keeping waits (its mark gone, then frames held still).
    await within(page, 'no keeping, and the page held still', page.waitForFunction(() => new Promise((ok) => {
      const w = [...document.querySelectorAll('button')].find((b) => /^White on /.test(b.getAttribute('aria-label') ?? ''));
      const at = () => Math.round(w.getBoundingClientRect().top);
      let last = at(), still = 0, frames = 0;
      const f = () => {
        still = at() === last && !w?.hasAttribute('data-keeping') ? still + 1 : 0;
        last = at();
        if (still >= 30) ok(true);
        else if (++frames > 300) ok(false);
        else requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    }), null, { timeout: 0 }));
    const after = await page.evaluate(() => ({ top: Math.round([...document.querySelectorAll('button')].find((b) => /^White on /.test(b.getAttribute('aria-label') ?? '')).getBoundingClientRect().top), states: window.__keepingStates }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(!after.states.includes('keeping'), `the keeping gave way at the touch and never kept: ${JSON.stringify(after.states)}`);
    // The row lays itself out above White, so White may go further down the page (that is layout, not the page taken);
    // what the person must never see is the page scrolled to bring White up into view (the reviewer's 610 to 969).
    assert.ok(after.top >= put - 2, `the page not scrolled to bring White into view: it was at ${put} as the finger left it, now ${after.top}`);
  } finally {
    await ctx.close();
    await px.close();
  }
});

// FX1c, PT17 (the phone's half): a card's "…" menu says, as its first line, which look it acts on: that look's name and
// its own dots (the colors the card draws). On Tonight at 390 px with the busy site's looks on, the newest card's
// menu opened: its heading is the menu's first line, says the look's name, and its mark's colors are the card's. Holds: the newest card, its menu opened by a tap. Does not hold: where the menu opens against its button,
// and whether it covers another card's name (the kit's, read in kit.test.mjs).
test("a card's menu names the look it acts on, with that look's own dots, as its first line (FX1c, PT17), at 390 px", { skip, timeout: 2 * 60_000 }, async () => {
  // A look of its own on top, from a preset the site's own looks use (a look made by an earlier case, from a preset with
  // no picture, has no colors for a card or a menu to draw): its card is the newest, read whatever came before.
  const layers = (await within(null, 'GET the looks on', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
  const from = layers.find((l) => /^busy-/.test(l.id)) ?? layers[0];
  const mine = await within(null, 'a look of its own', fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preset: from.preset, target: from.target }) }).then((r) => r.json()));
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
    await within(page, 'Tonight at rest', page.waitForFunction(() => window.glowstack?.ready() && window.glowstack.looksOn().length > 1, null, { timeout: 0 }));
    const card = page.locator(`ol li[data-look="${mine.id}"]`);
    await within(page, 'its card, with its colors', card.locator('[style*="--look"]').first().waitFor({ timeout: 0 }));
    const opener = card.getByRole('button', { name: /^More for / });
    const name = (await opener.getAttribute('aria-label')).replace(/^More for /, '');
    await within(page, 'the menu opened', opener.tap());
    const menu = page.getByRole('menu', { name: `More for ${name}` });
    await within(page, 'the menu drawn', menu.waitFor());
    const read = await page.evaluate(() => {
      const m = document.querySelector('[role="menu"]');
      const pop = m.closest('[data-trigger]');
      const head = pop.querySelector('[data-menu-heading]');
      const firstLine = [...pop.querySelectorAll('[data-menu-heading], [role="menuitem"]')][0];
      const mark = head?.querySelector('[style*="--look"]');
      return { heading: head?.textContent.trim() ?? null, first: firstLine === head, markLook: mark ? getComputedStyle(mark).getPropertyValue('--look').trim() : null };
    });
    // The card draws the look's colors in its brightness strip; the menu's mark is the same colors, as a ribbon.
    const cardLook = await card.evaluate((e) => getComputedStyle(e.querySelector('[style*="--look"]')).getPropertyValue('--look').trim());
    assert.equal(read.heading, name, `the menu's heading names the look it acts on: ${JSON.stringify(read)}`);
    assert.equal(read.first, true, 'the heading is the menu\'s first line');
    assert.ok(read.markLook && read.markLook === cardLook, `its mark is that look's own dots, the card's colors (${read.markLook} against ${cardLook})`);
    await within(page, 'Escape', page.keyboard.press('Escape'));
  } finally {
    await ctx.close();
    await within(null, 'its look taken off', fetch(gs.url + `/api/v1/layers/${mine.id}`, { method: 'DELETE' }));
  }
});

// FX1c, review 1, M3: a failure is said once, in the surface the person is using. On the phone at 390 px, Tonight with
// Undo and Redo both showing behind it, the Dimmers sheet open: a change on its lowest zone refused (commandAnswer,
// refuse). Read: the refusal's words are in an alert inside the open sheet, and hit-testing that alert's middle finds
// the alert itself (on top, not a row of the sheet nor anything under it). At a desk at 1440 px, the same refusal in
// the Dimmers popover: an alert holds the words, and it is what is on top at its middle. Holds: Dimmers at both.
// Does not hold: the other sheets (Stays on, the try-on's time sheet: the same surface, ClearRows), the screen's own
// dock (PT20's read, below).
test('a failure is said in the surface in use: the sheet over the screen, an alert at a desk (FX1c, review 1, M3)', { skip, timeout: 2 * 60_000 }, async () => {
  const refusal = { refuse: { code: 'conflict', text: 'Refused for this read.', fix: 'Try again.' } };
  const onTop = () => ([selector, w]) => {
    const alerts = [...document.querySelectorAll(selector)].filter((e) => e.textContent.includes(w));
    const a = alerts[0];
    if (!a) return null;
    const r = a.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { alerts: alerts.length, inSheet: !!a.closest('dialog[open]'), top: !!hit && (hit === a || a.contains(hit)), box: [Math.round(r.top), Math.round(r.bottom)], inner: innerHeight };
  };
  // The phone.
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
    await within(page, 'Tonight at rest', page.waitForFunction(() => window.glowstack?.ready() && window.glowstack.looksOn().length > 1, null, { timeout: 0 }));
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    const id = await page.locator('ol li[data-look]').first().getAttribute('data-look');
    for (const b of [0.42, 0.71]) assert.equal((await send('look.change', { look: id, settings: { brightness: b } })).kind, 'done');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done');
    await within(page, 'Undo and Redo both showing', Promise.all([page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }), page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 })]));
    await page.getByRole('button', { name: /^Dimmers/ }).first().click();
    const last = page.locator('dialog[open] li[data-zone]').last();
    await within(page, 'the Dimmers sheet', last.waitFor());
    const refused = await commandAnswer(page, 'dimmer.set', refusal);
    try {
      const slider = last.locator('input[type=range]');
      await slider.scrollIntoViewIfNeeded();
      await slider.focus();
      await page.keyboard.press('ArrowLeft');
      const said = await within(page, 'the refusal said in the sheet', page.waitForFunction(onTop(), ['[role="alert"]', 'Refused for this read.'], { timeout: 0 }).then((h) => h.jsonValue()));
      console.error(`M3, the phone's Dimmers sheet: ${JSON.stringify(said)}`);
      assert.ok(said && said.inSheet && said.top && said.box[0] >= 0 && said.box[1] <= said.inner, `the refusal is said inside the sheet, on top and in view: ${JSON.stringify(said)}`);
    } finally {
      await refused.stop();
    }
  } finally {
    await ctx.close();
  }
  // A desk.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await desk.newPage();
    await goto(page, gs.url + '/v2/dimmers', { waitUntil: 'load' });
    const row = page.locator('li[data-zone]').first();
    await within(page, "the desk's Dimmers", row.waitFor());
    const refused = await commandAnswer(page, 'dimmer.set', refusal);
    try {
      await row.locator('input[type=range]').focus();
      await page.keyboard.press('ArrowLeft');
      const said = await within(page, 'the refusal announced at the desk', page.waitForFunction(onTop(), ['[role="alert"]', 'Refused for this read.'], { timeout: 0 }).then((h) => h.jsonValue()));
      console.error(`M3, the desk's Dimmers: ${JSON.stringify(said)}`);
      assert.ok(said && said.top, `an alert holds the refusal at the desk, on top: ${JSON.stringify(said)}`);
    } finally {
      await refused.stop();
    }
  } finally {
    await desk.close();
  }
});

// FX1c, PT20: a change that did not take is seen at that moment. Tonight at 390 px with Undo and Redo both showing (two
// changes and an undo made through the server first); the next brightness change's answer lost through the harness
// (commandAnswer, lost: the server does it, the page is never told); the newest card's brightness moved by a key. Read:
// some text saying the change could not be confirmed has its box inside the window and above the tab bar, without a
// scroll. Holds: a card's brightness on Tonight with both rows showing. Does not hold: every other screen that sends a
// change (they draw the same Failed line, published to the same dock).
test('a change not confirmed is said in view, above the tab bar, with Undo and Redo showing (FX1c, PT20), at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
    await within(page, 'Tonight at rest', page.waitForFunction(() => window.glowstack?.ready() && window.glowstack.stamp() !== null && window.glowstack.looksOn().length > 1, null, { timeout: 0 }));
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    const id = await page.locator('ol li[data-look]').first().getAttribute('data-look');
    for (const b of [0.33, 0.66]) assert.equal((await send('look.change', { look: id, settings: { brightness: b } })).kind, 'done');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done');
    await within(page, 'Undo and Redo both showing', Promise.all([page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }), page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 })]));
    await commandAnswer(page, 'look.change', { lost: true });
    const slider = page.locator(`ol li[data-look="${id}"]`).getByRole('slider').first();
    await slider.focus();
    await page.keyboard.press('ArrowDown');
    const said = await within(page, 'the change said not confirmed, in view', page.waitForFunction(() => {
      const tabs = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? innerHeight;
      const lines = [...document.querySelectorAll('p')].filter((p) => /couldn.t confirm the change/.test(p.textContent));
      const seen = lines.map((p) => p.getBoundingClientRect()).filter((r) => r.height > 0 && r.top >= 0 && r.bottom <= tabs);
      return lines.length ? { lines: lines.length, inView: seen.length, tabs: Math.round(tabs) } : null;
    }, null, { timeout: 0 }).then((h) => h.jsonValue()));
    assert.ok(said.inView > 0, `the words are in view, above the tab bar, without a scroll: ${JSON.stringify(said)}`);
  } finally {
    await ctx.close();
  }
});

// FX1c, section 3 (PT2, PT3, PT19, PT31, PT10), with the Undo sweep's state: a change made through the server before
// each route is read, at 390x844 and 100% text, on the large fictional site with its twelve looks on.
// Reads: on Tonight, a place, the try-on, one light and both lists of places, each key entry's text is one line, its
// mark beside its words, and its box inside the key's and clear of every control (the key's rows are keyRows.test.ts's). On a place with one
// look on and an undo waiting, White's and Dark's boxes end above the tab bar's top; with that undo taken, so Redo
// shows, still. On a look's list of places as it opens (at rest: data-opening gone), no text's box crosses the pinned
// head's lower edge, and the whole rows in view under it are at least 11: 14 at ac6705a4 on this screen (measured by
// FX1c's probe, slices/FX1/fx1c-logs/s3-ac6705a4.log, from its screenshot), which had no pinned head; the head, 170
// px with P7's title, Close and line and PT12's ladder, is three of its 54 px rows. PT12: the ladder of the places
// that hold the look's place is in the head, in view, ending at Everything.
// Holds: these screens at 100% text. Does not hold: 130% text (White is below the fold there, the picture at its
// floor), a place with more looks than fold leaves room for (five: White at 927 px), the key's rows at other widths.
test('the key is whole entries; a place\'s quick lights on its first screen with Undo, then Redo; a list opens on a whole row (FX1c, section 3), at 390 px', { skip, timeout: 4 * 60_000 }, async () => {
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const site = await get('/api/ui/v1/site');
  const layers = (await get('/api/v1/layers')).layers ?? [];
  const tryRoute = (await listRoutes(gs.url)).find((r) => /\/try\?/.test(r));
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const open = async (path) => {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.ready() && !document.querySelector('[data-opening]'), null, { timeout: 0 }));
    };
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    await open('/v2/');
    let level = 0.4;
    const change = async (look) => assert.equal((await send('look.change', { look, settings: { brightness: (level += 0.03) } })).kind, 'done');
    await change(layers[0].id);
    // The key: each entry one line, inside the key, clear of every control.
    const key = async (where) => {
      await within(page, `${where}: the key drawn`, page.locator('ul[aria-label="Key"] li[data-key-entry]').first().waitFor({ timeout: 0 }));
      const k = await page.evaluate(() => {
        const ul = document.querySelector('ul[aria-label="Key"]');
        const kb = ul.getBoundingClientRect();
        const controls = [...document.querySelectorAll('button, a, input, [role="slider"]')].filter((c) => !ul.contains(c)).map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
        const meet = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        return [...ul.querySelectorAll('li[data-key-entry]')].map((li) => {
          const r = li.getBoundingClientRect();
          const words = [...li.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()) ?? li.querySelector('a')?.firstChild;
          const range = document.createRange();
          range.selectNodeContents(words ?? li);
          const rects = [...range.getClientRects()];
          const lines = new Set(rects.map((q) => Math.round(q.top))).size;
          // Its mark beside its words: level with their line, to their left.
          const m = li.querySelector('svg')?.getBoundingClientRect();
          const w = rects[0];
          const beside = !!m && !!w && m.right <= w.left + 1 && (m.top + m.bottom) / 2 >= w.top - 1 && (m.top + m.bottom) / 2 <= w.bottom + 1;
          return { t: li.textContent, lines, beside, inside: r.left >= kb.left - 1 && r.right <= kb.right + 1 && r.top >= kb.top - 1 && r.bottom <= kb.bottom + 1, clear: !controls.some((c) => meet(c, r)) };
        });
      });
      for (const e of k) assert.ok(e.lines === 1 && e.beside && e.inside && e.clear, `${where}: the key's "${e.t}" is one line, its mark beside its words, inside the key, clear of every control: ${JSON.stringify(k)}`);
      return k.length;
    };
    await key('Tonight');
    // A place with one look on it, read on the page itself (the place with the fewest lights that lists one look).
    let one = null;
    for (const p of site.places.filter((q) => !q.everything && q.lights > 0).sort((a, b) => a.lights - b.lights).slice(0, 12)) {
      await open(`/v2/place/${encodeURIComponent(p.id)}`);
      await within(page, `${p.id}: its looks measured`, page.waitForFunction(() => { const cs = [...document.querySelectorAll('[data-place-actions] [data-claim]')]; return cs.length > 0 && cs.every((c) => c.getAttribute('data-claim') !== 'checking'); }, null, { timeout: 0 }));
      if ((await page.locator('[data-place-actions] li[data-look]').count()) === 1) {
        one = p;
        break;
      }
    }
    assert.ok(one, 'a place with one look on it');
    await key('a place');
    const lookHere = await page.locator('[data-place-actions] li[data-look]').getAttribute('data-look');
    const quick = async (state) => {
      const at = await within(page, `${state}: the quick lights placed`, page.waitForFunction(() => {
        const b = (re) => [...document.querySelectorAll('button')].find((x) => re.test(x.getAttribute('aria-label') ?? ''))?.getBoundingClientRect();
        const w = b(/^White on /), d = b(/^Dark on /);
        const tabs = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top;
        if (!w || !d || !tabs) return null;
        // The state read (review 1, M2): every claim on the place returned at the house's version now (current, not
        // necessarily measured: "Checking… not known" is such a claim, and this read holds in it too), and the
        // picture's fit done for the layout they make (useFitStage's data-fit).
        const version = window.glowstack.version();
        const claims = [...document.querySelectorAll('[data-place-actions] [data-claim]')];
        if (!claims.length || claims.some((c) => c.getAttribute('data-claim') === 'checking' || (c.hasAttribute('data-version') && c.getAttribute('data-version') !== version))) return null;
        // The fit drawn for the layout as it stands (T-frame's witness; data-fit-at: measured where the page stands).
        if (!(() => { const el = document.querySelector('[data-fit-asked]'); if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false; const end = el.querySelector('[data-fit-end]'); const stage = el.querySelector('section[data-house]'); if (!end || !stage || !el.dataset.fitAt) return true; return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`; })()) return null;
        return { white: Math.round(w.bottom), dark: Math.round(d.bottom), tabs: Math.round(tabs), picture: Math.round(document.querySelector('canvas[role="img"]')?.getBoundingClientRect().height ?? 0) };
      }, null, { timeout: 0 }).then((h) => h.jsonValue()));
      console.error(`section 3, ${state}: ${JSON.stringify(at)}`);
      assert.ok(at.white <= at.tabs && at.dark <= at.tabs, `${state}: White and Dark end above the tab bar: ${JSON.stringify(at)}`);
    };
    await change(lookHere);
    await within(page, 'Undo showing', page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }));
    await open(`/v2/place/${encodeURIComponent(one.id)}`);
    await within(page, 'Undo showing as the sheet opens', page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }));
    await quick('one look on, an undo waiting');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) }, { confirm: true })).kind, 'done');
    await within(page, 'Redo showing', page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 }));
    await quick('one look on, Redo showing');
    // One light, the try-on, the house's list of places: the key.
    await open(`/v2/light/${one.spans[0][0]}`);
    await key('one light');
    if (tryRoute) {
      await open(tryRoute);
      await key('the try-on');
    }
    await open('/v2/places');
    await key("Tonight's list of places");
    // A look's list of places as it opens.
    await open(`/v2/look/${encodeURIComponent(layers[0].id)}/place`);
    const list = await page.evaluate(() => {
      const head = document.querySelector('[data-sheet] > div');
      const edge = head.getBoundingClientRect().bottom;
      const end = document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? innerHeight;
      const texts = [...document.querySelectorAll('main *')].filter((e) => !head.contains(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
      const crossing = texts.filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top < edge - 1 && r.bottom > edge + 1; }).map((e) => e.textContent.trim().slice(0, 40));
      const rows = [...document.querySelectorAll('[data-row-line]')].filter((l) => { const r = l.getBoundingClientRect(); return r.top >= edge - 1 && r.bottom <= end + 1; }).length;
      return { edge: Math.round(edge), crossing, rows, scrolled: Math.round(scrollY), opened: document.querySelector('ul[aria-label="Places"]')?.dataset.opened ?? null };
    });
    console.error(`section 3, a look's list as it opens: ${JSON.stringify(list)}`);
    assert.deepEqual(list.crossing, [], `no text crosses the head's lower edge as the list opens: ${JSON.stringify(list)}`);
    assert.ok(list.scrolled > 0, `it opened at the look's place, scrolled: ${JSON.stringify(list)}`);
    assert.ok(list.rows >= 11, `whole rows in view under the head: ${list.rows}, at least 11 (14 at ac6705a4, with no pinned head; the head is three rows)`);
    // PT12: the places that hold the look's place, nearest to Everything, in the head and in view.
    const ladder = await page.evaluate(() => {
      const head = document.querySelector('[data-sheet] > div');
      const group = head?.querySelector('[role="radiogroup"]');
      const r = group?.getBoundingClientRect();
      return group ? { rungs: [...group.querySelectorAll('[role="radio"]')].map((b) => b.textContent.trim()), inView: r.top >= 0 && r.bottom <= innerHeight } : null;
    });
    assert.ok(ladder && ladder.inView && ladder.rungs.length >= 2 && ladder.rungs.at(-1) === 'Everything', `the places that hold the look's place, in view above the rows: ${JSON.stringify(ladder)}`);
  } finally {
    await ctx.close();
  }
});

// FX1c, PT31 and PT34, at 390x844 with Undo and Redo both showing (two changes, the newest undone). PT34: on Tonight,
// a place and Manage looks, Undo's row is the next thing after the screen's own top row (its title, or its Close).
// PT31: with Dimmers open over Tonight, the sheet's top edge is at or above the rows' top or at or below their bottom
// (app/sheetEdge.ts; phone/ClearRows.tsx). Holds: these three screens and the Dimmers sheet. Does not hold: the other
// sheets wrapped the same way (Stays on over Adjust, the try-on's time sheet), Eyes up (Undo above Done: it has no
// top row), the dashboard card.
test('Undo directly under the top row (PT34); a sheet covers the Undo and Redo rows or clears them (PT31), at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const site = await within(null, 'GET the site', fetch(gs.url + '/api/ui/v1/site').then((r) => r.json()));
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const open = async (path) => {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.ready(), null, { timeout: 0 }));
    };
    await open('/v2/');
    await within(page, 'two looks on', page.waitForFunction(() => window.glowstack.looksOn().length > 1, null, { timeout: 0 }));
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    const id = await page.locator('ol li[data-look]').first().getAttribute('data-look');
    for (const b of [0.31, 0.62]) assert.equal((await send('look.change', { look: id, settings: { brightness: b } })).kind, 'done');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done');
    const both = () => within(page, 'Undo and Redo both showing', Promise.all([page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }), page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 })]));
    const place = site.places.find((p) => !p.everything && p.lights > 0);
    for (const path of ['/v2/', `/v2/place/${encodeURIComponent(place.id)}`, '/v2/looks/manage']) {
      await open(path);
      await both();
      const before = await page.evaluate(() => {
        const prev = document.querySelector('[data-undo]')?.previousElementSibling;
        return prev ? { tag: prev.tagName.toLowerCase(), heading: !!prev.querySelector('h1, h2, [data-heading]'), close: !!prev.querySelector('button[aria-label="Close"], a[aria-label="Close"]') } : null;
      });
      assert.ok(before && (before.heading || before.close), `${path}: Undo's row comes right after the screen's top row: ${JSON.stringify(before)}`);
    }
    // The sheet's edge, done (review 1, M2): its slide over and ClearRows' measure of the sheet as it stands changing
    // nothing (data-edge).
    const sheetAt = (where) => within(page, `the Dimmers sheet at rest, ${where}`, page.waitForFunction(() => {
      const panel = document.querySelector('dialog[open]')?.firstElementChild;
      const rows = [...document.querySelectorAll('[data-undo]')].filter((r) => !panel?.contains(r)).map((r) => r.getBoundingClientRect()).filter((r) => r.height > 0);
      if (!panel || !rows.length || getComputedStyle(panel).transform !== 'none' && getComputedStyle(panel).transform !== 'matrix(1, 0, 0, 1, 0, 0)') return null;
      const own = panel.querySelector('[data-clear-rows]');
      if (own?.getAttribute('data-edge') !== 'settled') return null;
      // Measured against the window and the rows as they stand now (data-edge-at), not before a resize.
      if (own.getAttribute('data-edge-at') !== `${innerHeight}|${Math.round(Math.min(...rows.map((r) => r.top)))}|${Math.round(Math.max(...rows.map((r) => r.bottom)))}`) return null;
      const v = { top: Math.round(panel.getBoundingClientRect().top), rowsTop: Math.round(Math.min(...rows.map((r) => r.top))), rowsBottom: Math.round(Math.max(...rows.map((r) => r.bottom))), natural: Math.round(panel.scrollHeight - (own ? parseFloat(getComputedStyle(own).paddingBottom) || 0 : 0)) };
      return v;
    }, null, { timeout: 0 }).then((h) => h.jsonValue()));
    const covers = (e, where) => assert.ok(e.top <= e.rowsTop || e.top >= e.rowsBottom, `${where}: the sheet's top edge covers the rows or clears them, never cuts them: ${JSON.stringify(e)}`);
    await open('/v2/dimmers');
    await both();
    const at844 = await sheetAt('844 px tall');
    console.error(`PT31, the Dimmers sheet over Undo and Redo, 844 px tall: ${JSON.stringify(at844)}`);
    covers(at844, '844 px tall');
    // A window as tall as puts the sheet's own top across the middle of the rows (on this site its list is long enough
    // that at 844 px it reaches its 88% and covers them anyway): it must grow to cover them, or clear them.
    const tall = Math.round(at844.natural + (at844.rowsTop + at844.rowsBottom) / 2);
    await page.setViewportSize({ width: WIDTHS[0].width, height: tall });
    const across = await sheetAt(`${tall} px tall`);
    console.error(`PT31, ${tall} px tall: ${JSON.stringify(across)}`);
    covers(across, `${tall} px tall`);
  } finally {
    await ctx.close();
  }
});

// PT31 when the rows come after the sheet (WP21): Tonight's Undo row comes once the screen's own topic has a step and
// its lazy part has loaded, so on a slow phone the Dimmers sheet can be drawn first. Forced: the row's part held until
// the sheet's content is in the page. The sheet must still fit its edge to the rows when they come: covered or
// cleared, measured against them (data-edge-at), never left as measured with no rows.
test('PT31 with the Undo and Redo rows arriving after the Dimmers sheet: the sheet fits its edge to them when they come, at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const open = async (path) => {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.ready(), null, { timeout: 0 }));
    };
    await open('/v2/');
    await within(page, 'two looks on', page.waitForFunction(() => window.glowstack.looksOn().length > 1, null, { timeout: 0 }));
    const send = (name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
    const id = await page.locator('ol li[data-look]').first().getAttribute('data-look');
    for (const b of [0.33, 0.66]) assert.equal((await send('look.change', { look: id, settings: { brightness: b } })).kind, 'done');
    assert.equal((await send('undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) })).kind, 'done');
    // The row's part held until the sheet's content is in the page (routing turns the cache off: it is asked again).
    const held = await holdAnswer(page, /\/assets\/UndoButton-[^/]*\.js$/);
    await goto(page, gs.url + '/v2/dimmers', { waitUntil: 'load' });
    await within(page, "the row's part asked for", held.arrived);
    // The screen at rest (its own content done, so nothing of the sheet resizes after), the sheet measured with no rows
    // under it (its edge-at ends "-"), and the rows not come: then they come, and nothing but their coming changes.
    await within(page, 'the sheet settled with no rows under it, the screen at rest, the rows not yet', page.waitForFunction(() => {
      const own = document.querySelector('dialog[open] [data-clear-rows]');
      return window.glowstack.ready() && own?.getAttribute('data-edge') === 'settled' && (own.getAttribute('data-edge-at') ?? '').endsWith('|-') && ![...document.querySelectorAll('[data-undo]')].some((r) => !r.closest('dialog'));
    }, null, { timeout: 0 }));
    await held.release();
    await within(page, 'Undo and Redo both showing', Promise.all([page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }), page.locator('[data-undo] button', { hasText: /^Redo: / }).waitFor({ timeout: 0 })]));
    const e = await within(page, 'the Dimmers sheet at rest, measured against the rows that came after it', page.waitForFunction(() => {
      const panel = document.querySelector('dialog[open]')?.firstElementChild;
      const rows = [...document.querySelectorAll('[data-undo]')].filter((r) => !panel?.contains(r)).map((r) => r.getBoundingClientRect()).filter((r) => r.height > 0);
      if (!panel || !rows.length || getComputedStyle(panel).transform !== 'none' && getComputedStyle(panel).transform !== 'matrix(1, 0, 0, 1, 0, 0)') return null;
      const own = panel.querySelector('[data-clear-rows]');
      if (own?.getAttribute('data-edge') !== 'settled') return null;
      if (own.getAttribute('data-edge-at') !== `${innerHeight}|${Math.round(Math.min(...rows.map((r) => r.top)))}|${Math.round(Math.max(...rows.map((r) => r.bottom)))}`) return null;
      return { top: Math.round(panel.getBoundingClientRect().top), rowsTop: Math.round(Math.min(...rows.map((r) => r.top))), rowsBottom: Math.round(Math.max(...rows.map((r) => r.bottom))) };
    }, null, { timeout: 0 }).then((h) => h.jsonValue()));
    console.error(`PT31, the rows after the sheet: ${JSON.stringify(e)}`);
    assert.ok(e.top <= e.rowsTop || e.top >= e.rowsBottom, `the sheet's top edge covers the rows or clears them, never cuts them: ${JSON.stringify(e)}`);
  } finally {
    await ctx.close();
  }
});

// FX1c, PT7: the mark that opens a place's strips, on Tonight's list of places at 390 px: a chevron to the side while
// closed and down while open (its spoken name says which), never "add", and drawn unlike the sheet's Close, a down
// arrow in a filled disc. Holds: the first place with strips. Does not hold: the look's and the try-on's lists (the
// same row, PlacePicker.tsx).
test("a place's strips open by a chevron, sideways then down, unlike Close (FX1c, PT7), at 390 px", { skip, timeout: 2 * 60_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/places', { waitUntil: 'load' });
    const toggle = page.getByRole('button', { name: /^Show the strips of / }).first();
    await within(page, 'a place with strips', toggle.waitFor());
    const name = (await toggle.getAttribute('aria-label')).replace(/^Show the strips of /, '');
    const look = (el) => el.evaluate((b) => ({ d: b.querySelector('svg path')?.getAttribute('d') ?? null, disc: getComputedStyle(b).backgroundColor, state: [...b.attributes].map((a) => a.name).filter((n) => n.startsWith('data-') || n.startsWith('aria-')).join(' ') }));
    const close = await look(page.getByRole('button', { name: 'Close' }).first());
    const closed = await look(toggle);
    await toggle.click();
    const opened = page.getByRole('button', { name: `Hide the strips of ${name}` });
    await within(page, 'the place opened', opened.waitFor());
    // At rest: the pointer away and no focus, so neither its hover nor its focus is read as its look.
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement?.blur());
    await within(page, 'its hover faded', page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 0 }));
    const open = await look(opened);
    console.error(`PT7: closed ${JSON.stringify(closed)}, open ${JSON.stringify(open)}, Close ${JSON.stringify(close)}`);
    assert.equal(closed.d, 'M9 18l6-6-6-6', `closed: a chevron to the side: ${JSON.stringify(closed)}`);
    assert.equal(open.d, 'M6 9l6 6 6-6', `open: a chevron down: ${JSON.stringify(open)}`);
    assert.notEqual(open.disc, close.disc, `open, it is not drawn as the sheet's Close (a filled disc): ${JSON.stringify({ open, close })}`);
  } finally {
    await ctx.close();
  }
});

// FX1c, PT21: a place is reached without reading the whole list, at 390 px. On a look's list as it opens (scrolled
// to the look's place): Search is in view in the pinned head, and one tap puts the keyboard's focus in the field, the
// field in view under the head; the line under the title says "or tap the house". On Tonight's list: a tap on a strip
// of the picture above it opens that strip's place, as Tonight's picture does. Holds: these two lists. Does not hold:
// the try-on's list (the same head and picture, PlacePicker.tsx), a search by another name (places.test.ts, D19).
test("a place by search in view, or by a tap on the house above the list (FX1c, PT21), at 390 px", { skip, timeout: 2 * 60_000 }, async () => {
  const layers = (await within(null, 'GET the looks on', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const open = async (path) => {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.ready() && !document.querySelector('[data-opening]'), null, { timeout: 0 }));
    };
    await open(`/v2/look/${encodeURIComponent(layers[0].id)}/place`);
    const search = page.getByRole('button', { name: 'Search places' });
    const before = await search.evaluate((b) => { const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, scrolled: scrollY }; });
    assert.ok(before.top >= 0 && before.bottom <= 844 && before.scrolled > 0, `Search is in view as the list opens, scrolled to the look's place: ${JSON.stringify(before)}`);
    assert.match(await page.locator('[data-sheet] > div').first().innerText(), /or tap the house/, 'the screen says the house can be tapped');
    await search.tap();
    const field = await within(page, 'the field focused', page.waitForFunction(() => {
      const input = document.activeElement;
      if (!(input instanceof HTMLInputElement) || !/Search places/.test(input.getAttribute('aria-label') ?? input.labels?.[0]?.textContent ?? '')) return null;
      const head = document.querySelector('[data-sheet] > div').getBoundingClientRect().bottom;
      const r = input.getBoundingClientRect();
      return r.top >= head - 1 && r.bottom <= innerHeight ? { top: Math.round(r.top), head: Math.round(head) } : null;
    }, null, { timeout: 0 }).then((h) => h.jsonValue()));
    console.error(`PT21: the field after one tap: ${JSON.stringify(field)}`);
    // Tonight's list: a strip on the picture, tapped.
    await open('/v2/places');
    await within(page, 'the picture drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn', null, { timeout: 0 }));
    const canvas = page.locator('[data-house] canvas');
    const box = await canvas.boundingBox();
    const at = await page.evaluate(([w, h]) => {
      for (let y = 8; y < h; y += 6) for (let x = 8; x < w; x += 6) {
        const p = window.glowstack.house().pick(x, y);
        if (p && p.strip !== null) return { x, y };
      }
      return null;
    }, [box.width, box.height]);
    assert.ok(at, 'a strip on the picture');
    await page.touchscreen.tap(box.x + at.x, box.y + at.y);
    await within(page, "the strip's place opened", page.waitForURL(/\/v2\/place\//, { timeout: 0 }));
  } finally {
    await ctx.close();
  }
});

// FX1c, PT38: a keyboard or switch user is not made to step through every row. On Tonight's list of places and a
// look's, at 390 px: the Tab stops inside the list, counted (every element in its Tab order: a tabIndex of 0 or more,
// not disabled, drawn), are one; then on Tonight's, the arrow keys: Down to the next row, Right on a place with strips
// opens them, Down reaches its first strip. The council's facts counted 44 Tab stops on such a list. Holds: these
// two lists on the large fictional site. Does not hold: the try-on's list (the same rows, PlacePicker.tsx).
test("a list of places is one Tab stop, its rows reached by the arrow keys (FX1c, PT38), at 390 px", { skip, timeout: 2 * 60_000 }, async () => {
  const layers = (await within(null, 'GET the looks on', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    const stops = () => page.evaluate(() => [...document.querySelectorAll('ul[aria-label="Places"] *')].filter((e) => e instanceof HTMLElement && e.tabIndex >= 0 && !e.hasAttribute('disabled') && e.getClientRects().length > 0 && (e.matches('button, a[href], input, select, textarea, [tabindex]'))).length);
    const counts = {};
    for (const path of ['/v2/places', `/v2/look/${encodeURIComponent(layers[0].id)}/place`]) {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      await within(page, `${path}: its rows`, page.locator('ul[aria-label="Places"] [data-row]').first().waitFor());
      counts[path] = await stops();
    }
    console.error(`PT38: Tab stops in each list: ${JSON.stringify(counts)}`);
    for (const [path, n] of Object.entries(counts)) assert.equal(n, 1, `${path}: the list is one Tab stop (${n})`);
    // The arrow keys, on Tonight's list.
    await goto(page, gs.url + '/v2/places', { waitUntil: 'load' });
    const rows = page.locator('ul[aria-label="Places"] [data-row]');
    await within(page, 'its rows', rows.first().waitFor());
    await rows.first().focus();
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-row') ?? null);
    const first = await focused();
    await page.keyboard.press('ArrowDown');
    const second = await focused();
    assert.ok(first && second && first !== second, `Down moves to the next row: ${first} then ${second}`);
    // A place with strips: focus it by the arrows, Right opens it, Down reaches its first strip.
    const withStrips = await page.evaluate(() => [...document.querySelectorAll('ul[aria-label="Places"] [data-row-line]')].find((l) => l.querySelector('button[aria-label^="Show the strips of"]'))?.querySelector('[data-row]')?.getAttribute('data-row') ?? null);
    assert.ok(withStrips, 'a place with strips');
    await page.keyboard.press('Home');
    assert.equal(await focused(), first, 'Home goes back to the first row');
    for (let i = 0; i < 60 && (await focused()) !== withStrips; i++) await page.keyboard.press('ArrowDown');
    assert.equal(await focused(), withStrips, 'the arrows reach the place with strips');
    await page.keyboard.press('ArrowRight');
    await within(page, 'its strips opened', page.locator('ul[aria-label="Places"] [data-row^="run:"]').first().waitFor());
    await page.keyboard.press('ArrowDown');
    assert.match((await focused()) ?? '', /^run:/, 'Down reaches its first strip');
  } finally {
    await ctx.close();
  }
});

// FX1c, PT29: no notice leaves one word alone on a line, and a name is not broken in its middle. At 390 px: on a
// look's list of places, the warm line's last line holds two words or more, and no word of the list's rows (names,
// second lines) is split across lines; on the place of the looks on the site, the same for its looks' names. Holds:
// these screens at 100% text. Does not hold: 130% text, other notices (the kit's own, the Notice of other screens).
test('no word alone on a notice\'s last line, no name broken mid-word (FX1c, PT29), at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const layers = (await within(null, 'GET the looks on', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
  const site = await within(null, 'GET the site', fetch(gs.url + '/api/ui/v1/site').then((r) => r.json()));
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  // Within el: the words split across two lines, and how many words its last line holds.
  const lines = (selector) => page.evaluate((selector) => {
    const out = { split: [], last: [] };
    for (const el of document.querySelectorAll(selector)) {
      const words = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        for (const m of n.textContent.matchAll(/\S+/g)) {
          const r = document.createRange();
          r.setStart(n, m.index);
          r.setEnd(n, m.index + m[0].length);
          const rects = [...r.getClientRects()].filter((q) => q.width > 0);
          if (new Set(rects.map((q) => Math.round(q.top))).size > 1) out.split.push(m[0]);
          if (rects.length) words.push(Math.round(rects.at(-1).top));
        }
      }
      const lastTop = Math.max(...words);
      if (words.length > 1) out.last.push(words.filter((t) => t === lastTop).length);
    }
    return out;
  }, selector);
  let page;
  try {
    page = await ctx.newPage();
    await goto(page, gs.url + `/v2/look/${encodeURIComponent(layers[0].id)}/place`, { waitUntil: 'load' });
    await within(page, 'the list at rest', page.waitForFunction(() => document.querySelector('[data-row-line]') && !document.querySelector('[data-opening]'), null, { timeout: 0 }));
    const warm = await lines('[data-sheet] > div:first-child p');
    const rows = await lines('[data-row-line]');
    console.error(`PT29: the warm line ${JSON.stringify(warm)}; the rows' split words ${JSON.stringify(rows.split)}`);
    assert.ok(warm.last.length > 0 && warm.last.every((n) => n >= 2), `the head's lines end with two words or more: ${JSON.stringify(warm)}`);
    assert.deepEqual(rows.split, [], 'no word of a row is split across lines');
    // A place with several looks on it: its looks' names.
    const place = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => a.lights - b.lights)[0];
    await goto(page, gs.url + `/v2/place/${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
    await within(page, 'its looks listed', page.locator('[data-place-actions] li[data-look]').first().waitFor());
    const names = await lines('[data-place-actions] li[data-look]');
    assert.deepEqual(names.split, [], `no look's name on ${place.id} is split across lines`);
  } finally {
    await ctx.close();
  }
});

// FX1c, PT30: on a try-on, "Not on the house yet" is not the smallest text on the screen. At 390 px, on the first
// try-on route: its font size against every drawn text's on the screen. Holds: that try-on at 100% text. Does not hold:
// the other try-on routes (the same heading, TryOn.tsx), 130% text.
test('"Not on the house yet" is not the smallest text on a try-on (FX1c, PT30), at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const route = (await listRoutes(gs.url)).find((r) => /\/try\?/.test(r));
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + route, { waitUntil: 'load' });
    const heading = page.getByRole('heading', { name: 'Not on the house yet' });
    await within(page, 'the try-on', heading.waitFor());
    const sizes = await page.evaluate(() => {
      const size = (e) => parseFloat(getComputedStyle(e).fontSize);
      const texts = [...document.querySelectorAll('main *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
      const h = [...document.querySelectorAll('h1, h2')].find((e) => e.textContent.trim() === 'Not on the house yet');
      return { heading: size(h), smallest: Math.min(...texts.map(size)) };
    });
    console.error(`PT30: ${JSON.stringify(sizes)}`);
    assert.ok(sizes.heading > sizes.smallest, `"Not on the house yet" is larger than the screen's smallest text: ${JSON.stringify(sizes)}`);
  } finally {
    await ctx.close();
  }
});

// FX1c, PT23 and PT33, on Tonight with the site's twelve looks at 390 px. PT23: the lines that carry state (the
// folded looks' state lines, the Dimmers rows' second lines) are at the small body size, 15 px at 100% text, and
// follow the text size (130% of it at 130%). PT33: the mark before the line under the house is centered on that line's
// first line of words. Holds: these lines. Does not hold: a full card's time left and its "who changed it" tag (the
// same class, Tonight.tsx; no card here has an end or a tag), the desk's Dimmers popover.
test("a line that carries state is one size up; the mark sits on the line's first line (FX1c, PT23, PT33), at 390 px", { skip, timeout: 2 * 60_000 }, async () => {
  for (const scale of [1, 1.3]) {
    const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
      await page.evaluate((s) => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
      await within(page, 'a state line and the line under the house', page.waitForFunction(() => document.querySelector('[data-line-state]') && document.querySelector('[data-part-dark]'), null, { timeout: 0 }));
      const at = await page.evaluate(() => {
        const size = (e) => parseFloat(getComputedStyle(e).fontSize);
        const line = document.querySelector('[data-part-dark]');
        const mark = line.querySelector('svg').getBoundingClientRect();
        const words = line.querySelector('span');
        const range = document.createRange();
        range.selectNodeContents(words);
        const first = range.getClientRects()[0];
        return { state: [...document.querySelectorAll('[data-line-state]')].map(size), mark: (mark.top + mark.bottom) / 2, first: [first.top, first.bottom] };
      });
      await goto(page, gs.url + '/v2/dimmers', { waitUntil: 'load' });
      await page.evaluate((s) => { document.documentElement.style.fontSize = `${s * 100}%`; }, scale);
      await within(page, "the Dimmers' rows", page.locator('li[data-zone] p span + span, li[data-zone] p > span:nth-child(2)').first().waitFor());
      const dimmers = await page.evaluate(() => [...document.querySelectorAll('li[data-zone] p > span:nth-child(2)')].map((e) => parseFloat(getComputedStyle(e).fontSize)));
      console.error(`PT23, PT33 at ${scale * 100}%: ${JSON.stringify({ ...at, dimmers })}`);
      const want = 15 * scale;
      for (const s of [...at.state, ...dimmers]) assert.ok(Math.abs(s - want) < 0.6, `a state line at ${want} px, at ${scale * 100}% text: ${JSON.stringify({ ...at, dimmers })}`);
      assert.ok(at.mark >= at.first[0] && at.mark <= at.first[1], `the mark centered on the first line of words: ${JSON.stringify(at)}`);
    } finally {
      await ctx.close();
    }
  }
});

// FX1c, PT34's second half: a down arrow closes what slid up and loses nothing; an X leaves a task. At 390 px, Adjust,
// Manage looks and More settings, whose Close is the down arrow, are drawn as sheets (a sheet's 36 px handle on the
// screen that holds the Close). Holds: those three. Does not hold: a place, a list of places and the light path
// (P39's read, above), the try-on's X.
test('a screen closed by the down arrow is a sheet (FX1c, PT34), at 390 px', { skip, timeout: 2 * 60_000 }, async () => {
  const layers = (await within(null, 'GET the looks on', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
  const ctx = await browser.newContext({ viewport: { width: WIDTHS[0].width, height: WIDTHS[0].height }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    for (const path of [`/v2/look/${encodeURIComponent(layers[0].id)}`, '/v2/looks/manage', `/v2/look/${encodeURIComponent(layers[0].id)}/more`]) {
      await goto(page, gs.url + path, { waitUntil: 'load' });
      const close = page.getByRole('button', { name: 'Close' }).first();
      await within(page, `${path}: its Close`, close.waitFor());
      const handle = await close.evaluate((b) => {
        for (let e = b.parentElement; e; e = e.parentElement) if (getComputedStyle(e, '::before').width === '36px') return true;
        return false;
      });
      assert.ok(handle, `${path}: closed by the down arrow, it is drawn as a sheet`);
    }
  } finally {
    await ctx.close();
  }
});

// FX1c, review 1, S3: at 320x844 with 130% text, Tonight's title is whole: one line, never "Tonigh" / "t"; the
// header reorganizes (This phone takes the next line). Holds: Tonight. Does not hold: other screens' titles.
test("Tonight's title is whole at 320 px with 130% text (FX1c, review 1, S3)", { skip, timeout: 2 * 60_000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    const title = page.locator('header h1, header [data-heading]').first();
    await within(page, "Tonight's title", title.waitFor());
    const read = await title.evaluate((h) => {
      const range = document.createRange();
      range.selectNodeContents(h);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      const header = h.closest('header').getBoundingClientRect();
      const controls = [...h.closest('header').querySelectorAll('a, button')].map((e) => e.getBoundingClientRect());
      return { text: h.textContent, lines, inside: controls.every((r) => r.left >= header.left - 1 && r.right <= innerWidth + 1) };
    });
    console.error(`S3: ${JSON.stringify(read)}`);
    assert.ok(read.lines === 1 && read.inside, `Tonight's title is one line and the header's controls in the window: ${JSON.stringify(read)}`);
  } finally {
    await ctx.close();
  }
});
