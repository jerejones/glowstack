// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The walk of every setting control this package adds (WP5 review 3): on
// each live settings screen, the controls are found from the page, not
// from a list. Every distinct kind (its role or tag, and the setting kind
// around it) is ended by every route; further controls of a kind by the
// basic one. After each route:
//
//   - nothing more is sent once a cancelled gesture is over;
//   - a change from elsewhere (another screen, another session) shows: the
//     walked page shows what a third page shows, which never gestures and
//     so shows only the server's values;
//   - the next fresh gesture on the walked page is sent, and the two
//     pages agree again.
//
// Routes for a pointer gesture: released (sent), refused (409), the link
// lost while held, the pointer capture lost and released outside, the
// window blurred and released late, the screen unmounted while held. For a
// press (a choice, a switch, a band's buttons) and for typing (Seed):
// sent, refused, the link lost.
//
// Cost (about 45 s): the check runs every screen at once, dealt among
// three servers, each screen with two pages: the walked one, and another
// that makes the changes from elsewhere and, between them, shows only the
// server's values. The link is cut on the walked page only.
// In the check each kind of control (its role or tag and the setting kind
// around it; a kind is shared by the screens, so every look's settings are
// walked once) is ended by every route; every other control by the basic
// route; and the change from elsewhere comes after each control's first
// route, not after every route. WALK_FULL=1 runs every control by every
// route with a change from elsewhere after each, for a run before a
// milestone: that cross product is what the short form leaves out.
//
// A slider is read by its value in words (aria-valuetext): its thumb sits
// on its steps, the words say the value exactly.
//
// The large fictional site, fresh; looks put on through /api/v1.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, socketSwitch, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const VIEW = { viewport: { width: 390, height: 900 } };

let browser;
before(async () => {
  if (skip) return;
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
});

// Each screen has a server of its own: the screens run at once, and each lost link
// leaves its routed socket open at its server (the harness's socketSwitch), which
// serves 16.
const api = async (gs, method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${t}`);
  return t ? JSON.parse(t) : {};
};

/** differ says the first line two snapshots disagree on. */
function differ(a, b) {
  const x = a.split('\n');
  const y = b.split('\n');
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `walked "${x[i]}", server "${y[i]}"`;
  return '';
}

async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last === true) return { ok: true };
    await new Promise((r) => setTimeout(r, 60));
  }
  return { ok: false, last };
}

/** The controls a walk touches, found in main. A band row's header and Change color open things and are left out. */
const CONTROLS = 'input[type=range], [role=slider], input[type=text], input[inputmode], [role=radio], [role=switch], button';
/** The buttons that change a setting and keep the screen's controls where they are: a band's steps and moves, Shuffle. */
const VALUE_BUTTONS = /^(One less|One more|Move .* (left|right)|Shuffle)/;

/** tag marks the controls on a page with data-w (their order) and gives each its kind and name. */
function tag(page) {
  return page.evaluate(([sel, valueButtons]) => {
    const out = [];
    const groups = new Set();
    let i = 0;
    for (const e of document.querySelector('main').querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || e.closest('[data-stays-live]')) continue;
      // A length's unit (which one to type in) is this screen's choice, not a setting.
      const group = e.closest('[role=radiogroup]');
      if (group && / typed in$/.test(group.getAttribute('aria-label') ?? '')) continue;
      // A choice is one control: its group, walked through its first row.
      if (group && groups.has(group)) continue;
      if (group) groups.add(group);
      const role = e.getAttribute('role') ?? (e.tagName === 'INPUT' ? `input-${e.type}` : e.tagName.toLowerCase());
      const name = (e.getAttribute('aria-label') || e.labels?.[0]?.textContent || e.textContent || e.id || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const plain = e.tagName === 'BUTTON' && (!e.getAttribute('role') || e.getAttribute('role') === 'button');
      if (plain && !new RegExp(valueButtons).test(name)) continue;
      const setting = e.closest('[data-setting]');
      const kind = `${setting?.getAttribute('data-kind') ?? 'screen'}/${plain ? 'button' : role}`;
      e.setAttribute('data-w', String(i));
      out.push({ i, kind, name, setting: setting?.getAttribute('data-setting') ?? null, continuous: role === 'slider' || role === 'input-range' });
      i++;
    }
    return out;
  }, [CONTROLS, VALUE_BUTTONS.source]);
}

/** snapshot is what a page shows of the settings: every value a control holds, and each band's color and width. */
function snapshot(page) {
  return page.evaluate(() => {
    const out = [];
    const main = document.querySelector('main');
    // keyed by the control's name, never its generated id, which a remounted screen draws anew
    const named = (e) => e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent?.trim() ?? '';
    // a length's words come in the order of the unit this screen types in, which is its own choice
    const words = (t) => (t ?? '').split(', ').sort().join(', ');
    for (const e of main.querySelectorAll('input[type=range]')) out.push(`${named(e)}=${words(e.getAttribute('aria-valuetext') ?? e.value)}`);
    for (const e of main.querySelectorAll('input[type=text], input[inputmode]')) out.push(`${named(e)}=${e.value}`);
    for (const e of main.querySelectorAll('[role=slider]')) {
      if (/edge of band/.test(e.getAttribute('aria-label') ?? '')) continue; // a handle's value is its chosen band's, which differs between pages
      out.push(`${e.getAttribute('aria-label')}=${e.getAttribute('aria-valuenow')}`);
    }
    for (const e of main.querySelectorAll('[role=radio], [role=switch]')) if (!/ typed in$/.test(e.closest('[role=radiogroup]')?.getAttribute('aria-label') ?? '')) out.push(`${e.getAttribute('aria-label') ?? e.textContent.trim().slice(0, 30)}=${e.getAttribute('aria-checked')}`);
    for (const e of main.querySelectorAll('[data-band]')) out.push(`band=${e.getAttribute('style')}`);
    return out.join('\n');
  });
}

/** One screen of a look: where it is, and what to do first so the same controls show (a band chosen). */
const SCREENS = [
  { name: 'More settings, a chase', look: { effect: 'chase', params: { speed: '0.2 m/s', width: '0.5 m' } }, path: 'more' },
  { name: 'More settings, a firework', look: { effect: 'burst', params: { rate: '1 /s' } }, path: 'more' },
  { name: 'More settings, a sparkle', look: { effect: 'sparkle', params: { seed: 1234, decay: '300 ms' } }, path: 'more' },
  { name: 'More settings, a spatial field', look: { effect: 'spatial-field', params: {} }, path: 'more' },
  { name: 'Color', look: { effect: 'solid', params: { color: '#ff0000/1a' } }, path: 'setting?name=color' },
  { name: 'Bands', look: { effect: 'bands', params: { bands: [{ color: '#ff6000', width: '24 px' }, { color: '#000000', width: '6 px' }, { color: '#ffb000', width: '18 px' }] } }, path: 'setting?name=bands', prepare: (p) => p.locator('[data-band="0"]').click() },
  { name: 'See-through', look: { effect: 'solid', params: { color: '#00ff00', blend: 'over', opacity: 0.5 } }, path: 'setting?name=see-through' },
];

async function openPage(ctxOpts, url, prepare) {
  const ctx = await browser.newContext(ctxOpts);
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  const sent = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/do/look.change')) sent.push(Date.now());
  });
  await page.goto(url);
  await page.locator('main [data-setting], main [data-band], main [role=radio], main [role=slider]').first().waitFor();
  if (prepare) await prepare(page);
  await page.waitForTimeout(150);
  return { ctx, page, sent, link };
}

const live = (page, on) => page.waitForFunction((v) => document.querySelector('[data-gate]')?.getAttribute('data-live') === String(v), on);

/** The gestures, each ended by one route. el: the control on the walked page W. */
function routes(W) {
  const { page, link } = W;
  const box = async (el) => {
    await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const b = await el.boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2, b];
  };
  const drag = async (el) => {
    const [x, y, b] = await box(el);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + Math.max(24, b.width * 0.2), y, { steps: 5 });
    await page.waitForTimeout(80);
    return [x, y];
  };
  const refuse = () => page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Another change to this look is still being made.' } }) }));
  const unrefuse = () => page.unroute('**/do/look.change');
  const lose = async () => {
    await link.down();
    await live(page, false);
  };
  const back = async () => {
    link.up();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await live(page, true);
  };
  const press = async (el, c) => {
    if (/radio/.test(c.kind)) return nudge(page, el, c);
    if (/input-text|inputmode/.test(c.kind)) {
      await el.fill('');
      await el.pressSequentially(String(1000 + Math.floor(Math.random() * 9000)));
      return;
    }
    await el.click();
  };
  const continuous = [
    ['released', false, async (el) => {
      await drag(el);
      await page.mouse.up();
    }],
    ['refused', false, async (el) => {
      await refuse();
      await drag(el);
      await page.mouse.up();
      await page.waitForTimeout(300);
      await unrefuse();
    }],
    ['the link lost while held', true, async (el) => {
      await drag(el);
      await lose();
      await page.mouse.up();
      await back();
    }],
    ['the capture lost, released outside', true, async (el) => {
      await drag(el);
      await page.evaluate(() => {
        for (const e of document.querySelectorAll('*')) if (e.hasPointerCapture?.(1)) e.releasePointerCapture(1);
      });
      await page.mouse.move(2, 2, { steps: 3 });
      await page.mouse.up();
    }],
    ['the window blurred, released late', true, async (el) => {
      await drag(el);
      await page.evaluate(() => dispatchEvent(new Event('blur')));
      await page.waitForTimeout(100);
      await page.mouse.up();
    }],
    ['the screen gone while held', true, async (el, again) => {
      await drag(el);
      await page.evaluate(() => {
        history.pushState(null, '', document.baseURI);
        dispatchEvent(new PopStateEvent('popstate'));
      });
      await page.waitForTimeout(200);
      await page.mouse.up();
      await page.goBack();
      await again();
    }],
  ];
  const discrete = [
    ['sent', false, async (el, _again, c) => press(el, c).then(() => page.keyboard.press('Tab'))],
    ['refused', false, async (el, _again, c) => {
      await refuse();
      await press(el, c);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(300);
      await unrefuse();
    }],
    ['the link lost', true, async (el, _again, c) => {
      const [x, y] = await box(el);
      if (/text/.test(c.kind)) {
        await el.fill('');
        await el.pressSequentially('42');
        await lose();
        await page.keyboard.press('Tab');
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await lose();
        await page.mouse.up();
      }
      await back();
    }],
  ];
  return { continuous, discrete };
}

/** A change from elsewhere, or a fresh gesture: a key for a slider, the next choice, a flip, a number typed, a press. */
async function nudge(page, el, c) {
  if (c.continuous) {
    // A step down, or up where it is at its least.
    const low = await el.evaluate((e) => (e.tagName === 'INPUT' ? Number(e.value) <= Number(e.min) : Number(e.getAttribute('aria-valuenow')) <= Number(e.getAttribute('aria-valuemin'))));
    await el.focus();
    await page.keyboard.press(low ? 'ArrowRight' : 'ArrowLeft');
    return;
  }
  if (/radio/.test(c.kind)) {
    const other = await el.evaluate((e) => {
      const g = e.closest('[role=radiogroup]');
      // the last row not chosen: never See-through's Off, which hides the amount the walk goes on to
      const next = [...(g ?? e.parentElement).querySelectorAll('[role=radio]')].reverse().find((r) => r.getAttribute('aria-checked') !== 'true');
      if (!next) return false;
      next.setAttribute('data-nudge', '');
      return true;
    });
    if (other) await page.locator('[data-nudge]').click();
    await page.evaluate(() => document.querySelector('[data-nudge]')?.removeAttribute('data-nudge'));
    return;
  }
  if (/text|inputmode/.test(c.kind) || (await el.evaluate((e) => e.tagName === 'INPUT'))) {
    await el.fill('');
    await el.pressSequentially(String(1000 + Math.floor(Math.random() * 9000)));
    await page.keyboard.press('Tab');
    return;
  }
  await el.click();
}

const FULL = process.env.WALK_FULL === '1';

/** walkScreen walks one screen's controls and gives what it found wrong. */
async function walkScreen(screen, counts, seen, gs) {
  // Something under the look, so See-through has something to show through it.
  if (screen.path.includes('see-through')) await api(gs, 'POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const { id } = await api(gs, 'POST', '/api/v1/layers', { ...screen.look, target: 'porch' });
  const url = `${gs.url}/v2/look/${id}/${screen.path}`;
  const W = await openPage(VIEW, url, screen.prepare); //   the walked page
  // Another screen: it makes the changes from elsewhere, by keyboard, whose gestures end at
  // once, so between them it shows only the server's values.
  const F = await openPage(VIEW, url, screen.prepare);
  const O = F;
  const problems = [];
  let walked = 0;
  try {
    const controls = await tag(W.page);
    assert.ok(controls.length > 0, 'controls found');
    const { continuous, discrete } = routes(W);
    for (const c of controls) {
      const all = c.continuous ? continuous : discrete;
      const mine = FULL || !seen.has(c.kind) ? all : all.slice(0, 1);
      seen.add(c.kind);
      for (const [route, cancels, act] of mine) {
        const where = `${c.name} (${c.kind}), ${route}`;
        const again = async () => {
          await W.page.locator('main [data-setting], main [data-band], main [role=radio], main [role=slider]').first().waitFor();
          if (screen.prepare) await screen.prepare(W.page);
          await tag(W.page);
        };
        const el = () => W.page.locator(`[data-w="${c.i}"]`);
        if (!(await el().count())) continue;
        await act(el(), again, c);
        await W.page.waitForTimeout(250);
        // Nothing more is sent once a cancelled gesture is over.
        const ended = W.sent.length;
        await W.page.waitForTimeout(400);
        if (cancels && W.sent.length !== ended) problems.push(`${where}: sent ${W.sent.length - ended} after it ended`);
        // The server's values show: the walked page agrees with the one that never gestures.
        let r = await until(async () => (await snapshot(W.page)) === (await snapshot(F.page)));
        if (!r.ok) problems.push(`${where}: shows something other than the server's values: ${differ(await snapshot(W.page), await snapshot(F.page))}`);
        // A change from elsewhere shows.
        await tag(O.page);
        const oc = O.page.locator(`[data-w="${c.i}"]`);
        if (await oc.count()) {
          await nudge(O.page, oc, c);
          r = await until(async () => (await snapshot(W.page)) === (await snapshot(F.page)));
          if (!r.ok) problems.push(`${where}: a change from elsewhere does not show: ${differ(await snapshot(W.page), await snapshot(F.page))}`);
        }
        // The next fresh gesture is sent, and shows.
        await tag(W.page);
        const before = W.sent.length;
        await nudge(W.page, el(), c);
        r = await until(async () => W.sent.length > before);
        if (!r.ok) problems.push(`${where}: the next fresh gesture was not sent`);
        r = await until(async () => (await snapshot(W.page)) === (await snapshot(F.page)));
        if (!r.ok) problems.push(`${where}: after the next gesture, shows something other than the server's values: ${differ(await snapshot(W.page), await snapshot(F.page))}`);
        walked++;
      }
    }
    assert.ok(walked >= controls.length, `${screen.name}: walked ${walked} routes over ${controls.length} controls`);
    counts.push(`${screen.name}: ${controls.length} controls, ${walked} routes`);
    return problems.map((x) => `${screen.name}: ${x}`);
  } finally {
    await W.ctx.close();
    await F.ctx.close();
  }
}

test('the walk: every setting control on every live screen, ended by every route, shows the server value and sends its next gesture', { skip }, async () => {
  const counts = [];
  const seen = new Set(); // the kinds walked by every route, shared by the screens
  const started = Date.now();
  // Three servers, the screens dealt among them: few enough that the machine is not the
  // bottleneck, enough that no server reaches its 16 sockets with the links the walk cuts.
  const screens = SCREENS.filter((x) => !process.env.WALK_ONLY || x.name.includes(process.env.WALK_ONLY));
  const servers = await Promise.all(Array.from({ length: Math.min(3, screens.length) }, () => startGlowstack()));
  let found;
  try {
    found = await Promise.all(screens.map((screen, i) => walkScreen(screen, counts, seen, servers[i % servers.length])));
  } finally {
    await Promise.all(servers.map((g) => g.stop()));
  }
  console.log(`# walk: ${counts.join('; ')}; ${((Date.now() - started) / 1000).toFixed(1)} s${FULL ? ' (WALK_FULL)' : ''}`);
  assert.deepEqual(found.flat(), []);
});
