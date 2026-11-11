// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The ten everyday jobs on the phone (WP7, slice P10b; the review skill's
// jobs E1 to E10), end to end against the large fictional site's fakes,
// each from a lit house and from a dark one (every dimmer at 0%, as
// scripts/dev.sh --dark; the orchestrator's decision O2). Every step is
// taken by what a screen reader hears: a role and an accessible name, the
// way a person using one finds it, never a class or a test hook. So this
// is also the screen-reader pass of the ten jobs.
//
// From dark, a job that puts light on goes through the screen's own way
// of saying why it would stay dark and its one press that fixes it (the
// try-on's amber raise, the card's "Not showing" line and the light
// path). What the house holds is read from /api/v1 and the dimmers topic,
// never from the page.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chrome, glowctlBin, playwright, startGlowstack, topics } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let gs, browser, probe, site;
before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true });
  browser = await chrome(pw);
  probe = await topics(gs.url);
  site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
});
after(async () => {
  probe?.close();
  await browser?.close();
  await gs?.stop();
});

const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
const api = async (method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  const j = t ? JSON.parse(t) : {};
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const layers = async () => (await api('GET', '/api/v1/layers')).layers ?? [];
const put = (layer) => api('POST', '/api/v1/layers', layer);
const level = (zone) => (zone === '' ? probe.get('dimmers')?.house.level : probe.get('dimmers')?.zones?.find((z) => z.zone === zone)?.level);

async function until(fn, what, ms = 10_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: never true (last ${JSON.stringify(last)})`);
}

/** setDark puts every dimmer at 0% (dark) or 100% (lit), and waits for the topic to say so. */
async function setLight(dark) {
  const v = dark ? '0' : '1';
  ctl('bri', v);
  for (const z of site.zones) ctl('bri', z.id, v);
  await until(() => level('') === Number(v) && site.zones.every((z) => level(z.id) === Number(v)), `every dimmer at ${v}`);
}

/** fresh is a clean house, lit or dark, and a phone on Tonight. */
async function fresh(dark, path = '') {
  ctl('rm', '--all');
  await setLight(dark);
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await page.goto(`${gs.url}/v2/${path}`);
  return { ctx, page };
}

/**
 * pressUntil presses a control until what it opens is there: a part of a
 * screen still loading (the house's key line) may take the first press
 * before it acts, and the job is what matters here, not that first press.
 */
async function pressUntil(control, there, tries = 5) {
  for (let i = 0; i < tries; i++) {
    await control.click();
    try {
      await there.waitFor({ timeout: 3000 });
      return;
    } catch {
      // not there yet: press again
    }
  }
  await there.waitFor({ timeout: 1000 });
}

/** onTonight waits for Tonight's heading. */
const onTonight = (page) => page.getByRole('heading', { level: 1, name: 'Tonight' }).waitFor();

/** putOnHouse presses the try-on's warm button; from dark, first the amber raise it offers. */
async function putOnHouse(page, dark) {
  if (dark) {
    const raise = page.getByRole('button', { name: /^Raise / });
    await raise.click();
    await until(() => level('') > 0, 'the raise lifted the whole house');
  }
  await page.getByRole('button', { name: /^Put on the house$/ }).click();
  await onTonight(page);
}

/** fixDark follows a card's "Not showing" line to the light path and presses its one fix. */
async function fixDark(page, name) {
  await pressUntil(page.getByRole('link', { name: new RegExp(`Not showing: `) }).first(), page.getByRole('heading', { level: 1, name: /^Why is .* dark\?$/ }));
  const fix = page.getByRole('button', { name: /^(Raise|Turn) / }).first();
  // An open path does not yet move on from an answer made before the first frame was measured
  // (WP4 review 2, R2, open in WP4): until that lands, reading it again is what a person would do.
  for (let i = 0; i < 5 && !(await fix.isVisible()); i++) {
    await fix.waitFor({ timeout: 3000 }).catch(() => page.reload());
  }
  try {
    await fix.click({ timeout: 15_000 });
  } catch (e) {
    throw new Error(`${e.message}\nthe screen said: ${await page.getByRole('main').innerText()}`);
  }
  await page.getByRole('list', { name: 'The light path, from the look to the house' }).waitFor();
  void name;
}

const PLACE = 'porch-rail';
const placeName = () => site.places.find((p) => p.id === PLACE).name;
const BIGGER = 'porch';
const biggerName = () => site.places.find((p) => p.id === BIGGER).name;

const JOBS = {
  // E1: a favorite (or, with none, one of the first looks) on the whole house.
  async E1(page, dark) {
    await onTonight(page);
    // The favorites row, or with nothing on, the large favorites: each says it tries the look on.
    const first = page.getByRole('main').getByRole('link', { name: /^Try on / }).first();
    const name = (await first.getAttribute('aria-label')).replace(/^Try on /, '');
    await pressUntil(first, page.getByRole('heading', { level: 1, name: 'Not on the house yet' }));
    await putOnHouse(page, dark);
    const on = await until(async () => (await layers()).find((l) => l.target === site.everything), 'a look on everything');
    assert.ok(on, name);
  },
  // E2: one place white for ten minutes, from the list of places (the house's keyboard equivalent).
  async E2(page, dark) {
    await onTonight(page);
    await pressUntil(page.getByRole('button', { name: 'Places', exact: true }), page.getByRole('heading', { level: 1, name: 'Places' }));
    await pressUntil(page.getByRole('button', { name: new RegExp(`^${placeName()}\\b`) }).first(), page.getByRole('heading', { level: 1, name: placeName() }));
    await page.getByRole('radio', { name: '10 minutes', checked: true }).waitFor();
    await page.getByRole('button', { name: `White on ${placeName()}` }).click();
    const on = await until(async () => (await layers()).find((l) => l.target === PLACE), 'white on the place');
    assert.ok(on.lifetime || on.expires || on.until, `it removes itself: ${JSON.stringify(on)}`);
    if (dark) {
      try {
        await page.getByText(/^Dark here: /).waitFor({ timeout: 10_000 });
      } catch (e) {
        throw new Error(`${e.message}\nthe screen said: ${await page.getByRole('main').innerText()}`);
      }
      // The look's own light path (from its card's amber line) offers the raise; a strip's path says what to raise (WP4/WP2).
      await page.goto(`${gs.url}/v2/`);
      await fixDark(page);
      await until(() => site.zones.some((z) => level(z.id) > 0) || level('') > 0, 'the fix raised a dimmer');
    }
  },
  // E3: dim one look that is on, from its card.
  async E3(page) {
    await put({ preset: 'hearth-glow', target: PLACE });
    await onTonight(page);
    const strip = page.getByRole('slider', { name: 'Brightness of Hearth glow' });
    await strip.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await until(async () => ((await layers())[0]?.params?.brightness ?? 1) < 1, 'the look dimmed');
  },
  // E4: dim the whole house.
  async E4(page, dark) {
    await put({ preset: 'hearth-glow', target: PLACE });
    await onTonight(page);
    const whole = page.getByRole('slider', { name: 'Whole house dimmer' });
    await pressUntil(page.getByRole('button', { name: /^Dimmers/ }), whole);
    await whole.focus();
    const was = level('');
    await page.keyboard.press(dark ? 'ArrowRight' : 'ArrowLeft');
    await until(() => level('') !== was, 'the whole house moved');
  },
  // E5: a look on one place only: the place, "Choose a look for …", a look, Put on.
  async E5(page, dark) {
    await page.goto(`${gs.url}/v2/place/${PLACE}`);
    await page.getByRole('heading', { level: 1, name: placeName() }).waitFor();
    await pressUntil(page.getByRole('link', { name: `Choose a look for ${placeName()}` }).or(page.getByRole('button', { name: `Choose a look for ${placeName()}` })), page.getByRole('heading', { level: 1, name: 'Looks' }));
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await pressUntil(page.getByRole('link', { name: /^Try on Tide breath/ }), page.getByRole('heading', { level: 1, name: 'Not on the house yet' }));
    await putOnHouse(page, dark);
    await until(async () => (await layers()).find((l) => l.preset === 'tide-breath' && l.target === PLACE), 'the look on that place only');
  },
  // E6: move a look that is on to a bigger place, from the place in its title on Adjust.
  async E6(page) {
    await put({ preset: 'hearth-glow', target: PLACE });
    await onTonight(page);
    const place = page.getByRole('button', { name: /^Hearth glow is on .*Change where it is$/ });
    await pressUntil(page.getByRole('link', { name: 'Adjust Hearth glow' }), place);
    const bigger = page.getByRole('button', { name: new RegExp(`^${biggerName()}\\b`) }).first();
    await pressUntil(place, bigger);
    await bigger.click();
    await until(async () => (await layers())[0]?.target === BIGGER, 'moved to the bigger place');
  },
  // E7: take a look off, from its card's menu.
  async E7(page) {
    await put({ preset: 'hearth-glow', target: PLACE });
    await onTonight(page);
    await page.getByRole('button', { name: 'More for Hearth glow' }).first().click();
    await page.getByRole('menuitem', { name: /^Take off/ }).click();
    await until(async () => (await layers()).length === 0, 'taken off');
  },
  // E8: take a look off one place only, leaving it on elsewhere.
  async E8(page) {
    await put({ preset: 'hearth-glow', target: BIGGER });
    await page.goto(`${gs.url}/v2/place/${PLACE}`);
    await page.getByRole('button', { name: `Take Hearth glow off ${placeName()}` }).click();
    await until(() => {
      const l = probe.get('house')?.looks?.[0];
      return l && (l.place.except ?? []).some((p) => p.id === PLACE) && l;
    }, 'off that place, on the rest');
  },
  // E9: find out why something that should be lit is dark, and fix it (its zone at 0% even on a lit house).
  async E9(page) {
    await put({ preset: 'hearth-glow', target: PLACE });
    const zone = site.zones.find((z) => z.id === 'porch') ?? site.zones[0];
    ctl('bri', zone.id, '0');
    await until(() => level(zone.id) === 0, 'the zone dark');
    await onTonight(page);
    await fixDark(page, 'Hearth glow');
    await until(() => level(zone.id) > 0, 'the fix raised the zone');
  },
  // E10: take back the last change.
  async E10(page) {
    await put({ preset: 'hearth-glow', target: PLACE });
    await onTonight(page);
    await page.getByRole('button', { name: 'More for Hearth glow' }).first().click();
    await page.getByRole('menuitem', { name: /^Take off/ }).click();
    await until(async () => (await layers()).length === 0, 'taken off');
    await page.getByRole('button', { name: /^Undo: / }).click();
    await until(async () => (await layers()).length === 1, 'Undo put it back');
  },
};

for (const dark of [false, true]) {
  test(`the ten everyday jobs on the phone, by what a screen reader hears, from a ${dark ? 'dark' : 'lit'} house`, { skip, timeout: 300_000 }, async () => {
    try {
      for (const [job, run] of Object.entries(JOBS)) {
        const { ctx, page } = await fresh(dark);
        try {
          await run(page, dark);
        } catch (err) {
          err.message = `${job} from ${dark ? 'dark' : 'lit'}: ${err.message}`;
          throw err;
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await setLight(false);
      ctl('rm', '--all');
    }
  });
}
