// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// K2e (decision 36): one adjustment is one visit to a stepped control, and the screen says which: a visit's keys on
// a dimmer go with one identity as the command's group, and the server joins them into one undo step. Read on a
// phone (the Dimmers sheet, /v2/dimmers) and at a desk (the studio's Dimmers popover), one server for the file, each case a
// session of its own:
//
//   - eight keys on a dimmer, then Undo: one step, back to where the keys began;
//   - keys, Tab away and back, keys: two steps;
//   - a drag, then keys: two steps;
//   - keys, Undo, keys: the Undo ended it, the keys after are a step of their own;
//   - keys, Redo, keys: likewise after the Redo;
//   - keys, another screen's write, a key raced ahead of its news, keys after: the raced key joins the marked step
//     (decision 18, as a drag's), the news ends the adjustment, the keys after are a new step;
//   - Raise after keys down to zero: the level the adjustment began at; after two visits, the second visit's start.
//
// The stepper's taps and holds are kit.test.mjs's (K2e). Undo and Redo are sent as the screen sends them (its
// commands), naming the step the screen shows.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, goto, playwright, startGlowstack, until, within } from './harness.mjs';

describe('one adjustment is one visit (K2e, decision 36)', () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  // One server for the file (K2e review 1, S2): each case opens a browser context of its own, a session of its own
  // with its own undo list, and sets the shed back to 100% first, so no case reads another's history; the raise
  // target is set again by each case's own keys.
  let gs;
  let browser;
  before(async () => {
    if (skip) return;
    gs = await startGlowstack();
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  const live = (page) => within(page, 'the link live', page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true'));
  /** The house's level of a zone, 0 to 100, as the server holds it. */
  /** A request of the server's, its answer and its body each bounded and named (K2e review 1, S1). */
  const ask = async (what, url, init = {}) => {
    const r = await within(null, what, fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }));
    return { status: r.status, body: await within(null, `${what}: its body`, r.json()) };
  };
  const level = async (zone) => {
    const { body: b } = await ask("the house's levels", `${gs.url}/api/v1/brightness`);
    return Math.round((b.zones?.[zone] ?? b.Zones?.[zone] ?? NaN) * 100);
  };
  /** Another hand (no session): the shed set to v (0 to 1); its reply's version. */
  const other = async (zone, v) => {
    const r = await ask(`another hand's dimmer.set to ${v}`, `${gs.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone, level: v }) });
    assert.equal(r.status, 200, `another hand's dimmer.set: ${r.status}`);
    return r.body.v;
  };

  /**
   * A screen whose state messages can be held (the server's news of a write kept back, its pongs let through, so the
   * link stays proved): hold() keeps every state message from now; release() sends them on, in order.
   */
  async function screen(form) {
    const ctx = await within(null, 'a browser context', browser.newContext(form.viewport));
    // Every action the context's pages take is bounded by default; the waits that matter are named below too.
    ctx.setDefaultTimeout(20_000);
    ctx.setDefaultNavigationTimeout(20_000);
    let page = null;
    let held = null;
    let to = null;
    await ctx.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
      const server = ws.connectToServer();
      to = ws;
      server.onMessage((m) => {
        if (held && typeof m === 'string' && JSON.parse(m).type === 'state') held.push(m);
        else ws.send(m);
      });
      ws.onMessage((m) => server.send(m));
    });
    page = await within(null, 'a page', ctx.newPage());
    return {
      ctx,
      page,
      hold: () => {
        held = [];
      },
      release: () => {
        const q = held ?? [];
        held = null;
        for (const m of q) to?.send(m);
      },
    };
  }

  const FORMS = [
    {
      name: 'phone',
      viewport: VIEWPORTS[0],
      async open(page) {
        await goto(page, `${gs.url}/v2/dimmers`);
        await live(page);
        return page;
      },
      slider: (page, name) => page.getByRole('slider', { name, exact: true }),
    },
    {
      name: 'desk',
      viewport: VIEWPORTS[1],
      async open(page) {
        await goto(page, `${gs.url}/v2/`);
        await live(page);
        await within(page, "the Dimmers button pressed", page.getByRole('button', { name: /^Dimmers ·/ }).click());
        await within(page, 'the Dimmers popover', page.locator('[data-dimmers-popover] input[type=range]').first().waitFor());
        return page;
      },
      slider: (page, name) => page.locator('[data-dimmers-popover]').getByRole('slider', { name, exact: true }),
    },
  ];

  /** The case's dimmers: the shed's, and the next one in the list (Tab's target). */
  const SHED = 'Shed dimmer';
  async function dimmers(page, form) {
    const shed = form.slider(page, SHED);
    await within(page, "the shed's dimmer", shed.waitFor());
    current = [[page, shed]];
    return shed;
  }
  /**
   * What this screen's last command said it now offers (K2e review 2, M2r): its reply's version, and the undo and redo
   * steps it names. A history press waits for exactly that offer to be what the screen holds, never for any offer: the
   * reply comes over HTTP and the screen's state by the socket, in either order. Each case's page has its own.
   */
  const replies = new WeakMap();
  /** n presses of key on the focused dimmer, each matched to its own request's answer before the next. */
  async function keys(page, n, key = 'ArrowLeft') {
    let v = 0;
    for (let i = 0; i < n; i++) {
      // This key's own request (one sent after the key goes down), not any dimmer.set still outstanding.
      const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/do/dimmer.set'));
      await within(page, `a ${key}`, page.keyboard.press(key));
      const req = await within(page, `a ${key}'s dimmer.set sent`, sent);
      const res = await within(page, `a ${key}'s dimmer.set answered`, req.response());
      const reply = await within(page, 'its answer read', res.json());
      replies.set(page, reply);
      v = reply.v ?? v;
    }
    return v; // the last answer's version
  }
  /** offered waits until the screen holds the offer the last reply named: its version, and that undo (or redo) step. */
  async function offered(page, field) {
    const last = replies.get(page);
    assert.ok(last, 'a reply before a history press');
    await within(page, `the screen offers ${field} ${last[field]} at v${last.v}`, page.waitForFunction(({ field, step, v }) => window.glowstack.v() >= v && (window.glowstack.mine()?.[field] ?? null) === step, { field, step: last[field] ?? null, v: last.v }));
  }
  /** Undo or Redo, sent as this screen sends it (its command, naming the step it shows), once it shows the one its last reply named. */
  async function step(page, which) {
    const field = which === 'undo' ? 'undo_step' : 'redo_step';
    await offered(page, field);
    const out = await within(page, `${which} sent and answered`, page.evaluate(async ({ which, field }) => window.glowstack.send(which, { step: window.glowstack.mine()[field] }), { which, field }));
    if (out.kind === 'done') replies.set(page, out.reply);
    return out;
  }
  /** The house at v, and, where a case's keys start from it, its strip drawn at v too. */
  const at = async (zone, v, what) => {
    await within(null, what, until(async () => (await level(zone)) === v, `${zone} at ${v}%`));
    for (const [page, slider] of current) await within(page, `${what}: drawn`, until(async () => (await slider.inputValue()) === String(v), `the strip at ${v}`));
  };
  /** The case's page and its shed's strip (at() waits for it to be drawn). */
  let current = [];

  // K2e review 1, M1 (the reviewer's touch): a touch inside the strip that the browser takes for its scroll (its
  // pointercancel, no value, no focus change, no command) ends nothing: the keys either side are one visit.
  test('phone: a touch inside the strip that becomes a scroll does not end the visit', { skip }, async () => {
    await other('shed', 1);
    const s = await screen(FORMS[0]);
    try {
      const page = await FORMS[0].open(s.page);
      const shed = await dimmers(page, FORMS[0]);
      await within(page, 'the shed focused', shed.focus());
      await keys(page, 1);
      await at('shed', 99, 'a key');
      await within(page, 'the touch watched', page.evaluate(() => {
        window.__k2eTouch = [];
        for (const t of ['pointerdown', 'pointercancel']) document.addEventListener(t, (e) => window.__k2eTouch.push(e.type), true);
      }));
      const box = await within(page, "the strip's box", shed.boundingBox());
      const cdp = await within(page, 'a CDP session', s.ctx.newCDPSession(page));
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const touch = async (type, points) => within(page, `the touch's ${type}`, cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points }));
      await touch('touchStart', [{ x, y }]);
      for (const dy of [20, 60, 100]) await touch('touchMove', [{ x, y: y - dy }]);
      await touch('touchEnd', []);
      await within(page, 'the browser took the touch for its scroll', page.waitForFunction(() => window.__k2eTouch.includes('pointercancel')));
      assert.equal(await within(page, 'the strip read', shed.inputValue()), '99', 'the scroll gave the strip no value');
      assert.equal(await within(page, 'focus read', page.evaluate(() => document.activeElement?.getAttribute('aria-label'))), SHED, 'focus did not move');
      await keys(page, 1);
      await at('shed', 98, 'a key after the scroll');
      await step(page, 'undo');
      await at('shed', 100, 'one Undo takes back both keys: the scroll ended nothing');
    } finally {
      await within(null, 'the context closed', s.ctx.close());
    }
  });

  // K2e review 2, M2r: a history press waits for the offer its last reply named, not for any offer. The reply comes
  // first and the screen's state behind it (the socket's state messages held, let go a moment later, not by the
  // case's own wait): the second Undo names the step the first one's reply offered, and is done.
  test('phone: an Undo answered before its state arrives: the next Undo waits for the step that reply offered', { skip }, async () => {
    await other('shed', 1);
    const s = await screen(FORMS[0]);
    try {
      const page = await FORMS[0].open(s.page);
      const shed = await dimmers(page, FORMS[0]);
      await within(page, 'focus on the shed', shed.focus());
      await keys(page, 3);
      await within(page, 'Tab', page.keyboard.press('Tab'));
      await within(page, 'Shift Tab', page.keyboard.press('Shift+Tab'));
      await keys(page, 2);
      await at('shed', 95, 'two visits');
      s.hold();
      const first = await step(page, 'undo');
      assert.equal(first.kind, 'done', JSON.stringify(first));
      assert.ok(first.reply.undo_step, 'its reply offers the first visit');
      // The state behind the reply arrives a moment later, while the next Undo waits for exactly that offer.
      const later = new Promise((ok) => setTimeout(() => { s.release(); ok(); }, 400));
      const second = await step(page, 'undo');
      await within(null, 'the held state let go', later);
      assert.equal(second.kind, 'done', `the second Undo named the step the first one's reply offered: ${JSON.stringify(second)}`);
      await at('shed', 100, 'both visits undone');
    } finally {
      await within(null, 'the context closed', s.ctx.close());
    }
  });

  for (const form of FORMS) {
    test(`${form.name}: eight keys on a dimmer, then Undo, is one step; Tab away and back makes two`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 8);
        await at('shed', 92, 'eight keys at the house');
        await within(page, "Undo's step shown", page.waitForFunction(() => /dimmer|Shed/i.test(window.glowstack.mine()?.undo ?? '')));
        const out = await step(page, 'undo');
        assert.equal(out.kind, 'done', JSON.stringify(out));
        await at('shed', 100, 'one Undo takes back all eight');

        // Keys, Tab away and back, keys: two steps.
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 3);
        await within(page, 'Tab', page.keyboard.press('Tab'));
        await within(page, 'Shift Tab', page.keyboard.press('Shift+Tab'));
        await within(page, 'focus back on the shed', page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Shed dimmer'));
        await keys(page, 2);
        await at('shed', 95, 'five keys in two visits');
        await step(page, 'undo');
        await at('shed', 97, 'the first Undo takes back the second visit');
        await step(page, 'undo');
        await at('shed', 100, 'the second, the first visit');

        // Focus moved away and back with no key and no pointer (as a screen moves focus): two steps, by focus alone.
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 2);
        const another = page.getByRole('slider', { name: / dimmer$/ }).and(page.locator(`:not([aria-label="${SHED}"])`)).first();
        await within(page, 'focus on the another', another.focus());
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 2);
        await at('shed', 96, 'four keys in two visits, focus moved between');
        await step(page, 'undo');
        await at('shed', 98, 'the first Undo takes back the keys after focus came back');
        await step(page, 'undo');
        await at('shed', 100, 'the second, those before it');
      } finally {
        await within(null, 'the context closed', s.ctx.close());
      }
    });

    test(`${form.name}: a drag then keys are two steps; keys, Undo, keys and keys, Redo, keys each make the later keys a step of their own`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        // A drag on the strip, from near its right end leftward, then keys on it.
        const box = await within(page, "the strip's box", shed.boundingBox());
        const y = box.y + box.height / 2;
        await within(page, 'the mouse to the strip', page.mouse.move(box.x + box.width * 0.95, y));
        await within(page, 'the mouse down', page.mouse.down());
        await within(page, 'the drag', page.mouse.move(box.x + box.width * 0.8, y, { steps: 4 }));
        await within(page, 'the mouse up', page.mouse.up());
        await within(page, 'the drag at the house', until(async () => (await level('shed')) < 100, 'the shed below 100%'));
        await within(page, 'the drag settled', until(async () => String(await level('shed')) === (await shed.inputValue()), 'the strip as the house'));
        const dragged = await level('shed');
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 3);
        await at('shed', dragged - 3, 'three keys after the drag');
        await step(page, 'undo');
        await at('shed', dragged, 'Undo takes back the keys, not the drag');
        await step(page, 'undo');
        await at('shed', 100, 'and then the drag');

        // Keys, Undo, keys: the Undo ended the adjustment.
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 4);
        await at('shed', 96, 'four keys');
        await step(page, 'undo');
        await at('shed', 100, 'undone');
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 3);
        await at('shed', 97, 'three keys after the Undo');
        await step(page, 'undo');
        await at('shed', 100, 'Undo takes back the three, as a step of their own');

        // Keys, Redo, keys: the Redo ended it too; the redone step comes back whole and the keys after are their own.
        await step(page, 'redo');
        await at('shed', 97, 'Redo puts the three back, whole');
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 2);
        await at('shed', 95, 'two keys after the Redo');
        await step(page, 'undo');
        await at('shed', 97, "Undo takes back the two, not the Redo's three");
      } finally {
        await within(null, 'the context closed', s.ctx.close());
      }
    });

    test(`${form.name}: keys, another screen's write, a key raced ahead of its news, keys after: the raced key joins the marked step, the keys after are a new one`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 3); // 97
        await at('shed', 97, 'three keys');
        // The news of another hand's write is held: its write lands, then one more key is sent before the news.
        s.hold();
        const v = await other('shed', 0.5);
        const raced = await keys(page, 1); // from 97, shown: 96; the server joins it to the marked step
        await at('shed', 96, 'the raced key at the house, over the other hand');
        assert.ok(raced > v, `the raced key's version ${raced} after the other hand's ${v}`);
        s.release();
        // The state the keys after the news start from, by name (K2e review 1, M2): the news of the other hand's write
        // and of the raced key both held by the screen (its version at the raced key's), and the raced key's 96 drawn.
        // Had only the other hand's news arrived, the strip would show 50 and the keys would go from there.
        await within(page, "the other hand's news and the raced key's", page.waitForFunction((x) => window.glowstack.v() >= x, raced));
        await within(page, "the raced key's 96 drawn", until(async () => (await shed.inputValue()) === '96', 'the strip at 96'));
        await within(page, 'the shed focused', shed.focus());
        await keys(page, 2);
        await within(page, 'two keys after the news', until(async () => (await level('shed')) === 94, 'the shed at 94'));
        // Undo takes back the keys after the news alone: a new step.
        const out = await step(page, 'undo');
        assert.equal(out.kind, 'done', JSON.stringify(out));
        await at('shed', 96, 'Undo takes back the two keys after the news, alone');
        // The step before it is marked: another hand touched it, so its Undo asks.
        await within(page, 'the marked step offered', page.waitForFunction(() => !!window.glowstack.mine()?.undo_step));
        const marked = await step(page, 'undo');
        assert.equal(marked.kind, 'refused', `the marked step's Undo asks first: ${JSON.stringify(marked)}`);
        assert.equal(marked.code, 'needs_confirm', `it asks for the person's yes: ${JSON.stringify(marked)}`);
      } finally {
        await within(null, 'the context closed', s.ctx.close());
      }
    });

    test(`${form.name}: Raise after keys down to zero offers where the adjustment began; after two visits, the second visit's start`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        const raise = async () => {
          const t = await within(null, 'a page for the try-on', s.ctx.newPage());
          try {
            await goto(t, `${gs.url}/v2/try?look=quiet-blue&on=shed-ridge`);
            const b = t.locator('[data-dark] button');
            await within(t, 'the raise drawn', b.waitFor());
            return await within(t, "the raise's words", b.innerText());
          } finally {
            await within(null, 'the try-on page closed', t.close());
          }
        };
        // One visit, 100 down to 0.
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 10, 'PageDown');
        await at('shed', 0, 'one visit down to 0');
        assert.match(await raise(), /^Raise Shed to 100%$/, 'one visit: Raise offers where it began');
        // Two visits: 100 to 40, then 40 to 0.
        await other('shed', 1);
        await within(page, "the other hand's 100 shown", until(async () => (await shed.inputValue()) === '100', 'the strip at 100'));
        await within(page, 'focus on the shed', shed.focus());
        await keys(page, 6, 'PageDown');
        await at('shed', 40, 'the first visit at 40');
        await within(page, 'Tab', page.keyboard.press('Tab'));
        await within(page, 'Shift Tab', page.keyboard.press('Shift+Tab'));
        await keys(page, 4, 'PageDown');
        await at('shed', 0, 'the second visit at 0');
        assert.match(await raise(), /^Raise Shed to 40%$/, "two visits: Raise offers the second visit's start");
      } finally {
        await within(null, 'the context closed', s.ctx.close());
      }
    });
  }
});

// FX1c, PT1 (the council's one blocks): the Dimmers screen says a look is showing on a zone only where it shows on a
// light that can light. Its own server, whose fake controllers answer, so a zone with working strips can rightly say
// "showing". A look on the whole house; at 390 px each zone's line is read against what the site says of the zone's
// strips: a zone none of whose strips can light never says "showing" and says why in the key's words, which its own
// place screen says too; a zone with working strips says the look is showing. The zones are worked out from the site,
// never named here. Holds: a whole-house look, every zone either all unable or with working strips that answer. Does
// not hold: a zone some of whose strips cannot light (the table in dimmers.test.ts holds it).
describe('Dimmers: a zone none of whose lights can light never says a look is showing there (FX1c, PT1)', () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  let gs;
  let browser;
  before(async () => {
    if (skip) return;
    gs = await startGlowstack(undefined, { fakes: true });
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  test('each zone\'s line against its strips, a look on the whole house, at 390 px', { skip }, async () => {
    const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
    const site = await get('/api/ui/v1/site');
    const everything = site.places.find((p) => p.everything);
    const made = await within(null, 'a look on the whole house', fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: everything.id, params: { color: '#f0a040' } }) }).then((r) => r.json()));
    const { name: _phone, ...phone } = VIEWPORTS.find((v) => v.name === 'phone');
    const ctx = await browser.newContext(phone);
    try {
      const unable = site.zones.filter((z) => (z.strips ?? []).length > 0 && z.strips.every((i) => site.strips[i].condition !== 'working'));
      const able = site.zones.filter((z) => (z.strips ?? []).some((i) => site.strips[i].condition === 'working'));
      assert.ok(unable.length > 0 && able.length > 0, `the site has a zone none of whose strips can light (${unable.length}) and one with working strips (${able.length})`);
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/dimmers`);
      const line = (z) => page.locator(`li[data-zone="${z.id}"]`);
      await within(page, 'the Dimmers rows', line(able[0]).waitFor());
      // Each zone's line once the house topic has measured the look (a zone with working strips says it shows there).
      await within(page, 'a zone with working strips says the look shows there', page.waitForFunction((id) => /showing/.test(document.querySelector(`li[data-zone="${id}"]`)?.innerText ?? ''), able[0].id, { timeout: 0 }));
      for (const z of unable) {
        const said = await line(z).innerText();
        assert.doesNotMatch(said, /showing/i, `${z.id}: none of its strips can light, so no look shows there: "${said}"`);
        assert.match(said, /Not wired yet|Needs repair|To be replaced|Can't light yet/, `${z.id}: says why, in the key's words: "${said}"`);
      }
      for (const z of able) assert.match(await line(z).innerText(), /showing/, `${z.id}: working strips, the look shows there`);
      // FX1c, review 1, S2: each mark beside its words' first line, never on a line of its own, at 100% and 130% text.
      for (const scale of [1, 1.3]) {
        await page.evaluate((x) => { document.documentElement.style.fontSize = `${x * 100}%`; }, scale);
        const marks = await page.evaluate(() => [...document.querySelectorAll('li[data-zone] svg[data-entry]')].map((m) => {
          const sub = m.parentElement;
          const r = m.getBoundingClientRect();
          const walk = document.createTreeWalker(sub, NodeFilter.SHOW_TEXT);
          let n = walk.nextNode();
          while (n && !n.textContent.trim()) n = walk.nextNode();
          const range = document.createRange();
          range.selectNodeContents(n);
          const first = range.getClientRects()[0];
          return { zone: m.closest('li[data-zone]').getAttribute('data-zone'), mid: (r.top + r.bottom) / 2, line: [first.top, first.bottom], left: r.right <= first.left + 1 };
        }));
        assert.ok(marks.length > 0, 'zones with a mark');
        for (const m of marks) assert.ok(m.left && m.mid >= m.line[0] && m.mid <= m.line[1], `${m.zone} at ${scale * 100}%: its mark beside its words' first line: ${JSON.stringify(m)}`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      // The first such zone's own place screen says the same of it.
      await goto(page, `${gs.url}/v2/place/${encodeURIComponent(unable[0].place)}`);
      await within(page, "that zone's place screen says why it is dark", page.getByText(/Not wired yet|Needs repair|To be replaced|Can't light yet/).first().waitFor());
      // FX1c, review 1, M1: the line is the server's claim about the zone (house.zones), never where a look is. With
      // the look on the whole house taken off, a look only on a strip that cannot light, in a zone whose other strips
      // work (the review's mixed column): that zone says nothing is showing. Then the whole house at 0%: no zone
      // says a look is showing. Then Dark on a working strip's place: its zone says nothing is showing. Each read once
      // the server's claim for the zone has the look on it (house.zones, on 1).
      await within(null, 'the whole house look off', fetch(gs.url + `/api/v1/layers/${made.id}`, { method: 'DELETE' }));
      const mixed = site.strips.find((st) => st.condition !== 'working' && st.zone && site.strips.some((o) => o.zone === st.zone && o.condition === 'working'));
      assert.ok(mixed, 'a strip that cannot light in a zone with working strips');
      const send = (body) => within(null, 'a look put on', fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json()));
      // The zone's line once the server's claim for it is measured: the look on it, nothing not known.
      const claimed = (zone) => within(page, `the server's claim for ${zone}, measured`, page.waitForFunction((z) => { const c = window.glowstack.zones()?.find((x) => x.zone === z); const li = document.querySelector(`li[data-zone="${z}"]`); return c && c.on > 0 && c.not_known === 0 && li ? li.innerText : null; }, zone, { timeout: 0 }).then((h) => h.jsonValue()));
      const onMixed = await send({ effect: 'solid', target: mixed.place, params: { color: '#ffffff' } });
      try {
        await goto(page, `${gs.url}/v2/dimmers`);
        const said = await claimed(mixed.zone);
        assert.doesNotMatch(said, /\d+ looks? showing/, `${mixed.zone}: a look only on a strip that cannot light shows nothing there: "${said}"`);
      } finally {
        await within(null, 'that look off', fetch(gs.url + `/api/v1/layers/${onMixed.id}`, { method: 'DELETE' }));
      }
      const workingStrip = site.strips.find((st) => st.condition === 'working' && st.zone);
      const lit = await send({ effect: 'solid', target: workingStrip.place, params: { color: '#ffffff' } });
      try {
        await within(null, 'the whole house at 0%', fetch(gs.url + '/api/ui/v1/do/dimmer.set', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: '', level: 0 }) }));
        await goto(page, `${gs.url}/v2/dimmers`);
        const atZero = await claimed(workingStrip.zone);
        assert.doesNotMatch(atZero, /\d+ looks? showing/, `the whole house at 0%: ${workingStrip.zone} shows nothing: "${atZero}"`);
      } finally {
        await within(null, 'the whole house back to 100%', fetch(gs.url + '/api/ui/v1/do/dimmer.set', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: '', level: 1 }) }));
        await within(null, 'that look off', fetch(gs.url + `/api/v1/layers/${lit.id}`, { method: 'DELETE' }));
      }
      const dark = await send({ effect: 'solid', target: workingStrip.place, params: { color: '#000000' } });
      try {
        await goto(page, `${gs.url}/v2/dimmers`);
        const darkSaid = await claimed(workingStrip.zone);
        assert.doesNotMatch(darkSaid, /\d+ looks? showing/, `Dark on ${workingStrip.place}: its zone shows nothing: "${darkSaid}"`);
      } finally {
        await within(null, 'that look off', fetch(gs.url + `/api/v1/layers/${dark.id}`, { method: 'DELETE' }));
      }
    } finally {
      await ctx.close();
      await fetch(gs.url + `/api/v1/layers/${made.id}`, { method: 'DELETE' });
    }
  });

  // FX1c, PT8: Tonight with several looks on, at 390x844. Five looks put on (each a place of its own), then three taken
  // off. Read, at rest: the favorites are on the first screen, above the tab bar; the newest two looks end above the
  // favorites (whole: a card and its slider, or a look's one line); every look on has its row. Holds: two and five
  // looks. Does not hold: three (all full cards: the third may be under the favorites), 130% text.
  test('Tonight with two looks on and with five: the newest two whole, the favorites on the first screen (FX1c, PT8), at 390 px', { skip }, async () => {
    const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
    const site = await get('/api/ui/v1/site');
    const places = site.places.filter((p) => !p.everything && p.lights > 0).slice(0, 5);
    const made = [];
    const { name: _phone, ...phone } = VIEWPORTS.find((v) => v.name === 'phone');
    const ctx = await browser.newContext(phone);
    try {
      for (const [i, p] of places.entries()) {
        made.push((await within(null, `a look on ${p.id}`, fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: p.id, params: { color: ['#f0a040', '#40a0f0', '#60d080', '#e060a0', '#f0e060'][i] } }) }).then((r) => r.json()))).id);
      }
      const page = await ctx.newPage();
      const read = async (n) => {
        await goto(page, `${gs.url}/v2/`);
        return within(page, `Tonight at rest with ${n} looks`, page.waitForFunction((n) => {
          const rows = [...document.querySelectorAll('ol li[data-look]')];
          const favs = document.querySelector('[data-favs]');
          const tabs = document.querySelector('nav[data-tabs]');
          if (rows.length !== n || !favs || !tabs || !document.querySelector('canvas[role="img"]')) return null;
          // The state read (review 1, M2): the house drawn and Tonight's fit done for the layout as it stands.
          if (!document.querySelector('section[data-house="drawn"]') || favs.closest('[data-fit]')?.getAttribute('data-fit') !== 'settled') return null;
          return { rows: rows.length, newest: rows.slice(0, 2).map((r) => Math.round(r.getBoundingClientRect().bottom)), favs: [Math.round(favs.getBoundingClientRect().top), Math.round(favs.getBoundingClientRect().bottom)], tabs: Math.round(tabs.getBoundingClientRect().top), picture: Math.round(document.querySelector('canvas[role="img"]').getBoundingClientRect().height) };
        }, n, { timeout: 0 }).then((h) => h.jsonValue()));
      };
      for (const n of [5, 2]) {
        while (made.length > n) await within(null, 'a look taken off', fetch(gs.url + `/api/v1/layers/${made.pop()}`, { method: 'DELETE' }));
        const at = await read(n);
        console.error(`PT8, ${n} looks on: ${JSON.stringify(at)}`);
        assert.ok(at.favs[0] >= 0 && at.favs[1] <= at.tabs, `${n} looks: the favorites on the first screen, above the tab bar: ${JSON.stringify(at)}`);
        assert.ok(at.newest.every((b) => b <= at.favs[0]), `${n} looks: the newest two end above the favorites: ${JSON.stringify(at)}`);
        assert.equal(at.rows, n, `${n} looks: every look has its row`);
      }
    } finally {
      await ctx.close();
      for (const id of made) await fetch(gs.url + `/api/v1/layers/${id}`, { method: 'DELETE' });
    }
  });

  // FX1c, PT24 (contested; choice (a)): on a strip with no look on it, its light path's break is the first step, marked
  // as the break by form and not as a fault. At 390 px, nothing on the house, a working strip's path: the break has no
  // fault mark and no amber, its ring is heavier than the other steps', and it says "The light stops here". Holds: a
  // strip with no look on it. Does not hold: a place's path the same way (the same step, WhyPath.tsx), the desk's panel.
  test("the break on a strip with no look is marked by form, never as a fault (FX1c, PT24), at 390 px", { skip }, async () => {
    const site = await within(null, 'GET the site', fetch(gs.url + '/api/ui/v1/site').then((r) => r.json()));
    const strip = site.strips.find((st) => st.condition === 'working');
    const { name: _phone, ...phone } = VIEWPORTS.find((v) => v.name === 'phone');
    const ctx = await browser.newContext(phone);
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/why/strip/${encodeURIComponent(strip.id)}`);
      const br = page.locator('[data-break]');
      await within(page, 'the path and its break', br.waitFor());
      await within(page, 'the path, measured', page.waitForFunction(() => { const c = document.querySelector('[data-claim]'); return c && c.getAttribute('data-claim') !== 'checking' && document.querySelector('[data-break]')?.getAttribute('data-status') === 'blocking'; }, null, { timeout: 0 }));
      const at = await page.evaluate(() => {
        const ring = (li) => { const n = li.querySelector('span[aria-hidden="true"]'); const c = getComputedStyle(n); return { width: parseFloat(c.borderTopWidth), color: c.borderTopColor, fill: c.backgroundColor }; };
        const b = document.querySelector('[data-break]');
        const warn = getComputedStyle(document.documentElement).getPropertyValue('--warn').trim();
        const probe = document.createElement('span');
        probe.style.color = warn;
        document.body.append(probe);
        const amber = getComputedStyle(probe).color;
        probe.remove();
        const others = [...document.querySelectorAll('[data-step]')].filter((li) => li !== b).map(ring);
        return { status: b.getAttribute('data-status'), step: b.getAttribute('data-step'), fault: b.hasAttribute('data-fault'), ring: ring(b), others: Math.max(...others.map((o) => o.width)), amber, word: b.querySelector('[data-mark="stops"]')?.textContent ?? null };
      });
      console.error(`PT24: ${JSON.stringify(at)}`);
      assert.ok(!at.fault && at.ring.color !== at.amber && at.ring.fill !== at.amber, `the break is not drawn as a fault: ${JSON.stringify(at)}`);
      assert.ok(at.ring.width > at.others, `its ring is heavier than the other steps': ${JSON.stringify(at)}`);
      assert.equal(at.word, 'The light stops here');
    } finally {
      await ctx.close();
    }
  });

  // FX1c, PT18 and PT37: a change made from Adjust is said, and can be taken back, on Adjust. One look on; at 390 px:
  // Adjust before any change shows no Undo; a key on its brightness, and the Undo row is directly under its top row,
  // saying what it will undo. Then (a page of its own, a new visit) the look's list of places: a tap on another place
  // moves the look and lands on Adjust, with the Undo row and the new place. Holds: a change on Adjust, a move from the
  // list. Does not hold: a setting's own screen (the same mark, settings/useLookEdit.ts), Stays on.
  test("a change on Adjust or from its list of places is undone on Adjust (FX1c, PT18, PT37), at 390 px", { skip }, async () => {
    const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
    const site = await get('/api/ui/v1/site');
    const [first, second] = site.places.filter((p) => !p.everything && p.lights > 0 && p.zone);
    const made = await within(null, 'a look on', fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: first.id, params: { color: '#f0a040' } }) }).then((r) => r.json()));
    const { name: _phone, ...phone } = VIEWPORTS.find((v) => v.name === 'phone');
    const undoRow = (page) => page.evaluate(() => {
      const row = document.querySelector('[data-undo]');
      const b = row?.querySelector('button');
      const prev = row?.previousElementSibling;
      return b ? { words: b.textContent.trim(), underTop: !!prev && !!prev.querySelector('h1, h2, [data-heading]') && !!prev.querySelector('button[aria-label="Close"], a[aria-label="Close"]') } : null;
    });
    let ctx = await browser.newContext(phone);
    try {
      let page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/look/${made.id}`);
      const slider = page.getByRole('slider').first();
      await within(page, 'Adjust', slider.waitFor());
      assert.equal(await undoRow(page), null, 'before a change, Adjust offers no Undo');
      await slider.focus();
      await page.keyboard.press('ArrowDown');
      await within(page, 'the Undo row on Adjust', page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }));
      const changed = await undoRow(page);
      assert.ok(changed?.underTop && /^Undo: /.test(changed.words), `after a change on Adjust, the Undo row, directly under its top row: ${JSON.stringify(changed)}`);
      await ctx.close();
      ctx = await browser.newContext(phone);
      page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/look/${made.id}/place`);
      const row = page.locator('[data-row-line] button', { hasText: second.name }).first();
      await within(page, 'the list of places', row.waitFor());
      await row.click();
      await within(page, 'landed on Adjust, its Undo row there', page.locator('[data-undo] button', { hasText: /^Undo: / }).waitFor({ timeout: 0 }));
      const moved = await undoRow(page);
      assert.ok(moved?.underTop, `after a move from the list, Adjust's Undo row is under its top row: ${JSON.stringify(moved)}`);
      await within(page, "Adjust names the new place", page.getByRole('button', { name: new RegExp(second.name) }).first().waitFor({ timeout: 0 }));
    } finally {
      await ctx.close();
      await fetch(gs.url + `/api/v1/layers/${made.id}`, { method: 'DELETE' });
    }
  });

  // FX1c, section 2 (job E9): asking why a place none of whose strips can light is dark. A look on the whole house; at
  // 390 px the light path of such a zone's place: its heading never says "not known", its opening sentence names the
  // strips that cannot light as the reason, and its stopping step is reached by the sentence's one tap ("See where it
  // stops") and is then inside the window. Then Tonight's line under the house and the light path it leads to name the
  // same cause. Holds: a zone all of whose strips are not working. Does not hold: a place partly unable (the Go and
  // whyHeading tables hold it).
  test('why a place that cannot light is dark: said first, its stopping step one tap away; Tonight and its path agree', { skip }, async () => {
    const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
    const site = await get('/api/ui/v1/site');
    const everything = site.places.find((p) => p.everything);
    const made = await within(null, 'a look on the whole house', fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ effect: 'solid', target: everything.id, params: { color: '#f0a040' } }) }).then((r) => r.json()));
    const { name: _phone, ...phone } = VIEWPORTS.find((v) => v.name === 'phone');
    const ctx = await browser.newContext(phone);
    try {
      const zone = site.zones.find((z) => (z.strips ?? []).length > 0 && z.strips.every((i) => site.strips[i].condition !== 'working'));
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/why/place/${encodeURIComponent(zone.place)}`);
      const says = page.locator('[data-claim]');
      await within(page, 'the light path, measured', page.waitForFunction(() => { const c = document.querySelector('[data-claim]'); return c && c.getAttribute('data-claim') !== 'checking'; }, null, { timeout: 0 }));
      const heading = await page.locator('main h1, main h2').first().innerText();
      assert.doesNotMatch(heading, /not known/, `the heading: ${heading}`);
      assert.match(await says.innerText(), /stays? dark|aren't wired yet|aren't connected yet/, 'the opening sentence names the strips that cannot light');
      await within(page, 'the way to the stopping step', page.getByRole('button', { name: /^See where it stops/ }).click());
      await within(page, 'the stopping step in view', page.waitForFunction(() => { const b = document.querySelector('[data-break]')?.getBoundingClientRect(); return !!b && b.top >= 0 && b.bottom <= innerHeight; }, null, { timeout: 0 }));
      // Tonight's line and the path it leads to.
      await goto(page, `${gs.url}/v2/`);
      const line = page.locator('[data-part-dark]');
      await within(page, "Tonight's line under the house", line.waitFor());
      const tonight = await line.innerText();
      // FX1c, PT28: the picture's spoken name says what is on, then what stays dark in the line's own words, then how to turn it.
      const named = await page.locator('canvas[role="img"]').getAttribute('aria-label');
      const said = tonight.replace(/\s*Why\?\s*$/, '').trim();
      assert.ok(/^The house, drawn from its lights\. On it: .+ on .+\./.test(named ?? '') && (named ?? '').includes(said) && (named ?? '').indexOf(said) < (named ?? '').indexOf('Arrow keys'), `the picture's name ("${named}") says what is on and the line's words ("${said}") before its keys`);
      await within(page, 'its light path', line.click());
      await within(page, 'that path, measured', page.waitForFunction(() => { const c = document.querySelector('[data-claim]'); return c && c.getAttribute('data-claim') !== 'checking'; }, null, { timeout: 0 }));
      const opening = await page.locator('[data-claim]').innerText();
      // The first cause Tonight names (its largest group) is the one the path's opening sentence names.
      const cause = /^[\d,]+ strips? (aren't wired yet|isn't wired yet|needs? repair|(are|is) to be replaced)/.exec(tonight)?.[1];
      assert.ok(cause && opening.includes(cause.replace(/^isn't/, "aren't").replace(/^needs/, 'need')), `Tonight ("${tonight}") and its path ("${opening}") give the same cause first`);
    } finally {
      await ctx.close();
      await fetch(gs.url + `/api/v1/layers/${made.id}`, { method: 'DELETE' });
    }
  });
});
