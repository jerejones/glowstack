// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Jobs E2, E5 and E8 on the phone (slice P5), against the fake controllers
// of the large site:
//
//   E2  tap a strip on Tonight's house, then White: it is lit, for 10
//       minutes, in two taps. Tapping it again widens the place.
//   E5  "Take off here" takes a look off one place and leaves it on the
//       rest.
//   E8  after that, the place shows what was underneath, not dark.
//
// And the list of places does the same by keyboard alone: Places, a
// search, a row, a strip opened under its place, its Light field, White.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, playwright, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, site, probe;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
const looks = () => probe.get('house')?.looks ?? [];
const until = async (fn, what, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  assert.fail(`timed out: ${what}`);
};

before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true });
  site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
  probe = await topics(gs.url);
  browser = await chrome(pw);
});
after(async () => {
  probe?.close();
  await browser?.close();
  await gs?.stop();
});

/** shown is the color a fake shows at a strip's middle. */
async function shown(strip) {
  const c = site.controllers[strip.controller];
  const res = await fetch(`http://127.0.0.1:${gs.fakeBase + strip.controller}/frame`);
  const ch = Number(res.headers.get('X-Channels')) || 3;
  const b = new Uint8Array(await res.arrayBuffer());
  const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
  return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0, ch === 4 ? (b[o + 3] ?? 0) : 0];
}
// White by hue, not by level: the large site's power limit holds a strip of white well down.
const white = ([r, g, b, w]) => w > 20 || (r > 20 && g > 20 && b > 20 && Math.max(r, g, b) < 1.6 * Math.min(r, g, b));
const blue = ([r, g, b]) => b > 30 && b > 2 * r && b > 1.5 * g;
const red = ([r, g, b]) => r > 30 && r > 2 * g && r > 2 * b;

async function phone(path = '') {
  const ctx = await browser.newContext(VIEWPORTS[0]);
  const page = await ctx.newPage();
  await page.goto(gs.url + '/v2/' + path, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  return { ctx, page };
}
const diag = (page, fn, arg) => page.evaluate(([src, a]) => new Function('d', 'a', `return (${src})(d, a)`)(window.glowstack.house(), a), [fn.toString(), arg]);
const mid = (s) => Math.floor((s.first + s.last) / 2);

/** clearStrip is a working strip (a porch one if any stands clear) whose middle is on screen, nearer a tap there than any other strip's light. */
async function clearStrip(page) {
  await page.waitForFunction(() => window.glowstack?.house()?.state === 'drawn', null, { timeout: 30_000 });
  const geo = await page.evaluate(async () => {
    const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
    const v = new DataView(await r.arrayBuffer());
    const n = v.getUint32(8, true);
    const out = [];
    for (let i = 0; i < n; i++) out.push([v.getFloat32(16 + i * 16, true), v.getFloat32(20 + i * 16, true), v.getFloat32(24 + i * 16, true), v.getUint16(28 + i * 16, true)]);
    return out;
  });
  const screen = await diag(page, (d, pts) => d.project(pts.map((p) => [p[0], p[1], p[2]])), geo);
  const unstarted = new Set(['shed-side', 'tower-top', 'hoops']); // examples/fictional-large/fake/fakewled.flags
  const room = (i) => {
    const p = screen[mid(site.strips[i])];
    if (!p?.visible) return 0;
    let best = Infinity;
    for (let k = 0; k < geo.length; k++) if (geo[k][3] !== i && screen[k]?.visible) best = Math.min(best, Math.hypot(screen[k].x - p.x, screen[k].y - p.y));
    return best;
  };
  const ok = site.strips
    .map((s, i) => ({ s, i, room: room(i) }))
    .filter(({ s, room }) => s.condition === 'working' && !s.unassigned && !unstarted.has(site.controllers[s.controller].id) && room >= 10)

  const pick = ok.find(({ s }) => s.zone === 'porch') ?? ok.sort((a, b) => b.room - a.room)[0];
  assert.ok(pick, 'a working strip stands clear on screen');
  return { strip: pick.s, at: screen[mid(pick.s)] };
}

test('E2: a strip tapped on the house, then White: lit for 10 minutes in two taps; tapping it again widens', { skip }, async () => {
  const { ctx, page } = await phone();
  try {
    const { strip, at } = await clearStrip(page);
    const box = await page.locator('canvas[role="img"]').boundingBox();
    await page.touchscreen.tap(box.x + at.x, box.y + at.y); // tap 1
    await page.getByRole('heading', { level: 1, name: strip.name }).waitFor();
    assert.match(page.url(), new RegExp(`/place/${encodeURIComponent(strip.place)}`));
    // Ten minutes is already chosen.
    await page.getByRole('radio', { name: '10 minutes', checked: true }).waitFor();
    await page.getByRole('button', { name: `White on ${strip.name}` }).click(); // tap 2
    await until(async () => white(await shown(strip)), `${strip.id} is white on its fake`);
    const w = looks().find((l) => l.name === 'White');
    assert.ok(w?.until, 'White takes itself off');
    const left = (Date.parse(w.until) - Date.now()) / 60000;
    assert.ok(left > 8 && left <= 10.1, `White ends in ${left.toFixed(1)} min`);

    // Tapping the same strip again widens to the next rung of its ladder.
    const canvas = page.locator('canvas[role="img"]');
    await page.waitForFunction(() => window.glowstack?.house()?.state === 'drawn', null, { timeout: 30_000 });
    const [p] = await diag(page, (d, a) => d.project([a]), await page.evaluate(async (i) => {
      const r = await fetch(new URL('geometry', new URL(document.querySelector('meta[name="glowstack-api"]').content, document.baseURI)));
      const v = new DataView(await r.arrayBuffer());
      const o = 16 + i * 16;
      return [v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true)];
    }, mid(strip)));
    const b2 = await canvas.boundingBox();
    await page.touchscreen.tap(b2.x + p.x, b2.y + p.y);
    const next = strip.ladder[1];
    await page.getByRole('heading', { level: 1, name: next.name }).waitFor();
    // The ladder shows the rung filled.
    await page.getByRole('radio', { name: next.name, checked: true }).waitFor();
    ctl('rm', '--all');
  } finally {
    await ctx.close();
  }
});

test('E5 and E8: Take off here leaves the look elsewhere, and the place then shows what was underneath', { skip }, async () => {
  ctl('rm', '--all');
  ctl('push', 'everything', 'solid', 'color="#1e3cff"', 'fade_in=0');
  ctl('push', 'shed', 'solid', 'color="#ff2000"', 'fade_in=0');
  const ridge = site.strips.find((s) => s.id === 'shed-ridge');
  const eave = site.strips.find((s) => s.zone === 'shed' && s.id !== 'shed-ridge' && s.condition === 'working' && !['shed-side'].includes(site.controllers[s.controller].id) && s.controller === ridge.controller);
  await until(async () => red(await shown(ridge)), 'the ridge is red');
  const { ctx, page } = await phone('place/shed-ridge');
  try {
    await page.getByRole('heading', { level: 1, name: 'Shed ridge' }).waitFor();
    const top = looks()[0];
    const rows = page.getByRole('list', { name: 'What is on here, top first' });
    await rows.getByText('Shows here.', { exact: true }).waitFor();
    await rows.getByText('Underneath · Hidden here under the looks above.').waitFor();
    await page.getByRole('button', { name: `Take ${top.name} off Shed ridge` }).click();
    // E8: the ridge shows what was underneath, on the house and on the screen.
    await until(async () => blue(await shown(ridge)), 'the ridge shows the blue underneath');
    await rows.getByText('Shows here.', { exact: true }).waitFor();
    assert.equal(await rows.getByText('Underneath · Hidden here under the looks above.').count(), 0);
    // E5: the look is still on the rest of the shed.
    const still = looks().find((l) => l.id === top.id);
    assert.ok(still, 'the look is still on');
    assert.deepEqual((still.place.except ?? []).map((p) => p.id), ['shed-ridge']);
    if (eave) assert.ok(red(await shown(eave)), `${eave.id} is still red`);
    // Undo puts it back on the ridge.
    await page.getByRole('button', { name: /^Undo: / }).click();
    await until(async () => red(await shown(ridge)), 'Undo: the ridge is red again');
  } finally {
    await ctx.close();
    ctl('rm', '--all');
  }
});

test('the list of places does by keyboard what the house does: a place, a strip under it, one light, White', { skip }, async () => {
  ctl('rm', '--all');
  const { ctx, page } = await phone();
  try {
    const places = page.getByRole('button', { name: 'Places', exact: true });
    await places.waitFor();
    await places.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: 'Places' }).waitFor();
    // Open the shed's eave to show its strips, then choose one, all by keys.
    const opener = page.getByRole('button', { name: 'Show the strips of Shed eave' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const strip = site.strips.find((s) => s.id === 'shed-eave-south');
    const row = page.getByRole('button', { name: new RegExp(`^${strip.name}`) });
    await row.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: strip.name }).waitFor();
    // Its Light field opens one light's screen.
    const field = page.getByRole('textbox', { name: /^Light, 1 to/ });
    await field.focus();
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: `${strip.name} · light 5` }).waitFor();
    await page.getByText('Details').waitFor();
    const n5 = strip.reversed ? strip.last - 4 : strip.first + 4;
    assert.match(page.url(), new RegExp(`/light/${n5}$`));
    // One light offers nothing that would change more than that light (WP4 review 1, M4): what a
    // screen acts on is what its heading names. Its strip is one explicit step away.
    for (const name of [/^White on/, /^Dark on/, /^Take .* off/, /^Choose a look for/]) {
      assert.equal(await page.getByRole('button', { name }).count(), 0, `the one-light screen offers ${name}`);
    }
    const toStrip = page.getByRole('link', { name: `Go to ${strip.name}` });
    await toStrip.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: strip.name }).waitFor();
    // White, by keys, on the strip, named as the strip.
    const w = page.getByRole('button', { name: `White on ${strip.name}` });
    await w.focus();
    await page.keyboard.press('Enter');
    await until(async () => white(await shown(strip)), `${strip.id} is white`);
  } finally {
    await ctx.close();
    ctl('rm', '--all');
  }
});

test('M5: a dark place never says its looks show; it says why, and leads to the light path (a named place, a strip, unwired and not known, part lit)', { skip }, async () => {
  ctl('rm', '--all');
  ctl('bri', 'porch', '1');
  ctl('push', 'porch', 'solid', 'color="#ff8000"', 'fade_in=0');
  const rail = site.strips.find((s) => s.id === 'porch-rail-west');
  await until(async () => (await shown(rail)).some((v) => v > 20), 'the porch rail is lit');
  ctl('bri', 'porch', '0');
  await until(async () => (await shown(rail)).every((v) => v === 0), 'the porch rail is dark');
  const { ctx, page } = await phone();
  try {
    for (const [path, name] of [['place/porch-rail', 'Porch rail'], [`place/${encodeURIComponent(rail.place)}`, rail.name]]) {
      await page.goto(`${gs.url}/v2/${path}`);
      await page.getByRole('heading', { level: 1, name }).waitFor();
      const rows = page.getByRole('list', { name: 'What is on here, top first' });
      await rows.getByText('Dark here.', { exact: true }).first().waitFor();
      assert.equal(await rows.getByText(/Shows/).count(), 0, `${name} at 0% says a look shows`);
      await page.getByText(/^None of its lights is lit\. The light stops at one step: Dimmers: Porch is at 0%\.$/).waitFor();
      await page.getByRole('link', { name: 'Why is this dark?' }).waitFor();
    }
    // Lit again: the looks show again, and the place says nothing about darkness.
    ctl('bri', 'porch', '1');
    await page.goto(`${gs.url}/v2/place/porch-rail`);
    const rows = page.getByRole('list', { name: 'What is on here, top first' });
    await rows.getByText('Shows here.', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-claim="none"], [data-claim="part"], [data-claim="unknown"]').count(), 0);
    // Not wired: the steps are dark however the dimmers are set.
    await page.goto(`${gs.url}/v2/place/porch-steps`);
    await page.getByRole('heading', { level: 1, name: 'Porch steps' }).waitFor();
    // What an unwired strip shows is not known (WP2's claim), never said to be lit or dark.
    await page.getByText(/^What it shows is not known: .* The light stops at one step: Strips: /).waitFor();
    assert.equal(await page.getByRole('list', { name: 'What is on here, top first' }).getByText(/Shows/).count(), 0);
    await page.getByRole('link', { name: 'Why is this not known?' }).waitFor();
    // Part dark: the porch, whose rail lights and whose steps are not wired.
    await page.goto(`${gs.url}/v2/place/porch`);
    await page.getByRole('heading', { level: 1, name: 'Porch' }).waitFor();
    await page.getByText(/^\d+ of its \d+ lights are lit, \d+ not known\. The light stops at /).waitFor();
    await page.getByRole('link', { name: /^Why is this (dark|not known)\?$/ }).waitFor();
  } finally {
    await ctx.close();
    ctl('rm', '--all');
    ctl('bri', 'porch', '1');
  }
});
