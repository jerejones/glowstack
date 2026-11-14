// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// K2e (decision 36): one adjustment is one visit to a stepped control, and the screen says which: a visit's keys on
// a dimmer go with one identity as the command's group, and the server joins them into one undo step. Read on a
// phone (the Dimmers sheet, /v2/dimmers) and at a desk (the studio's Dimmers popover), each case with its own server:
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

import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { VIEWPORTS, chrome, goto, ownServers, playwright, startGlowstack, until, within } from './harness.mjs';

describe('one adjustment is one visit (K2e, decision 36)', () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';
  const own = ownServers(() => startGlowstack());
  const { gs } = own;
  let browser;
  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
  });
  after(async () => {
    await browser?.close();
  });

  const live = (page) => within(page, 'the link live', page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true'));
  /** The house's level of a zone, 0 to 100, as the server holds it. */
  const level = async (zone) => {
    const b = await (await fetch(`${gs.url}/api/v1/brightness`)).json();
    return Math.round((b.zones?.[zone] ?? b.Zones?.[zone] ?? NaN) * 100);
  };
  /** Another hand (no session): the shed set to v (0 to 1); its reply's version. */
  const other = async (zone, v) => {
    const r = await fetch(`${gs.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone, level: v }) });
    assert.equal(r.status, 200, `another hand's dimmer.set: ${r.status}`);
    return (await r.json()).v;
  };

  /**
   * A screen whose state messages can be held (the server's news of a write kept back, its pongs let through, so the
   * link stays proved): hold() keeps every state message from now; release() sends them on, in order.
   */
  async function screen(form) {
    const ctx = await browser.newContext(form.viewport);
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
    page = await ctx.newPage();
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
        await page.getByRole('button', { name: /^Dimmers ·/ }).click();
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
    return shed;
  }
  /** n presses of key on the focused dimmer, each answered before the next: a visit's keys, as a person gives them. */
  async function keys(page, n, key = 'ArrowLeft') {
    for (let i = 0; i < n; i++) {
      const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/dimmer.set'));
      await page.keyboard.press(key);
      await within(page, `a ${key}'s dimmer.set answered`, answered);
    }
  }
  /** Undo or Redo, sent as this screen sends it (its command, naming the step it shows), once the screen shows one. */
  async function step(page, which) {
    const field = which === 'undo' ? 'undo_step' : 'redo_step';
    await within(page, `a step to ${which}`, page.waitForFunction((f) => !!window.glowstack.mine()?.[f], field));
    const out = await page.evaluate(async ({ which, field }) => window.glowstack.send(which, { step: window.glowstack.mine()[field] }), { which, field });
    return out;
  }
  const at = async (zone, v, what) => within(null, what, until(async () => (await level(zone)) === v, `${zone} at ${v}%`));

  for (const form of FORMS) {
    own.test(`${form.name}: eight keys on a dimmer, then Undo, is one step; Tab away and back makes two`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        await shed.focus();
        await keys(page, 8);
        await at('shed', 92, 'eight keys at the house');
        await within(page, "Undo's step shown", page.waitForFunction(() => /dimmer|Shed/i.test(window.glowstack.mine()?.undo ?? '')));
        const out = await step(page, 'undo');
        assert.equal(out.kind, 'done', JSON.stringify(out));
        await at('shed', 100, 'one Undo takes back all eight');

        // Keys, Tab away and back, keys: two steps.
        await shed.focus();
        await keys(page, 3);
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await within(page, 'focus back on the shed', page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Shed dimmer'));
        await keys(page, 2);
        await at('shed', 95, 'five keys in two visits');
        await step(page, 'undo');
        await at('shed', 97, 'the first Undo takes back the second visit');
        await step(page, 'undo');
        await at('shed', 100, 'the second, the first visit');

        // Focus moved away and back with no key and no pointer (as a screen moves focus): two steps, by focus alone.
        await shed.focus();
        await keys(page, 2);
        const another = page.getByRole('slider', { name: / dimmer$/ }).and(page.locator(`:not([aria-label="${SHED}"])`)).first();
        await another.focus();
        await shed.focus();
        await keys(page, 2);
        await at('shed', 96, 'four keys in two visits, focus moved between');
        await step(page, 'undo');
        await at('shed', 98, 'the first Undo takes back the keys after focus came back');
        await step(page, 'undo');
        await at('shed', 100, 'the second, those before it');
      } finally {
        await s.ctx.close();
      }
    });

    own.test(`${form.name}: a drag then keys are two steps; keys, Undo, keys and keys, Redo, keys each make the later keys a step of their own`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        // A drag on the strip, from near its right end leftward, then keys on it.
        const box = await shed.boundingBox();
        const y = box.y + box.height / 2;
        await page.mouse.move(box.x + box.width * 0.95, y);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.8, y, { steps: 4 });
        await page.mouse.up();
        await within(page, 'the drag at the house', until(async () => (await level('shed')) < 100, 'the shed below 100%'));
        await within(page, 'the drag settled', until(async () => String(await level('shed')) === (await shed.inputValue()), 'the strip as the house'));
        const dragged = await level('shed');
        await shed.focus();
        await keys(page, 3);
        await at('shed', dragged - 3, 'three keys after the drag');
        await step(page, 'undo');
        await at('shed', dragged, 'Undo takes back the keys, not the drag');
        await step(page, 'undo');
        await at('shed', 100, 'and then the drag');

        // Keys, Undo, keys: the Undo ended the adjustment.
        await shed.focus();
        await keys(page, 4);
        await at('shed', 96, 'four keys');
        await step(page, 'undo');
        await at('shed', 100, 'undone');
        await shed.focus();
        await keys(page, 3);
        await at('shed', 97, 'three keys after the Undo');
        await step(page, 'undo');
        await at('shed', 100, 'Undo takes back the three, as a step of their own');

        // Keys, Redo, keys: the Redo ended it too; the redone step comes back whole and the keys after are their own.
        await step(page, 'redo');
        await at('shed', 97, 'Redo puts the three back, whole');
        await shed.focus();
        await keys(page, 2);
        await at('shed', 95, 'two keys after the Redo');
        await step(page, 'undo');
        await at('shed', 97, "Undo takes back the two, not the Redo's three");
      } finally {
        await s.ctx.close();
      }
    });

    own.test(`${form.name}: keys, another screen's write, a key raced ahead of its news, keys after: the raced key joins the marked step, the keys after are a new one`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        await shed.focus();
        await keys(page, 3); // 97
        await at('shed', 97, 'three keys');
        // The news of another hand's write is held: its write lands, then one more key is sent before the news.
        s.hold();
        const v = await other('shed', 0.5);
        await keys(page, 1); // from 97, shown: 96; the server joins it to the marked step
        await at('shed', 96, 'the raced key at the house, over the other hand');
        s.release();
        await within(page, "the other hand's news arrived", page.waitForFunction((x) => window.glowstack.v() >= x, v));
        await shed.focus();
        await keys(page, 2);
        await within(page, 'two keys after the news', until(async () => (await level('shed')) === 94, 'the shed at 94'));
        // Undo takes back the keys after the news alone: a new step.
        const out = await step(page, 'undo');
        assert.equal(out.kind, 'done', JSON.stringify(out));
        await at('shed', 96, 'Undo takes back the two keys after the news, alone');
        // The step before it is marked: another hand touched it, so its Undo asks.
        await within(page, 'the marked step offered', page.waitForFunction(() => !!window.glowstack.mine()?.undo_step));
        const marked = await step(page, 'undo');
        assert.notEqual(marked.kind, 'done', `the marked step's Undo asks first: ${JSON.stringify(marked)}`);
      } finally {
        await s.ctx.close();
      }
    });

    own.test(`${form.name}: Raise after keys down to zero offers where the adjustment began; after two visits, the second visit's start`, { skip }, async () => {
      await other('shed', 1);
      const s = await screen(form);
      try {
        const page = await form.open(s.page);
        const shed = await dimmers(page, form);
        const raise = async () => {
          const t = await s.ctx.newPage();
          try {
            await goto(t, `${gs.url}/v2/try?look=quiet-blue&on=shed-ridge`);
            const b = t.locator('[data-dark] button');
            await within(t, 'the raise drawn', b.waitFor());
            return await b.innerText();
          } finally {
            await t.close();
          }
        };
        // One visit, 100 down to 0.
        await shed.focus();
        await keys(page, 10, 'PageDown');
        await at('shed', 0, 'one visit down to 0');
        assert.match(await raise(), /^Raise Shed to 100%$/, 'one visit: Raise offers where it began');
        // Two visits: 100 to 40, then 40 to 0.
        await other('shed', 1);
        await within(page, "the other hand's 100 shown", until(async () => (await shed.inputValue()) === '100', 'the strip at 100'));
        await shed.focus();
        await keys(page, 6, 'PageDown');
        await at('shed', 40, 'the first visit at 40');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await keys(page, 4, 'PageDown');
        await at('shed', 0, 'the second visit at 0');
        assert.match(await raise(), /^Raise Shed to 40%$/, "two visits: Raise offers the second visit's start");
      } finally {
        await s.ctx.close();
      }
    });
  }
});
