// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Job E9 on the phone (slice P8): "Why is it dark?".
//
//   A zone at 0%: the card's amber line opens the light path, which names
//   the dimmer as the step that blocks; its one button raises the dimmer,
//   the look lights on the fakes, and the path turns warm without a
//   reload. The button is never a power command.
//   Strips not wired: the card's one line opens the path at the strips
//   step, which says what a person has to do and has no button. A dark
//   strip's own screen opens the same path for the strip.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser, site;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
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
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

async function shown(strip) {
  const c = site.controllers[strip.controller];
  const res = await fetch(`http://127.0.0.1:${gs.fakeBase + strip.controller}/frame`);
  const ch = Number(res.headers.get('X-Channels')) || 3;
  const b = new Uint8Array(await res.arrayBuffer());
  const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
  return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
}
const lit = ([r, g, b]) => r + g + b > 30;

async function phone() {
  const ctx = await browser.newContext(VIEWPORTS[0]);
  const page = await ctx.newPage();
  // Every request the page makes, to show that none is a power command.
  const asked = [];
  page.on('request', (r) => asked.push(`${r.method()} ${new URL(r.url()).pathname} ${r.postData() ?? ''}`));
  await page.goto(gs.url + '/v2/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  return { ctx, page, asked };
}

test('E9: a zone at 0%: the amber line opens the path, its button raises the dimmer, and the path turns warm without a reload', { skip }, async () => {
  ctl('rm', '--all');
  ctl('push', 'porch-rail', 'solid', 'color="#ff8000"', 'fade_in=0');
  // A second look on the porch's dimmer, which the fix names (decision 20).
  ctl('push', 'porch-posts', 'solid', 'color="#0040ff"', 'fade_in=0');
  ctl('bri', 'porch', '0');
  const rail = site.strips.find((s) => s.id === 'porch-rail-west');
  const { ctx, page, asked } = await phone();
  try {
    const line = page.getByLabel('Solid on Porch rail').getByRole('link', { name: /Not showing: Porch is at 0%/ });
    await line.waitFor();
    await page.evaluate(() => (window.__sameDocument = true));
    await line.click();
    await page.getByRole('heading', { level: 1, name: /^Why is .* dark\?$/ }).waitFor();
    const path = page.getByRole('list', { name: 'The light path, from the look to the house' });
    await path.locator('[data-step="dimmers"][data-status="blocking"]').waitFor();
    assert.equal(await path.getAttribute('data-first'), '1');
    await path.getByText('Dimmers: Porch is at 0%').waitFor();
    // With the other looks on the dimmer it raises, where they are, never that they will light (decision 20).
    const also = path.locator('[data-step="dimmers"] p').nth(1);
    await also.waitFor();
    assert.match(await also.innerText(), /^Also on Porch: .*Porch posts\.$/);
    // The fix.
    await page.getByRole('button', { name: 'Raise Porch to 100%' }).click();
    await until(async () => lit(await shown(rail)), 'the porch rail lights');
    await page.waitForFunction(() => document.querySelector('[data-first]')?.getAttribute('data-first') === '-1', null, { timeout: 10_000 });
    await path.locator('[data-step="dimmers"][data-status="fine"]').waitFor();
    assert.equal(await page.evaluate(() => window.__sameDocument), true, 'no reload');
    // The press sent exactly what the step showed: the porch's dimmer to 100%, built at the press.
    const commands = asked.filter((r) => r.startsWith('POST') && r.includes('/do/'));
    assert.equal(commands.length, 1, `one command: ${commands}`);
    assert.match(commands[0], /\/do\/dimmer\.set .*"zone":"porch".*"level":1[,}]/);
    assert.ok(!asked.some((r) => /"on":\s*false|power/i.test(r)), 'nothing that powers anything off');
  } finally {
    await ctx.close();
  }
});

test('E9: strips not wired: the card\'s line opens the path at the strips step; a dark strip\'s screen opens it too', { skip }, async () => {
  ctl('rm', '--all');
  ctl('bri', 'porch', '1');
  const unwired = site.strips.find((s) => s.condition === 'not_wired' && s.zone === 'porch');
  ctl('push', unwired.place, 'solid', 'color="#00ff40"', 'fade_in=0');
  const { ctx, page } = await phone();
  try {
    await page.getByText('not wired yet').waitFor();
    await page.getByRole('link', { name: /^Why is .* dark\?$/ }).click();
    const path = page.getByRole('list', { name: 'The light path, from the look to the house' });
    await path.locator('[data-step="strips"][data-status="blocking"]').waitFor();
    await path.getByText(/isn't wired yet/).first().waitFor();
    assert.equal(await path.locator('[data-step="strips"] button').count(), 0, 'no button for what a person has to do');

    // The strip's own screen, then its link to the path: what an unwired strip shows is not known (WP2's claim).
    await page.goto(`${gs.url}/v2/place/${encodeURIComponent(unwired.place)}`);
    await page.getByRole('link', { name: 'Why is this not known?' }).click();
    await page.getByRole('heading', { level: 1, name: `Why is ${unwired.name} dark?` }).waitFor();
    await path.locator('[data-step="strips"][data-status="blocking"]').waitFor();
  } finally {
    await ctx.close();
  }
});
