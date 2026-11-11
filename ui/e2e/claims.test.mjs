// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// What a place, a card and the light path say about light is what the
// server says now, with its kind (WP4 review 2, R1 and R2; decision 20).
// The house is changed through glowctl (a setting, a dimmer, a take-off, a
// fix), and every claim the page draws is recorded with the house version
// it is for: none outlives its version, the words at each version are the
// server's for it, "Checking…" stands between a change and its answer,
// and the screen ends on the server's answer for the house as it is.
// Against the fake controllers, on the large site.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, playwright, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, site, probe;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
const until = async (fn, what, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.fail(`timed out: ${what}`);
};
const house = () => probe.get('house');
const version = () => house()?.version;
const why = async (q) => (await fetch(`${gs.url}/api/ui/v1/why?${q}`)).json();
/** settled is the server's answer for q once it is measured at the house's version now. */
async function settled(q) {
  let w;
  try {
    await until(async () => {
      w = await why(q);
      return w.version === version() && w.shows !== 'unknown' && (w.looks ?? []).every((l) => l.shows !== 'unknown');
    }, `a measured answer for ${q}`);
  } catch (e) {
    throw new Error(`${e.message}: last ${JSON.stringify({ version: w?.version, shows: w?.shows, says: w?.says })}, the house topic at ${version()}`);
  }
  return w;
}
/** fresh takes every look off, and waits until the house has none (a look taken off fades out first). */
async function fresh() {
  ctl('rm', '--all');
  await until(async () => (house()?.looks ?? []).length === 0, 'the house is empty');
}
/** changed runs a change and waits for the probe to see the house's version move. */
async function changed(fn) {
  const was = version();
  fn();
  await until(async () => version() !== was, 'the house version moves');
  return version();
}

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

/** phone opens path, recording every claim the page draws: its kind, words, the version it is for and whose row. */
async function phone(path = '') {
  const ctx = await browser.newContext(VIEWPORTS[0]);
  await ctx.addInitScript(() => {
    window.__claims = [];
    const seen = new Map();
    const read = () => {
      for (const e of document.querySelectorAll('[data-claim]')) {
        const row = e.closest('li[data-look]')?.getAttribute('data-look') ?? 'line';
        const r = { claim: e.getAttribute('data-claim'), version: e.getAttribute('data-version'), text: e.textContent.trim(), row };
        const k = JSON.stringify(r);
        if (seen.get(row) !== k) {
          seen.set(row, k);
          window.__claims.push(r);
        }
      }
    };
    new MutationObserver(read).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const page = await ctx.newPage();
  await page.goto(`${gs.url}/v2/${path}`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  return { ctx, page, claims: () => page.evaluate(() => window.__claims) };
}

/** checkEach asserts each recorded claim against the server's words for its version (want), and that checking says so. */
function checkEach(recs, want) {
  for (const r of recs) {
    if (!r.version || r.claim === 'unknown') {
      // No answer for the house as it is yet, or the server's answer that it is not known yet (no sample since the
      // change): either way it says it is checking, never lit or dark.
      assert.match(r.text, /^(Underneath · )?Checking… /, `${r.claim} does not say "Checking…": ${JSON.stringify(r)}`);
      continue;
    }
    const w = want.get(`${r.row}@${r.version}`);
    if (w === undefined) continue; // a version the test did not settle (a sample adding to it): the end state is checked below
    assert.ok(w.has(r.text), `at ${r.version}, ${r.row} said ${JSON.stringify(r.text)}; the server said ${JSON.stringify([...w])}`);
  }
}

test('R1: a place says what the server says of each look there, through a setting, a mixed place, one light, a dimmer and a take-off', { skip }, async () => {
  await fresh();
  ctl('bri', 'porch', '1');
  ctl('push', 'porch-rail', 'solid', 'color="#ff8000"', 'fade_in=0');
  await until(async () => (house()?.looks ?? []).length === 1, 'the look is on');
  const orange = house().looks[0];
  const { ctx, page, claims } = await phone('place/porch-rail');
  // The words the server gave, per row and version, as the test settles each state.
  const want = new Map();
  const note = (w) => {
    for (const [i, l] of (w.looks ?? []).entries()) {
      const k = `${l.id}@${w.version}`;
      if (!want.has(k)) want.set(k, new Set());
      want.get(k).add(i === 0 ? l.text : `Underneath · ${l.text}`);
    }
    const k = `line@${w.version}`;
    if (!want.has(k)) want.set(k, new Set());
    want.get(k).add(w.says);
  };
  const row = (id) => page.locator(`li[data-look="${id}"] [data-claim]`);
  const shows = async (q, id, text) => {
    const w = await settled(q);
    note(w);
    await until(async () => (await row(id).count()) === 1 && (await row(id).textContent())?.trim() === text, `look ${id} says ${text}`);
    assert.equal((w.looks ?? []).find((l) => l.id === id)?.text, text.replace(/^Underneath · /, ''), `the server says ${text}`);
    return w;
  };
  try {
    await shows('place=porch-rail', orange.id, 'Shows here.');
    // A setting: its color to black. The page never says it shows after the change.
    await changed(() => ctl('edit', orange.id, 'color="#000000"'));
    await shows('place=porch-rail', orange.id, 'Dark here.');
    // Mixed: an orange look on one strip of the rail, above the black one.
    const east = site.strips.find((s) => s.id === 'porch-rail-east');
    await changed(() => ctl('push', east.place, 'solid', 'color="#ff8000"', 'fade_in=0'));
    const top = house().looks[0];
    const w = await shows('place=porch-rail', top.id, 'Shows here.');
    await shows('place=porch-rail', orange.id, 'Underneath · Dark here.');
    assert.equal(w.shows, 'part');
    await page.getByText(w.says, { exact: true }).waitFor();
    // One light, on the west rail: the black look alone, dark; on the east rail, the orange one shows.
    const west = site.strips.find((s) => s.id === 'porch-rail-west');
    await page.goto(`${gs.url}/v2/light/${west.first}`);
    await shows(`light=${west.first}`, orange.id, 'Dark here.');
    await page.goto(`${gs.url}/v2/light/${east.first}`);
    await shows(`light=${east.first}`, top.id, 'Shows here.');
    // A dimmer at 0%, then back.
    await page.goto(`${gs.url}/v2/place/porch-rail`);
    await changed(() => ctl('bri', 'porch', '0'));
    await shows('place=porch-rail', top.id, 'Dark here.');
    await changed(() => ctl('bri', 'porch', '1'));
    await shows('place=porch-rail', top.id, 'Shows here.');
    // A take-off: its row goes.
    await changed(() => ctl('rm', top.id));
    await until(async () => (await row(top.id).count()) === 0, 'the row of the look taken off goes');
    await shows('place=porch-rail', orange.id, 'Dark here.');
    checkEach(await claims(), want);
  } finally {
    await ctx.close();
    ctl('rm', '--all');
    ctl('bri', 'porch', '1');
  }
});

test('R1: a card\'s line is the server\'s at each change: a dimmer at 0% and back', { skip }, async () => {
  await fresh();
  ctl('bri', 'porch', '1');
  ctl('push', 'porch-rail', 'solid', 'color="#ff8000"', 'fade_in=0');
  await until(async () => (house()?.looks ?? []).length === 1, 'the look is on');
  const id = house().looks[0].id;
  const { ctx, page } = await phone();
  const line = () => page.locator(`li[data-look="${id}"]`).getByRole('link', { name: /^Not showing: / });
  const matches = async () => {
    const ns = house().looks.find((l) => l.id === id)?.not_showing ?? null;
    const n = await line().count();
    return ns ? n === 1 && (await line().textContent()).includes(ns.text) : n === 0;
  };
  try {
    await page.locator(`li[data-look="${id}"]`).waitFor();
    await until(matches, 'the card says what the house topic says, lit');
    await changed(() => ctl('bri', 'porch', '0'));
    await until(async () => house().looks[0].not_showing?.text === 'Porch is at 0%', 'the server says the porch is at 0%');
    await until(matches, 'the card says what the house topic says, at 0%');
    await changed(() => ctl('bri', 'porch', '1'));
    await until(async () => house().looks[0].not_showing === null, 'the server says nothing stops it');
    await until(matches, 'the card says what the house topic says, lit again');
  } finally {
    await ctx.close();
    ctl('rm', '--all');
  }
});

test('R2: after its fix, the light path says it is checking until a measurement after the fix, then what it measured, without a reload', { skip }, async () => {
  await fresh();
  ctl('push', 'porch-rail', 'solid', 'color="#ff8000"', 'fade_in=0');
  ctl('bri', 'porch', '0');
  await until(async () => (house()?.looks ?? []).length === 1, 'the look is on');
  const id = house().looks[0].id;
  const { ctx, page, claims } = await phone(`why/look/${id}`);
  try {
    await page.evaluate(() => (window.__sameDocument = true));
    const before = await settled(`look=${id}`);
    const sub = page.locator('[data-claim][data-version]').first();
    await until(async () => (await sub.textContent())?.trim() === before.says, `the path says ${before.says}`);
    assert.equal(before.shows, 'none');
    const fix = page.getByRole('button', { name: 'Raise Porch to 100%' });
    const at = version();
    const n = (await claims()).length;
    await fix.click();
    await until(async () => version() !== at, 'the fix changes the house');
    const after = await settled(`look=${id}`);
    assert.equal(after.shows, 'all');
    await until(async () => (await sub.getAttribute('data-version')) === after.version && (await sub.textContent())?.trim() === after.says, `the path says ${after.says}`);
    assert.equal(await page.locator('ol[data-shows]').getAttribute('data-shows'), 'all');
    assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
    // Between the press and the measured answer: checking, never the answer from before the fix.
    const since = (await claims()).slice(n).filter((r) => r.row === 'line');
    assert.ok(since.some((r) => r.claim === 'checking' || r.claim === 'unknown'), `nothing said it was checking: ${JSON.stringify(since)}`);
    for (const r of since) {
      if (r.version && r.version !== at) assert.ok(r.text !== before.says, `after the fix, the answer from before it: ${JSON.stringify(r)}`);
      if (r.claim === 'unknown') assert.match(r.text, /^Checking… /);
    }
  } finally {
    await ctx.close();
    ctl('rm', '--all');
    ctl('bri', 'porch', '1');
  }
});

test('S1: the gone look\'s way back to Tonight is a 44 px target', { skip }, async () => {
  await fresh();
  ctl('push', 'porch-rail', 'solid', 'color="#ff8000"', 'fade_in=0');
  await until(async () => (house()?.looks ?? []).length === 1, 'the look is on');
  const id = house().looks[0].id;
  ctl('rm', '--all');
  await until(async () => (house()?.looks ?? []).length === 0, 'the look is off');
  const { ctx, page } = await phone(`why/look/${id}`);
  try {
    const back = page.getByRole('link', { name: 'Go to Tonight' });
    await back.waitFor();
    const b = await back.boundingBox();
    assert.ok(b.height >= 44, `${b.height} px tall`);
  } finally {
    await ctx.close();
  }
});
