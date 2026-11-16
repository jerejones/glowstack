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
import { join } from 'node:path';
import { ROOT, VIEWPORTS, chrome, commandAnswer, goto, holdAnswer, leave, playwright, startGlowstack, until, within } from './harness.mjs';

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
          if (!document.querySelector('section[data-house="drawn"]') || !(() => { const el = document.querySelector('[data-fit-asked]'); if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false; const end = el.querySelector('[data-fit-end]'); const stage = el.querySelector('section[data-house]'); if (!end || !stage || !el.dataset.fitAt) return true; return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`; })()) return null;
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
      // With one reason, the cause Tonight names is the one the path's opening sentence names. With more than one,
      // Tonight gives one count of the strips that cannot light (FX1c, M4), and the path counts each reason: their
      // counts add up to Tonight's.
      const cause = /^[\d,]+ strips? (aren't wired yet|isn't wired yet|needs? repair|(are|is) to be replaced)/.exec(tonight)?.[1];
      const all = /^([\d,]+) strips? can't light/.exec(tonight)?.[1];
      if (all) {
        // The strips under the looks on that cannot light, from the site and the looks themselves: Tonight's one count.
        const on = (await within(null, 'the looks', fetch(gs.url + '/api/v1/layers').then((r) => r.json()))).layers ?? [];
        const spans = on.flatMap((l) => site.places.find((p) => p.id === (l.target ?? l.place))?.spans ?? []);
        const unable = site.strips.filter((st) => st.condition !== 'working' && spans.some(([lo, hi]) => lo <= st.last && hi >= st.first)).length;
        assert.equal(Number(all.replace(/,/g, '')), unable, `Tonight ("${tonight}") counts the strips under what is on that cannot light`);
        assert.match(opening, /aren't wired yet|need repair|to be replaced|aren't connected yet/, `its path names a reason: ${opening}`);
      } else assert.ok(cause && opening.includes(cause.replace(/^isn't/, "aren't").replace(/^needs/, 'need')), `Tonight ("${tonight}") and its path ("${opening}") give the same cause first`);
    } finally {
      await ctx.close();
      await fetch(gs.url + `/api/v1/layers/${made.id}`, { method: 'DELETE' });
    }
  });
});

// FX1c, M4 (the council's arrangement, launch/FX1c-room.md, with the orchestrator's answer to the stop at 130% text):
// the phone's first screens, read on their own server with its fakes, the looks put on through the API so each state
// is exact. Each read waits for the claims at the house's version and the picture's fit drawn, by name (review 1, M2),
// never for frames to pass.
//
// The promise on a place, as it reads now: in every state, at 390 and 320 px wide, at 100% and 130% text, the times,
// White and Dark are whole above the tab bar and are what a hit test at their centers finds, and the dock's rectangle
// is the same in every state of one text size. At 100% text the newest look and its Take off here are whole above the
// dock, at 390 and 320 px; at 390 the second look is too; with nothing on, Choose a look is. At 130% text the newest
// look's name and its Take off here are whole above the dock; the second look is reached by scrolling, and where the
// Undo row shows at 320 px the newest look's words may run under the dock's fade. No control is cut at its middle by
// the dock with the page at its top. The picture is 72 px or more.
// Holds: those, on the large fictional site, nothing to five looks on one place, no history, an undo waiting, Undo and
// Redo. Does not hold: at 390x664 (a phone's browser with its bars) the looks (the dock and White hold; the rest is
// printed), the second look at 130% text (said above), one light's screen (it has no dock), the crowded
// state of read 5 (a place name of three lines in its ladder: the newest look ends under the dock there, printed), the
// place's line past its held two lines (its words the claim's: they and its Why link may run under the dock's fade;
// printed as lineLink).
describe('The phone\'s first screens (FX1c, M4)', () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  let gs;
  let browser;
  const get = (path) => within(null, `GET ${path}`, fetch(gs.url + path).then((r) => r.json()));
  const layers = () => get('/api/v1/layers').then((r) => r.layers ?? []);
  const putOn = (target, use) => within(null, `a look on ${target}`, fetch(gs.url + '/api/v1/layers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(use ? { target, preset: use } : { target, effect: 'solid', params: { color: '#f0a040' } }) }).then((r) => r.json()));
  const takeAllOff = async () => {
    for (const l of await layers()) await within(null, `${l.id} off`, fetch(gs.url + `/api/v1/layers/${l.id}`, { method: 'DELETE' }));
  };
  before(async () => {
    if (skip) return;
    gs = await startGlowstack(undefined, { fakes: true });
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
    await gs?.stop();
  });

  // A phone at a size and a text size, set before the page draws. fitDone is the one place the fit's state is read.
  const phoneAt = async (width, height, scale) => {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    await ctx.addInitScript((sc) => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = sc;
      });
      // The fit done, for the layout as it stands now: marked settled, and measured where the page still stands.
      // The fit done, for the layout as it stands now (T-frame's witness, one meaning for data-fit): the fit drawn is the
      // last one asked for, and it was measured where the page still stands (data-fit-at).
      window.__fitDone = () => (() => { const el = document.querySelector('[data-fit-asked]'); if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false; const end = el.querySelector('[data-fit-end]'); const stage = el.querySelector('section[data-house]'); if (!end || !stage || !el.dataset.fitAt) return true; return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`; })();
    }, scale);
    return ctx;
  };
  const open = async (page, path) => {
    await goto(page, gs.url + path, { waitUntil: 'load' });
    await within(page, `${path} at rest`, page.waitForFunction(() => window.glowstack?.session() && window.glowstack.stamp() !== null && window.glowstack.ready(), null, { timeout: 0 }));
  };
  const send = (page, name, args, opts) => within(page, `${name} answered`, page.evaluate(([n, a, o]) => window.glowstack.send(n, a, o), [name, args, opts]));
  // History of the session's own: two dimmer changes (an undo waiting), and one undone (Redo showing).
  const history = async (page, hist, zone) => {
    if (hist === 'none') return;
    for (const level of [0.91, 0.82]) assert.equal((await send(page, 'dimmer.set', { zone, level })).kind, 'done');
    if (hist === 'redo') assert.equal((await send(page, 'undo', { step: await page.evaluate(() => window.glowstack.mine().undo_step) }, { confirm: true })).kind, 'done');
    await within(page, 'the history row', page.locator('[data-undo] button').first().waitFor({ timeout: 0 }));
  };

  // A place's screen at rest: every claim returned at the house's version (current, not necessarily measured: it may
  // say "Checking… not known", a state of its own; a read that needs a measured final claim waits for one by name),
  // the house drawn, the fit drawn.
  // since: the fit asked last before a change of the window or the text size (asked, below). The screen is at rest only
  // once a fit asked after it is drawn: until the page has measured the change, the fit drawn is the one before it, and
  // with the picture dropped nothing else tells it apart (it has no data-fit-at). FX8's landing run: the read above,
  // at 320x568 with 100% text, took the fit made for 130% ("Choose a look" pushed +58 under the dock).
  const placeAt = (page, what, since = 0) =>
    within(page, `${what}: at rest`, page.waitForFunction((after) => {
      if (Number(document.querySelector('[data-fit-asked]')?.dataset.fitAsked ?? 0) <= after) return null;
      const version = window.glowstack.version();
      const claims = [...document.querySelectorAll('[data-place-actions] [data-claim]')];
      if (claims.some((c) => c.getAttribute('data-claim') === 'checking' || (c.hasAttribute('data-version') && c.getAttribute('data-version') !== version))) return null;
      // The house drawn, or not drawn at all where the rule leaves it out (data-fit-drop, R2-M1).
      const dropped = document.querySelector('[data-fit-asked]')?.dataset.fitDrop === 'true';
      if ((!dropped && !document.querySelector('section[data-house="drawn"]')) || !window.__fitDone()) return null;
      const box = (e) => {
        if (!e) return null;
        const q = e.getBoundingClientRect();
        return { t: Math.round(q.top), b: Math.round(q.bottom), l: Math.round(q.left), r: Math.round(q.right), h: Math.round(q.height) };
      };
      const hit = (e) => {
        if (!e) return false;
        const q = e.getBoundingClientRect();
        const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        return !!top && (e === top || e.contains(top));
      };
      const btn = (re) => [...document.querySelectorAll('button')].find((x) => re.test(x.getAttribute('aria-label') ?? ''));
      const dock = document.querySelector('[data-quick-dock]');
      const white = btn(/^White on /);
      const dark = btn(/^Dark on /);
      const times = [...(dock?.querySelectorAll('[role="radio"]') ?? [])];
      const looks = [...document.querySelectorAll('[data-place-actions] li[data-look]')].map((li) => ({ row: box(li), name: box(li.querySelector('span > span')), button: box(li.querySelector('button')) }));
      const dockTop = dock?.getBoundingClientRect().top ?? 0;
      // A control the dock's top edge crosses at its middle (inside its middle half) with the page at its top.
      const cut = [...document.querySelectorAll('[data-place-actions] button, [data-place-actions] a')]
        .filter((c) => !dock?.contains(c) && !c.closest('[data-fit-unit]'))
        .map((c) => [c.textContent.trim().slice(0, 30), c.getBoundingClientRect()])
        .filter(([, q]) => q.height > 0 && dockTop > q.top + q.height / 4 && dockTop < q.bottom - q.height / 4)
        .map(([t]) => t);
      return {
        picture: Math.round(document.querySelector('section[data-house]')?.firstElementChild?.getBoundingClientRect().height ?? 0),
        dock: box(dock),
        dockRaw: dock ? [dock.getBoundingClientRect().top, dock.getBoundingClientRect().height].map((v) => Math.round(v * 100) / 100) : null,
        white: box(white),
        dark: box(dark),
        tabs: box(document.querySelector('nav[data-tabs]')),
        hits: [white, dark, ...times].map(hit),
        times: times.map((t) => box(t)),
        looks,
        choose: box(document.querySelector('[data-choose]')),
        undo: box(document.querySelector('[data-undo]')),
        cut,
        // The place's line, its words the claim's: printed, not held (its link may run under the dock's fade).
        lineLink: box(document.querySelector('[data-fit-unit] a')),
        fitCut: document.querySelector('[data-fit-asked]')?.dataset.fitCut ?? null,
        scroll: Math.round(scrollY),
      };
    }, since, { timeout: 0 }).then((h) => h.jsonValue()));
  /** asked is the fit asked last on the screen now: placeAt's since, read before a change. */
  const asked = (page) => page.evaluate(() => Number(document.querySelector('[data-fit-asked]')?.dataset.fitAsked ?? 0));

  test('a place: the dock, the looks and the picture in every state (read 1), at 390 and 320 px, 100% and 130%', { skip, timeout: 20 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    // The place: the one with the fewest lights all of whose strips work, so a look on it shows whole.
    const working = (p) => (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i]?.condition === 'working');
    const place = site.places.filter((p) => !p.everything && p.lights > 0 && working(p)).sort((a, b) => a.lights - b.lights)[0];
    assert.ok(place, 'a place whose strips all work');
    const zone = site.zones[0].id;
    const table = [];
    const read = async (page, width, scale, hist, n, short = false) => {
      await takeAllOff();
      for (let i = 0; i < n; i++) await putOn(place.id);
      await open(page, `/v2/place/${encodeURIComponent(place.id)}`);
      if (hist !== 'none') await within(page, 'the history row', page.locator('[data-undo] button').first().waitFor({ timeout: 0 }));
      await within(page, `${n} looks listed`, page.waitForFunction((n) => document.querySelectorAll('[data-place-actions] li[data-look]').length === Math.min(n, 2), n, { timeout: 0 }));
      const at = await placeAt(page, `${width} px, ${scale}, ${hist}, ${n} looks`);
      const tag = `${width} px, ${scale}, ${hist}, ${n} look${n === 1 ? '' : 's'}`;
      table.push(`| ${tag} | ${at.picture} | ${at.dock.t} | ${at.white.b} | ${at.tabs.t} | ${at.looks.map((l) => l.row.b).join(', ') || '-'} | ${n === 0 ? at.choose.b : '-'} |`);
      console.error(`M4 read 1, ${tag}: ${JSON.stringify(at)}`);
      // In every state: the times, White and Dark whole above the tab bar, and what a hit test finds.
      assert.ok(at.white.b <= at.tabs.t && at.dark.b <= at.tabs.t && at.times.every((t) => t.t >= 0 && t.b <= at.tabs.t), `${tag}: the times, White and Dark end above the tab bar: ${JSON.stringify(at)}`);
      assert.ok(at.hits.every(Boolean), `${tag}: White, Dark and each time are what a hit test at their centers finds: ${JSON.stringify(at.hits)}`);
      // 72 px or more, or not drawn at all where even its floor would leave what is promised short (R2-M1).
      assert.ok(at.picture >= 72 || at.picture === 0, `${tag}: the picture is 72 px or more, or not drawn: ${at.picture}`);
      // A phone's browser with its bars (390x664): the dock and the tab bar take 260 px of it, and the newest look
      // ends under the dock with the picture at its floor. Printed, not held.
      if (short) return at;
      assert.deepEqual(at.cut, [], `${tag}: no control cut at its middle by the dock with the page at its top`);
      if (n === 0) assert.ok(at.choose.b <= at.dock.t, `${tag}: Choose a look whole above the dock: ${JSON.stringify(at)}`);
      else if (scale === '100%') {
        assert.ok(at.looks[0].row.b <= at.dock.t, `${tag}: the newest look and its Take off here whole above the dock: ${JSON.stringify(at.looks)}`);
        if (width === 390 && n > 1) assert.ok(at.looks[1].row.b <= at.dock.t, `${tag}: the second look whole above the dock at 390 px: ${JSON.stringify(at.looks)}`);
      } else {
        // At 130% text: the newest look's name and its Take off here; the rest is printed.
        assert.ok(at.looks[0].name.b <= at.dock.t && at.looks[0].button.b <= at.dock.t, `${tag}: the newest look's name and Take off here whole above the dock: ${JSON.stringify(at.looks)}`);
      }
      return at;
    };
    try {
      for (const width of [390, 320]) {
        for (const scale of ['100%', '130%']) {
          let dock = null;
          for (const hist of ['none', 'undo', 'redo']) {
            const ctx = await phoneAt(width, 844, scale);
            try {
              const page = await ctx.newPage();
              await open(page, '/v2/');
              await history(page, hist, zone);
              for (const n of [0, 1, 2, 5]) {
                const at = await read(page, width, scale, hist, n);
                // The dock's rectangle: the same in every state of one text size.
                dock ??= at.dockRaw;
                assert.ok(Math.abs(at.dockRaw[0] - dock[0]) < 1 && Math.abs(at.dockRaw[1] - dock[1]) < 1, `${width} px, ${scale}, ${hist}, ${n} looks: the dock where it is in every state of this text size (its top and height, unrounded, within a pixel): ${JSON.stringify({ was: dock, now: at.dockRaw })}`);
              }
            } finally {
              await ctx.close();
            }
          }
        }
      }
      // A phone's browser with its bars: one read at 390x664.
      const ctx = await phoneAt(390, 664, '100%');
      try {
        const page = await ctx.newPage();
        await open(page, '/v2/');
        await history(page, 'undo', zone);
        await read(page, 390, '100%', 'undo', 2, true);
      } finally {
        await ctx.close();
      }
      console.error(['M4 read 1, the table:', '| State | Picture | Dock top | White bottom | Tab bar top | Look rows end | Choose ends |', '|---|---|---|---|---|---|---|', ...table].join('\n'));
    } finally {
      await takeAllOff();
    }
  });

  // WP21 (the sweep on a real house's copy, at 320 px): a push the fit gives "Choose a look" at one size is taken off
  // when the fit is made again at another, the picture dropped included. One given at 390 px with 130% text stayed at
  // 320x568, where the picture is not drawn, and again at 100% text: "Choose a look" ran 25 px lower, under the dock's
  // top, and its words into the dock's fade. Loaded once at 390x844 with 130% text and a look on, then 320x568, then
  // 100% text, as the sweep does: in each, the screen as a page loaded at that size and text size draws it ("Choose a
  // look" and the dock, to a pixel), no push left that the fit's own answer (data-fit-cut) does not give, no control
  // cut at its middle, and "Choose a look" whole above the dock or wholly under it (with the picture not drawn the fit
  // gave no push at all: at 320x568 with 130% text its foot ran under the dock).
  //
  // Read 1 above is not changed: it loads each size fresh, where no push is left, and reads the picture drawn.
  test('a push the fit gave at one size is gone at another, the picture dropped (WP21), 390 then 320 px, 130% then 100%', { skip, timeout: 5 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const everything = site.places.find((p) => p.everything);
    // The places with the longest names first: a name of two lines puts "Choose a look" lowest.
    const places = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => b.name.length - a.name.length).slice(0, 8);
    const pushes = (page) => page.evaluate(() => [...document.querySelectorAll('[data-fit-push]')].map((x) => x.style.getPropertyValue('--fit-push')).filter(Boolean));
    await takeAllOff();
    await putOn(everything.id);
    const ctx = await phoneAt(390, 844, '130%');
    try {
      const page = await ctx.newPage();
      let place = null;
      for (const p of places) {
        await open(page, `/v2/place/${encodeURIComponent(p.id)}`);
        const at = await placeAt(page, `${p.name} at 390 px, 130%`);
        if (/push:/.test(at.fitCut ?? '') && at.choose) {
          place = p;
          break;
        }
      }
      assert.ok(place, `a place where the fit pushes "Choose a look" under the dock at 390 px with 130% text, of ${places.map((p) => p.name).join(', ')}`);
      for (const [step, scale, change] of [
        ['320x568, 130%', '130%', () => page.setViewportSize({ width: 320, height: 568 })],
        ['320x568, 100%', '100%', () => page.evaluate(() => { document.documentElement.style.fontSize = '100%'; })],
      ]) {
        const before = await asked(page);
        await change();
        const at = await placeAt(page, `${place.name} at ${step}`, before);
        const dropped = await page.evaluate(() => document.querySelector('[data-fit-asked]')?.dataset.fitDrop === 'true');
        if (scale === '130%') assert.ok(dropped, `${step}: the picture is dropped here (the state this read is for): ${JSON.stringify(at)}`);
        // Exactly the pushes the fit gives now (data-fit-cut's push:+N), none beside them: one left from another size next
        // to a new one is still left (a push of 7 px beside the 58 px given, with the push taken off only where the
        // picture is drawn, WP21's fault, planted).
        const left = await pushes(page);
        const given = [...(at.fitCut ?? '').matchAll(/push:\+(\d+)/g)].map((m) => `${m[1]}px`);
        assert.deepEqual(left, given, `${step}: no push left that the fit did not give now (${at.fitCut}): ${JSON.stringify(left)}`);
        assert.deepEqual(at.cut, [], `${step}: no control cut at its middle by the dock`);
        // With the picture not drawn, "Choose a look" too is whole above the dock or wholly under it, never its foot under
        // the dock's top and its words in the dock's fade (the sweep at 320 px with 130% text).
        assert.ok(at.choose.b <= at.dock.t || at.choose.t >= at.dock.t, `${step}: Choose a look whole above the dock or wholly under it: ${JSON.stringify({ choose: at.choose, dock: at.dock, fitCut: at.fitCut })}`);
        // The same place loaded at this size and text size.
        const fresh = await phoneAt(320, 568, scale);
        try {
          const other = await fresh.newPage();
          await open(other, `/v2/place/${encodeURIComponent(place.id)}`);
          const was = await placeAt(other, `${place.name} loaded at ${step}`);
          const near = (a, b) => Math.abs(a - b) <= 1;
          assert.ok(near(at.choose.t, was.choose.t) && near(at.choose.b, was.choose.b) && near(at.dock.t, was.dock.t), `${step}: Choose a look and the dock where a page loaded at this size draws them: ${JSON.stringify({ now: { choose: at.choose, dock: at.dock.t, fitCut: at.fitCut }, loaded: { choose: was.choose, dock: was.dock.t, fitCut: was.fitCut } })}`);
        } finally {
          await fresh.close();
        }
      }
    } finally {
      await ctx.close();
      await takeAllOff();
    }
  });

  // FX8's landing run (the read above, at 320x568 with 100% text: the page resized there kept its picture dropped, with
  // "Choose a look" pushed under the dock, where a page loaded there drew the picture). Whether the picture is drawn
  // counts the key line under it, which is not drawn while the picture is not: its height was the one last drawn, at
  // another width or text size, and the key wraps by both. A page resized to a size and one loaded at it decide alike.
  // Forced with a key line made tall at 360 px wide and more only (a key of two lines at one width and one at
  // another), so the picture is dropped at 390 px and drawn on a page loaded at 320 px.
  test('FX8 landing: the picture drawn or dropped at a new width counts the key line as drawn there, as a page loaded there does', { skip, timeout: 5 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const tall = '@media (min-width: 360px) { [data-house-keyline] { min-height: 480px; } }';
    const dropped = (page) => page.evaluate(() => document.querySelector('[data-fit-asked]')?.dataset.fitDrop === 'true');
    // As the read above: a look on everything.
    await takeAllOff();
    await putOn(site.places.find((p) => p.everything).id);
    // A place whose picture a page loaded at 320x568 draws: the shortest names first.
    const places = site.places.filter((p) => !p.everything && p.lights > 0).sort((a, b) => a.name.length - b.name.length).slice(0, 8);
    let place = null;
    let loaded = null;
    const fresh = await phoneAt(320, 568, '100%');
    try {
      const page = await fresh.newPage();
      for (const p of places) {
        await open(page, `/v2/place/${encodeURIComponent(p.id)}`);
        await page.addStyleTag({ content: tall });
        const at = await placeAt(page, `${p.name} loaded at 320x568`);
        if (!(await dropped(page))) {
          place = p;
          loaded = at;
          break;
        }
      }
    } finally {
      await fresh.close();
    }
    assert.ok(place, `a place whose picture a page loaded at 320x568 draws, of ${places.map((p) => p.name).join(', ')}`);
    const ctx = await phoneAt(390, 844, '100%');
    try {
      const page = await ctx.newPage();
      await open(page, `/v2/place/${encodeURIComponent(place.id)}`);
      await page.addStyleTag({ content: tall });
      await within(page, `${place.name} at 390 px: the picture dropped, its key line tall there (the state this read is for)`, page.waitForFunction(() => document.querySelector('[data-fit-asked]')?.dataset.fitDrop === 'true'));
      await placeAt(page, `${place.name} at 390 px`);
      const before = await asked(page);
      await page.setViewportSize({ width: 320, height: 568 });
      const at = await placeAt(page, `${place.name} resized to 320x568`, before);
      assert.equal(await dropped(page), false, `resized to 320x568: the picture drawn, as a page loaded there draws it (${JSON.stringify({ now: at.fitCut, loaded: loaded.fitCut })})`);
      const near = (a, b) => Math.abs(a - b) <= 1;
      assert.ok(near(at.picture, loaded.picture) && near(at.choose.t, loaded.choose.t) && near(at.dock.t, loaded.dock.t), `resized to 320x568: the picture, Choose a look and the dock where a page loaded there draws them: ${JSON.stringify({ now: { picture: at.picture, choose: at.choose, dock: at.dock.t, fitCut: at.fitCut }, loaded: { picture: loaded.picture, choose: loaded.choose, dock: loaded.dock.t, fitCut: loaded.fitCut } })}`);
    } finally {
      await ctx.close();
      await takeAllOff();
    }
  });

  // Read 3: the key is one line on a place and on Tonight, at 390 and 320 px, 100% and 130% text, on this house (six
  // kinds of mark) and on the small fictional house (two): whole entries, then at most one 44 px control that opens
  // the whole key in a sheet. A place's key lists only the kinds its own strips draw.
  // Holds: those. Does not hold: the desk's key (unchanged), the show editor's and the Workshop's (theirs).
  test('the key is one line on a place and on Tonight (read 3), on a house with six kinds and one with two', { skip, timeout: 10 * 60_000 }, async () => {
    const small = await startGlowstack(join(ROOT, 'examples/fictional'), { fakes: true });
    try {
      for (const [house, url] of [['six kinds', gs.url], ['two kinds', small.url]]) {
        const site = await within(null, 'GET the site', fetch(url + '/api/ui/v1/site').then((r) => r.json()));
        const place = site.places.find((p) => !p.everything && p.lights > 0);
        for (const width of [390, 320]) {
          for (const scale of ['100%', '130%']) {
            const ctx = await phoneAt(width, 844, scale);
            try {
              const page = await ctx.newPage();
              for (const path of ['/v2/', `/v2/place/${encodeURIComponent(place.id)}`]) {
                await goto(page, url + path, { waitUntil: 'load' });
                const k = await within(page, `${house}, ${path}: the key drawn`, page.waitForFunction(() => {
                  if (!document.querySelector('section[data-house="drawn"]')) return null;
                  const ul = document.querySelector('ul[data-key]');
                  if (!ul) return null;
                  const items = [...ul.querySelectorAll(':scope > li')].filter((li) => li.getBoundingClientRect().height > 0);
                  const more = ul.querySelector('[data-key-more]');
                  return { lines: new Set(items.map((li) => Math.round(li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2))).size, entries: [...ul.querySelectorAll('li[data-key-entry]')].map((li) => li.dataset.keyEntry), more: more ? Math.round(more.getBoundingClientRect().height) : null, inside: items.every((li) => li.getBoundingClientRect().right <= ul.getBoundingClientRect().right + 1) };
                }, null, { timeout: 0 }).then((h) => h.jsonValue()));
                const tag = `${house}, ${path}, ${width} px, ${scale}`;
                console.error(`M4 read 3, ${tag}: ${JSON.stringify(k)}`);
                assert.ok(k.lines <= 1 && k.inside, `${tag}: the key is one line: ${JSON.stringify(k)}`);
                assert.ok(k.more === null || k.more >= 44, `${tag}: the control for the rest is 44 px: ${JSON.stringify(k)}`);
                if (house === 'two kinds') assert.equal(k.more, null, `${tag}: two kinds fit with no control`);
                if (k.more !== null) {
                  // It opens the whole key in a sheet, never in place.
                  await page.locator('[data-key-more]').click();
                  const all = await within(page, `${tag}: the whole key`, page.locator('dialog[open] [data-key-all]').first().waitFor({ timeout: 0 }).then(() => page.locator('dialog[open] [data-key-all]').count()));
                  assert.ok(all >= k.entries.length + 1, `${tag}: the sheet holds every entry: ${all}`);
                  await page.keyboard.press('Escape');
                }
              }
            } finally {
              await ctx.close();
            }
          }
        }
      }
    } finally {
      await small.stop();
    }
  });

  // Read 4: nothing moves under the hand, at 390 px, 100% and 130% text. Pressing Undo brings Redo and moves nothing
  // (the row's height, the dock's, White's and the cards' rectangles); Undo twice then Redo twice, each press landing
  // on the same control; a claim held, then released: White's and the looks' tops the same; the dock's rectangle
  // through a press on White, the claim and Undo arriving; the fit's count during a press and release over White is
  // 0; Places' rectangle and every
  // control's outside the picture the same before the house draws and after; job E2 from a place's opening.
  // Holds: those, on the large fictional site. Does not hold: 320 px (the halves stack where a word cannot fit one); a
  // row arriving while a finger is down is paid by the picture then and there (T-search's read), not held off.
  // Read 5, a place: the crowded place (the longest place name among places with a strip that cannot light, a look
  // there that cannot show all of itself, the library's longest look newest over it, Undo and Redo), calm, with a
  // refused quick light's words in the screen's dock, and with nothing on; at 390x844 and 320x844 with 130% text and
  // at 390x664 with 100% and 130%. Where even its floor would leave what is promised short, the picture is not drawn
  // (R2-M1). Asserts, in every state: the times, White and Dark whole above the tab bar and hit at their centers; the
  // dock resting on the tab bar, its rectangle the same calm and with the failure (to a pixel); the failure's words
  // above the dock, covering none of it.
  // At 390x844/130% and 390x664/100%: the newest look's name and its Take off here whole above everything pinned
  // (the failure's words too), each the top layer at its center; with nothing on, Choose a look whole and hit.
  // At 320x844/130% and 390x664/130% (the orchestrator's narrowing): the newest look's Take off here on the first
  // screen with its center uncovered and pressable (the top layer there), calm; with the failure, the same at
  // 320x844/130% only (at 390x664/130% it may be under the failure's words). No claim of a whole name there, and
  // Choose a look with nothing on is reached by scrolling: both printed.
  const NARROWED = ['320x844 130%', '390x664 130%'];
  test('a place, crowded (read 5), at 390 and 320 px', { skip, timeout: 10 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const presets = (await get('/api/v1/presets')).presets ?? [];
    const longest = [...presets].sort((a, b) => (b.name ?? '').length - (a.name ?? '').length)[0];
    const unable = (p) => (p.strips ?? []).some((i) => site.strips[i]?.condition !== 'working') && (p.strips ?? []).some((i) => site.strips[i]?.condition === 'working');
    const place = site.places.filter((p) => !p.everything && unable(p)).sort((a, b) => b.name.length - a.name.length)[0];
    assert.ok(longest && place, 'a long look and a place with a strip that cannot light');
    // What the promise reads: the newest look's name and button (or Choose a look), each the top layer at its center.
    const promised = (page) => page.evaluate(() => {
      const box = (e) => (e ? (({ top, bottom, left, right }) => ({ t: top, b: bottom, cx: (left + right) / 2, cy: (top + bottom) / 2 }))(e.getBoundingClientRect()) : null);
      const top = (e) => { const r = box(e); if (!r) return null; const t = document.elementFromPoint(r.cx, r.cy); return !!t && (e === t || e.contains(t)); };
      const first = document.querySelector('[data-place-actions] li[data-look]');
      const name = first?.querySelector('span > span');
      const button = first?.querySelector('button');
      const choose = document.querySelector('[data-choose] button');
      const fail = document.querySelector('[data-fail-dock="screen"] [role="alert"]');
      const tabs = document.querySelector('nav[data-tabs]').getBoundingClientRect().top;
      const dock = document.querySelector('[data-quick-dock]').getBoundingClientRect();
      return { name: box(name), nameTop: top(name), button: box(button), buttonTop: top(button), choose: box(choose), chooseTop: top(choose), fail: box(fail), dock: { t: dock.top, b: dock.bottom }, tabs, picture: !!document.querySelector('section[data-house]'), scroll: scrollY };
    });
    // The dock resting on the tab bar (a state, waited for by name), and the page at its top.
    const resting = (page, what) => within(page, `${what}: the dock resting on the tab bar`, page.waitForFunction(() => {
      const d = document.querySelector('[data-quick-dock]')?.getBoundingClientRect();
      const t = document.querySelector('nav[data-tabs]')?.getBoundingClientRect();
      return !!d && !!t && Math.abs(d.bottom - t.top) < 0.5 && scrollY === 0;
    }, null, { timeout: 0 }));
    try {
      for (const [w, h, scale] of [[390, 844, '130%'], [320, 844, '130%'], [390, 664, '100%'], [390, 664, '130%']]) {
        const size = `${w}x${h} ${scale}`;
        const narrowed = NARROWED.includes(size);
        const ctx = await phoneAt(w, h, scale);
        try {
          await takeAllOff();
          await putOn(place.id);
          await putOn(place.id, longest.id);
          const page = await ctx.newPage();
          await open(page, '/v2/');
          await history(page, 'redo', site.zones[0].id);
          await open(page, `/v2/place/${encodeURIComponent(place.id)}`);
          const calm = await placeAt(page, `${size}: crowded`);
          await resting(page, `${size}: crowded`);
          const calmP = await promised(page);
          // A quick light refused, pressed where a thumb presses it (a locator's click would scroll first).
          const refused = await commandAnswer(page, 'quick_light', { refuse: { code: 'busy', text: 'Glowstack could not put the quick light on: a test refusal.' } });
          try {
            const wb = await page.evaluate(() => { const r = document.querySelector('[data-quick-dock] button[aria-label^="White on"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
            await page.mouse.click(wb.x, wb.y);
            await refused.arrived;
            await within(page, `${size}: the failure in the screen's dock`, page.waitForFunction(() => document.querySelector('[data-fail-dock="screen"] [role="alert"]'), null, { timeout: 0 }));
          } finally {
            await refused.stop();
          }
          const failed = await placeAt(page, `${size}: crowded, failed`);
          await resting(page, `${size}: crowded, failed`);
          const failP = await promised(page);
          console.error(`M4 read 5, a place, ${size}: ${JSON.stringify({ calm: calmP, failed: failP })}`);
          if (process.env.M4_SHOTS) await page.screenshot({ path: `${process.env.M4_SHOTS}/read5-place-${w}x${h}-${scale.replace('%', '')}.png` });
          for (const [state, at] of [['calm', calm], ['with the failure', failed]]) {
            assert.ok(at.white.b <= at.tabs.t && at.dark.b <= at.tabs.t && at.hits.every(Boolean), `${size}, ${state}: the times, White and Dark whole and the top layer at their centers: ${JSON.stringify(at)}`);
          }
          assert.ok(Math.abs(calmP.dock.t - failP.dock.t) < 1 && Math.abs(calmP.dock.b - failP.dock.b) < 1, `${size}: the dock where it was, a failure said: ${JSON.stringify({ calm: calmP.dock, failed: failP.dock })}`);
          assert.ok(failP.fail.b <= failP.dock.t + 0.5, `${size}: the failure's words above the dock, covering none of it: ${JSON.stringify(failP)}`);
          if (!narrowed) {
            for (const [state, p] of [['calm', calmP], ['with the failure', failP]]) {
              const edge = Math.min(p.dock.t, p.fail?.t ?? Infinity);
              assert.ok(p.name.b <= edge + 0.5 && p.button.b <= edge + 0.5 && p.nameTop && p.buttonTop, `${size}, ${state}: the newest look's name and Take off here whole above everything pinned, each the top layer: ${JSON.stringify(p)}`);
            }
          } else {
            // Narrowed: Take off here on the first screen, its center uncovered and pressable; its name read by scrolling.
            assert.ok(calmP.button.cy < calmP.dock.t && calmP.buttonTop, `${size}, calm: Take off here's center on the first screen, the top layer there: ${JSON.stringify(calmP)}`);
            if (size === '320x844 130%') assert.ok(failP.button.cy < failP.fail.t && failP.buttonTop, `${size}, with the failure: Take off here's center uncovered: ${JSON.stringify(failP)}`);
          }
          // Nothing on: Choose a look, whole and hit where the promise is whole; printed where it is narrowed.
          await takeAllOff();
          await open(page, `/v2/place/${encodeURIComponent(place.id)}`);
          await within(page, `${size}: nothing listed`, page.waitForFunction(() => document.querySelectorAll('[data-place-actions] li[data-look]').length === 0, null, { timeout: 0 }));
          await placeAt(page, `${size}: nothing on, at rest`);
          await resting(page, `${size}: nothing on`);
          const none = await promised(page);
          console.error(`M4 read 5, a place, ${size}, nothing on: ${JSON.stringify(none)}`);
          if (!narrowed) assert.ok(none.choose.b <= none.dock.t + 0.5 && none.chooseTop, `${size}: with nothing on, Choose a look whole above the dock and the top layer: ${JSON.stringify(none)}`);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await takeAllOff();
    }
  });

  // Read 2, Tonight. At 390 px with 100% text: the two newest cards end 8 px or more above the favorites, and the
  // favorites are whole above the tab bar, with an undo waiting and with Undo and Redo, at one, two and five looks.
  // At 130% text, at 390 and 320 px: the newest card's name and its top row of controls are whole above the
  // favorites, and its brightness strip is too at 390 px; the second card is reached by scrolling; no control is cut
  // at its middle by the favorites with the page at its top. The key is one line throughout. Once with the library's
  // longest look name newest, and once with the second card holding its own dimmer (every card here does: each look
  // is on a place of its own). One read at 390x664 prints the first screen and asserts the newest card and the
  // favorites. Holds: those. Does not hold: the second card at 130% text (said above).
  const tonightAt = (page, what) =>
    within(page, `${what}: at rest`, page.waitForFunction(() => {
      if (!document.querySelector('section[data-house="drawn"]') || !window.__fitDone()) return null;
      const box = (e) => {
        if (!e) return null;
        const q = e.getBoundingClientRect();
        return { t: Math.round(q.top), b: Math.round(q.bottom) };
      };
      const favs = document.querySelector('[data-favs]');
      const ft = favs?.getBoundingClientRect().top ?? innerHeight;
      const cards = [...document.querySelectorAll('ol li[data-look]')].slice(0, 2);
      const first = cards[0];
      const cut = [...document.querySelectorAll('main button, main a, main input[type=range]')]
        .filter((c) => !favs?.contains(c) && !c.closest('nav'))
        .map((c) => [c.getAttribute('aria-label') ?? c.textContent.trim().slice(0, 30), c.getBoundingClientRect()])
        .filter(([, q]) => q.height > 0 && ft > q.top + q.height / 4 && ft < q.bottom - q.height / 4)
        .map(([t]) => t);
      const key = document.querySelector('ul[data-key]');
      return {
        picture: Math.round(document.querySelector('section[data-house]')?.firstElementChild?.getBoundingClientRect().height ?? 0),
        cards: cards.map(box),
        top: box(first?.querySelector('[data-fit-keep]:not([data-fit-keep="wide"])')),
        strip: box(first?.querySelector('[data-fit-keep="wide"]')),
        favs: box(favs),
        tabs: box(document.querySelector('nav[data-tabs]')),
        keyLines: key ? new Set([...key.querySelectorAll(':scope > li')].filter((li) => li.getBoundingClientRect().height > 0).map((li) => Math.round(li.getBoundingClientRect().top))).size : 0,
        cut,
        undo: box(document.querySelector('[data-undo]')),
      };
    }, null, { timeout: 0 }).then((h) => h.jsonValue()));

  test('Tonight: the newest cards, the favorites, the key (read 2), at 390 and 320 px, 100% and 130%', { skip, timeout: 15 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const presets = (await get('/api/v1/presets')).presets ?? [];
    const longest = [...presets].sort((a, b) => (b.name ?? '').length - (a.name ?? '').length)[0];
    // Places of their own: working, and no two sharing a light, so each look is a card with its own dimmer.
    const working = (p) => (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i]?.condition === 'working');
    const meet = (a, b) => a.spans.some(([lo, hi]) => b.spans.some(([p, q]) => lo <= q && hi >= p));
    const apart = [];
    for (const p of site.places.filter((q) => !q.everything && q.lights > 0 && working(q))) if (apart.length < 5 && !apart.some((o) => meet(o, p))) apart.push(p);
    assert.equal(apart.length, 5, 'five places apart');
    const zone = site.zones[0].id;
    const table = [];
    try {
      const cases = [
        ...['100%', '130%'].flatMap((scale) => ['undo', 'redo'].map((hist) => ({ width: 390, height: 844, scale, hist }))),
        { width: 320, height: 844, scale: '130%', hist: 'redo' },
        { width: 320, height: 844, scale: '100%', hist: 'redo' },
      ];
      for (const c of cases) {
        const ctx = await phoneAt(c.width, c.height, c.scale);
        try {
          const page = await ctx.newPage();
          await open(page, '/v2/');
          await history(page, c.hist, zone);
          for (const n of [1, 2, 5]) {
            for (const name of n === 2 ? ['ordinary', 'longest'] : ['ordinary']) {
              await takeAllOff();
              for (let i = 0; i < n; i++) await putOn(apart[i].id, name === 'longest' && i === n - 1 ? longest.id : undefined);
              await open(page, '/v2/');
              await within(page, `${n} cards`, page.waitForFunction((n) => document.querySelectorAll('ol li[data-look]').length === n, n, { timeout: 0 }));
              const tag = `${c.width}x${c.height}, ${c.scale}, ${c.hist}, ${n} look${n === 1 ? '' : 's'}${name === 'longest' ? ', the longest name newest' : ''}`;
              const at = await tonightAt(page, tag);
              table.push(`| ${tag} | ${at.picture} | ${at.cards.map((x) => `${x.t}-${x.b}`).join(', ')} | ${at.favs.t} | ${at.tabs.t} |`);
              console.error(`M4 read 2, ${tag}: ${JSON.stringify(at)}`);
              assert.ok(at.favs.t >= 0 && at.favs.b <= at.tabs.t, `${tag}: the favorites whole above the tab bar: ${JSON.stringify(at)}`);
              assert.ok(at.keyLines <= 1, `${tag}: the key is one line`);
              assert.deepEqual(at.cut, [], `${tag}: no control cut at its middle by the favorites with the page at its top`);
              if (c.scale === '100%' && c.width === 390) {
                for (const card of at.cards) assert.ok(card.b <= at.favs.t - 8, `${tag}: the newest cards end 8 px or more above the favorites: ${JSON.stringify(at)}`);
              } else if (c.scale === '130%') {
                assert.ok(at.top.b <= at.favs.t, `${tag}: the newest card's name and top row whole above the favorites: ${JSON.stringify(at)}`);
                if (c.width === 390 && at.strip) assert.ok(at.strip.b <= at.favs.t, `${tag}: its strip too at 390 px: ${JSON.stringify(at)}`);
              }
            }
          }
        } finally {
          await ctx.close();
        }
      }
      // A phone's browser with its bars: what the first screen holds, the newest card and the favorites asserted.
      const ctx = await phoneAt(390, 664, '100%');
      try {
        const page = await ctx.newPage();
        await open(page, '/v2/');
        await history(page, 'redo', zone);
        await takeAllOff();
        for (let i = 0; i < 5; i++) await putOn(apart[i].id);
        await open(page, '/v2/');
        const at = await tonightAt(page, '390x664');
        console.error(`M4 read 2, 390x664, 100%, Undo and Redo, 5 looks: ${JSON.stringify(at)}`);
        assert.ok(at.cards[0].b <= at.favs.t && at.favs.b <= at.tabs.t, `390x664: the newest card and the favorites whole: ${JSON.stringify(at)}`);
      } finally {
        await ctx.close();
      }
      console.error(['M4 read 2, the table:', '| State | Picture | Newest cards | Favorites top | Tab bar top |', '|---|---|---|---|---|', ...table].join('\n'));
    } finally {
      await takeAllOff();
    }
  });

  // Read 5, Tonight: the crowded state once, at 390 px with 130% text: the library's longest look name newest, a look
  // that cannot show all of itself under it, Undo and Redo, and a brightness change refused, its words in the
  // screen's dock for failures. Asserts the narrowed promise (the newest card's name, top row and strip whole above
  // the favorites, the favorites whole above the tab bar, no control cut at its middle) and that the failure's dock
  // stands above the favorites without covering them; prints the rest.
  test('Tonight, crowded (read 5), at 390 px and 130%', { skip, timeout: 5 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const presets = (await get('/api/v1/presets')).presets ?? [];
    const longest = [...presets].sort((a, b) => (b.name ?? '').length - (a.name ?? '').length)[0];
    const unable = site.places.find((p) => !p.everything && (p.strips ?? []).some((i) => site.strips[i]?.condition !== 'working'));
    const working = site.places.find((p) => !p.everything && (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i]?.condition === 'working') && !p.spans.some(([lo, hi]) => unable.spans.some(([a, b]) => lo <= b && hi >= a)));
    const ctx = await phoneAt(390, 844, '130%');
    try {
      await takeAllOff();
      await putOn(unable.id);
      await putOn(working.id, longest.id);
      const page = await ctx.newPage();
      await open(page, '/v2/');
      await history(page, 'redo', site.zones[0].id);
      await within(page, 'two cards', page.waitForFunction(() => document.querySelectorAll('ol li[data-look]').length === 2, null, { timeout: 0 }));
      const calm = await tonightAt(page, 'Tonight crowded');
      const refused = await commandAnswer(page, 'look.change', { refuse: { code: 'busy', text: 'Glowstack could not change it: a test refusal.' } });
      try {
        await page.locator('ol li[data-look] input[type=range]').first().focus();
        await page.keyboard.press('ArrowLeft');
        await refused.arrived;
        await within(page, 'the failure in the screen\'s dock', page.waitForFunction(() => document.querySelector('[data-fail-dock="screen"] [role="alert"]'), null, { timeout: 0 }));
      } finally {
        await refused.stop();
      }
      const at = await tonightAt(page, 'Tonight crowded, failed');
      const fail = await page.evaluate(() => {
        const q = document.querySelector('[data-fail-dock="screen"] [role="alert"]').getBoundingClientRect();
        return { t: Math.round(q.top), b: Math.round(q.bottom) };
      });
      console.error(`M4 read 5, Tonight: ${JSON.stringify({ look: longest.name, calm, at, fail })}`);
      if (process.env.M4_SHOTS) await page.screenshot({ path: `${process.env.M4_SHOTS}/read5-tonight.png` });
      assert.ok(fail.b <= at.favs.t, `the failure's dock stands above the favorites: ${JSON.stringify({ fail, favs: at.favs })}`);
      assert.ok(at.favs.b <= at.tabs.t, 'the favorites whole above the tab bar');
      assert.ok(at.top.b <= at.favs.t && (!at.strip || at.strip.b <= at.favs.t), `the newest card's name, top row and strip whole above the favorites: ${JSON.stringify(at)}`);
      assert.deepEqual(at.cut, [], 'no control cut at its middle by the favorites');
    } finally {
      await ctx.close();
      await takeAllOff();
    }
  });

  // Eyes up (T-corner's finding, taken into M4, with the orchestrator's answer): its Undo row is the phone's row of two
  // fixed halves, each its word and at most two lines: a step about the look on the screen leaves the look's name out
  // (the title says it), and a step about another look has that name cut in its middle. Done is whole inside the
  // window at 390 and 320 px, 100% and 130% text, with Undo alone and with Undo and Redo, with the library's longest
  // names. While a change made there is on its way (its command held unsent) the row shows nothing; it appears once the
  // change's state is in, saying that change. Refused, the change brings no state and the row stays away.
  // Holds: those. Does not hold: a change never answered at all (no state, as refused: no row; not read).
  test('Eyes up: Done whole with Undo and Redo, and no stale step while its change is on its way', { skip, timeout: 10 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const presets = (await get('/api/v1/presets')).presets ?? [];
    const [longest, next] = [...presets].sort((a, b) => (b.name ?? '').length - (a.name ?? '').length);
    const places = site.places.filter((p) => !p.everything && p.lights > 0);
    const apart = places.find((p) => !p.spans.some(([lo, hi]) => places[0].spans.some(([a, b]) => lo <= b && hi >= a)));
    try {
      for (const width of [390, 320]) {
        for (const scale of ['100%', '130%']) {
          const tag = `${width} px, ${scale}`;
          await takeAllOff();
          const look = (await putOn(places[0].id, longest.id)).id;
          const other = (await putOn(apart.id, next.id)).id;
          const ctx = await phoneAt(width, 844, scale);
          try {
            const page = await ctx.newPage();
            await open(page, '/v2/');
            // A step about another look first, so the next older step after an Undo on Eyes up is that look's.
            assert.equal((await send(page, 'look.change', { look: other, settings: { brightness: 0.45 } })).kind, 'done');
            await open(page, `/v2/look/${look}/eyes-up`);
            const row = () => page.evaluate(() => [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()));
            const done = () => page.getByRole('button', { name: 'Done', exact: true }).first().evaluate((e) => {
              const r = e.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              const lines = [...document.querySelectorAll('[data-undo] button')].map((b) => {
                const what = b.querySelector('[data-row-what]');
                const lh = what ? parseFloat(getComputedStyle(what).lineHeight) : 0;
                return what && lh ? Math.round(what.getBoundingClientRect().height / lh) : 0;
              });
              return { inside: r.top >= 0 && r.bottom <= innerHeight, top: !!hit && (hit === e || e.contains(hit)), rect: [Math.round(r.top), Math.round(r.bottom)], lines, stacked: !!document.querySelector('[data-undo][data-stacked]') };
            });
            // The change, its command held unsent (late): the server has not had it, so no state holds it yet.
            const was = await page.evaluate(() => `${window.glowstack.mine().undo_step}|${window.glowstack.mine().undo_label}`);
            const held = await commandAnswer(page, 'look.change', { late: true });
            await page.locator('[data-eyes-surface]').focus();
            await page.keyboard.press('ArrowDown');
            await held.arrived;
            const whileHeld = await row();
            await held.release();
            await within(page, `${tag}: the change's state in`, page.waitForFunction((was) => {
              const m = window.glowstack.mine();
              return m && `${m.undo_step}|${m.undo_label}` !== was;
            }, was, { timeout: 0 }));
            await within(page, `${tag}: the row with the change`, page.locator('[data-undo-half="undo"] button').waitFor({ timeout: 0 }));
            const own = await row();
            const one = await done();
            console.error(`M4, Eyes up, ${tag}: while held ${JSON.stringify(whileHeld)}; once in ${JSON.stringify(own)} ${JSON.stringify(one)}`);
            assert.deepEqual(whileHeld, [], `${tag}: no step shown while the change is on its way`);
            assert.ok(own.length === 1 && /^Undo: Brightness \d+%$/.test(own[0]), `${tag}: the row says this change, without the look's name the title says: ${JSON.stringify(own)}`);
            assert.deepEqual([one.inside, one.top], [true, true], `${tag}: Done whole with Undo: ${JSON.stringify(one)}`);
            // Undo taken here: Redo (this look's step) and Undo (now the other look's, its name cut to two lines).
            await page.evaluate(() => document.activeElement?.blur());
            await page.locator('[data-undo-half="undo"] button').click();
            // Its answer says "Undone: …" for its reading time, Redo waiting under it; then the next older step and Redo.
            await within(page, `${tag}: Undone said`, page.waitForFunction(() => /^Undone: /.test(document.querySelector('[data-undo] button')?.innerText ?? ''), null, { timeout: 0 }));
            await within(page, `${tag}: Undo and Redo on Eyes up`, page.waitForFunction(() => {
              const t = [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim());
              return t.length === 2 && /^Undo: /.test(t[0]) && /^Redo: /.test(t[1]);
            }, null, { timeout: 0 }));
            const both = await done();
            const words = await row();
            console.error(`M4, Eyes up, ${tag}, Undo and Redo: ${JSON.stringify(words)} ${JSON.stringify(both)}`);
            assert.deepEqual([both.inside, both.top], [true, true], `${tag}: Done whole with Undo and Redo: ${JSON.stringify(both)}`);
            assert.ok(both.lines.every((n) => n <= 2), `${tag}: each half's words in two lines or fewer: ${JSON.stringify(both)}`);
            // R2-M3: every change is gated, not only the first. With the older Undo and the Redo both back, a second
            // change held unsent: the row offers neither (veiled: its room kept, nothing to read or press). Released:
            // this change's Undo, and no Redo (the change discarded it).
            const rowNow = () => page.evaluate(() => {
              const r = document.querySelector('[data-undo]');
              return { there: !!r, veiled: !!r?.hasAttribute('data-veiled'), words: r ? [...r.querySelectorAll('button')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()) : [] };
            });
            // answering makes the change's answer as each case asks (its form written where it is made).
            const second = async (answering, what, late = false) => {
              const was = await page.evaluate(() => `${window.glowstack.mine().undo_step}|${window.glowstack.mine().undo_label}|${window.glowstack.mine().redo_step}`);
              const answer = await answering();
              try {
                await page.locator('[data-eyes-surface]').focus();
                await page.keyboard.press('ArrowUp');
                await answer.arrived;
                const during = await rowNow();
                console.error(`M4, Eyes up, ${tag}, a second change ${what}, on its way: ${JSON.stringify(during)}`);
                if (late) {
                  assert.ok(during.there && during.veiled, `${tag}: a second change on its way: the row veiled, no older step and no Redo offered: ${JSON.stringify(during)}`);
                  await answer.release();
                }
              } finally {
                await answer.stop();
              }
              await page.evaluate(() => document.activeElement?.blur());
              return was;
            };
            const backToBoth = async () => {
              await page.locator('[data-undo-half="undo"] button').click();
              await within(page, `${tag}: Undone said`, page.waitForFunction(() => /^Undone: /.test(document.querySelector('[data-undo] button')?.innerText ?? ''), null, { timeout: 0 }));
              await within(page, `${tag}: the older Undo and the Redo back`, page.waitForFunction(() => {
                const t = [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim());
                return !document.querySelector('[data-undo][data-veiled]') && t.length === 2 && /^Undo: /.test(t[0]) && /^Redo: /.test(t[1]);
              }, null, { timeout: 0 }));
            };
            const wasSecond = await second(() => commandAnswer(page, 'look.change', { late: true }), 'held unsent', true);
            await within(page, `${tag}: the second change's state in`, page.waitForFunction((was) => { const m = window.glowstack.mine(); return `${m.undo_step}|${m.undo_label}|${m.redo_step}` !== was; }, wasSecond, { timeout: 0 }));
            await within(page, `${tag}: the row says the second change`, page.waitForFunction(() => {
              const r = document.querySelector('[data-undo]');
              const t = r ? [...r.querySelectorAll('button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()) : [];
              return r && !r.hasAttribute('data-veiled') && t.length === 1 && /^Undo: Brightness \d+%$/.test(t[0]);
            }, null, { timeout: 0 }));
            assert.equal(await page.evaluate(() => window.glowstack.mine().redo_step), null, `${tag}: the change discarded the Redo`);
            // The same second change refused: the row goes back to what the server says now (the older Undo and the
            // Redo, the change not made), the refusal said.
            await backToBoth();
            const before = (await rowNow()).words;
            await second(() => commandAnswer(page, 'look.change', { refuse: { code: 'busy', text: 'Glowstack could not change it: a test refusal.' } }), 'refused');
            await within(page, `${tag}: the refusal said`, page.waitForFunction(() => document.querySelector('[role="alert"]'), null, { timeout: 0 }));
            await within(page, `${tag}: refused, the row as the server says`, page.waitForFunction(() => !document.querySelector('[data-undo][data-veiled]'), null, { timeout: 0 }));
            assert.deepEqual((await rowNow()).words, before, `${tag}: refused, the row back to the older Undo and the Redo`);
            // Unanswered (its answer lost): the row goes back to what the server says now, the failure said.
            await second(() => commandAnswer(page, 'look.change', { lost: true }), 'unanswered');
            await within(page, `${tag}: the unconfirmed change said`, page.waitForFunction(() => /couldn't confirm/.test(document.body.innerText), null, { timeout: 0 }));
            await within(page, `${tag}: unanswered, the row as the server says`, page.waitForFunction(() => {
              const r = document.querySelector('[data-undo]');
              if (!r || r.hasAttribute('data-veiled')) return false;
              // What it offers is the server's now: an Undo exactly when there is a step to undo, a Redo exactly when there
              // is one to redo (its own look's name left out of its words: compared by what follows "changed: ").
              const m = window.glowstack.mine();
              const t = [...r.querySelectorAll('button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim());
              const undo = t.find((w) => /^Undo: /.test(w));
              const tail = (l) => (l ?? '').split(' changed: ').pop();
              return !!undo === !!m.undo_step && (!undo || undo.endsWith(tail(m.undo_label))) && t.some((w) => /^Redo: /.test(w)) === !!m.redo_step;
            }, null, { timeout: 0 }));
            // A change refused: the row keeps no step as if it were the change's.
            await open(page, `/v2/look/${look}/eyes-up`);
            const refused = await commandAnswer(page, 'look.change', { refuse: { code: 'busy', text: 'Glowstack could not change it: a test refusal.' } });
            try {
              await page.locator('[data-eyes-surface]').focus();
              await page.keyboard.press('ArrowDown');
              await refused.arrived;
              await within(page, 'the refusal said', page.waitForFunction(() => document.querySelector('[role="alert"]'), null, { timeout: 0 }));
            } finally {
              await refused.stop();
            }
            assert.deepEqual(await row(), [], `${tag}: refused, the row shows no step`);
          } finally {
            await ctx.close();
          }
        }
      }
    } finally {
      await takeAllOff();
    }
  });

  // R2-M2 (review 2; the orchestrator's rule): while a pointer is down on a phone screen nothing arrives that changes a
  // height or covers what is under it, and the fit does not run; at the lift both happen, after the press has gone to
  // the control it began on (app/pressHold.ts). The reviewer's schedules exactly: Tonight at 320x844 with 130% text
  // and two looks, a press held on Places while this session's Undo row arrives; a place at 390x844 and at 320x844
  // with 130% text and two looks (the picture at its floor), a press held on the newest look's Take off here while
  // the Undo row arrives and its held claim comes back; the same at the picture's cap (one look, 390x844, 100%); and
  // another hand taking off the look whose Take off here is held. Each: the control's rectangle the same while held,
  // the original point hits it, the lift does its action (Places opens; the take-off is sent once, and nothing else),
  // and after the lift the arrival is on screen and the fit has run.
  // Holds: those. Does not hold: a press held by a keyboard (no pointer: nothing is held).
  test('a held press keeps its control while rows and claims arrive (R2-M2), on Tonight and a place', { skip, timeout: 10 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const working = (p) => (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i]?.condition === 'working');
    const places = site.places.filter((p) => !p.everything && p.lights > 0 && working(p));
    const place = [...places].sort((a, b) => a.lights - b.lights)[0];
    const apart = places.find((p) => p.id !== place.id && !p.spans.some(([lo, hi]) => place.spans.some(([a, b]) => lo <= b && hi >= a)));
    const zone = site.zones[0].id;
    let level = 0.5;
    // A control's place: its center, to a half pixel (a held button is drawn a little smaller around its center, the
    // kit's pressed look), with its size before the press for where the finger aims.
    const box = (page, sel) =>
      within(page, `${sel} drawn`, page.waitForFunction((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r && r.width > 0 ? { cx: Math.round((r.left + r.width / 2) * 2) / 2, cy: Math.round((r.top + r.height / 2) * 2) / 2, w: r.width, h: r.height } : null;
      }, sel, { timeout: 0 }).then((h) => h.jsonValue()));
    const placeOf = (b) => ({ cx: b.cx, cy: b.cy });
    const hits = (page, sel, at) => page.evaluate(([sel, at]) => {
      const e = document.querySelector(sel);
      const top = document.elementFromPoint(at.x, at.y);
      return !!e && !!top && (e === top || e.contains(top));
    }, [sel, at]);
    const asked = (page) => page.evaluate(() => Number(document.querySelector('[data-fit-asked]')?.dataset.fitAsked ?? 0));
    // The Undo row as drawn: its words, or null with none.
    const undoWords = (page) => page.evaluate(() => (document.querySelector('[data-undo]') ? [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()).join(' / ') : null));
    const sends = (page) => {
      const out = [];
      page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/ui\/v1\/do\//.test(r.url())) out.push(r.url().split('/do/')[1]); });
      return out;
    };
    // The Undo row's state, made under the held finger: a dimmer this session changes (a new level each time).
    const undoArrives = async (page) => {
      level = level > 0.9 ? 0.41 : level + 0.07;
      assert.equal((await page.evaluate(([z, l]) => window.glowstack.send('dimmer.set', { zone: z, level: l }), [zone, level])).kind, 'done');
      await within(page, 'its step in the session', page.waitForFunction(() => window.glowstack.mine()?.undo_step, null, { timeout: 0 }));
    };
    try {
      // Tonight, 320x844, 130%, two looks: a press held on Places.
      {
        await takeAllOff();
        await putOn(place.id);
        await putOn(apart.id);
        const ctx = await phoneAt(320, 844, '130%');
        try {
          const page = await ctx.newPage();
          await open(page, '/v2/');
          await within(page, 'Tonight at rest', page.waitForFunction(() => window.__fitDone() && document.querySelector('section[data-house="drawn"]') && document.querySelectorAll('ol li[data-look]').length === 2, null, { timeout: 0 }));
          const rowBefore = await undoWords(page);
          const placesSel = await page.evaluate(() => { const b = [...document.querySelectorAll('[data-house-keyline] button')].find((x) => x.textContent.trim() === 'Places'); b.dataset.testPlaces = ''; return '[data-test-places]'; });
          const before = await box(page, placesSel);
          const at = { x: before.cx, y: before.cy };
          const fitBefore = await asked(page);
          await page.mouse.move(at.x, at.y);
          await page.mouse.down();
          await undoArrives(page);
          // The row's state is in and its code has come (its chunk fetched): nothing of it is drawn while the finger is down.
          await within(page, "the Undo row's code fetched", page.locator('[data-undo-ready]').waitFor({ state: 'attached', timeout: 0 }));
          const held = await box(page, placesSel);
          assert.deepEqual(placeOf(held), placeOf(before), `Tonight, 320/130: Places where it was while held, the Undo row's state in: ${JSON.stringify({ before, held })}`);
          assert.ok(await hits(page, placesSel, at), 'the original point still hits Places');
          assert.equal(await undoWords(page), rowBefore, 'the Undo row is as it was under the finger');
          await page.mouse.up();
          await within(page, 'Places opened by the lift', page.waitForURL(/\/v2\/places$/, { timeout: 0 }));
          // Places is a page of its own: back on Tonight, the row that arrived at the lift, and the fit made for it.
          await leave(page, () => page.goBack());
          await within(page, 'the Undo row on Tonight, with the new step', page.waitForFunction((was) => { const t = document.querySelector('[data-undo]') ? [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()).join(' / ') : null; return t !== null && t !== was; }, rowBefore, { timeout: 0 }));
          await within(page, 'the fit made for it', page.waitForFunction(() => window.__fitDone() && document.querySelector('[data-undo]'), null, { timeout: 0 }));
          void fitBefore;
        } finally {
          await ctx.close();
        }
      }
      // A place: two looks at 130% (the picture at its floor) at 390 and 320 px, and one look at 390/100% (at its
      // cap). A press held on the newest look's Take off here while the Undo row arrives and its claim comes back.
      for (const [width, scale, n] of [[390, '130%', 2], [320, '130%', 2], [390, '100%', 1]]) {
        const tag = `a place, ${width} px, ${scale}, ${n} look${n === 1 ? '' : 's'}`;
        await takeAllOff();
        for (let i = 0; i < n; i++) await putOn(place.id);
        const ctx = await phoneAt(width, 844, scale);
        try {
          const page = await ctx.newPage();
          const sent = sends(page);
          const claim = await holdAnswer(page, /\/api\/ui\/v1\/why\?/);
          await goto(page, gs.url + `/v2/place/${encodeURIComponent(place.id)}`, { waitUntil: 'load' });
          await claim.arrived;
          await within(page, `${tag}: its looks listed`, page.waitForFunction((n) => document.querySelectorAll('[data-place-actions] li[data-look]').length === n, n, { timeout: 0 }));
          await within(page, `${tag}: the house drawn`, page.locator('section[data-house="drawn"]').waitFor({ timeout: 0 }));
          await within(page, `${tag}: the fit done`, page.waitForFunction(() => window.__fitDone(), null, { timeout: 0 }));
          const rowBefore = await undoWords(page);
          const picture = await page.evaluate(() => Math.round(document.querySelector('section[data-house]').firstElementChild.getBoundingClientRect().height));
          const take = '[data-place-actions] li[data-look] button';
          const before = await box(page, take);
          const at = { x: before.cx, y: before.cy };
          const fitBefore = await asked(page);
          await page.mouse.move(at.x, at.y);
          await page.mouse.down();
          await undoArrives(page);
          // The claim's answer given to the page (release resolves once it has it): drawn only at the lift.
          await claim.release();
          const held = await box(page, take);
          console.error(`R2-M2, ${tag}: picture ${picture}; Take off here ${JSON.stringify(before)} then ${JSON.stringify(held)}`);
          assert.deepEqual(placeOf(held), placeOf(before), `${tag}: Take off here where it was while held: ${JSON.stringify({ before, held })}`);
          assert.ok(await hits(page, take, at), `${tag}: the original point still hits Take off here`);
          assert.equal(await undoWords(page), rowBefore, `${tag}: the Undo row is as it was under the finger`);
          await page.mouse.up();
          await within(page, `${tag}: the Undo row's new step at the lift`, page.waitForFunction((was) => { const t = document.querySelector('[data-undo]') ? [...document.querySelectorAll('[data-undo] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()).join(' / ') : null; return t !== null && t !== was; }, rowBefore, { timeout: 0 }));
          await within(page, `${tag}: the fit run after the lift`, page.waitForFunction((n) => Number(document.querySelector('[data-fit-asked]')?.dataset.fitAsked ?? 0) > n && window.__fitDone(), fitBefore, { timeout: 0 }));
          await within(page, `${tag}: the look taken off`, page.waitForFunction((n) => document.querySelectorAll('[data-place-actions] li[data-look]').length === n - 1, n, { timeout: 0 }));
          assert.deepEqual(sent.filter((x) => x === 'look.take_off'), ['look.take_off'], `${tag}: the take-off sent once: ${JSON.stringify(sent)}`);
          await claim.stop();
        } finally {
          await ctx.close();
        }
      }
      // Another hand takes off the look whose Take off here is held: the lift sends, once; the answer is said in words
      // or is a no-op; nothing else is sent.
      {
        await takeAllOff();
        await putOn(place.id);
        const other = (await putOn(place.id)).id;
        const ctx = await phoneAt(390, 844, '100%');
        try {
          const page = await ctx.newPage();
          await open(page, `/v2/place/${encodeURIComponent(place.id)}`);
          await placeAt(page, 'another hand: at rest');
          const sent = sends(page);
          const take = `[data-place-actions] li[data-look="${other}"] button`;
          const before = await box(page, take);
          const at = { x: before.cx, y: before.cy };
          await page.mouse.move(at.x, at.y);
          await page.mouse.down();
          await within(null, 'another hand takes it off', fetch(gs.url + `/api/v1/layers/${other}`, { method: 'DELETE' }));
          await within(page, 'the look gone from the house', page.waitForFunction((id) => !window.glowstack.looksOn().includes(id), other, { timeout: 0 }));
          assert.deepEqual(placeOf(await box(page, take)), placeOf(before), 'its Take off here where it was while held');
          assert.ok(await hits(page, take, at), 'the original point still hits it');
          const answered = page.waitForResponse((r) => /\/api\/ui\/v1\/do\/look\.take_off$/.test(r.url()), { timeout: 0 });
          await page.mouse.up();
          const answer = await within(page, 'the take-off sent and answered', answered);
          const reply = await answer.json().catch(() => null);
          // A refusal is said in words, where failures are (the screen's dock); a no-op leaves the look gone, said by its row
          // leaving.
          const said = await within(page, 'its answer said', page.waitForFunction((ok) => {
            const alert = [...document.querySelectorAll('[data-fail-dock] [role="alert"]')].map((a) => a.textContent.trim()).filter(Boolean)[0];
            return ok ? { said: alert ?? null } : alert ? { said: alert } : null;
          }, answer.ok(), { timeout: 0 }).then((h) => h.jsonValue()));
          console.error(`R2-M2, another hand: sent ${JSON.stringify(sent)}; HTTP ${answer.status()} ${JSON.stringify(reply)}; said ${JSON.stringify(said)}`);
          assert.deepEqual(sent, ['look.take_off'], `the take-off sent once and nothing else: ${JSON.stringify(sent)}`);
          if (!answer.ok()) assert.ok(said.said, `the refusal said in words: ${JSON.stringify(said)}`);
        } finally {
          await ctx.close();
        }
      }
    } finally {
      await takeAllOff();
    }
  });

  test('nothing moves under the hand (read 4), at 390 px, 100% and 130%', { skip, timeout: 10 * 60_000 }, async () => {
    const site = await get('/api/ui/v1/site');
    const working = (p) => (p.strips ?? []).length > 0 && p.strips.every((i) => site.strips[i]?.condition === 'working');
    const place = site.places.filter((p) => !p.everything && p.lights > 0 && working(p)).sort((a, b) => a.lights - b.lights)[0];
    const zone = site.zones[0].id;
    const rects = (page) =>
      page.evaluate(() => {
        const box = (e) => {
          if (!e) return null;
          const q = e.getBoundingClientRect();
          return [Math.round(q.left), Math.round(q.top), Math.round(q.width), Math.round(q.height)];
        };
        return {
          undoRow: box(document.querySelector('[data-undo]'))?.[3] ?? 0,
          undo: box(document.querySelector('[data-undo-half="undo"]')),
          redo: box(document.querySelector('[data-undo-half="redo"]')),
          dock: box(document.querySelector('[data-quick-dock]')),
          white: box([...document.querySelectorAll('button')].find((x) => /^White on /.test(x.getAttribute('aria-label') ?? ''))),
          cards: [...document.querySelectorAll('ol li[data-look], [data-place-actions] li[data-look]')].map(box),
          places: box([...document.querySelectorAll('[data-house-keyline] button')].find((b) => b.textContent.trim() === 'Places')),
          picture: Math.round(document.querySelector('section[data-house]')?.firstElementChild?.getBoundingClientRect().height ?? 0),
          fitCut: document.querySelector('[data-fit-asked]')?.dataset.fitCut ?? null,
          words: [...document.querySelectorAll('[data-place-actions] li[data-look], [data-fit-unit]')].map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 120)),
          tabs: Math.round(document.querySelector('nav[data-tabs]')?.getBoundingClientRect().top ?? 0),
          scroll: scrollY,
        };
      });
    const center = (page, sel) =>
      within(page, `${sel} drawn`, page.waitForFunction((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      }, sel, { timeout: 0 }).then((h) => h.jsonValue()));
    try {
      for (const scale of ['100%', '130%']) {
        await takeAllOff();
        await putOn(place.id);
        const ctx = await phoneAt(390, 844, scale);
        try {
          const page = await ctx.newPage();
          await open(page, '/v2/');
          for (const level of [0.91, 0.82, 0.73]) assert.equal((await send(page, 'dimmer.set', { zone, level })).kind, 'done');
          for (const path of [`/v2/place/${encodeURIComponent(place.id)}`, '/v2/']) {
            const tag = `${path}, ${scale}`;
            await open(page, path);
            const rest = () => (path === '/v2/' ? within(page, `${tag} at rest`, page.waitForFunction(() => window.__fitDone() && document.querySelector('section[data-house="drawn"]'), null, { timeout: 0 })) : placeAt(page, tag));
            await rest();
            // Undo twice, then Redo twice, each press at the same point, each landing on the same control.
            const u = await center(page, '[data-undo-half="undo"] button');
            const before = await rects(page);
            // A half that can take a press now: not saying what it did, not waiting for an answer, not held off.
            const pressable = (half) => within(page, `${tag}: ${half} pressable`, page.waitForFunction((h) => {
              const b = document.querySelector(`[data-undo-half="${h}"] button`);
              return !!b && !document.querySelector('dialog[open]') && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.hasAttribute('data-pending') && !/^Undone|^Redone/.test(b.textContent ?? '');
            }, half, { timeout: 0 }));
            for (let i = 0; i < 2; i++) {
              await pressable('undo');
              assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-undo-half]')?.dataset.undoHalf, u), 'undo', `${tag}: Undo press ${i + 1} lands on Undo`);
              const step = await page.evaluate(() => window.glowstack.mine().undo_step);
              await page.mouse.click(u.x, u.y);
              await within(page, `${tag}: Undo ${i + 1} done`, page.waitForFunction((s) => window.glowstack.mine().undo_step !== s && document.querySelector('[data-undo-half="redo"] button') && !/^Undone/.test(document.querySelector('[data-undo-half="undo"] button')?.textContent ?? ''), step, { timeout: 0 }));
              await rest();
              const now = await rects(page);
              // Redo arriving (and each later undo) moves nothing.
              assert.deepEqual({ ...now, redo: null, words: null }, { ...before, redo: null, words: null }, `${tag}: after Undo ${i + 1}, nothing has moved: ${JSON.stringify({ before, now })}`);
            }
            await pressable('redo');
            const r = await center(page, '[data-undo-half="redo"] button');
            for (let i = 0; i < 2; i++) {
              await pressable('redo');
              assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-undo-half]')?.dataset.undoHalf, r), 'redo', `${tag}: Redo press ${i + 1} lands on Redo`);
              const step = await page.evaluate(() => window.glowstack.mine().undo_step);
              await page.mouse.click(r.x, r.y);
              await within(page, `${tag}: Redo ${i + 1} done`, page.waitForFunction((s) => window.glowstack.mine().undo_step !== s, step, { timeout: 0 }));
            }
          }
          // A claim held, then released (M2's probe): White's and the looks' tops the same in both.
          // The place arrives sliding up (a sheet, FX1b, P39), and its slide is held at its tail, under a pixel from rest,
          // with the claim held (FX1d: on the joint tree a read taken there, its rounded tops a pixel off, was compared
          // with one at rest, and a card seemed to move as the answer came). While the sheet slides no fit is made, so
          // none is taken as done; the slide finished, the fit is made where the sheet rests.
          const placePath = `/v2/place/${encodeURIComponent(place.id)}`;
          await page.addInitScript(() => {
            if (!sessionStorage.getItem('fx1d-slide-tail')) return;
            sessionStorage.removeItem('fx1d-slide-tail');
            document.addEventListener('transitionrun', (e) => {
              const el = e.target;
              if (window.__slide || e.propertyName !== 'transform' || !(el instanceof HTMLElement) || !el.querySelector('[data-place-actions]')) return;
              const a = el.getAnimations().find((x) => x.transitionProperty === 'transform');
              if (!a) return;
              a.pause();
              const ty = () => new DOMMatrix(getComputedStyle(el).transform).m42;
              // The latest moment the sheet is still at least 0.3 px from rest (the ease's tail), found by halving.
              const total = Number(a.effect.getComputedTiming().duration);
              let lo = 0;
              let hi = total;
              for (let i = 0; i < 30; i++) {
                const mid = (lo + hi) / 2;
                a.currentTime = mid;
                if (ty() >= 0.3) lo = mid;
                else hi = mid;
              }
              a.currentTime = lo;
              window.__slide = { ty, finish: () => a.finish() };
            }, true);
          });
          await page.evaluate(() => sessionStorage.setItem('fx1d-slide-tail', '1'));
          const held = await holdAnswer(page, /\/api\/ui\/v1\/why\?/);
          await goto(page, gs.url + placePath, { waitUntil: 'load' });
          await held.arrived;
          await within(page, 'the sheet held at its slide\'s tail, the claim checking, the house drawn', page.waitForFunction(() => window.__slide && document.querySelector('section[data-house="drawn"]') && document.querySelector('[data-place-actions] [data-claim="checking"]'), null, { timeout: 0 }));
          // Two frames: what the layout did by now has been observed (a ResizeObserver's notes come before the paint).
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          const tail = await page.evaluate(() => ({ ty: window.__slide.ty(), asked: document.querySelector('[data-fits]')?.dataset.fitAsked ?? null, done: window.__fitDone() }));
          assert.ok(tail.ty > 0 && tail.ty < 1, `${scale}: the sheet held under a pixel from rest: ${JSON.stringify(tail)}`);
          assert.deepEqual(tail, { ty: tail.ty, asked: null, done: false }, `${scale}: no fit while the sheet slides: ${JSON.stringify(tail)}`);
          await page.evaluate(() => window.__slide.finish());
          await within(page, 'the claim held: checking', page.waitForFunction(() => window.__fitDone() && document.querySelector('section[data-house="drawn"]') && document.querySelector('[data-place-actions] [data-claim="checking"]'), null, { timeout: 0 }));
          const checking = await rects(page);
          await held.release();
          // Released, and then measured: the claim's words settle in the row or the place's line (FX1c, M4).
          await within(page, `${scale}: the claim measured`, page.waitForFunction(() => [...document.querySelectorAll('[data-place-actions] [data-claim]')].every((c) => !['checking', 'unknown'].includes(c.getAttribute('data-claim'))), null, { timeout: 0 }));
          await placeAt(page, `${scale}: the claim released`);
          const answered = await rects(page);
          assert.deepEqual({ white: answered.white, dock: answered.dock, tops: answered.cards.map((c) => c[1]) }, { white: checking.white, dock: checking.dock, tops: checking.cards.map((c) => c[1]) }, `${scale}: a claim arriving moves nothing: ${JSON.stringify({ checking, answered })}`);
          // A press on White, held, then lifted away from it (so it does nothing): the fit's count is the same through
          // the press and its release, and the dock is where it was.
          const w = await center(page, '[data-quick-dock] button[aria-label^="White on"]');
          const fits = () => page.evaluate(() => Number(document.querySelector('[data-fit-asked]')?.dataset.fits ?? 0));
          const count = await fits();
          await page.mouse.move(w.x, w.y);
          await page.mouse.down();
          assert.deepEqual((await rects(page)).dock, checking.dock, `${scale}: the dock is where it was, a finger down on White`);
          await page.mouse.move(w.x, w.y - 200);
          await page.mouse.up();
          await placeAt(page, `${scale}: the finger lifted`);
          assert.equal(await fits(), count, `${scale}: no fit for a press and release over White`);
          assert.deepEqual((await rects(page)).dock, checking.dock, `${scale}: the dock is where it was after the press`);
          const still = await fits();
          await page.mouse.click(w.x, w.y - 0, { delay: 120 }).catch(() => undefined);
          // That press put on a quick light: White kept its place through the press, its answer and Undo arriving.
          await within(page, 'the quick light listed', page.waitForFunction(() => document.querySelector('[data-place-actions] li[data-look] [data-left]'), null, { timeout: 0 }));
          await within(page, 'its Undo', page.locator('[data-undo-half="undo"] button', { hasText: /quick|White|Undo/ }).first().waitFor({ timeout: 0 }));
          await placeAt(page, `${scale}: after White`);
          assert.deepEqual((await rects(page)).dock, checking.dock, `${scale}: the dock where it was through White, its row and Undo`);
          assert.ok((await fits()) >= still, 'the count only grows');
          // Job E2 from a place's opening: ten minutes as it opens, White, the row that says so, Undo, Redo, White still reached.
          await takeAllOff();
          await putOn(place.id);
          await open(page, placePath);
          await placeAt(page, `${scale}: E2 opening`);
          assert.equal(await page.locator('[data-quick-dock] [role="radio"][aria-checked="true"]').textContent().then((t) => t.trim()), '10 minutes', 'ten minutes as it opens');
          await page.locator('[data-quick-dock] button[aria-label^="White on"]').click();
          await within(page, 'E2: the row says ten minutes', page.waitForFunction(() => /min/.test(document.querySelector('[data-place-actions] li[data-look] [data-left]')?.textContent ?? ''), null, { timeout: 0 }));
          await page.locator('[data-undo-half="undo"] button').click();
          await within(page, 'E2: Redo', page.locator('[data-undo-half="redo"] button').waitFor({ timeout: 0 }));
          await page.locator('[data-undo-half="redo"] button').click();
          await within(page, 'E2: the quick light back', page.waitForFunction(() => document.querySelector('[data-place-actions] li[data-look] [data-left]'), null, { timeout: 0 }));
          await placeAt(page, `${scale}: E2 done`);
          const e2 = await page.evaluate(() => {
            const b = [...document.querySelectorAll('button')].find((x) => /^White on /.test(x.getAttribute('aria-label') ?? ''));
            const q = b.getBoundingClientRect();
            const top = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
            return b === top || b.contains(top);
          });
          assert.ok(e2, `${scale}: White is still reached after the new look arrives`);
        } finally {
          await ctx.close();
        }
      }
      // Places, and every control outside the picture, the same before the house draws and after (its geometry held).
      const ctx = await phoneAt(390, 844, '100%');
      try {
        const page = await ctx.newPage();
        const geometry = await holdAnswer(page, /\/api\/ui\/v1\/geometry\?/);
        await goto(page, gs.url + '/v2/', { waitUntil: 'load' });
        await geometry.arrived;
        await within(page, 'Tonight before the house draws', page.waitForFunction(() => window.__fitDone() && document.querySelector('section[data-house="loading"]') && document.querySelector('[data-house-keyline] button'), null, { timeout: 0 }));
        const outside = () => page.evaluate(() => [...document.querySelectorAll('button, a, [role="slider"]')].filter((c) => !c.closest('section[data-house]') || c.closest('[data-house-keyline]')).map((c) => { const q = c.getBoundingClientRect(); return `${c.textContent.trim().slice(0, 20)}@${Math.round(q.left)},${Math.round(q.top)},${Math.round(q.width)},${Math.round(q.height)}`; }));
        const loading = await outside();
        await geometry.release();
        await within(page, 'Tonight drawn', page.waitForFunction(() => window.__fitDone() && document.querySelector('section[data-house="drawn"]') && document.querySelector('ul[data-key] li[data-key-entry], [data-key-more]'), null, { timeout: 0 }));
        const drawn = await outside();
        // The key's own control for the rest arrives with its marks, inside the key's line; every control there
        // before is where it was.
        const name = (c) => c.slice(0, c.lastIndexOf('@'));
        assert.deepEqual(drawn.filter((c) => loading.some((l) => name(l) === name(c))), loading, 'the house drawing, its key\'s marks arriving, moves no control outside the picture, Places among them');
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-house-keyline] button')].every((b) => b.closest('ul[data-key], [data-house-keyline] > div'))), 'what arrives is inside the key\'s line');
      } finally {
        await ctx.close();
      }
    } finally {
      await takeAllOff();
    }
  });
});
