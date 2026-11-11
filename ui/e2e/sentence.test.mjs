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
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { VIEWPORTS, chrome, glowctlBin, playwright, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';

let gs, browser;
const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;

before(async () => {
  if (skip) return;
  gs = await startGlowstack(undefined, { fakes: true });
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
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
 * live waits until the page's link is live. On a loaded machine the link
 * can go to Checking for a moment, which disables every control that
 * changes the lights (and drops a press made then, as it should); each
 * step here waits for it, as a person would wait for the control.
 */
const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 30_000 });

/** clean takes every look off and waits until none is left (a look taken off fades). */
async function clean() {
  ctl('rm', '--all');
  await until(async () => (await layers()).length === 0, 'the house is empty');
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

/** pressPutOn presses Put on and returns the sentence shown at that moment. */
async function pressPutOn(page) {
  await until(async () => { await live(page); return await putOnButton(page).isEnabled(); }, 'Put on can be pressed');
  const atPress = await shown(page);
  assert.deepEqual(atPress, await held(page), 'at the press, the sentence shown is the server\'s try-on');
  await putOnButton(page).click();
  return atPress;
}

const onTonight = (page) => page.waitForURL((u) => u.pathname.endsWith('/v2/'), { timeout: 15_000 });

/** The parts of the sentence: how to change each, and what the change sets. */
const PARTS = {
  bright: {
    control: (page) => page.getByRole('slider', { name: /^Brightness of/ }),
    change: async (page) => {
      await live(page);
      await page.getByRole('slider', { name: /^Brightness of/ }).focus();
      await page.keyboard.press('Home');
    },
    want: { bright: 0 },
  },
  time: {
    control: (page) => page.getByRole('button', { name: /until I take it off/ }),
    change: async (page) => {
      await live(page);
      await page.getByRole('button', { name: /until I take it off/ }).click();
      await page.waitForURL(/\/try\/time$/);
      await live(page);
      await page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click();
      await page.waitForURL(/\/try$/);
    },
    want: { time: '10m' },
  },
  place: {
    control: (page) => page.getByRole('button', { name: /^Shed ridge/ }),
    change: async (page) => {
      await live(page);
      await page.getByRole('button', { name: /^Shed ridge/ }).click();
      await page.waitForURL(/\/try\/place$/);
      await live(page);
      await page.getByRole('button', { name: /^Tower\b/ }).first().click();
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(/\/try$/);
    },
    want: { place: 'tower' },
  },
  look: {
    control: (page) => page.getByRole('button', { name: /^Quiet blue/ }),
    change: async (page) => {
      await live(page);
      await page.getByRole('button', { name: /^Quiet blue/ }).click();
      await page.waitForURL(/\/looks$/);
      await page.getByRole('link', { name: /^Try on Signal amber/ }).click();
      await page.waitForURL(/\/try$/);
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
    await PARTS.time.control(o.page).click();
    await o.page.waitForURL(/\/try\/time$/);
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

for (const [way, change] of Object.entries(WAYS)) {
  for (const drop of [false, true]) {
    test(`Put on pending (${drop ? 'its reply lost' : 'answered'}), then ${way}: what went on is the sentence at the press`, { skip }, async () => {
      await clean();
      const o = await openFromLooks();
      try {
        const put = await holdCommand(o.page, 'tryon.put_on', { drop });
        const atPress = await pressPutOn(o.page);
        await change(o.page);
        await later(300);
        assert.deepEqual(o.changes, [], 'no change to the try-on was sent while Put on was pending');
        put.release();
        // It went on as pressed, or (held past the server's deadline on a loaded machine) it was
        // refused and nothing went on: never late, and never another look.
        await until(async () => (await layers()).some((l) => l.preset === 'quiet-blue') || (await o.page.getByRole('button', { name: 'Try again' }).count()) > 0 || (await o.page.getByText('too late', { exact: false }).count()) > 0, 'the truth');
        const mine = (await layers()).find((l) => l.preset === 'quiet-blue');
        if (mine) {
          assert.equal((mine.targets ?? [mine.target]).join(','), atPress.place);
          assert.equal(Math.round((mine.params?.brightness ?? 1) * 100), atPress.bright);
        }
        assert.equal((await layers()).filter((l) => l.preset === 'signal-amber' && l.id !== 'other-phone').length, 0, 'the other look was not put on');
        assert.equal(put.sent.length, 1, 'Put on was sent once');
      } finally {
        await o.ctx.close();
      }
    });
  }
}

test('an edit whose reply is lost after it reached the server: Put on waits for the state, then puts on what the state says', { skip }, async () => {
  await clean();
  const o = await open();
  try {
    const edit = await holdCommand(o.page, 'tryon.change', { drop: true });
    o.hold(); // nothing from the server reaches the page: neither the state nor the answers to its pings
    await PARTS.bright.change(o.page);
    edit.release();
    await later(1500);
    assert.equal(await putOnButton(o.page).isDisabled(), true, 'Put on waits while the change is unresolved');
    o.release();
    await until(async () => (await shown(o.page)).bright === 0 && (await putOnButton(o.page).isEnabled()), 'the state resolves the change');
    const atPress = await pressPutOn(o.page);
    assert.equal(atPress.bright, 0);
    await onTonight(o.page);
    assert.deepEqual(await applied(), atPress);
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
      // The other command, and every route to the place: none can change the try-on now.
      assert.equal(await PARTS.place.control(o.page).isDisabled(), true, 'the place is locked while Raise is pending');
      await inAppLink(o.page, 'try/place');
      await o.page.waitForURL(/\/try\/place$/);
      await o.page.getByRole('button', { name: /^Tower\b/ }).first().click({ force: true, timeout: 1000 }).catch(() => {});
      await o.page.goBack();
      await later(300);
      assert.deepEqual(o.changes, [], 'no change to the try-on was sent while Raise was pending');
      assert.deepEqual(raise.sent.map((c) => [c.zone, c.level]), [['shed', 1]], 'Raise sent exactly what its button named');
      raise.release();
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
    await live(o.page);
    await PARTS.place.control(o.page).click();
    await o.page.waitForURL(/\/try\/place$/);
    await live(o.page);
    await o.page.getByRole('button', { name: /^Show the strips of Shed$/ }).click();
    await o.page.getByRole('button', { name: /^Shed eave south/ }).click();
    await o.page.getByRole('button', { name: /^Shed eave south/ }).and(o.page.locator('[aria-pressed="true"]')).waitFor();
    await o.page.getByRole('button', { name: 'Close' }).first().click();
    await o.page.waitForURL(/\/try$/);
    // The place token is locked until the change is resolved; then it opens the list again.
    await until(async () => { await live(o.page); return await PARTS.place.control(o.page).isEnabled().catch(() => false) || await o.page.getByRole('button', { name: /^Shed eave south/ }).isEnabled(); }, 'the place can be changed');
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
