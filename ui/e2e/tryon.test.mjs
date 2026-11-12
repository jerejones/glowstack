// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Job E1 on the phone (slices P3a, P3b): tap a look, see it on this screen
// only, press "Put on the house", and it is on the fake controllers; from
// a lit house and from a dark one (every zone at 0%, raised from the
// try-on's amber line). Undo takes it back (job E10). A try-on changes
// nothing on the fakes or on a second screen. With the reply to Put on
// dropped, the screen says it could not confirm, then the truth: on if it
// went on, "Try again" (once) if it did not.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, busy, chrome, glowctlBin, ownServers, playwright, startGlowstack } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side.
describe('the try-on', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Quiet blue (solid #1e3cff) on the shed's ridge: a working strip on a controller the fakes start.
  const LOOK = 'quiet-blue';
  const PLACE = 'shed-ridge';

  // Each test has a server (and fake controllers) of its own: they run side by side.
  const { gs, test } = ownServers(() => startGlowstack(undefined, { fakes: true }));
  let browser, site;
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;

  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
    // the site's document, the same on every server of this site
    const one = await startGlowstack();
    site = await (await fetch(one.url + '/api/ui/v1/site')).json();
    await one.stop();
  });
  after(async () => {
    await browser?.close();
  });

  /** ridge is the color the fake shows at the middle of the shed's ridge. */
  async function ridge() {
    const strip = site.strips.find((s) => s.id === PLACE);
    const c = site.controllers[strip.controller];
    const res = await fetch(`http://127.0.0.1:${gs.fakeBase + strip.controller}/frame`);
    const ch = Number(res.headers.get('X-Channels')) || 3;
    const b = new Uint8Array(await res.arrayBuffer());
    const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
    return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
  }
  // Blue by hue, not by level: the power limit may hold the lights back on a busy house.
  const blue = ([r, g, b]) => b > 30 && b > 2 * r && b > 1.5 * g;
  const until = async (fn, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return;
      await new Promise((ok) => setTimeout(ok, 200));
    }
    assert.fail(`timed out: ${what}`);
  };

  async function phone() {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const page = await ctx.newPage();
    return { ctx, page };
  }
  const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  const button = (page, name) => page.getByRole('button', { name, exact: true });

  /**
   * reach presses until the page is at the route matching url: a condition,
   * not a moment. On a loaded machine the gate can go to Checking between
   * the wait for live and the press, and the press is dropped, as it should
   * be; a person would press again, and so does this.
   */
  async function reach(page, press, url) {
    await until(async () => {
      if (url.test(new URL(page.url()).pathname)) return true;
      await live(page);
      await press().catch(() => {});
      return await page.waitForURL(url, { timeout: 2_000 }).then(() => true, () => false);
    }, `the page reaches ${url}`, 30_000);
  }

  /** tryOn opens Looks, taps the look, and chooses the place from the list of places; or (byLink) opens the try-on's link. */
  async function tryOn(page, byLink = false) {
    if (byLink) {
      await page.goto(`${gs.url}/v2/try?look=${LOOK}&on=${PLACE}`, { waitUntil: 'load' });
      await live(page);
      await page.getByRole('button', { name: /^Shed ridge/ }).waitFor();
      return;
    }
    await page.goto(gs.url + '/v2/looks', { waitUntil: 'load' });
    await live(page);
    await page.getByRole('link', { name: 'Try on Quiet blue' }).click();
    await page.getByText('Not on the house yet').waitFor();
    await reach(page, () => page.getByRole('button', { name: /^Everything/ }).first().click({ timeout: 2_000 }), /\/try\/place$/);
    await live(page);
    await page.getByRole('button', { name: /^Shed ridge/ }).click();
    await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
    await page.getByRole('button', { name: /^Shed ridge/ }).waitFor();
  }

  test('from a lit house: a try-on reaches nothing; Put on reaches the fakes; Undo takes it back', { skip }, async () => {
    busy(gs.url);
    const { ctx, page } = await phone();
    const other = await phone();
    try {
      await other.page.goto(gs.url + '/v2/', { waitUntil: 'load' });
      await live(other.page);
      const before = await ridge();
      const stackBefore = (await layers()).map((l) => l.id).sort();
      await tryOn(page);
      // This screen only: the fakes, the house and the other screen are as they were.
      await new Promise((ok) => setTimeout(ok, 1500));
      assert.ok(!blue(await ridge()), `the ridge shows ${await ridge()} while only trying on`);
      assert.deepEqual((await layers()).map((l) => l.id).sort(), stackBefore);
      assert.equal(await other.page.locator('text=Trying on').count(), 0);
      assert.ok(!blue(before));

      await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
      await page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 });
      await until(async () => blue(await ridge()), 'the ridge turns blue on the fake');
      assert.equal((await layers()).length, stackBefore.length + 1);
      // The other screen sees it; Undo says what it takes back.
      await other.page.getByText('Quiet blue on Shed ridge').waitFor({ timeout: 10_000 });
      const undo = page.getByRole('button', { name: /^Undo: Take Quiet blue off Shed ridge/ });
      await undo.waitFor();
      await undo.click();
      await until(async () => (await layers()).length === stackBefore.length, 'the look is taken off');
      await until(async () => !blue(await ridge()), 'the ridge is no longer blue');
    } finally {
      await ctx.close();
      await other.ctx.close();
    }
  });

  test('from a dark house: the amber line says what the raise sets and what else is on that zone; Put on lights it', { skip }, async () => {
    ctl('rm', '--all');
    for (const z of site.zones) ctl('bri', z.id, '0');
    await until(async () => (await layers()).length === 0, 'the house is dark');
    ctl('push', '--id', 'eave-amber', 'shed-eave', 'signal-amber'); // another look on the Shed zone, kept dark by it
    await until(async () => (await layers()).length === 1, 'the other look is on');
    await new Promise((ok) => setTimeout(ok, 1000)); // the fades end: each is a change of the house (decision 19)
    const { ctx, page } = await phone();
    try {
      await tryOn(page, true);
      await page.getByText("Shed is at 0% now, so this won't show.", { exact: false }).waitFor();
      // What the raise sets, and where the other look is: never that it will be lit (decision 20).
      await page.getByRole('button', { name: /^Raise Shed to \d+%$/ }).waitFor();
      await page.getByText(/Also on Shed: Signal amber\b/).waitFor();
      assert.equal(await page.getByText(/also lights/i).count(), 0, 'nothing says what will light');
      // pressed until it takes, as a person would: a press while the gate is shut for a moment does nothing, by design
      await until(async () => {
        const raise = page.getByRole('button', { name: /^Raise Shed/ });
        if ((await raise.count()) && (await raise.isEnabled())) await raise.click().catch(() => {});
        return (await page.getByText('Shed is at 0% now', { exact: false }).count()) === 0;
      }, 'the raise took');
      await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
      await page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 });
      await until(async () => blue(await ridge()), 'the ridge turns blue on the fake');
    } finally {
      await ctx.close();
    }
  });

  test('on a dark house, the amber line and its raise fit the phone at 320, 390 and 430 px and 130% text, for one dimmer, two, and every one', { skip }, async () => {
    ctl('rm', '--all');
    try {
      // One dimmer (the shed's), two (and the whole house's), and every one, the whole house's too: a try-on on the whole house.
      const cases = [
        { name: 'one', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: false, on: PLACE },
        { name: 'two', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: true, on: PLACE },
        { name: 'every', dark: site.zones.map((z) => z.id), master: true, on: site.everything },
      ];
      for (const c of cases) {
        ctl('bri', c.master ? '0' : '1');
        for (const z of site.zones) ctl('bri', z.id, c.dark.includes(z.id) ? '0' : '1');
        const count = c.dark.length + (c.master ? 1 : 0);
        for (const width of [320, 390, 430]) {
          for (const text of [1, 1.3]) {
            const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
            try {
              const page = await ctx.newPage();
              await page.addInitScript((s) => {
                const set = () => document.documentElement && (document.documentElement.style.fontSize = `${s * 100}%`);
                if (!set()) new MutationObserver((_, o) => { if (set()) o.disconnect(); }).observe(document, { childList: true });
              }, text);
              await page.goto(`${gs.url}/v2/try?look=${LOOK}&on=${encodeURIComponent(c.on)}`, { waitUntil: 'load' });
              await live(page);
              const raise = page.locator('[data-dark] button');
              await raise.waitFor();
              const at = `${c.name} at ${width} px, ${text * 100}%`;
              if (count > 1) assert.equal(await page.locator('[data-dark] li').count(), count, `${at}: each dimmer named under the raise`);
              const g = await page.evaluate(() => {
                const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
                const dark = document.querySelector('[data-dark]');
                return {
                  // The phone's width as it is seen, not innerWidth, which grows with an overflow.
                  width: Math.min(document.documentElement.clientWidth, window.visualViewport?.width ?? Infinity),
                  dark: box(dark),
                  words: box(dark.querySelector('p')),
                  button: box(dark.querySelector('button')),
                  list: dark.querySelector('ul') ? box(dark.querySelector('ul')) : null,
                  scroll: document.documentElement.scrollWidth,
                };
              });
              for (const [k, b] of Object.entries({ dark: g.dark, words: g.words, button: g.button, ...(g.list ? { list: g.list } : {}) })) {
                assert.ok(b.left >= 0 && b.right <= g.width + 0.5, `${at}: the ${k} is inside the phone's ${g.width} px (${Math.round(b.left)} to ${Math.round(b.right)})`);
              }
              assert.ok(g.scroll <= g.width + 0.5, `${at}: nothing goes sideways (${g.scroll} px of ${g.width})`);
              assert.ok(g.button.top >= g.words.bottom - 0.5, `${at}: the raise is below its words, not over them`);
              if (g.list) assert.ok(g.list.top >= g.button.bottom - 0.5, `${at}: what it sets is below the raise`);
            } finally {
              await ctx.close();
            }
          }
        }
      }
    } finally {
      ctl('bri', '1');
      for (const z of site.zones) ctl('bri', z.id, '1');
    }
  });

  // Checking's two ends (the state shows it gone; a ping answered with it still there, then Try
  // again with the same id) are putting.test.ts's ("no answer: Checking…"). The command that never
  // arrived shows both screens' wiring here, Try again on the real server and its fakes included.
  for (const reaches of [false]) {
    test(`the reply to Put on is lost (the command ${reaches ? 'arrived' : 'never arrived'}): Checking…, then the truth${reaches ? '' : ', and Try again puts it on once'}`, { skip }, async () => {
      ctl('rm', '--all');
      for (const z of site.zones) ctl('bri', z.id, '1');
      await until(async () => (await layers()).length === 0, 'the house is dark');
      await new Promise((ok) => setTimeout(ok, 1000)); // the fades end: each is a change of the house (decision 19)
      const { ctx, page } = await phone();
      try {
        await tryOn(page, true);
        let drop = true;
        const ids = [];
        await page.route(/\/api\/ui\/v1\/do\/tryon\.put_on$/, async (route) => {
          ids.push(route.request().postDataJSON().id);
          if (!drop) return route.continue();
          // The reply never comes: the request reaches the server (or not), and the page hears nothing.
          if (reaches) await route.fetch().catch(() => {});
          await route.abort('connectionfailed');
        });
        // Checking… lasts only until a ping is answered: what the screen said is recorded as it changes,
        // so a look that comes after it has gone still sees it.
        const unconfirmed = "We couldn't confirm Quiet blue went on.";
        await page.evaluate((text) => {
          window.__said = false;
          const look = () => { const t = document.body.textContent; if (t.includes(text) && !t.includes('did not go on')) window.__said = true; };
          new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
        }, unconfirmed);
        await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
        if (reaches) {
          // It went on: the screen goes on to Tonight as if nothing had happened.
          await page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 });
          assert.equal((await layers()).length, 1);
        } else {
          await page.getByText('Quiet blue did not go on.', { exact: false }).waitFor({ timeout: 15_000 });
          assert.equal(await page.evaluate(() => window.__said), true, `"${unconfirmed}" was said before the truth`);
          assert.equal((await layers()).length, 0, 'nothing went on');
          drop = false;
          await button(page, 'Try again').click();
          await page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 });
          assert.equal((await layers()).length, 1, 'on once');
          assert.equal(ids.length, 2);
          assert.equal(ids[0], ids[1], 'Try again sends the same id');
        }
        await until(async () => blue(await ridge()), 'the ridge turns blue on the fake');
      } finally {
        await ctx.close();
      }
    });
  }
});
