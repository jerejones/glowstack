// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's one rule (package WP3, review 1, M1 to M3): what the
// sentence shows is exactly what Put on does, and what the screen says is
// on is what the house has confirmed. The rule itself is putting.test.ts's
// (putting.ts, lock.ts, edits.ts) and internal/uiapi's (decision 19); this
// file keeps what only the page against a real server shows:
//   - each part's control sends its change, and a refusal is shown at the
//     part with the server's value; Put on then puts on what is shown;
//   - a change still pending holds Put on back (TryOn.tsx);
//   - Undo with its answer lost and its label stale names the step it
//     showed (UndoButton.tsx);
//   - the list of places reopened on a chosen strip opens its place.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, ownServers, playwright, startGlowstack, stopClock } from './harness.mjs';

// Its tests share the browser, each with a server of its own: they run side by side, six at once.
describe('the try-on sentence', { concurrency: 6 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Each test has a server (and fake controllers) of its own: they run side by side.
  const { gs, test } = ownServers(() => startGlowstack());
  let browser;
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;

  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
  });

  const until = async (fn, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.fail(`timed out: ${typeof what === 'function' ? await what() : what}`);
  };
  const later = (ms) => new Promise((ok) => setTimeout(ok, ms));

  /**
   * reach presses until the page is at the route matching url: a condition,
   * not a moment. On a loaded machine the gate can go to Checking between
   * the wait for live and the press, and the press is dropped, as it should
   * be (see live, below); a person would press again, and so does this.
   */
  async function reach(page, press, url) {
    await until(async () => {
      if (url.test(new URL(page.url()).pathname)) return true;
      await live(page);
      await press().catch(() => {});
      return await page.waitForURL(url, { timeout: 2_000 }).then(() => true, () => false);
    }, `the page reaches ${url}`, 30_000);
  }
  /**
   * live waits until the page's link is live. On a loaded machine the link
   * can go to Checking for a moment, which disables every control that
   * changes the lights (and drops a press made then, as it should); each
   * step here waits for it, as a person would wait for the control.
   */
  const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 30_000 });

  /** heard waits until the page has heard a pong to a ping sent from now on (client.ts heardSince). */
  async function heard(page) {
    const since = await page.evaluate(() => Date.now());
    await page.waitForFunction((at) => { const s = window.glowstack.stamp(); return s !== null && Date.now() - s.ago > at; }, since);
  }

  /** clean takes every look off and waits until none is left and its fade is over; on an empty house it has nothing to wait for. */
  async function clean() {
    if (!(await layers()).length) return; // a new server's house: nothing on it, nothing fading
    ctl('rm', '--all');
    await until(async () => (await layers()).length === 0, 'the house is empty');
    // A look taken off fades (500 ms on this site) and leaves the list at
    // once; the end of its fade is a change of the house, which moves the
    // try-on's version (decision 19), so a Put on pressed before it would be
    // refused as changed. Wait it out, so each case starts on a still house.
    await later(1000);
  }

  /**
   * open starts a phone on a try-on of Quiet blue on the shed's ridge at
   * 100%, with the page's socket under the test's hand: hold() keeps what
   * the server sends from reaching the page, release() lets it through.
   * Its pongs pass while held: the link stays live however long the test
   * takes (what a held pong does is timing.test's), and only the state the
   * page has not heard is late.
   */
  const isPong = (m) => typeof m === 'string' && m.startsWith('{"type":"pong"');

  /** open opens the try-on on a phone. clock: the page's time is Playwright's, to be stopped (stopClock). */
  async function open({ clock = false } = {}) {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    if (clock) await ctx.clock.install();
    let holding = false;
    const queue = [];
    await ctx.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => (holding && !isPong(m) ? queue.push([ws, m]) : ws.send(m)));
    });
    const page = await ctx.newPage();
    const changes = [];
    asked(page);
    page.on('request', (r) => {
      if (/\/do\/tryon\.change$/.test(r.url())) changes.push(r.postDataJSON());
    });
    await page.goto(`${gs.url}/v2/try?look=quiet-blue&on=shed-ridge`, { waitUntil: 'load' });
    await live(page);
    await page.locator('[data-part="place"][data-place="shed-ridge"]').waitFor();
    return {
      ctx, page, changes,
      hold: () => (holding = true),
      release: () => {
        holding = false;
        for (const [ws, m] of queue.splice(0)) ws.send(m);
      },
    };
  }

  /** shown is the sentence as the screen shows it. */
  const shown = (page) =>
    page.evaluate(() => {
      const at = (p) => document.querySelector(`[data-part="${p}"]`);
      return {
        look: at('look')?.getAttribute('data-look') ?? null,
        place: at('place')?.getAttribute('data-place') ?? null,
        time: at('time')?.getAttribute('data-time') ?? null,
        bright: Number(at('bright')?.getAttribute('data-value')),
      };
    });

  /** held is the server's try-on, as the page's store holds it, in the same terms. */
  const held = (page) =>
    page.evaluate(() => {
      const l = window.glowstack.mine()?.tryon?.looks?.[0];
      if (!l) return null;
      const f = l.lifetime?.for ?? '';
      const s = /^\s*(\d+)\s*(h|m|min|s)?/.exec(f);
      const secs = s ? Number(s[1]) * (s[2] === 'h' ? 3600 : s[2]?.startsWith('m') ? 60 : 1) : 0;
      return {
        look: l.look,
        place: (l.place.targets ?? []).map((t) => t.id).join(','),
        time: !l.lifetime || (!l.lifetime.for && !l.lifetime.until) ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '',
        bright: Math.round(l.brightness * 100),
      };
    });

  /** applied is the look Put on put on the house, in the same terms. */
  async function applied() {
    const ls = await layers();
    assert.equal(ls.length, 1, `one look on the house, not ${ls.length}`);
    const l = ls[0];
    const secs = Number(/(\d+)/.exec(l.lifetime?.for ?? '')?.[1] ?? 0);
    return {
      look: l.preset,
      place: (l.targets ?? [l.target]).join(','),
      time: !l.lifetime ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '',
      bright: Math.round((l.params?.brightness ?? 1) * 100),
    };
  }

  const putOnButton = (page) => page.getByRole('button', { name: /^(Put on the house|Put on \(practice\)|Try again)$/ });

  /** asked counts what left the page, by kind, for a press to know it was taken (pressed()). */
  function asked(page) {
    if (!page.asked) {
      page.asked = { change: 0, putOn: 0 };
      page.on('request', (r) => {
        if (/\/do\/tryon\.change$/.test(r.url())) page.asked.change++;
        if (/\/do\/tryon\.put_on$/.test(r.url())) page.asked.putOn++;
      });
    }
    return page.asked;
  }

  /**
   * pressed presses a control until the press is taken, as a person would:
   * taken is the request leaving the page (page.asked[kind] grew). While the
   * control is busy with a press, it waits for that press's answer; a press
   * the page itself refused, sending nothing (the gate shut for a moment
   * between the click and the stamp: "isn't answering this screen right
   * now"), is pressed again. before runs just ahead of each press.
   */
  async function pressed(page, control, kind, before = async () => {}) {
    const n = asked(page)[kind];
    await until(async () => {
      if (page.asked[kind] > n) return true;
      const c = control();
      if ((await c.count()) === 0) return false;
      if ((await c.getAttribute('aria-busy')) === 'true') return false; // its answer is on the way
      await live(page);
      if (!(await c.isEnabled())) return false;
      await before();
      await c.click();
      await page.evaluate(() => 0); // the request, if it went, is seen by now
      return page.asked[kind] > n;
    }, async () => {
      const c = control();
      const one = (await c.count()) ? c.first() : null;
      const said = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400);
      return `the ${kind} was taken (sent ${page.asked[kind] - n}; the control: ${one ? `"${await one.innerText().catch(() => '?')}", busy ${await one.getAttribute('aria-busy').catch(() => '?')}, enabled ${await one.isEnabled().catch(() => '?')}` : 'none'}; live ${await page.evaluate(() => document.querySelector('[data-gate]')?.getAttribute('data-live'))}; the screen said: ${said})`;
    });
  }

  /** pressPutOn presses Put on and returns the sentence shown at that moment. */
  async function pressPutOn(page) {
    await until(async () => { await live(page); return (await putOnButton(page).count()) > 0 && (await putOnButton(page).isEnabled()); }, 'Put on can be pressed');
    let atPress = null;
    await pressed(page, () => putOnButton(page), 'putOn', async () => {
      atPress = await shown(page);
      assert.deepEqual(atPress, await held(page), 'at the press, the sentence shown is the server\'s try-on');
    });
    return atPress;
  }

  const onTonight = (page) =>
    page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 }).catch(async (err) => {
      const said = await page.locator('main').innerText().catch(() => '');
      throw new Error(`${err.message}\nThe screen said: ${said.replace(/\s+/g, ' ').slice(0, 600)}`);
    });

  /** The parts of the sentence: how to change each, and what the change sets. */
  const PARTS = {
    bright: {
      control: (page) => page.getByRole('slider', { name: /^Brightness of/ }),
      // pressed until it takes: a key while the gate is shut for a moment does nothing, by design. Taken is
      // the change leaving the page, as for a press (pressed()): a refusal puts the slider back to the
      // server's value, which can come before the slider is read.
      change: async (page) => {
        const slider = page.getByRole('slider', { name: /^Brightness of/ });
        const n = asked(page).change;
        await until(async () => {
          if (page.asked.change > n) return true;
          await live(page);
          await slider.focus();
          await page.keyboard.press('Home');
          await page.evaluate(() => 0); // the request, if it went, is seen by now
          return page.asked.change > n;
        }, 'the brightness change was sent');
      },
      want: { bright: 0 },
    },
    time: {
      control: (page) => page.getByRole('button', { name: /until I take it off/ }),
      change: async (page) => {
        await reach(page, () => page.getByRole('button', { name: /until I take it off/ }).click({ timeout: 2_000 }), /\/try\/time$/);
        await reach(page, () => page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click({ timeout: 2_000 }), /\/try$/);
      },
      want: { time: '10m' },
    },
    place: {
      control: (page) => page.getByRole('button', { name: /^Shed ridge/ }),
      change: async (page) => {
        await reach(page, () => page.getByRole('button', { name: /^Shed ridge/ }).click({ timeout: 2_000 }), /\/try\/place$/);
        await pressed(page, () => page.getByRole('button', { name: /^Tower\b/ }).first(), 'change');
        await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      },
      want: { place: 'tower' },
    },
    look: {
      control: (page) => page.getByRole('button', { name: /^Quiet blue/ }),
      change: async (page) => {
        await reach(page, () => page.getByRole('button', { name: /^Quiet blue/ }).click({ timeout: 2_000 }), /\/looks$/);
        await reach(page, () => page.getByRole('link', { name: /^Try on Signal amber/ }).click({ timeout: 2_000 }), /\/try$/);
      },
      want: { look: 'signal-amber' },
    },
  };

  const refuse = (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' } }) });

  for (const [name, part] of Object.entries(PARTS)) {
    test(`${name}: a refused change shows the refusal and the server's value; Put on puts on what is shown`, { skip }, async () => {
      await clean();
      const o = await open();
      try {
        await o.page.route(/\/do\/tryon\.change$/, refuse);
        await part.change(o.page);
        await o.page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' }).waitFor();
        assert.deepEqual(await shown(o.page), await held(o.page), 'the sentence is the server\'s, not the refused value');
        const atPress = await pressPutOn(o.page);
        await onTonight(o.page);
        assert.deepEqual(await applied(), atPress);
      } finally {
        await o.ctx.close();
      }
    });

    // An unanswered change is the refused one's wiring with another answer, whose line is
    // putting.test.ts's ("a change: busy until its answer…"): not walked again.

    // Put on waits for any part's change (edits.pending, the same for every part): one part shows it.
    if (name === 'bright') test(`${name}: a change still pending holds Put on back; then what went on is the changed sentence`, { skip }, async () => {
      await clean();
      const o = await open({ clock: true });
      try {
        let let_go;
        const gate = new Promise((ok) => (let_go = ok));
        let answered;
        const answer = new Promise((ok) => (answered = ok));
        // the change reaches the hub at once and its answer waits: a request held there would be stale by the
        // hub's clock once it arrived, 4 s after its pong (F3b.10), which a busy machine reaches
        await o.page.route(/\/do\/tryon\.change$/, async (r) => {
          const res = await r.fetch();
          answered(res);
          await gate;
          await r.fulfill({ response: res });
        });
        // A change unanswered for 5 s of the page's time is unconfirmed, and Put on is free again: the page's
        // time stands still from just before the change until it is let go, so a busy machine's slow looks stay
        // inside it. A page whose time stands still sends no pings, so it is stopped just after a pong.
        await heard(o.page);
        await stopClock(o.page);
        await part.change(o.page);
        await until(async () => await putOnButton(o.page).isDisabled(), 'Put on waits for the change');
        await later(300);
        assert.equal(await putOnButton(o.page).isDisabled(), true, 'still waiting while the change is pending');
        let_go();
        await o.page.clock.resume();
        // Nor did it ping: its last pong is old by the hub's clock, which refuses a press stamped with it as
        // too late (F3b.10). Press once it has heard a pong since.
        await heard(o.page);
        // On a busy machine the change can reach the hub over 4 s after its pong, and the hub refuses it as too
        // late (F3b.10), rightly: then the screen says so, and what goes on is the sentence it shows.
        const res = await answer;
        const late = res.status() === 409 && (await res.json()).error?.code === 'stale';
        if (late) await o.page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'too late' }).waitFor();
        const atPress = await pressPutOn(o.page);
        if (!late) for (const [k, v] of Object.entries(part.want)) assert.equal(atPress[k], v, `the change is in the sentence (${k})`);
        await onTonight(o.page);
        assert.deepEqual(await applied(), atPress);
      } finally {
        await o.ctx.close();
      }
    });
  }

  // Held elsewhere, each shown by a planted defect red there (the fourth pass's table):
  //   - the hold from Put on's press to its answer, every part: putting.test.ts ("from the press until
  //     the answer the sentence is frozen…");
  //   - Put on done with the state before the reply, Tonight on the state: putting.test.ts ("it went on
  //     while the try-on … is on screen…"); refused: putting.test.ts ("Put on refused…");
  //   - Back closes a sheet: shells.test.mjs ("Back, Escape and the down arrow close a sheet");
  //   - Put on names the version shown (pending across Back and another look, review 3's R1 and R2):
  //     putting.test.ts for the press, internal/uiapi's TestPutOnNamesTheTryOnItShowed,
  //     TestPutOnWithTheVersionShown and TestTheVersionCoversWhatPutOnReads for the server;
  //   - Undo pending while another look goes on: internal/uiapi's TestUndoNamesItsStep;
  //   - the raise sends what its button names: putting.test.ts ("the raise sends what its button names…").

  /**
   * holdCommand keeps one command at the network until let go. By default
   * its request waits there: it reaches the server only on release. With
   * drop, it reaches the server on release and its reply is lost. With
   * reply, it reaches the server at once and its reply waits: the server
   * has done it, the page does not know yet (the hub refuses a press that
   * arrives over 4 s after its pong, F3b.10, so a request held longer is
   * stale by the hub's clock, which a test cannot hold). sent is what was
   * pressed; landed resolves once the server has answered the first.
   */
  async function holdCommand(page, name, { drop = false, reply = false } = {}) {
    let let_go, answered;
    const gate = new Promise((ok) => (let_go = ok));
    const landed = new Promise((ok) => (answered = ok));
    const sent = [];
    await page.route(new RegExp(`/do/${name.replace('.', '\\.')}$`), async (r) => {
      sent.push(r.request().postDataJSON());
      if (!reply) await gate;
      const res = await r.fetch().catch(() => null);
      answered(res?.status() ?? null);
      if (reply) await gate;
      if (drop || !res) await r.abort('connectionfailed');
      else await r.fulfill({ response: res });
    });
    return { sent, landed, release: () => let_go() };
  }

  /** looksOf lists the looks on the house by preset, with place and brightness. */
  const looksOf = async () =>
    (await layers()).filter((l) => l.id !== 'other-phone').map((l) => ({ look: l.preset, place: (l.targets ?? [l.target]).join(','), bright: Math.round((l.params?.brightness ?? 1) * 100) }));

  // S1 is putting.test.ts's ("the sentence shows the try-on pressed…", shownTryOn).
  // S2 is putting.test.ts's ("changed": … refusedText).

  /** putOnFromLink puts a look on through a try-on link and Put on, and waits for Tonight. */
  async function putOnFromLink(page, look, place) {
    // swap=1: a try-on already open takes the look (on its place); with none, the link starts one on place.
    await page.goto(`${gs.url}/v2/try?look=${look}&on=${place}&swap=1`, { waitUntil: 'load' });
    await live(page);
    await page.locator(`[data-part="look"][data-look="${look}"]`).waitFor();
    await pressPutOn(page);
    await onTonight(page);
  }

  test('review 3, R3: Undo with its answer lost and its label stale names the step it showed, and a stale press undoes nothing else', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      await putOnFromLink(o.page, 'signal-amber', 'shed-ridge');
      await putOnFromLink(o.page, 'quiet-blue', 'shed-ridge');
      const button = o.page.getByRole('button', { name: /^Undo: Take Quiet blue off/ });
      await button.waitFor();
      const step = await o.page.evaluate(() => window.glowstack.mine()?.undo_step);
      const undo = await holdCommand(o.page, 'undo', { drop: true });
      o.hold(); // the state that would update the label is held
      await button.click();
      undo.release();
      await o.page.getByText("We couldn't confirm the undo", { exact: false }).waitFor();
      await until(async () => (await looksOf()).every((l) => l.look !== 'quiet-blue'), 'the first undo took Quiet blue off');
      await o.page.unroute(/\/do\/undo$/);
      const sent = [];
      o.page.on('request', (r) => r.url().endsWith('/do/undo') && sent.push(r.postDataJSON()));
      await until(async () => await button.isEnabled(), 'the stale label can be pressed');
      await button.click();
      await o.page.getByText('That changed', { exact: false }).waitFor();
      assert.deepEqual([undo.sent[0]?.step, sent[0]?.step], [step, step], 'both presses named the step the label described');
      assert.deepEqual((await looksOf()).map((l) => l.look), ['signal-amber'], 'Signal amber, never named, is still on');
      o.release();
      await o.page.getByRole('button', { name: /^Undo: Take Signal amber off/ }).waitFor();
    } finally {
      await o.ctx.close();
    }
  });

  test('the list of places reopened on a chosen strip opens its place and shows it chosen', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      await reach(o.page, () => PARTS.place.control(o.page).click({ timeout: 2_000 }), /\/try\/place$/);
      await live(o.page);
      await o.page.getByRole('button', { name: /^Show the strips of Shed$/ }).click();
      await o.page.getByRole('button', { name: /^Shed eave south/ }).click();
      await o.page.getByRole('button', { name: /^Shed eave south/ }).and(o.page.locator('[aria-pressed="true"]')).waitFor();
      await o.page.getByRole('button', { name: 'Close' }).first().click();
      await o.page.waitForURL(/\/try$/);
      // The place token is locked until the change is resolved; then it opens the list again.
      // (each poll asks of what is on the screen now: a locator that matches nothing would wait 30 s to say so)
      const enabled = async (l) => (await l.count()) > 0 && (await l.first().isEnabled());
      await until(async () => { await live(o.page); return (await enabled(PARTS.place.control(o.page))) || (await enabled(o.page.getByRole('button', { name: /^Shed eave south/ }))); }, 'the place can be changed');
      await o.page.getByRole('button', { name: /^Shed eave south/ }).click();
      await o.page.waitForURL(/\/try\/place$/);
      const chosen = o.page.locator('[aria-pressed="true"]').filter({ hasText: 'Shed eave south' });
      await chosen.waitFor();
      assert.notEqual(await o.page.locator('ul[aria-label^="The strips of"]').getAttribute('aria-label'), 'The strips of Everything', 'the nearest place opens, not Everything');
      assert.ok(await chosen.isVisible(), 'the chosen strip is on screen');
    } finally {
      await o.ctx.close();
    }
  });
});
