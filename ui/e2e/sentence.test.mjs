// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The try-on's one rule (package WP3, review 1, M1 to M3): what the
// sentence shows is exactly what Put on does, and what the screen says is
// on is what the house has confirmed.
//
// For each part of the sentence (look, place, time, brightness) and each
// moment a change can meet (refused, not answered, still pending when Put
// on is pressed, attempted while Put on is pending), it checks:
//   - after the change has its answer, the sentence shows the server's
//     try-on (mine), never a value the server does not hold, and a change
//     that was not done says so at its part;
//   - Put on cannot be pressed while a change is unsettled, and nothing in
//     the sentence can be changed from the press until the answer;
//   - what went on the house equals the sentence shown at the press.
// And for each kind of answer to Put on (done with the state after the
// reply, done with the state before it, refused): the screen moves to
// Tonight only once the state shows the look, and stays, with the
// server's sentence, when refused.
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, ownServers, playwright, startGlowstack } from './harness.mjs';

// Its tests share the browser, each with a server (and fake controllers) of its own: they run side by side, six at once (each server streams to its fakes).
describe('the try-on sentence', { concurrency: 6 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // Each test has a server (and fake controllers) of its own: they run side by side.
  const { gs, test } = ownServers(() => startGlowstack(undefined, { fakes: true }));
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
    assert.fail(`timed out: ${what}`);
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
   */
  async function open() {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    let holding = false;
    const queue = [];
    await ctx.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => (holding ? queue.push([ws, m]) : ws.send(m)));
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
    }, `the ${kind} was taken`);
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
      // pressed until it takes: a key while the gate is shut for a moment does nothing, by design
      change: async (page) => {
        const slider = page.getByRole('slider', { name: /^Brightness of/ });
        await until(async () => {
          await live(page);
          await slider.focus();
          await page.keyboard.press('Home');
          return (await slider.inputValue()) === '0';
        }, 'the brightness went to 0');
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

    test(`${name}: an unanswered change shows the server's value and says so; Put on puts on what is shown`, { skip }, async () => {
      await clean();
      const o = await open();
      try {
        await o.page.route(/\/do\/tryon\.change$/, (r) => r.abort('connectionfailed'));
        await part.change(o.page);
        await o.page.locator('[data-sentence] [role="alert"]').filter({ hasText: "couldn't confirm" }).waitFor();
        assert.deepEqual(await shown(o.page), await held(o.page));
        const atPress = await pressPutOn(o.page);
        await onTonight(o.page);
        assert.deepEqual(await applied(), atPress);
      } finally {
        await o.ctx.close();
      }
    });

    test(`${name}: a change still pending holds Put on back; then what went on is the changed sentence`, { skip }, async () => {
      await clean();
      const o = await open();
      try {
        let let_go;
        const gate = new Promise((ok) => (let_go = ok));
        await o.page.route(/\/do\/tryon\.change$/, async (r) => {
          await gate;
          await r.continue();
        });
        await part.change(o.page);
        await until(async () => await putOnButton(o.page).isDisabled(), 'Put on waits for the change');
        await later(300);
        assert.equal(await putOnButton(o.page).isDisabled(), true, 'still waiting while the change is pending');
        let_go();
        const atPress = await pressPutOn(o.page);
        for (const [k, v] of Object.entries(part.want)) assert.equal(atPress[k], v, `the change is in the sentence (${k})`);
        await onTonight(o.page);
        assert.deepEqual(await applied(), atPress);
      } finally {
        await o.ctx.close();
      }
    });

    test(`${name}: from the press of Put on until its answer the part cannot be changed; what went on is the sentence at the press`, { skip }, async () => {
      await clean();
      const o = await open();
      try {
        let let_go;
        const gate = new Promise((ok) => (let_go = ok));
        await o.page.route(/\/do\/tryon\.put_on$/, async (r) => {
          await gate;
          await r.continue();
        });
        const atPress = await pressPutOn(o.page);
        await o.page.getByRole('button', { name: /^Putting on/ }).waitFor();
        assert.equal(await part.control(o.page).isDisabled(), true, 'the part is frozen');
        // Every way in: a forced click, and the keys, do nothing.
        await part.control(o.page).click({ force: true, timeout: 1000 }).catch(() => {});
        await o.page.keyboard.press('Home');
        await later(300);
        assert.match(o.page.url(), /\/try$/, 'nothing opened');
        assert.deepEqual(o.changes, [], 'no change was sent');
        assert.deepEqual(await shown(o.page), atPress, 'the sentence is as it was pressed');
        let_go();
        await onTonight(o.page);
        assert.deepEqual(await applied(), atPress);
      } finally {
        await o.ctx.close();
      }
    });
  }

  test('Put on done, the reply before the state: Putting on… stays until the state shows the look, then Tonight', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      o.hold();
      const atPress = await pressPutOn(o.page);
      await until(async () => (await layers()).length === 1, 'the server has put it on');
      await later(1500);
      assert.match(o.page.url(), /\/try$/, 'not on Tonight on the reply alone');
      await o.page.getByRole('button', { name: /^Putting on/ }).waitFor();
      o.release();
      await onTonight(o.page);
      await o.page.locator('main [data-look]').filter({ hasText: 'Quiet blue' }).waitFor();
      assert.deepEqual(await applied(), atPress);
    } finally {
      await o.ctx.close();
    }
  });

  test('Put on done, the state before the reply: Tonight on the state, showing the look', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      await o.page.route(/\/do\/tryon\.put_on$/, async (r) => {
        const res = await r.fetch();
        await later(2000);
        await r.fulfill({ response: res }).catch(() => {});
      });
      const atPress = await pressPutOn(o.page);
      await onTonight(o.page);
      await o.page.locator('main [data-look]').filter({ hasText: 'Quiet blue' }).waitFor();
      assert.deepEqual(await applied(), atPress);
    } finally {
      await o.ctx.close();
    }
  });

  test('Put on refused: the refusal, the server\'s sentence, nothing on the house, and the sentence can be changed again', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      await o.page.route(/\/do\/tryon\.put_on$/, refuse);
      await pressPutOn(o.page);
      await o.page.getByText('That change came too late', { exact: false }).waitFor();
      assert.match(o.page.url(), /\/try$/);
      assert.deepEqual(await shown(o.page), await held(o.page));
      assert.equal((await layers()).length, 0);
      assert.equal(await PARTS.bright.control(o.page).isDisabled(), false);
    } finally {
      await o.ctx.close();
    }
  });

  test('the time sheet has its own address: Back closes it to the try-on, which is as it was', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      const before = await shown(o.page);
      await reach(o.page, () => PARTS.time.control(o.page).click({ timeout: 2_000 }), /\/try\/time$/);
      await o.page.locator('dialog[open]').waitFor();
      await o.page.goBack();
      await o.page.waitForURL(/\/try$/);
      await o.page.locator('dialog[open]').waitFor({ state: 'detached' });
      assert.deepEqual(await shown(o.page), before);
    } finally {
      await o.ctx.close();
    }
  });

  // ---------------------------------------------------------------------
  // The rule as a structure (WP3 review 2): every command that changes the
  // lights does what was shown at its press, whatever changes the screen's
  // context between the press and the answer: a control, Back and another
  // look, a link inside the app, the other command, a second phone. What
  // went on, and which dimmers moved, are read from the server, not from
  // the page.

  const zones = async () => (await (await fetch(gs.url + '/api/v1/brightness')).json()).zones ?? {};
  const setZones = (z) => fetch(gs.url + '/api/v1/brightness', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zones: z }) });

  /** hold keeps one command's requests at the network until let go; sent counts them, and reached says whether one got to the server. */
  async function holdCommand(page, name, { drop = false } = {}) {
    let let_go;
    const gate = new Promise((ok) => (let_go = ok));
    const sent = [];
    await page.route(new RegExp(`/do/${name.replace('.', '\\.')}$`), async (r) => {
      sent.push(r.request().postDataJSON());
      await gate;
      if (drop) {
        await r.fetch().catch(() => {});
        await r.abort('connectionfailed');
      } else await r.continue();
    });
    return { sent, release: () => let_go() };
  }

  /** inAppLink follows a link inside the app (no reload): the router reads the address on popstate. */
  const inAppLink = (page, path) =>
    page.evaluate((p) => {
      history.pushState(history.state, '', new URL(p, document.baseURI).href);
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, path);

  const WAYS = {
    'Back, then another look in Looks': async (page) => {
      await page.goBack();
      await page.waitForURL(/\/looks$/);
      await live(page);
      await page.getByRole('link', { name: /^Try on Signal amber/ }).click();
      await page.waitForURL(/\/try$/);
    },
    'a link inside the app to another look': async (page) => {
      await inAppLink(page, 'try?look=signal-amber&swap=1');
      await page.waitForURL(/\/try$/);
    },
    'a second phone changes the house': async () => {
      ctl('push', '--id', 'other-phone', 'shed-ridge', 'signal-amber');
    },
  };

  /** openFromLooks opens the try-on the way a person does, so Back goes to Looks. */
  async function openFromLooks() {
    const o = await open();
    await o.page.goto(`${gs.url}/v2/looks`, { waitUntil: 'load' });
    await live(o.page);
    await o.page.getByRole('link', { name: /^Try on Quiet blue/ }).click();
    await o.page.waitForURL(/\/try$/);
    await o.page.locator('[data-part="look"][data-look="quiet-blue"]').waitFor();
    await until(async () => await putOnButton(o.page).isEnabled(), 'the swap from Looks is resolved');
    o.changes.length = 0; // count only what is sent from the press on
    return o;
  }

  /**
   * The rule as the server keeps it (decision 19): Put on names the try-on's
   * version on screen, Undo names the step its words describe, and the
   * server does exactly that or refuses with "changed". So these cases let
   * the screen's context change between the press and the answer, and check
   * that the command received named what was on screen and that the house
   * then holds exactly that, or nothing new.
   */

  /** version is the try-on's version the screen holds. */
  const version = (page) => page.evaluate(() => window.glowstack.mine()?.tryon?.version ?? null);

  /** looksOf lists the looks on the house by preset, with place and brightness. */
  const looksOf = async () =>
    (await layers()).filter((l) => l.id !== 'other-phone').map((l) => ({ look: l.preset, place: (l.targets ?? [l.target]).join(','), bright: Math.round((l.params?.brightness ?? 1) * 100) }));

  /** onlyWhatWasShown checks that the house holds the sentence shown at the press, or nothing from this press. */
  async function onlyWhatWasShown(page, atPress, before) {
    await until(async () => (await looksOf()).length !== before.length || (await page.getByText('That changed', { exact: false }).count()) > 0 || (await page.getByText('too late', { exact: false }).count()) > 0 || (await putOnButton(page).filter({ hasText: 'Try again' }).count()) > 0, 'an answer');
    const added = (await looksOf()).filter((l) => !before.some((b) => b.look === l.look && b.place === l.place && b.bright === l.bright));
    for (const l of added) assert.deepEqual({ look: l.look, place: l.place, bright: l.bright }, { look: atPress.look, place: atPress.place, bright: atPress.bright }, 'what went on is what was shown');
    return added.length;
  }

  for (const [way, change] of Object.entries(WAYS)) {
    for (const drop of [false, true]) {
      test(`Put on pending (${drop ? 'its reply lost' : 'answered'}), then ${way}: it names what was shown, and does that or nothing`, { skip }, async () => {
        await clean();
        const o = await openFromLooks();
        try {
          const before = await looksOf();
          const v = await version(o.page);
          const put = await holdCommand(o.page, 'tryon.put_on', { drop });
          const atPress = await pressPutOn(o.page);
          await change(o.page);
          await later(300);
          put.release();
          assert.equal(put.sent[0]?.expect, v, 'Put on named the version on screen');
          await onlyWhatWasShown(o.page, atPress, before);
          assert.equal((await looksOf()).filter((l) => l.look === 'signal-amber' && l.place !== 'shed-ridge').length, 0, 'the other look was not put on by that press');
        } finally {
          await o.ctx.close();
        }
      });
    }
  }

  test('review 3, R1: a first start unanswered across Back and a second start; Put on names the second, and is refused when the first lands', { skip }, async () => {
    await clean();
    const ctx = await browser.newContext(VIEWPORTS[0]);
    try {
      const page = await ctx.newPage();
      await page.goto(`${gs.url}/v2/looks`, { waitUntil: 'load' });
      await live(page);
      let firstSeen = false;
      let letFirst;
      const firstGate = new Promise((ok) => (letFirst = ok));
      await page.route(/\/do\/tryon\.start$/, async (r) => {
        if (firstSeen) return r.continue();
        firstSeen = true;
        await firstGate;
        await r.continue();
      });
      await page.getByRole('link', { name: /^Try on Quiet blue/ }).click();
      await until(async () => firstSeen, 'the first start is on its way');
      await page.goBack();
      await page.waitForURL(/\/looks$/);
      await live(page);
      await page.getByRole('link', { name: /^Try on Signal amber/ }).click();
      await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      const before = await looksOf();
      const v = await version(page);
      const put = await holdCommand(page, 'tryon.put_on');
      const atPress = await pressPutOn(page);
      assert.equal(atPress.look, 'signal-amber');
      letFirst(); // the first start lands: the try-on is now Quiet blue, another version
      await later(500);
      put.release();
      assert.equal(put.sent[0]?.expect, v);
      await onlyWhatWasShown(page, atPress, before);
      assert.equal((await looksOf()).filter((l) => l.look === 'quiet-blue').length, 0, 'Quiet blue, never shown at the press, did not go on');
    } finally {
      await ctx.close();
    }
  });

  test('review 3, R2: an edit whose answer is lost lands after Put on is pressed; Put on is refused, then puts on what is shown', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      // The edit reaches the page as a failure at once, and reaches Glowstack only later.
      let kept = null;
      await o.page.route(/\/do\/tryon\.change$/, async (r) => {
        kept = { url: r.request().url(), body: r.request().postData() };
        await r.fulfill({ status: 502, body: 'bad gateway' });
      });
      await PARTS.bright.change(o.page);
      await o.page.locator('[data-sentence] [role="alert"]').filter({ hasText: "couldn't confirm" }).waitFor();
      assert.equal((await shown(o.page)).bright, 100, 'the sentence shows what Glowstack has said');
      const before = await looksOf();
      const put = await holdCommand(o.page, 'tryon.put_on');
      const atPress = await pressPutOn(o.page);
      const late = await fetch(kept.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: kept.body });
      assert.equal(late.status, 200, 'the late edit was done');
      put.release();
      await onlyWhatWasShown(o.page, atPress, before);
      assert.equal((await looksOf()).filter((l) => l.bright === 0).length, 0, 'the unseen 0% did not go on');
      await o.page.getByText('That changed', { exact: false }).waitFor();
      // The screen now shows what is there, and a new press puts that on.
      await until(async () => (await shown(o.page)).bright === 0, 'the sentence shows the edit that landed');
      await o.page.unroute(/\/do\/tryon\.put_on$/);
      const again = await pressPutOn(o.page);
      await onTonight(o.page);
      assert.deepEqual(await applied(), again);
    } finally {
      await o.ctx.close();
    }
  });

  /** lateEdit sets brightness 0% with its answer lost: the page is told it failed, and the request is kept to deliver later. */
  async function lateEdit(page) {
    let kept = null;
    await page.route(/\/do\/tryon\.change$/, async (r) => {
      kept = { url: r.request().url(), body: r.request().postData() };
      await r.fulfill({ status: 502, body: 'bad gateway' });
    });
    await PARTS.bright.change(page);
    await page.locator('[data-sentence] [role="alert"]').filter({ hasText: "couldn't confirm" }).waitFor();
    await page.unroute(/\/do\/tryon\.change$/);
    return async () => {
      const late = await fetch(kept.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: kept.body });
      assert.equal(late.status, 200, 'the late edit was done');
    };
  }

  test('review 4, S1: from the press of Put on until its answer the sentence is the one pressed, whatever state arrives; then the new one', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      const deliver = await lateEdit(o.page);
      const put = await holdCommand(o.page, 'tryon.put_on');
      const atPress = await pressPutOn(o.page);
      assert.equal(atPress.bright, 100);
      await deliver();
      // The state with 0% has reached the page while Put on is unanswered.
      await until(async () => (await held(o.page))?.bright === 0, 'the page holds the 0% state');
      await o.page.getByRole('button', { name: /^Putting on/ }).waitFor();
      assert.deepEqual(await shown(o.page), atPress, 'the sentence is still the one pressed');
      put.release();
      await o.page.getByText('That changed', { exact: false }).waitFor();
      await until(async () => (await shown(o.page)).bright === 0, 'with the answer, the sentence is the new one');
    } finally {
      await o.ctx.close();
    }
  });

  test('review 4, S2: a "changed" refusal says "That changed." over the old sentence, and "Here is what it is now" only with the new one', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      const deliver = await lateEdit(o.page);
      const before = await looksOf();
      const put = await holdCommand(o.page, 'tryon.put_on');
      const atPress = await pressPutOn(o.page);
      o.hold(); // what the server sends next does not reach the page
      await deliver();
      put.release();
      const notice = o.page.getByText(/^That changed\./);
      await notice.waitFor();
      assert.equal((await notice.first().textContent()).trim(), 'That changed.', 'only that, over the old sentence');
      assert.deepEqual(await shown(o.page), atPress, 'the old sentence is still shown');
      assert.deepEqual(await looksOf(), before, 'nothing went on');
      o.release();
      await o.page.getByText('That changed. Here is what it is now.').waitFor();
      assert.equal((await shown(o.page)).bright, 0, 'with the new sentence');
    } finally {
      await o.ctx.close();
    }
  });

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

  test('review 3, R3: Undo pending while another look is put on names its own step, and undoes nothing else', { skip }, async () => {
    await clean();
    const o = await open();
    try {
      await putOnFromLink(o.page, 'quiet-blue', 'shed-ridge');
      const undo = await holdCommand(o.page, 'undo');
      await o.page.getByRole('button', { name: /^Undo: Take Quiet blue off/ }).click();
      // Another command meanwhile, in the app: Looks, Signal amber, Put on.
      await o.page.getByRole('link', { name: 'Looks', exact: true }).last().click();
      await o.page.waitForURL(/\/looks$/);
      await live(o.page);
      await o.page.getByRole('link', { name: /^Try on Signal amber/ }).click();
      await o.page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      await pressPutOn(o.page);
      await onTonight(o.page);
      undo.release();
      await later(1500);
      const looks = (await looksOf()).map((l) => l.look).sort();
      assert.ok(looks.includes('signal-amber'), 'the undo did not take back the newer step');
      assert.ok(looks.includes('quiet-blue') || looks.length === 1, 'it undid Quiet blue or nothing');
    } finally {
      await o.ctx.close();
    }
  });

  for (const drop of [false, true]) {
    test(`Raise (${drop ? 'its reply lost' : 'answered'}) raises the dimmers it names, whatever the place becomes`, { skip }, async () => {
      await clean();
      await setZones({ shed: 0, tower: 0 });
      const o = await open();
      try {
        const button = o.page.getByRole('button', { name: /^Raise Shed/ });
        await button.waitFor();
        const raise = await holdCommand(o.page, 'dimmer.set', { drop });
        await button.click();
        // The place changed meanwhile, through the list.
        await PARTS.place.change(o.page);
        raise.release();
        assert.deepEqual(raise.sent.map((c) => [c.zone, c.level]), [['shed', 1]], 'Raise sent exactly what its button named');
        await until(async () => (await zones()).shed > 0, 'Shed is raised');
        assert.equal((await zones()).tower, 0, 'Tower was not');
      } finally {
        await o.ctx.close();
        await setZones({ shed: 1, tower: 1 });
      }
    });
  }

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
