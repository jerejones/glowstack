// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The phone's one chain to the fake controllers (C1; slices P3a, P3b, F3b,
// F4a, F1a), on the small site: two phones behind a proxy under /prefix. One loads at a deep
// path, its session says it is a phone, and the page's events reach its
// link; the other moves by its tabs without a reload, and tries a look on,
// changing every part of the sentence through its own control (one change
// refused, and shown so), while nothing reaches the fakes, the house or the
// first phone. Put on puts on exactly the sentence shown, the fakes show it,
// the first phone follows, and Take off takes it off. Every request of both
// stays under the prefix. The rules behind each step are unit and Go tests'
// (putting.test.ts, router, shell.test.ts, pageEvents.test.ts,
// internal/uiapi); this holds that the page wires them, once.
import { atRest } from './sweep/inspect.mjs';
import { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { rowOf, spanOf } from '../src/show/timeline.ts';
import { movesOnOf } from '../src/show/around.ts';
import { livePage, paused, routed, ROOT, SITE_FPS, VIEWPORTS, busy, chrome, commandAnswer, glowctlBin, holdAnswer, ownServers, planAborted, planBlobs, playwright, prefixed, socketSwitch, startGlowstack, touchActions, watch, goto, leave, until, within } from './harness.mjs';
import { chooseShell, DESKTOP_MIN } from '../src/app/shell.ts';
import { ROUTES } from '../src/app/routes.ts';

/**
 * topics opens one socket to a server as a screen of its own and keeps the newest copy of every topic:
 * { get(name), close() }. It sends nothing but the socket's own messages, so it changes nothing.
 */
async function topics(url) {
  const s = await (await fetch(url + '/api/ui/v1/sessions', { method: 'POST', body: JSON.stringify({ device: 'desktop', name: 'Test probe' }) })).json();
  const ws = new WebSocket(url.replace(/^http/, 'ws') + '/api/ui/v1/ws?session=' + s.session);
  const kept = {};
  let first;
  let failed;
  const ready = new Promise((ok, no) => ((first = ok), (failed = no)));
  ws.onmessage = (m) => {
    if (typeof m.data !== 'string') return;
    const d = JSON.parse(m.data);
    if (d.type === 'state') {
      Object.assign(kept, d.topics);
      first();
    }
  };
  // A socket that fails or closes first ends the wait, and the wait is bounded (WP20 review 2, M3).
  ws.onerror = () => failed(new Error('the probe\'s socket failed before its first state'));
  ws.onclose = () => failed(new Error('the probe\'s socket closed before its first state'));
  await within(null, 'the probe\'s first state message', ready);
  return { get: (name) => kept[name], close: () => ws.close() };
}

// Its tests share the browser, each with a server of its own: they run side by side.

// zoomToEnd presses the editor's zoom until the timeline's scale stops changing: the zoom stays pressable at its
// ends (review 1, S7), so the end is where a press changes nothing. Bounded: past 40 presses it fails, naming it.
async function zoomToEnd(page, name) {
  const pps = () => page.locator('[data-timeline]').getAttribute('data-pps');
  let was = await pps();
  for (let i = 0; i < 40; i++) {
    // At its end the zoom is disabled, with its reason (FX4, T57): the end is reached.
    if (await page.getByRole('button', { name }).isDisabled()) return;
    await page.getByRole('button', { name }).click();
    await page.waitForFunction((w) => document.querySelector('[data-timeline]')?.getAttribute('data-pps') !== w, was, { timeout: 1000 }).catch(() => {});
    const now = await pps();
    if (now === was) return;
    was = now;
  }
  assert.fail(`${name}: the timeline's scale still changed after 40 presses`);
}

/**
 * barList reads the command bar's list once what it reads has settled (FX2b, review 2, R2-M1): the try-on's state can
 * arrive after the arrows have chosen a row and resize the reading, the foot and the list, and the list then scrolls
 * the chosen row back into view. So the read waits, bounded (within), for the chosen row clear of the list's fade with
 * three rows whole and the list's figures unchanged over two frames, and fails, saying the list, if it never is.
 */
async function barSettled(page, at) {
  await within(page, `the bar's list settled, its chosen row clear of the fade, ${at}`, page.waitForFunction(async () => {
    const read = () => {
      const u = document.querySelector('[data-command-panel] [role=listbox]');
      const hi = u?.querySelector('[aria-selected=true]');
      if (!u || !hi) return null;
      const ub = u.getBoundingClientRect();
      const fade = u.nextElementSibling?.getBoundingClientRect().height ?? 0;
      const clear = (r) => r.top >= ub.top - 1 && r.bottom <= ub.bottom - fade + 1;
      const rows = [...u.querySelectorAll('[role=option]')].map((o) => o.getBoundingClientRect());
      return { ok: clear(hi.getBoundingClientRect()) && rows.filter(clear).length >= 3, key: JSON.stringify([ub.top, ub.bottom, u.scrollTop, hi.getBoundingClientRect().top, fade]) };
    };
    const a = read();
    if (!a?.ok) return false;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const b = read();
    return !!b?.ok && a.key === b.key;
  })).catch(() => {}); // a list that never settles is said by the read's own asserts below, with its figures
}

// FX4b review 1, S1 (TB6, TB32): the transport and the key over the pictures' foot, read after two frames, once what the
// editor says it draws over each picture (data-covered, for the stage's covered) is what it draws: the transport one row,
// the key one line, nothing cut, and the rest of the key behind its control.
// What the editor draws over a picture, from the page's boxes: "top right bottom left", as its figure says it.
const coverOf = `(fig) => {
  const pic = (fig.querySelector('section') ?? fig).getBoundingClientRect();
  const across = (r) => r.width > 0 && r.left < pic.right && r.right > pic.left && r.top < pic.bottom && r.bottom > pic.top;
  const below = document.querySelector('[data-transport]').parentElement.getBoundingClientRect();
  const tops = [document.querySelector('[data-rehearsing]'), fig.querySelector('figcaption')].map((e) => e?.getBoundingClientRect()).filter((r) => r && across(r)).map((r) => r.bottom - pic.top);
  return \`\${Math.max(0, Math.round(Math.max(0, ...tops)))} 0 \${across(below) ? Math.max(0, Math.round(pic.bottom - below.top)) : 0} 0\`;
}`;
async function overlays(page, at) {
  // Installed by the debugger's own evaluation, as the harness's reads are, never by the page's eval.
  await page.evaluate(`window.__fx4bCoverOf = ${coverOf}`);
  // One moment: everything is read in the same frame as the covers it is compared with, and the read is taken once
  // each figure's cover is what the page draws (the key's line may still be growing as the pictures report what they
  // draw; a cover read a frame apart from its layout would compare two moments).
  const read = () => page.waitForFunction(() => {
    const cover = window.__fx4bCoverOf;
    if (!document.querySelector('[data-transport]') || !document.querySelector('[data-key-line]')) return false;
    const r = (e) => e.getBoundingClientRect();
    const tr = document.querySelector('[data-transport]');
    const below = tr.parentElement;
    const line = document.querySelector('[data-key-line]');
    // The key's fit made at the line's width and text size now (RehearsalKey's data-key-for): after a resize or a
    // change of text size, the line shows the fit before it until it has been measured (the merged FX8 tip's tryon run:
    // at 1440 at 100% one entry was still under More, as at 1024).
    if (line.dataset.keyFor !== `${line.clientWidth}|${getComputedStyle(document.documentElement).fontSize}`) return false;
    const entry = line.querySelector('[data-key-entry]') ?? line.querySelector('[data-key-more]');
    const covered = [...document.querySelectorAll('[data-rehearsal] figure[data-covered]')].map((f) => [f.dataset.covered, cover(f)]);
    if (covered.length !== 2 || covered.some(([said, want]) => said !== want)) return false;
    // No control's words broken over two lines: none taller than the transport's own icon buttons.
    const iconH = r(tr.querySelector('button')).height;
    const broken = [...tr.querySelectorAll('button')].filter((b) => r(b).height > iconH + 0.5).length;
    const cut = [...below.querySelectorAll('button, [data-key-more], [data-key-entry]')].filter((b) => b.scrollWidth > b.clientWidth + 1 || r(b).right > r(below).right + 0.5 || r(b).left < r(below).left - 0.5).length;
    return {
      oneRow: r(tr).height < 2 * r(tr.querySelector('button')).height,
      oneLine: r(line).height < 1.8 * r(entry).height,
      shown: Number(line.dataset.keyShown),
      rest: Number(line.dataset.keyRest),
      drawn: line.querySelectorAll('[data-key-entry]').length,
      more: line.querySelector('[data-key-more]')?.firstChild?.textContent ?? null,
      note: !!line.querySelector(':scope > p'),
      covered,
      cut,
      broken,
      height: Math.round(r(below).height),
      // WP21: each picture's caption on a ground of its own, never the picture's lit parts behind its words.
      seeThrough: [...document.querySelectorAll('[data-rehearsal] figcaption')].filter((c) => !/^rgb\(/.test(getComputedStyle(c).backgroundColor)).map((c) => `${c.textContent}: ${getComputedStyle(c).backgroundColor}`),
    };
  }, null, { timeout: 0 }).then((h) => h.jsonValue());
  const o = await within(page, `${at}: what the editor draws over each picture, said, and the overlays read with it`, read());
  assert.ok(o.oneRow, `${at}: the transport on one row`);
  assert.ok(o.oneLine, `${at}: the key on one line`);
  assert.equal(o.cut, 0, `${at}: nothing of the transport or the key cut`);
  assert.equal(o.broken, 0, `${at}: no control's words broken over two lines`);
  assert.deepEqual(o.seeThrough, [], `${at}: each caption over its picture on an opaque ground`);
  assert.equal(o.drawn, o.shown, `${at}: the entries drawn are the ones its line has room for`);
  assert.equal(o.more !== null, o.rest > 0 || !o.note, `${at}: the control there whenever anything is behind it, and only then`);
  if (o.rest > 0) assert.equal(o.more, `${o.rest} more`, `${at}: the control says how many entries are behind it`);
  for (const [said, want] of o.covered) assert.equal(said, want, `${at}: what the overlays draw over the picture`);
  // The rest, and the note, are one focus away: the control's tip says them.
  if (o.more !== null) {
    await page.locator('[data-key-more]').focus();
    const tip = await page.locator('[data-key-more] [role=tooltip]').innerText();
    assert.match(tip, /These pictures update about 20 times a second/, `${at}: the note in the tip`);
    await page.locator('[data-key-more]').blur();
  }
  return o;
}

async function barList(page, at) {
  await barSettled(page, at); // R2-M1: the read waits for what it reads
  return page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
    const ul = document.querySelector('[data-command-panel] [role=listbox]').getBoundingClientRect();
    const fade = document.querySelector('[data-command-panel] [role=listbox] + [aria-hidden]').getBoundingClientRect().height;
    const clear = (r) => r.top >= ul.top - 1 && r.bottom <= ul.bottom - fade + 1;
    const rows = [...document.querySelectorAll('[data-command-panel] [role=option]')].map((o) => o.getBoundingClientRect());
    const p = document.querySelector('[data-command-panel]');
    const h = (e) => Math.round(e.getBoundingClientRect().height);
    const hr = document.querySelector('[data-command-panel] [aria-selected=true]').getBoundingClientRect();
    ok({ whole: rows.filter(clear).length, hi: clear(hr), hiBox: [Math.round(hr.top), Math.round(hr.bottom)], ul: [Math.round(ul.top), Math.round(ul.bottom)], fade, panel: h(p), parts: [...p.children].map((c) => `${c.className.slice(1, 9)}:${h(c)}`), top: [...p.firstElementChild.children].map((c) => `${c.className.slice(1, 9)}:${h(c)}`), foot: [...p.lastElementChild.children].map((c) => `${c.className.slice(1, 9)}:${h(c)}`), upper: h(p.closest('[data-studio] > *')) });
  })));
}

describe('the try-on', { concurrency: 16 }, () => {
  const pw = playwright();
  const skip = pw ? false : 'PLAYWRIGHT is not set';

  // C1 runs on the small site (examples/fictional): nothing in the chain needs size. Warm white (solid
  // #ff9a40) on the shed's eave: a working strip on a controller the fakes start.
  const SMALL = join(ROOT, 'examples/fictional');
  const LOOK = 'warm-white';
  const PLACE = 'shed-eave';
  // The amber line's try-on, on the large site: Quiet blue on the shed's ridge.
  const DARK_LOOK = 'quiet-blue';
  const DARK_ON = 'shed-ridge';

  // Each test has a server of its own: C1 the small site's, with fake controllers and a proxy under
  // /prefix (gs.px); the amber line the large site's, whose list of dimmers is the longest. gs is the
  // server of the test running now.
  const c1 = ownServers(async () => prefixed(await startGlowstack(SMALL, { fakes: true })));
  // WP4's case: the small site with its fakes, no proxy.
  const w4 = ownServers(() => startGlowstack(SMALL, { fakes: true }));
  const y2 = ownServers(() => startGlowstack());
  // Decision 31's walk: the large site with its twelve standard looks on (looks with names of their own), no output.
  const k2 = ownServers(async () => {
    const g = await startGlowstack();
    busy(g.url);
    return g;
  });
  // The studio's (WP8): the large site with its twelve standard looks on, no output (nothing here reaches the fakes; C1 holds that chain).
  const d1 = ownServers(async () => {
    const g = await startGlowstack();
    busy(g.url);
    return g;
  });
  // D6's (aiming travel on the house, job O5): the large site, nothing on, no output; its own, since it saves a travel.
  const d6 = ownServers(() => startGlowstack());
  // The picture's size while the same looks are on (FX2d, T-house's hunt): the large site with its fakes, at the site's
  // frame rate, so the server's later sample says why a look underneath is not showing, as on the hunt's runs.
  const hk = ownServers(() => startGlowstack(undefined, { fakes: true, fps: SITE_FPS }));
  // FX7's: the large site (the owner's case, strips that share their place) with its fakes, nothing on.
  const fx7 = ownServers(() => startGlowstack(undefined, { fakes: true }));
  const gs = new Proxy({}, { get: (_, key) => { try { return c1.gs[key]; } catch { try { return y2.gs[key]; } catch { try { return d1.gs[key]; } catch { return d6.gs[key]; } } } } });
  let browser, site, small;
  const ctl = (...args) => execFileSync(glowctlBin(), ['--server', gs.url, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  const layers = async () => (await (await fetch(gs.url + '/api/v1/layers')).json()).layers;

  before(async () => {
    if (skip) return;
    browser = await chrome(pw);
    // each site's document, the same on every server of that site
    const [one, two] = await Promise.all([startGlowstack(), startGlowstack(SMALL)]);
    [site, small] = await Promise.all([one, two].map(async (s) => (await fetch(s.url + '/api/ui/v1/site')).json()));
    await Promise.all([one.stop(), two.stop()]);
  });
  after(async () => {
    await browser?.close();
  });

  /** ridge is the color the fake shows at the middle of the shed's eave. */
  async function ridge() {
    const strip = small.strips.find((s) => s.id === PLACE);
    const c = small.controllers[strip.controller];
    const res = await fetch(`http://127.0.0.1:${gs.fakeBase + strip.controller}/frame`);
    const ch = Number(res.headers.get('X-Channels')) || 3;
    const b = new Uint8Array(await res.arrayBuffer());
    const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
    return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
  }
  // Warm by hue, not by level: the power limit may hold the lights back.
  const warm = ([r, g, b]) => r > 30 && r > 2.5 * b && g > b;

  async function phone() {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const plans = await planBlobs(ctx); // the plan drawing's blobs, whose abort is allowed
    const page = await ctx.newPage();
    return { ctx, page, plans };
  }
  const live = (page) => page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true', null, { timeout: 20_000 });
  // FX2d (SC2): the settings panel shows one of its three groups at a time; a read of a setting in another opens it.
  const openGroup = async (page, name) => {
    await page.locator('[data-panel="settings"] [data-groups]').getByRole('radio', { name, exact: true }).click();
    await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]', { hasText: name }).waitFor({ timeout: 20_000 });
  };

  // paused and livePage: harness.mjs (the one place a test stops a page's clock).
  /** notices is what the screen's own notices say (role alert, outside the sentence's parts). */
  const notices = (page) => page.evaluate(() => [...document.querySelectorAll('[role="alert"]')].filter((e) => !e.closest('[data-sentence]')).map((e) => e.textContent.trim()).join(' | '));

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

  /** shown is the sentence as the screen shows it; held, the server's try-on as the page's store holds it, in the same terms. */
  const shown = (page) => page.evaluate(() => {
    const at = (p) => document.querySelector(`[data-part="${p}"]`);
    return { look: at('look')?.getAttribute('data-look') ?? null, place: at('place')?.getAttribute('data-place') ?? null, time: at('time')?.getAttribute('data-time') ?? null, bright: Number(at('bright')?.getAttribute('data-value')) };
  });
  const held = (page) => page.evaluate(() => {
    const l = window.glowstack.mine()?.tryon?.looks?.[0];
    if (!l) return null;
    const s = /^\s*(\d+)\s*(h|m|min|s)?/.exec(l.lifetime?.for ?? '');
    const secs = s ? Number(s[1]) * (s[2] === 'h' ? 3600 : s[2]?.startsWith('m') ? 60 : 1) : 0;
    return { look: l.look, place: (l.place.targets ?? []).map((t) => t.id).join(','), time: !l.lifetime || (!l.lifetime.for && !l.lifetime.until) ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '', bright: Math.round(l.brightness * 100) };
  });
  /** applied is the look Put on put on the house, in the same terms. */
  const applied = async (before) => {
    const l = (await layers()).find((x) => !before.includes(x.id));
    const secs = Number(/(\d+)/.exec(l?.lifetime?.for ?? '')?.[1] ?? 0);
    return l && { look: l.preset, place: (l.targets ?? [l.target]).join(','), time: !l.lifetime ? 'off' : secs === 600 ? '10m' : secs === 3600 ? '1h' : '', bright: Math.round((l.params?.brightness ?? 1) * 100) };
  };
  /** changes counts the try-on changes that left the page. */
  const changes = (page) => {
    if (!page.changes) {
      page.changes = { n: 0 };
      page.on('request', (r) => { if (/\/do\/tryon\.change$/.test(r.url())) page.changes.n++; });
    }
    return page.changes;
  };
  /** until it has sent a change: press (again, as a person would, if a moment of Checking dropped it). */
  const sends = async (page, press, what) => {
    const n = changes(page).n;
    await until(async () => {
      if (page.changes.n > n) return true;
      await live(page);
      await press().catch(() => {});
      await page.evaluate(() => 0);
      return page.changes.n > n;
    }, what, 30_000);
  };

  c1.test('two phones under a prefix: a try-on built part by part reaches nothing; Put on reaches the fakes and the other phone; Take off takes it off', { skip }, async () => {
    const base = gs.px.url + '/prefix/v2/';
    const { ctx, page, plans } = await phone();
    await ctx.clock.install(); // this phone's clock, so a read can stop it (paused)
    const other = await phone();
    const seen = watch(page);
    const otherSeen = watch(other.page);
    try {
      // The other phone loads at a deep path behind the proxy (a sheet over Tonight: the Dimmers sheet; a
      // place is a screen of its own, WP4's P5.1, read in the WP4 case below), and asks for a phone's session.
      const session = other.page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/sessions'));
      await goto(other.page, `${base}dimmers`, { waitUntil: 'load' });
      assert.equal(JSON.parse((await session).postData()).device, 'phone', 'the session says the shell the page shows');
      await other.page.locator('dialog[open] h2').filter({ hasText: 'Dimmers' }).waitFor();
      // The screen stays under it: the sheet's parent, Tonight (the deleted shells case; routes.test.ts holds which screen).
      assert.deepEqual(await other.page.locator('main h1').allInnerTexts(), ['Tonight'], 'Tonight stays under the Dimmers sheet');
      // main.tsx hands the page's events to the link: pageshow makes it unsure until the hub answers again.
      await within(other.page, 'the link\'s first stamp', other.page.waitForFunction(() => window.glowstack.stamp() !== null, null, { timeout: 0 }));
      const woke = await other.page.evaluate(() => {
        dispatchEvent(new Event('pageshow'));
        return window.glowstack.stamp();
      });
      assert.equal(woke, null, 'pageshow woke the link');
      await other.page.waitForFunction(() => window.glowstack.stamp() !== null);
      // The sheet has focus on its title; Escape closes its route, and with no opener focus goes to the screen's heading.
      assert.equal(await other.page.evaluate(() => document.activeElement?.closest('dialog[open]') && document.activeElement.tagName), 'H2', 'focus on the sheet\'s title');
      await other.page.keyboard.press('Tab');
      assert.equal(await other.page.evaluate(() => document.activeElement?.closest('dialog[open]') && document.activeElement.getAttribute('aria-label')), 'Close', 'Tab goes from the sheet\'s title to its Close');
      await other.page.keyboard.press('Escape');
      await other.page.waitForURL(base);
      await other.page.waitForFunction(() => document.activeElement?.hasAttribute('data-heading') && document.activeElement.textContent === 'Tonight');
      await live(other.page);
      const before = await ridge();
      const stackBefore = (await layers()).map((l) => l.id).sort();
      assert.ok(!warm(before));

      // This phone moves by its tabs: no reload, the title and aria-current follow, focus on the new heading, Back and Forward.
      await goto(page, base, { waitUntil: 'load' });
      await live(page);
      await page.evaluate(() => (window.__stayed = true));
      const tabs = page.getByRole('navigation', { name: 'Tabs' });
      // The tab bar as the mockup places it: at the bottom of the window, 80 px tall, each tab 96 by 50.
      const bar = await tabs.boundingBox();
      assert.ok(Math.abs(bar.y + bar.height - 844) < 1 && Math.abs(bar.height - 80) < 1, `the tab bar is 80 px at the bottom (${bar.y} + ${bar.height})`);
      const tab = await tabs.getByRole('link', { name: 'Tonight' }).boundingBox();
      assert.deepEqual([Math.round(tab.width), Math.round(tab.height), Math.round(tab.y)], [96, 50, 771], 'tabs as the mockup places them');
      assert.deepEqual(await tabs.getByRole('link').allInnerTexts(), ['Tonight', 'Looks', 'Workshop'], 'the tab bar: Tonight, Looks and the Workshop (W1: a new phone shows the owner\'s tools)');
      assert.equal(await page.getByRole('main').count(), 1, 'one main');
      assert.equal(await page.getByRole('banner').count(), 0, 'no top bar on the phone');
      await reach(page, () => tabs.getByRole('link', { name: 'Looks', exact: true }).click({ timeout: 2_000 }), /\/prefix\/v2\/looks$/);
      assert.equal(await page.title(), 'Looks · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Looks', 'focus is on the new heading');
      assert.equal(await tabs.getByRole('link', { name: 'Looks', exact: true }).getAttribute('aria-current'), 'page');
      await leave(page, () => page.goBack());
      await page.waitForURL(base);
      assert.equal(await page.title(), 'Tonight · Glowstack');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Tonight');
      // Tonight's tab is current on Tonight, and Looks' is not (the deleted case read Tonight's: its path is the mount's, '').
      assert.deepEqual([await tabs.getByRole('link', { name: 'Tonight', exact: true }).getAttribute('aria-current'), await tabs.getByRole('link', { name: 'Looks', exact: true }).getAttribute('aria-current')], ['page', null], 'on Tonight, Tonight\'s tab is the current one');
      await leave(page, () => page.goForward());
      await page.waitForURL(base + 'looks');
      assert.equal(await page.evaluate(() => window.__stayed), true, 'no reload');

      // A try-on of Candy stripes, then every part changed through its own control.
      await live(page);
      await page.getByRole('option', { name: 'Try on Candy stripes' }).click();
      await page.getByText('Not on the house yet').waitFor();
      // The try-on's touches as the cascade gave them (kit.test.mjs reads the kit's; tools/kitcss.test.ts says why each):
      // the house's canvas and the hold button take every touch, the brightness strip's grip drags sideways.
      await page.locator('canvas').waitFor({ state: 'attached' });
      assert.deepEqual(await touchActions(page), ['<button> "Hold to see what\'s on now": none', "a range's grip: pan-y", "the house's canvas: none"], 'touch-action on the try-on, as computed');
      assert.equal(await page.getByRole('navigation').count(), 0, 'a task screen has the column to itself');
      // Put on the house and its menu stay in view wherever the page is scrolled (FX1, D7), as laid out at 390 by 844.
      const inView = () => page.evaluate(() => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Put on the house');
        const m = document.querySelector('[aria-label="More ways to put it on"]');
        return [b, m].map((e) => { const r = e?.getBoundingClientRect(); return r ? r.top >= 0 && r.bottom <= innerHeight : false; });
      });
      for (const to of [0, 1e6]) {
        await page.evaluate((y) => scrollTo(0, y), to);
        assert.deepEqual(await inView(), [true, true], `Put on and its menu in view, scrolled to ${to ? 'the end' : 'the top'} (${JSON.stringify(page.viewportSize())})`);
      }
      await page.evaluate(() => scrollTo(0, 0));
      // the place, from the list of places: a strip first, then the list reopened on it opens the place
      // that holds it, not Everything, and shows it chosen (PlacePicker); then the shed's eave
      await reach(page, () => page.getByRole('button', { name: /^Everything/ }).first().click({ timeout: 2_000 }), /\/try\/place$/);
      await live(page);
      await page.getByRole('button', { name: /^Show the strips of Shed$/ }).click();
      // Choosing completes the choice (FX1, D8): the list closes itself, back at the try-on.
      await sends(page, () => page.getByRole('button', { name: /^Tower/ }).click({ timeout: 2_000 }), 'a strip was sent');
      await page.waitForURL(/\/try$/);
      await reach(page, () => page.getByRole('button', { name: /^Tower/ }).first().click({ timeout: 2_000 }), /\/try\/place$/);
      const chosenStrip = page.locator('[aria-pressed="true"]').filter({ hasText: 'Tower' });
      await chosenStrip.waitFor();
      assert.notEqual(await page.locator('ul[aria-label^="The strips of"]').getAttribute('aria-label'), 'The strips of Everything', 'the nearest place opens, not Everything');
      assert.ok(await chosenStrip.isVisible(), 'the chosen strip is on screen');
      await sends(page, () => page.getByRole('button', { name: /^Shed eave/ }).click({ timeout: 2_000 }), 'the place was sent');
      await page.waitForURL(/\/try$/);
      // the time, refused once: the refusal is shown and the sentence is the server's; then taken
      const refuse = { refuse: { code: 'stale', text: 'That change came too late, so nothing changed.', fix: 'Try again.' } };
      await commandAnswer(page, 'tryon.change', refuse);
      const time = () => page.getByRole('button', { name: /until I take it off/ });
      await reach(page, () => time().click({ timeout: 2_000 }), /\/try\/time$/);
      await paused(page, async () => {
        await sends(page, () => page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click({ timeout: 2_000 }), 'the time was sent');
        await page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' }).waitFor();
      }, { live: true });
      await until(async () => JSON.stringify(await shown(page)) === JSON.stringify(await held(page)), 'the refused sentence is the server\'s');
      assert.equal((await shown(page)).time, 'off');
      if (!/\/try\/time$/.test(page.url())) await reach(page, () => time().click({ timeout: 2_000 }), /\/try\/time$/);
      await sends(page, () => page.getByRole('radio', { name: /^10 minutes/ }).or(page.getByRole('button', { name: /^10 minutes/ })).first().click({ timeout: 2_000 }), 'the time was sent again');
      if (!/\/try$/.test(page.url())) await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
      // the look, from its token (a new look starts at its own brightness): Looks, and another
      await reach(page, () => page.getByRole('button', { name: /^Candy stripes/ }).click({ timeout: 2_000 }), /\/looks$/);
      await reach(page, () => page.getByRole('option', { name: /^Try on Warm white/ }).click({ timeout: 2_000 }), /\/try$/);
      await until(async () => (await held(page))?.look === LOOK && (await shown(page)).look === LOOK, 'the look was changed');
      // the brightness, last, by its key: refused once (it has its own path, useBrightness, not changeTryOn's):
      // the refusal is shown and the strip is the server's value again; then a step down taken
      const slider = page.getByRole('slider', { name: /^Brightness of/ });
      const alert = page.locator('[data-sentence] [role="alert"]').filter({ hasText: 'came too late' });
      assert.equal(await alert.count(), 0, 'no refusal shown before the brightness is changed');
      const brightWas = (await held(page)).bright;
      await commandAnswer(page, 'tryon.change', refuse);
      await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent, to be refused');
        await alert.waitFor();
        await page.waitForFunction((was) => Number(document.querySelector('[data-part="bright"]')?.getAttribute('data-value')) === was, brightWas); // the strip, the server's again
      }, { live: true });
      assert.equal((await held(page)).bright, brightWas, 'the refused brightness changed nothing');
      // Then a step down taken, its answer held a moment: while it is unanswered, Put on waits (the deleted
      // sentence case: putOnHeld's rule is putting.test.ts's, this is TryOn handing it the edits).
      // (Its answer held, not the request: the server has it as pressed; harness.mjs, commandAnswer.)
      const change = await commandAnswer(page, 'tryon.change', { hold: true });
      const putOnWaits = await paused(page, async () => {
        await sends(page, async () => { await slider.focus(); await page.keyboard.press('ArrowLeft'); }, 'the brightness was sent');
        await change.arrived;
        const waits = await page.getByRole('button', { name: 'Put on the house', exact: true }).isDisabled();
        await change.release();
        return waits;
      }, { live: true });
      assert.equal(putOnWaits, true, 'Put on waits while a change to the sentence is unanswered');

      // This screen only: the fakes, the house and the other screen are as they were.
      await new Promise((ok) => setTimeout(ok, 1500));
      assert.ok(!warm(await ridge()), `the eave shows ${await ridge()} while only trying on`);
      assert.deepEqual((await layers()).map((l) => l.id).sort(), stackBefore);
      assert.equal(await other.page.locator('text=Trying on').count(), 0);

      // Put on puts on the sentence shown, every part.
      await until(async () => JSON.stringify(await shown(page)) === JSON.stringify(await held(page)), 'the sentence is the server\'s');
      const atPress = await shown(page);
      assert.deepEqual({ ...atPress, bright: atPress.bright < 100 }, { look: LOOK, place: `run:${PLACE}`, time: '10m', bright: true }, 'every part was changed');
      // Put on refused once (the deleted sentence case): the server's words are shown, the page stays on the
      // try-on, and every part can be changed again (refusedText and the settle are putting.test.ts's; this is
      // TryOn drawing Put on's refusal). Then the real Put on below.
      await commandAnswer(page, 'tryon.put_on', refuse);
      // Settled once Put on is no longer putting (the press commits "Putting on…" before it returns, and the answer
      // ends it), or once the page has left the try-on: either ends the wait, so a wrong turn is named below.
      const afterRefusal = await paused(page, async () => {
        await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
        await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].map((x) => x.textContent.trim()); return !/\/try$/.test(location.pathname) || (b.includes('Put on the house') && !b.some((t) => /^(Putting on|Checking)/.test(t))); });
        return { notice: await notices(page), at: new URL(page.url()).pathname, free: await page.evaluate(() => ['look', 'place', 'time', 'bright'].map((p) => { const at = document.querySelector(`[data-part="${p}"]`); const c = at?.closest('button') ?? at?.querySelector('input'); return !!c && !c.disabled && c.getAttribute('aria-disabled') !== 'true'; })) };
      }, { live: true });
      assert.match(afterRefusal.at, /\/try$/, 'Put on refused: still on the try-on');
      assert.match(afterRefusal.notice, /That change came too late, so nothing changed\./, 'Put on refused: the server\'s words');
      assert.deepEqual(afterRefusal.free, [true, true, true, true], 'Put on refused: every part can be changed again');
      // Put on whose request never arrives (the deleted case's "never arrived"; review 9, finding 8): with the page's
      // clock stopped it is Checking and says it could not confirm; let run, a ping answered after the press finds
      // the try-on still here, and it says it did not go on, with Try again (TryOn's checking and notOn notices;
      // which comes when is putting.test.ts's). The real Put on below is that Try again.
      await commandAnswer(page, 'tryon.put_on', { unsent: true });
      const checking = await paused(page, async () => {
        await page.getByRole('button', { name: 'Put on the house', exact: true }).click();
        await page.waitForFunction(() => !/\/try$/.test(location.pathname) || [...document.querySelectorAll('button')].some((b) => /^Checking/.test(b.textContent.trim())));
        return { notice: await notices(page), at: await page.evaluate(() => location.pathname) };
      }, { live: true });
      await page.waitForFunction(() => !/\/try$/.test(location.pathname) || [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Try again'));
      const notOn = { notice: await notices(page), at: await page.evaluate(() => location.pathname) };
      assert.match(checking.notice, /We couldn't confirm Warm white went on\. Checking… Your try-on is still here\./, `Put on unanswered: the checking notice (at ${checking.at})`);
      assert.match(notOn.notice, /Warm white did not go on\. Your try-on is still here\. Try again puts it on once\./, `Put on unanswered: the did-not-go-on notice (at ${notOn.at})`);
      // From the press until its answer, every part's control is off (the deleted sentence cases, for each
      // part: each control is wired to the lock, lockedFor's rule is putting.test.ts's). The answer is held
      // until the four are read, then let go.
      // The press is answered by a refusal held until the read is done: one the server never sees, so the try-on is
      // still the page's while it waits (a Put on the server has done sends its state ahead of a held answer, and
      // the read would be of that). The real Put on is the next press. (harness.mjs, commandAnswer.)
      const putting = await commandAnswer(page, 'tryon.put_on', { hold: true, refuse: { code: 'busy', text: 'Held for the read, then refused.' } });
      const frozen = await paused(page, async () => {
        await page.getByRole('button', { name: 'Try again', exact: true }).click();
        await page.getByRole('button', { name: /^Putting on/ }).waitFor();
        await putting.arrived;
        const read = await page.evaluate(() => ['look', 'place', 'time', 'bright'].map((p) => {
          const at = document.querySelector(`[data-part="${p}"]`);
          const c = at?.closest('button') ?? at?.querySelector('input');
          return [p, !!c && (c.disabled || c.getAttribute('aria-disabled') === 'true')];
        }));
        await putting.release();
        await page.getByText('Held for the read, then refused.').waitFor();
        return read;
      }, { live: true });
      assert.deepEqual(frozen, [['look', true], ['place', true], ['time', true], ['bright', true]], 'every part is off from the press of Put on until its answer');
      // The real Put on: pressed after the release's fresh pong (waited for as paused returned, harness.mjs; review
      // 5, M3), so its stamp is from after the hold.
      await page.getByRole('button', { name: /^(Put on the house|Try again)$/ }).first().click();
      await page.waitForURL(base, { timeout: 15_000 });
      await until(async () => warm(await ridge()), 'the eave turns warm white on the fake');
      assert.deepEqual(await applied(stackBefore), atPress, 'what went on is the sentence shown at the press');
      // The other phone follows.
      await other.page.getByText('Warm white on Shed eave').waitFor({ timeout: 10_000 });
      // A task screen (a look's own, Adjust: WP6), moved to in the same document: named by the look, the
      // column to itself, one Close, and Close leads back.
      const id = (await layers()).find((l) => !stackBefore.includes(l.id)).id;
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/' + encodeURIComponent(id));
      await page.locator('main h1').filter({ hasText: 'Warm white' }).waitFor();
      assert.equal(await page.getByRole('navigation').count(), 0, 'a task screen has the column to itself');
      assert.equal(await page.getByRole('button', { name: 'Close' }).count(), 1, 'a task screen has one Close');
      await page.getByRole('button', { name: 'Close' }).click();
      await page.waitForURL(base);
      // FX11: a phone has no Undo, in any state: no row and no button of it after Put on. The look comes off by its
      // card's Take off, and the lights follow as they did for Undo.
      await page.getByRole('button', { name: /^More for / }).first().waitFor();
      assert.equal(await page.locator('[data-undo]').count(), 0, 'no Undo row on Tonight');
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo or Redo on Tonight');
      await page.getByRole('button', { name: /^More for / }).first().click();
      await page.getByRole('menuitem', { name: /^Take off/ }).click();
      await until(async () => (await layers()).length === stackBefore.length, 'the look is taken off');
      await until(async () => !warm(await ridge()), 'the eave is no longer lit');
      for (const [who, w, drawn] of [['this phone', seen, plans], ['the other phone', otherSeen, other.plans]]) {
        // (a blob: or data: URL is the page's own, made from what it fetched: the plan drawing's picture)
        assert.deepEqual(w.requests.filter((u) => !u.startsWith(gs.px.url + '/prefix/') && !/^(blob|data):/.test(u)), [], `${who}: every request stays under the prefix`);
        // (the plan drawing's blob, by its URL (planBlobs): HouseStage's svgImage revokes it once decoded,
        // and Chrome reports that request aborted when the revoke comes before its own bookkeeping; restart.test.mjs saw it)
        assert.ok(drawn.size > 0, `${who}: the page drew its plan from a blob, whose abort alone is allowed`);
        assert.deepEqual(w.errors.filter((e) => !/http 409: .*\/do\/(tryon\.change|tryon\.put_on|undo)$|status of 409 \(Conflict\)|^failed: \S+\/do\/(tryon\.put_on|undo) net::ERR_FAILED$|^console: Failed to load resource: net::ERR_FAILED$/.test(e) && !planAborted(e, drawn)), [], `${who}: no error but the refusal`);
      }
      // A phone turned sideways keeps the phone shell (decision 6; chooseShell is shell.test.ts's): the
      // browser's own answers (a finger, the screen's shorter side, a window now 932 px wide) and the shell
      // the page then draws.
      await other.page.setViewportSize({ width: 932, height: 430 });
      await other.page.waitForFunction((min) => matchMedia(`(min-width: ${min}px)`).matches, DESKTOP_MIN);
      const sideways = await other.page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => ok({
        touch: matchMedia('(pointer: coarse)').matches, shortSide: Math.min(screen.width, screen.height), shell: document.documentElement.dataset.shell,
      }))));
      // (Playwright turns a mobile screen with its window: the shorter side is now 430.)
      assert.deepEqual({ ...sideways, phoneSized: sideways.shortSide < 600 }, { touch: true, shortSide: 430, shell: 'phone', phoneSized: true }, 'a phone on its side');
      assert.equal(chooseShell(932, null, { touch: sideways.touch, shortSide: sideways.shortSide }), 'phone', 'the rule, on what the browser says');
    } finally {
      await ctx.close();
      await other.ctx.close();
    }
  });

  // From a dark house (the amber line's words, Also on, the raise, then Put on): the words are
  // tryon.test.ts's ("dimmers at 0% that hide the try-on, and the raise"), what the raise sends is
  // putting.test.ts's, what the server says is on those zones internal/uiapi's; Put on reaching the
  // fakes is the lit house's case above. Each planted defect was red there.

  y2.test('on a dark house, the amber line and its raise fit the phone at 320, 390 and 430 px and 130% text, for one dimmer, two, and every one', { skip }, async () => {
    ctl('rm', '--all');
    try {
      // One dimmer (the shed's), two (and the whole house's), and every one, the whole house's too: a try-on on the whole house.
      const cases = [
        { name: 'one', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: false, on: DARK_ON },
        { name: 'two', dark: [site.zones.find((z) => z.id === 'shed')?.id ?? site.zones[0].id], master: true, on: DARK_ON },
        { name: 'every', dark: site.zones.map((z) => z.id), master: true, on: site.everything },
      ];
      for (const c of cases) {
        ctl('bri', c.master ? '0' : '1');
        for (const z of site.zones) ctl('bri', z.id, c.dark.includes(z.id) ? '0' : '1');
        const count = c.dark.length + (c.master ? 1 : 0);
        // One load a case; the width and the text size are changed in place, as the sweep's edges are.
        const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });
        try {
          const page = await ctx.newPage();
          await goto(page, `${gs.url}/v2/try?look=${DARK_LOOK}&on=${encodeURIComponent(c.on)}`, { waitUntil: 'load' });
          await live(page);
          const raise = page.locator('[data-dark] button');
          await raise.waitFor();
          // One dimmer: the amber line's words and the raise's, as drawn (the deleted case; darkLine and
          // raiseWords are tryon.test.ts's, this is TryOn drawing them), and nothing about what will light.
          if (c.name === 'one') {
            const words = await page.locator('[data-dark] p').innerText();
            assert.match(words, /^Shed is at 0% now, so this won't show\./, 'the amber line, for the shed');
            assert.doesNotMatch(words, /also lights/i, 'nothing says what will light');
            assert.match(await raise.innerText(), /^Raise Shed to \d+%$/, 'the raise names the shed and its level');
            assert.equal(await page.getByRole('button', { name: /^Raise Shed to \d+%$/ }).count(), 1, 'the raise, by its accessible name');
            assert.equal(await page.getByText(/also lights/i).count(), 0, 'nothing on the page says what will light');
            // The studio's settings panel draws the same line and raise from the same words (studio/Panel.tsx; WP8):
            // a desk, from the same link.
            const desk = await browser.newContext({ viewport: { width: 1024, height: 768 } });
            try {
              const d = await desk.newPage();
              await goto(d, `${gs.url}/v2/try?look=${DARK_LOOK}&on=${encodeURIComponent(c.on)}`, { waitUntil: 'load' });
              const deskRaise = d.locator('[data-panel="settings"] [data-dark] button');
              await deskRaise.waitFor();
              assert.match(await d.locator('[data-panel="settings"] [data-dark] p').innerText(), /^Shed is at 0% now, so this won't show\./, 'the studio\'s amber line');
              assert.match(await deskRaise.innerText(), /^Raise Shed to \d+%$/, 'the studio\'s raise names the shed and its level');
              assert.equal(await d.getByText(/also lights/i).count(), 0, 'nothing in the studio says what will light');
              // Review 1, M4: the consequence and the raise stay beside Put on, in view, with the settings scrolled to
              // their end at 1024 x 768 (the foot never scrolls; Panel.tsx).
              await d.locator('[data-panel="settings"] [data-setting]:visible').last().scrollIntoViewIfNeeded();
              const seen = await d.evaluate(() => {
                const panel = document.querySelector('[data-panel="settings"]').getBoundingClientRect();
                const inView = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.height > 0 && r.top >= panel.top && r.bottom <= panel.bottom && r.bottom <= innerHeight; };
                // The panel's scroller: the nearest ancestor of the sentence that scrolls (not its parent: the lock's
                // reason wraps the sentence, K2b item 8).
                // FX2d: the sentence is in the panel's head, which does not scroll; the settings' window is the scroller.
                const scroller = document.querySelector('[data-panel="settings"] [data-panel-scroll]');
                // FX2d's column: the settings may all be in its window; scrolled to their end, or nothing to scroll.
                return { scrolled: scroller.scrollTop > 0 || scroller.scrollHeight <= scroller.clientHeight + 1, dark: inView('[data-panel="settings"] [data-dark]'), put: inView('[data-put-on]') };
              });
              assert.deepEqual(seen, { scrolled: true, dark: true, put: true }, 'the settings scrolled to their end (or all in view); the amber line and Put on in view');
            } finally {
              await desk.close();
            }
          }
          for (const width of [320, 390, 430]) {
            for (const text of [1, 1.3]) {
              await page.setViewportSize({ width, height: 844 });
              await page.evaluate((s) => { document.documentElement.style.fontSize = s === 1 ? '' : `${s * 100}%`; }, text);
              await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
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
            }
          }
          // One dimmer: the raise pressed, the amber line goes once the house shows the dimmer raised (the deleted
          // case; the next case sets the dimmers again, and the end puts them all back).
          if (c.name === 'one') {
            await raise.click();
            try {
              await page.waitForFunction(() => !document.querySelector('[data-dark]'));
            } catch (err) {
              assert.fail(`the raise pressed, and the amber line still says ${JSON.stringify(await page.locator('[data-dark]').innerText().catch(() => ''))} (${String(err).split('\n')[0]})`);
            }
          }
        } finally {
          await ctx.close();
        }
      }
    } finally {
      ctl('bri', '1');
      for (const z of site.zones) ctl('bri', z.id, '1');
    }
  });

  // WP4 (P4a, P4b, P5, P8; reviews 1 and 2): what a phone does with what is on, once each, on one page
  // load, against the fakes. The rules are unit and Go tests': the swipe (swipe.test.ts), a drag's
  // changes and its cut (live.test.ts), the card's forms (tonight.test.ts), others' tags (others.test.ts),
  // what a place and the light path draw of the server's claim (why.test.ts, claim.test.ts), the claims
  // themselves (internal/uiapi: why_test.go, review2_here_test.go). This holds that the page wires each
  // of them, and the values only a browser works out (touch-action, a target's size).
  w4.test('WP4: a card drags and swipes, a dimmer cut short shows the server\'s, the light path fixes a dimmer and says what is measured, a place says the server\'s words', { skip }, async () => {
    const g = w4.gs;
    const ctl4 = (...args) => execFileSync(glowctlBin(), ['--server', g.url, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const on = async () => (await (await fetch(g.url + '/api/v1/layers')).json()).layers;
    const why = async (q) => (await fetch(`${g.url}/api/ui/v1/why?${q}`)).json();
    const probe = await topics(g.url);
    const version = () => probe.get('house')?.version;
    /** measured is the server's answer for q once it is measured at the house's version now. */
    const measured = async (q) => {
      let w;
      await until(async () => {
        w = await why(q);
        return w.version === version() && w.shows !== 'unknown' && (w.looks ?? []).every((l) => l.shows !== 'unknown');
      }, `a measured answer for ${q}`);
      return w;
    };
    const eave = async () => {
      const strip = small.strips.find((s) => s.id === PLACE);
      const c = small.controllers[strip.controller];
      const res = await fetch(`http://127.0.0.1:${g.fakeBase + strip.controller}/frame`);
      const ch = Number(res.headers.get('X-Channels')) || 3;
      const b = new Uint8Array(await res.arrayBuffer());
      const o = (Math.floor((strip.first + strip.last) / 2) - c.first) * ch;
      return [b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0];
    };
    let id = /pushed layer (\S+):/.exec(ctl4('push', 'shed', 'solid', 'color="#ff9a40"', 'fade_in=0', 'fade_out=0'))?.[1];
    assert.ok(id, 'glowctl said which layer');
    const zone = small.zones.find((z) => z.place === 'everything' || z.id === 'front');
    const ctx = await browser.newContext(VIEWPORTS[0]);
    const link = await socketSwitch(ctx);
    // Every command the page asks for, in the page, as it asks: "nothing was sent" is read after the page's
    // own turns (turns), never after a wait for time.
    await ctx.addInitScript(() => {
      window.__asked = [];
      const f = window.fetch;
      window.fetch = function (input, ...rest) {
        const u = new URL(typeof input === 'string' ? input : input.url, location.href);
        if (/\/do\/[\w.]+$/.test(u.pathname)) window.__asked.push(u.pathname.split('/').pop());
        return f.call(this, input, ...rest);
      };
    });
    const page = await ctx.newPage();
    /** turns lets the page run what its events queued (two task turns and a frame), then says what it asked for. */
    const turns = () => page.evaluate(async () => {
      for (let i = 0; i < 2; i++) await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => ok(); c.port2.postMessage(0); });
      await new Promise((ok) => requestAnimationFrame(() => ok()));
      return window.__asked.slice();
    });
    const lost = async () => {
      await link.down();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    };
    const relink = async () => {
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await live(page);
    };
    /** contrast reads two computed colors' WCAG ratio, in the page. */
    const contrast = (a, b) => page.evaluate(([a, b]) => {
      const lum = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    }, [a, b]);
    const sent = [];
    page.on('request', (r) => {
      const m = /\/api\/ui\/v1\/do\/([\w.]+)$/.exec(new URL(r.url()).pathname);
      if (m && r.method() === 'POST') sent.push({ name: m[1], body: r.postDataJSON() });
    });
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const drag = async (x0, y0, x1, y1, { hold = false } = {}) => {
      await touch('touchStart', x0, y0);
      for (let k = 1; k <= 8; k++) await touch('touchMove', x0 + ((x1 - x0) * k) / 8, y0 + ((y1 - y0) * k) / 8);
      if (!hold) await touch('touchEnd');
    };
    try {
      await goto(page, g.url + '/v2/', { waitUntil: 'load' });
      await live(page);
      let card = page.locator(`li[data-look="${id}"]`);
      const strip = card.getByRole('slider', { name: /^Brightness of / });
      await strip.waitFor();

      // M1, as the browser gives it: the card pans up and down and takes sideways drags (its swipe), the strip's grip
      // drags sideways, and the strip owns its touches, so a drag on it never reaches the swipe (swipe.test.ts).
      const actions = await touchActions(page);
      assert.ok(actions.includes("a range's grip: pan-y"), `the strip's grip: ${actions}`);
      assert.ok(actions.some((a) => a.startsWith('<div') && a.endsWith(': pan-y') && !a.startsWith("a range's")), `the card's swipe: ${actions}`);
      assert.equal(await strip.evaluate((e) => !!e.closest('[data-own-touch]')), true, 'the strip owns its touches');

      // E3 and M1: a touch drag on the strip, from its track, changes the brightness and never takes the look off.
      const box = await strip.boundingBox();
      const y = box.y + box.height / 2;
      const n0 = sent.length;
      await drag(box.x + box.width * 0.9, y, box.x + box.width * 0.3, y);
      await until(async () => (await on()).find((l) => l.id === id)?.params?.brightness < 0.6, 'the drag reaches the house');
      const mine = sent.slice(n0);
      assert.deepEqual(mine.filter((c) => c.name === 'look.take_off'), [], 'a drag took the look off');
      assert.equal(new Set(mine.filter((c) => c.name === 'look.change').map((c) => c.body.group)).size, 1, 'one drag, one undo group');

      // The card is measured for the swipe once Tonight is at rest again after the drag, its fit drawn.
      await within(page, 'Tonight at rest after the drag', page.waitForFunction(() => {
        const el = document.querySelector('[data-fit-asked]');
        return !!el && Number(el.dataset.fit ?? 0) >= Number(el.dataset.fitAsked);
      }, null, { timeout: 0 }));
      // E7: a swipe on the card's title line takes it off. A phone has no Undo (FX11): nothing on Tonight offers to put
      // it back; it goes on again from the command line, and the fake shows it again.
      // It starts on that line left of the card's own controls there (its menu, and its arrow to Adjust),
      // which take their own touches: a swipe never starts on one.
      const title = await card.getByText('Solid', { exact: true }).first().boundingBox();
      const cardBox = await card.boundingBox();
      const ty = title.y + title.height / 2;
      const controls = await card.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), ty);
      await drag(Math.min(cardBox.x + cardBox.width - 90, controls - 16), ty, cardBox.x + 30, ty);
      await until(async () => !(await on()).some((l) => l.id === id), 'the swipe takes the look off');
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo after a take-off on a phone');
      id = /pushed layer (\S+):/.exec(ctl4('push', 'shed', 'solid', 'color="#ff9a40"', 'fade_in=0', 'fade_out=0'))?.[1];
      card = page.locator(`li[data-look="${id}"]`);
      await until(async () => (await on()).some((l) => l.id === id), 'it is on again');
      await card.waitFor();
      await until(async () => warm(await eave()), 'the fake shows it again');

      // M2 (review 3, S3): a swipe begun live, in flight when the link drops, released once it is back, takes
      // nothing off (swipe.ts holds the rule; this is the card's gesture wired to it).
      const t2 = await card.getByText('Solid', { exact: true }).first().boundingBox();
      const c2 = await card.boundingBox();
      const y2 = t2.y + t2.height / 2;
      await drag(c2.x + c2.width - 90, y2, c2.x + c2.width - 150, y2, { hold: true });
      await lost();
      await relink();
      const asked = (await turns()).length;
      for (let k = 1; k <= 4; k++) await touch('touchMove', c2.x + c2.width - 150 - k * 50, y2);
      await touch('touchEnd');
      assert.deepEqual((await turns()).slice(asked).filter((c) => c === 'look.take_off'), [], 'a swipe cut by a lost link took the look off');
      assert.ok((await on()).some((l) => l.id === id), 'the look is still on');

      // S2: the whole house changed from the command line: the Dimmers pill says who.
      ctl4('bri', '0.8');
      await page.getByRole('heading', { name: /^On the house/ }).locator('xpath=..').getByText(/Command line · just now/).waitFor({ timeout: 10_000 });
      ctl4('bri', '1');

      // M3: a dimmer drag cut short by a lost link ends; once back, the row shows the server's value.
      await page.getByRole('button', { name: /^Dimmers/ }).click();
      const row = page.getByRole('slider', { name: `${zone.name} dimmer` });
      await row.waitFor();
      const r = await row.boundingBox();
      await drag(r.x + r.width * 0.95, r.y + r.height / 2, r.x + r.width * 0.5, r.y + r.height / 2, { hold: true });
      await until(async () => Number(await row.inputValue()) < 80, 'the thumb follows the drag');
      await link.down();
      await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
      await touch('touchEnd');
      ctl4('bri', zone.id, '0.3');
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await live(page);
      await until(async () => (await row.inputValue()) === '30', `the row shows the server's 30%, not ${await row.inputValue()}`);
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 and E9: the zone at 0%: the card's line is the server's. It opens the light path, whose words are the
      // server's measured answer; its fix sets the dimmer it shows (dimmer.set) and the path says "Checking…" until
      // a measurement after the fix, then what that says (R2), with no reload; the fake lights.
      const v0 = version();
      ctl4('bri', zone.id, '0');
      await until(async () => version() !== v0 && probe.get('house').looks.find((l) => l.id === id)?.not_showing, 'the server says why it is not showing');
      const ns = probe.get('house').looks.find((l) => l.id === id).not_showing;
      const amber = card.getByRole('link', { name: /^Not showing: / });
      await until(async () => (await amber.count()) === 1 && (await amber.innerText()).trim() === `Not showing: ${ns.text}`, `the card says "Not showing: ${ns.text}"`);
      await page.evaluate(() => (window.__same = true));
      await amber.click();
      const before = await measured(`look=${id}`);
      const says = page.locator('[data-claim][data-version]').first();
      await until(async () => (await says.count()) === 1 && (await says.innerText()).trim() === before.says, `the path says ${before.says}`);
      const fix = before.steps[before.first].fix;
      const at = version();
      const n1 = sent.length;
      await page.getByRole('button', { name: fix.text, exact: true }).click();
      await until(async () => version() !== at, 'the fix changes the house');
      const after = await measured(`look=${id}`);
      assert.equal(after.shows, 'all');
      await until(async () => (await says.getAttribute('data-version')) === after.version && (await says.innerText()).trim() === after.says, `the path says ${after.says}`);
      assert.deepEqual(sent.slice(n1).map((c) => [c.name, c.body.zone, c.body.level]), fix.raises.map((x) => ['dimmer.set', x.zone, x.to]), 'the fix sends the dimmers it shows');
      assert.equal(await page.evaluate(() => window.__same), true, 'no reload');
      // lit at all: the look's level, dragged above, times the dimmer as the fix set it
      await until(async () => (await eave()).some((c) => c > 0), 'the fake lights');

      // S2 (review 3): the card's menu, "Change where it is": the chosen row (the look's place), with the
      // keyboard's focus, pressed by Space with the pointer away, keeps a readable name and a visible ring;
      // with the link lost (disabled) its name stays readable. Read as computed.
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');
      await card.getByRole('button', { name: 'More for Solid' }).click();
      await page.getByRole('menuitem', { name: /^Change where it is/ }).click();
      await page.waitForURL(new RegExp(`/v2/look/${id}/place$`));
      const chosen = page.locator('button[aria-pressed="true"]').first();
      await chosen.waitFor();
      await page.mouse.move(0, 0);
      await chosen.focus();
      await page.keyboard.press('Shift'); // the keyboard's focus: focus-visible
      await page.keyboard.down(' ');
      await page.waitForFunction((e) => e.hasAttribute('data-pressed') && e.hasAttribute('data-focus-visible'), await chosen.elementHandle());
      // Each color read once the row's transitions have ended (a transition's middle is no state).
      const pressed = await chosen.evaluate(async (e) => { await Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)); const s = getComputedStyle(e); return { bg: s.backgroundColor, name: getComputedStyle(e.querySelector('[class*="name"]')).color, ring: s.outlineColor, style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; });
      const n3 = (await turns()).length;
      await page.keyboard.up(' ');
      assert.deepEqual((await turns()).slice(n3), [], 'Space on the chosen place sends nothing');
      assert.ok(pressed.style === 'solid' && pressed.width >= 2 && (await contrast(pressed.ring, pressed.bg)) >= 3, `chosen and pressed, the ring: ${JSON.stringify(pressed)}`);
      assert.ok((await contrast(pressed.name, pressed.bg)) >= 4.5, `chosen and pressed, the name: ${JSON.stringify(pressed)}`);
      await lost();
      await page.waitForFunction((e) => e.hasAttribute('data-disabled'), await chosen.elementHandle());
      const off = await chosen.evaluate(async (e) => { await Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)); const s = getComputedStyle(e); return { bg: s.backgroundColor, name: getComputedStyle(e.querySelector('[class*="name"]')).color }; });
      assert.ok((await contrast(off.name, off.bg)) >= 4.5, `chosen with the link lost, the name: ${JSON.stringify(off)}`);
      await relink();
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 and P5: the list of places leads to a place; each look's line there is the server's claim over exactly
      // its lights, before and after a setting changes; the place's line is the server's.
      await page.getByRole('button', { name: 'Places', exact: true }).click();
      // The list by keyboard (review 3, S3): filtered, Tab to the row, Enter.
      await page.getByRole('textbox', { name: 'Search places' }).focus();
      await page.keyboard.type('Shed');
      const rowName = () => page.evaluate(() => document.activeElement?.querySelector('[class*="name"]')?.textContent ?? null);
      for (let k = 0; k < 8 && (await rowName()) !== 'Shed'; k++) await page.keyboard.press('Tab');
      assert.equal(await rowName(), 'Shed', 'Tab reaches the row the filter leaves');
      await page.keyboard.press('Enter');
      await page.waitForURL(/\/v2\/place\/shed$/);
      // The place's ladder opens on a whole chip, never one cut mid-word (FX1, D26): its rule is chipRow.test.ts's.
      const cut = await page.locator('[role="radiogroup"], [class*="ladder"]').first().evaluate((g) => {
        let row = g.parentElement;
        while (row && !/auto|scroll/.test(getComputedStyle(row).overflowX)) row = row.parentElement;
        if (!row) return null;
        const v = row.getBoundingClientRect();
        const first = [...g.querySelectorAll('button')].find((b) => b.getBoundingClientRect().right > v.left + 1);
        return first ? Math.round(v.left - first.getBoundingClientRect().left) : null;
      });
      assert.ok(cut === null || cut <= 1, `the first chip shown is cut by ${cut} px`);
      const here = page.locator(`li[data-look="${id}"] [data-claim]`);
      // The row says the server's words, or nothing when the place's own line, said under its one look, speaks for it
      // (FX1c, PT3, PT6).
      const shows = async (text, onRow = text) => {
        const w = await measured('place=shed');
        assert.equal(w.looks.find((l) => l.id === id)?.text, text, `the server says ${text}`);
        await until(async () => (await here.count()) === 1 && (await here.innerText()).trim() === onRow, `the place says ${onRow || 'nothing more on the row'}`);
        return w;
      };
      await shows('Shows here.');
      ctl4('edit', id, 'color="#000000"');
      const black = await shows('Dark here.', '');
      // The place's line says the server's sentence, its Why link at its end (FX1c, PT3).
      await until(async () => ((await page.locator('[data-place-actions] p[data-claim]').first().innerText()) ?? '').startsWith(black.says), `the place's line says "${black.says}"`);
      // Its Why answers for the shed, not one strip (FX1, D18): its strips counted by state and each named, under a
      // heading true of it (D11). The counting is why.test.ts's; this is the link and the screen wiring it.
      await page.getByRole('link', { name: /^Why is (part of )?this dark\?$/ }).click();
      await page.waitForURL(/\/v2\/why\/place\/shed$/);
      const ofShed = page.locator('[data-place-strips]');
      await ofShed.waitFor();
      assert.match(await ofShed.locator('h2').innerText(), /^(\d+ of its \d+ strips: dark|Of its \d+ strips: .+)$/, 'its strips counted');
      assert.ok((await ofShed.locator('li').count()) >= 2, 'each strip named');
      assert.match(await page.locator('main h1').first().innerText(), /^Why is (part of )?Shed dark\?$/);
      await leave(page, () => page.goBack());
      await page.waitForURL(/\/v2\/place\/shed$/);
      ctl4('edit', id, 'color="#ff9a40"');
      await shows('Shows here.');
      // Take off here (review 3, S3), on part of the shed: its command names the look and this place, and the
      // look stays on the rest.
      const northName = small.places.find((p) => p.id === 'shed-north').name;
      await page.evaluate((p) => { history.pushState({ glowstack: { idx: (history.state?.glowstack?.idx ?? 0) + 1, scroll: 0 } }, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'place/shed-north');
      const n4 = sent.length;
      await page.getByRole('button', { name: `Take Solid off ${northName}` }).click();
      await until(async () => sent.slice(n4).some((c) => c.name === 'look.take_off'), 'Take off here was sent');
      assert.deepEqual(sent.slice(n4).filter((c) => c.name === 'look.take_off').map((c) => [c.body.look, c.body.place]), [[id, 'shed-north']], 'Take off here names the look and this place');
      await until(async () => (probe.get('house')?.looks ?? []).find((l) => l.id === id)?.place?.except?.some((x) => x.id === 'shed-north'), 'the look stays on the rest of the shed');
      // Close is Back to the screen that opened it (router.ts, closeTo): the shed, the list, then Tonight.
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(/\/v2\/place\/shed$/);
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/places');
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.waitForURL(g.url + '/v2/');

      // R1 (review 3): a page left on the light path asks again when the measurement changes, the house not:
      // a breathing look, its samples each new, read by the page after the power topic's measured moves.
      const breath = /pushed layer (\S+):/.exec(ctl4('push', 'yard', 'breathe', 'color="#4060ff"', 'period="20 s"', 'min=0', 'max=1', 'fade_in=0', 'fade_out=0'))?.[1];
      const reads = [];
      page.on('request', (r) => { if (r.url().includes(`/why?look=${breath}`)) reads.push(r.url()); });
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `why/look/${breath}`);
      const first = await measured(`look=${breath}`);
      await until(async () => (await says.count()) === 1 && (await says.getAttribute('data-version')) === first.version, 'the path is drawn');
      const [vAt, mAt, rAt] = [version(), probe.get('power')?.measured, reads.length];
      await until(async () => probe.get('power')?.measured !== mAt, 'a sample measures something new');
      assert.equal(version(), vAt, 'the house did not change');
      await until(async () => reads.length > rAt, 'the page asks the light path again when the measurement changes');
      ctl4('rm', breath);
      // Its look gone, the light path is the one "no longer on" screen, whose way is back to Tonight (FX1, D23).
      await page.getByRole('link', { name: 'Back to Tonight' }).click();
      await page.waitForURL(g.url + '/v2/');

      // S1: a look that has gone: its light path leads back to Tonight by a 44 px target. It goes by its card's
      // menu (review 3, S3): Take off, the look's id gone from the house.
      // By the keyboard (WP21): the menu opened and its Take off chosen by keys.
      await card.getByRole('button', { name: 'More for Solid' }).focus();
      await page.keyboard.press('Enter');
      const offItem = page.getByRole('menuitem', { name: /^Take off/ });
      await offItem.waitFor();
      while (!(await offItem.evaluate((e) => e === document.activeElement))) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await until(async () => !(await on()).some((l) => l.id === id), 'the menu\'s Take off takes the look off');
      // WP21: the keyboard stays on the screen when the card it was on goes (its last card: the list gives way to "The
      // house is dark"): on another card, else on Undo, never fallen to the page with nothing said.
      await page.waitForFunction((l) => !document.querySelector(`[data-look="${l}"]`), id);
      await within(page, 'the keyboard kept on the screen when the card it was on goes', page.waitForFunction(() => !!document.activeElement && document.activeElement !== document.body));
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `why/look/${id}`);
      // The one "no longer on" screen every look's screen uses (FX1, D23).
      const back = page.getByRole('link', { name: 'Back to Tonight' });
      await back.waitFor();
      assert.ok((await back.boundingBox()).height >= 44, 'the way back is 44 px tall');
      // And the tabs, the way on every screen has (FX1 review 1, S2).
      await page.getByRole('navigation', { name: 'Tabs' }).waitFor();
    } finally {
      probe.close();
      await ctx.close();
    }
  });

  // The studio at a desk (WP8: D1a, D1b, D2), on the large site with its twelve looks, one page. The rules are
  // unit tests' (studio/stack.test.ts for the stack's columns, rows, cells and result; keys.test.ts for the key
  // table and where the keyboard is; editQueue.test.ts for edits tried on first; lit.test.ts; shell.test.ts);
  // the server's are Go's (TestATryOnSaysItsValues, TestPutOnInOrderAndOneUndo). This holds that the studio
  // lays itself out to the window and wires them: what only a browser works out (sizes, focus, a drag's drop on
  // the canvas) and each rule's one rendered read.
  // Review 2, R1: the one ready signal (app/ready.ts), which the sweep and the shots wait on, waits for the fonts and
  // for every lazy part on the way to the route's own screen, whatever its fallback draws: a phone's /dimmers with
  // its fonts and its sheet's chunk held is not ready (though Tonight under it is drawn, live), until both come.
  d1.test('ready waits for the fonts and for a sheet whose chunk has not come', { skip }, async () => {
    const ctx = await browser.newContext(VIEWPORTS[0]);
    try {
      const page = await ctx.newPage();
      // Their answers held (fetched at once, given to the page on release: harness.mjs, holdAnswer).
      const fonts = await holdAnswer(page, /\/assets\/[^/]*\.woff2$/, { times: 0 });
      const sheet = await holdAnswer(page, /\/assets\/Sheet-[^/]*\.js$/, { times: 0 });
      await goto(page, `${gs.url}/v2/dimmers`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.glowstack && document.fonts.status === 'loading');
      assert.equal(await page.evaluate(atRest), false, 'fonts loading: not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /fonts/);
      await fonts.release();
      // Tonight under the sheet drawn and live, the sheet's chunk still held.
      await page.waitForFunction(() => document.fonts.status === 'loaded' && document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true' && window.glowstack.house()?.state === 'drawn');
      assert.equal(await page.locator('dialog').count(), 0, 'no sheet yet');
      assert.equal(await page.evaluate(atRest), false, 'the sheet not come: not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /still loading/);
      await sheet.release();
      await page.waitForFunction(atRest, null, { polling: 50 });
      assert.equal(await page.locator('dialog[open]').count(), 1, 'at rest: the sheet is there, open');
    } finally {
      await ctx.close();
    }
  });

  d1.test('the studio at a desk: laid out to the window at 1440 and 1024 px; click a look, Enter, Ctrl Z; an edit in its row; Space held; a field keeps its keys; a look dropped on the house', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      await ctx.clock.install(); // this desk's clock, so the held edit's reads can stop it (paused)
      const page = await ctx.newPage();
      const sent = [];
      page.on('request', (r) => { const m = /\/api\/ui\/v1\/do\/([^?]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
      const seen = watch(page);
      // FX2's planted refusals, each recorded at the scenario that makes it (review 3, R3-B5): the end removes exactly
      // these from what the page logged, and anything else fails it.
      const planted = [];
      const refusedHere = async (command, why) => {
        await within(page, `the refusal of ${command} logged (${why})`, until(async () => seen.errors.filter((e) => e.endsWith(`/do/${command}`) && e.startsWith('http 409: ')).length > planted.filter((p) => p === command).length, `${command} refused`));
        planted.push(command);
      };
      // Review 1, S5: with the studio's chunk held, the page is its loading shape, and the sweep's and the shots'
      // wait (atRest, on the app's own signal, app/ready.ts) does not take it for settled; let go, it does.
      const chunk = await holdAnswer(page, /\/assets\/DesktopShell-[^/]*\.js$/); // its answer held (harness.mjs)
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('[data-shape="studio"]').waitFor();
      assert.equal(await page.evaluate(atRest), false, 'the loading shape is not at rest');
      assert.match(await page.evaluate(() => window.glowstack.notReady()), /loading shape/);
      await chunk.release();
      await page.waitForFunction(atRest, null, { polling: 50 });
      assert.equal(await page.locator('[data-shape]').count(), 0, 'at rest: no shape on screen');
      await chunk.stop();
      await live(page);
      await page.waitForSelector('[data-stack] [data-row-name]');
      const mine = () => page.evaluate(() => window.glowstack.mine());
      const waiting = async () => ((await mine())?.tryon?.looks?.length ?? 0) > 0;
      const blur = () => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());

      // Laid out to the window, at each width: a row per look and every column (the model's, drawn), the house
      // at least 240 px, nothing past the window, the result row in view, the Looks list ending above its footer.
      const columns = site.zones.reduce((n, z) => n + (z.columns?.length ?? 0), 0) + site.columns.filter((c) => !site.zones.some((z) => z.columns.some((x) => x.place === c.place))).length;
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        const g = await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
          const box = (s) => { const e = document.querySelector(s); const r = e?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, height: r.height } : null; };
          ok({
            rows: document.querySelectorAll('[data-stack] [data-row-name]').length,
            cols: document.querySelectorAll('[data-stack] [data-col]').length,
            house: box('[data-house]'), result: box('[data-stack] [data-result]'),
            list: box('[data-panel="looks"] ul'), foot: (() => { const f = document.querySelector('[data-panel="looks"]')?.lastElementChild?.getBoundingClientRect(); return f ? { top: f.top } : null; })(),
            scrolls: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1,
          });
        })));
        const at = `${w}×${h}`;
        assert.equal(g.rows, (await layers()).length, `${at}: a row for each look`);
        assert.equal(g.cols, columns, `${at}: every column`);
        assert.ok(g.house.height >= 240, `${at}: the house is ${g.house.height} px tall`);
        assert.equal(g.scrolls, false, `${at}: the page does not scroll`);
        assert.ok(g.result.bottom <= h, `${at}: the result row is in view`);
        assert.ok(g.list.bottom <= g.foot.top + 1, `${at}: the Looks list ends above its footer`);
      }
      // Review 1, S2: "Skip to the screen" puts the keyboard on the studio's heading, which shows while it has it.
      await page.locator('body').evaluate((e) => { e.tabIndex = -1; e.focus(); e.removeAttribute('tabindex'); });
      await page.keyboard.press('Tab');
      await page.getByRole('link', { name: 'Skip to the screen' }).waitFor();
      await page.keyboard.press('Enter');
      const h = await page.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return { tag: e.tagName, text: e.textContent, x: r.x, y: r.y, w: r.width, h: r.height }; });
      assert.equal(h.tag, 'H1', 'the heading has the keyboard');
      assert.ok(h.w > 40 && h.h > 16 && h.x >= 0 && h.y >= 0 && h.x + h.w <= 1440 && h.y + h.h <= 900, `the heading is shown where the keyboard is: ${JSON.stringify(h)}`);
      await blur();
      assert.ok(await page.locator('h1').evaluate((e) => e.getBoundingClientRect().width <= 1), 'and is not drawn otherwise');

      // Review 1, S1: at 900 and 1024 px a cut place name is reached by the keyboard (WP9: along the place names, the
      // stack's one Tab stop, by the arrows), read whole by assistive technology and shown whole above it on focus;
      // names stand at least 8 px apart.
      for (const w of [900, 1024]) {
        await page.setViewportSize({ width: w, height: 768 });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        const gaps = await page.evaluate(() => {
          const ink = (e) => { const r = document.createRange(); r.selectNodeContents(e); const q = [...r.getClientRects()]; return [Math.min(...q.map((x) => x.left)), Math.max(...q.map((x) => x.right))]; };
          const ws = [...document.querySelectorAll('[data-stack] [data-col] button > span')].map(ink);
          return ws.slice(1).map((b, i) => b[0] - ws[i][1]);
        });
        assert.ok(Math.min(...gaps) >= 8, `${w} px: names ${Math.min(...gaps)} px apart`);
        await page.locator('[data-stack-names] [data-stop][tabindex="0"]').focus();
        for (let i = 0; i < 60 && !(await page.evaluate(() => document.activeElement?.querySelector('[data-cut]'))); i++) await page.keyboard.press('ArrowRight');
        const whole = await page.evaluate(() => document.activeElement?.querySelector('[data-cut]')?.getAttribute('data-cut'));
        assert.ok(whole, `${w} px: a cut name took the keyboard`);
        const cutName = page.locator(`[data-stack] [data-cut="${whole}"]`);
        assert.ok(/…/.test(await cutName.innerText()), 'drawn cut (its start, and its last word when that fits: FX2, S12)');
        assert.equal(await page.getByRole('tooltip').innerText(), whole, `${w} px: the whole name above it, on focus`);
        assert.ok(await page.getByRole('tooltip').isVisible());
        const button = page.locator('[data-stack-names] button:focus');
        assert.equal(await button.getAttribute('aria-label'), whole, 'its words for assistive technology are the whole name');
        assert.equal(await button.getAttribute('aria-describedby'), await page.getByRole('tooltip').getAttribute('id'));
        // The keyboard taken off it where it is (FX2b: since SB10 the only cut name at 1024 is far along the row, and
        // Shift+Tab's stop scrolled the names back, leaving it off the window for the pointer).
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.getByRole('tooltip').waitFor({ state: 'detached' });
        // S35 (FX2): and under the pointer.
        await cutName.hover();
        await within(page, `${w} px: the whole name under the pointer`, page.getByRole('tooltip').filter({ hasText: whole }).waitFor());
        await page.mouse.move(1, 1);
        await within(page, 'the tip gone', page.getByRole('tooltip').waitFor({ state: 'detached' }));
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // "N more" moves the columns one zone along (nextZoneStart is stack.test.ts's).
      const scrolled = () => page.locator('[data-stack-scroller]').evaluate((e) => e.scrollLeft);
      await page.getByRole('button', { name: /more places? to the right/ }).click();
      await page.waitForFunction(() => document.querySelector('[data-stack-scroller]').scrollLeft > 0);
      assert.ok((await scrolled()) > 0);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // FX11: Undo and Redo have no control at a desk; the keys stay, and one line in the top bar says what a key did.
      // The bar's controls, and the line's box, by where they are drawn: the same with and without a step to undo,
      // and with and without the line saying something.
      const barPlaces = () => page.evaluate(() => [...document.querySelectorAll('header button, header input, header a, header [data-step-line]')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','); }).join(' '));
      // No Undo or Redo control in the bar: no button, link or step of either, whatever its words.
      const noStepControl = async (what) => assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('header button, header a, header [role="button"], header [data-step-button]')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()).filter((t) => /^(Undo|Redo|Undone|Redone|Nothing to)\b/.test(t))), [], `${what}: no Undo or Redo control in the top bar`);
      // What the line says, as assistive technology hears it (its live region), and what it draws.
      const lineSaid = () => page.evaluate(() => document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? null);
      const lineSays = (re, what) => within(page, `the line says ${what}`, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? ''), re.source));
      let quietPlaces = '';
      const lineGone = (what) => within(page, `the line gone: ${what}`, page.waitForFunction(() => document.querySelector('header [data-house-steps] [role="status"]')?.textContent === '' && document.querySelector('header [data-house-steps] [data-step-words]')?.textContent === ''));
      {
        await page.waitForFunction(() => document.querySelector('header [data-house-steps] [role="status"]') !== null);
        await noStepControl('nothing done yet');
        const places = await barPlaces();
        quietPlaces = places;
        // A key that can do nothing says so, and the keyboard stays where it was (the live region speaks).
        await blur();
        await page.keyboard.press('Control+z');
        await lineSays(/^Nothing to undo$/, '"Nothing to undo"');
        assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'the key moved no focus');
        assert.equal(await page.locator('header [data-house-steps] [data-step-words]').innerText(), 'Nothing to undo', 'drawn as it is said');
        await page.keyboard.press('Control+Shift+z');
        await lineSays(/^Nothing to redo$/, '"Nothing to redo"');
        assert.equal(await barPlaces(), places, 'the line said moves nothing in the bar');
      }

      // E1 and E10: click a look; the keyboard goes to Put on (Studio.tsx, WP8.5), so the hold chip has no Space
      // cap and Put on shows Enter (keys.ts's holdHint and enterHint); the stack shows the try-on and "After you
      // put it on"; nothing on the house changed. Enter puts it on, on top; Ctrl Z takes it back.
      const before = (await layers()).map((l) => l.id);
      await page.locator('[data-look="quiet-blue"] [data-try] button').click();
      await page.waitForFunction(() => document.activeElement?.closest('[data-put-on]') !== null);
      assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 0, 'no Space cap while the keyboard is on Put on');
      assert.equal(await page.locator('[data-put-on] [data-cap="enter"]').count(), 1, 'Put on shows Enter');
      assert.ok(await page.locator('[data-stack]').getByText('Trying on · this screen only').isVisible(), 'the try-on under its own heading');
      assert.ok(await page.locator('[data-stack]').getByText('After you put it on').isVisible(), 'the result row renamed');
      assert.deepEqual((await layers()).map((l) => l.id), before, 'a try-on changes nothing on the house');
      await page.keyboard.press('Enter');
      await until(async () => (await layers()).length === before.length + 1, 'Enter put it on');
      assert.equal((await layers())[0].preset, 'quiet-blue', 'on top');
      // S55 (FX2): Put on, which had the keyboard, is gone with the try-on: the keyboard is on the row put on, the top
      // one, never on the page.
      await within(page, 'the keyboard on the row put on', page.waitForFunction((id) => document.activeElement?.getAttribute('data-row') === id, (await layers())[0].id));
      await page.waitForFunction(() => !document.querySelector('[data-panel="settings"]'));
      await blur();
      await page.waitForFunction(() => window.glowstack.mine()?.undo);
      // FX11: with a step to undo, at 1440 px and at 1024 px with 130% text, still no control of it, and the bar's
      // controls where they were with nothing to undo; the line said before ("Nothing to redo") gone with this change.
      await lineGone('the change after "Nothing to redo"');
      {
        await noStepControl('a step waiting');
        const plainPlaces = await barPlaces();
        assert.equal(plainPlaces, quietPlaces, 'the bar\'s controls where they were with nothing to undo');
        const bar = () => page.evaluate(() => {
          const h = document.querySelector('header');
          return { h: Math.round(h.getBoundingClientRect().height), out: [...h.querySelectorAll('button, input, a')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5).length };
        });
        const plain = await bar();
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        try {
          const narrow = await bar();
          assert.equal(narrow.out, 0, `every control of the top bar on the screen: ${JSON.stringify(narrow)}`);
          await noStepControl('a step waiting, at 1024 px and 130% text');
        } finally {
          await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
          await page.setViewportSize({ width: 1440, height: 900 });
        }
        await page.waitForFunction(() => document.documentElement.clientWidth === 1440);
        assert.equal((await bar()).h, plain.h, 'the top bar keeps its height');
        assert.equal(await barPlaces(), plainPlaces, 'the bar as it was');
      }
      // The house's stack version (gen.stack.dimmers) before Ctrl Z: the look taken off fades out (the site's 500 ms), and
      // the fade's end moves the stack's version again with no command, so a try-on's version read before it ends is
      // refused below as changed (FX10 forced it: the page's version t3.h16 then t3.h17, nothing sent). Its end is waited
      // for as a state: the take-off, then the fade's end.
      const stackAt = () => page.evaluate(() => Number(String(window.glowstack.version() ?? '').split('.')[1] ?? NaN));
      const stack0 = await stackAt();
      await page.keyboard.press('Control+z');
      await until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(before), 'Ctrl Z took it back');
      // The line says it in the server's words for the step (its full form, with where), and moves nothing.
      await lineSays(/^Undone: Quiet blue put on /, 'what the put-on undone was');
      assert.equal(await barPlaces(), quietPlaces, 'the line said moves nothing in the bar');
      await within(page, 'the look taken off has faded out', until(async () => (await stackAt()) >= stack0 + 2, `the stack's version past the fade: ${stack0}`));

      // E-words and decision 33 at the desk (FX11: the keys and the top bar's line): each key's line says the step in the
      // server's words, with names at their limits (a look of 60 characters, a place of 40) at 1024 px and 130% text. A
      // label has no fixed length: the line is one line, cut to its box in a look's name, its words whole on its tip and
      // in its live region, after a confirmed undo that is not exact (another hand changed the look since), after its
      // redo by Ctrl Shift Z, and after Ctrl Z and Ctrl Y. Nothing in the bar moves for it.
      {
        const L60 = 'Quiet blue, slow and long, over every gate and the low walls';
        const P40 = 'Porch rail, steps and the long side path';
        assert.deepEqual([L60.length, P40.length], [60, 40]);
        const place40 = P40;
        const send = (name, args) => page.evaluate(([n, a]) => window.glowstack.send(n, a), [name, args]);
        const names = { look: (await (await fetch(`${gs.url}/api/v1/presets`)).json()).presets.find((x) => x.id === 'quiet-blue').name };
        const plainBar = await page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
        assert.equal((await send('looks.rename', { look: 'quiet-blue', name: L60 })).kind, 'done', 'the look named at its limit');
        const porchName = 'Porch'; // the fictional site's
        assert.equal((await send('place.rename', { place: 'porch', name: place40 })).kind, 'done', 'the place named at its limit');
        // The line at its worst: one line, every control on the screen, the bar's height kept, its whole words heard and
        // on its tip, what shows its words cut in a name if anywhere (its pieces in order in the whole).
        const header = () => page.evaluate(() => {
          const h = document.querySelector('header');
          const box = h.querySelector('[data-house-steps]');
          const words = box.querySelector('[data-step-words]');
          const r = box.getBoundingClientRect();
          return {
            h: Math.round(h.getBoundingClientRect().height), out: [...h.querySelectorAll('button, input, a')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5).length,
            said: box.querySelector('[role="status"]')?.textContent ?? '', shown: words.textContent, tip: box.querySelector('[data-step-full]')?.textContent ?? null,
            lineH: Math.round(words.getBoundingClientRect().height), cut: words.scrollWidth > words.clientWidth, box: [Math.round(r.left), Math.round(r.width)].join(','),
          };
        });
        const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        let boxAt = null;
        const worst = (said, what) => {
          assert.equal(said.out, 0, `${what}: every control of the top bar on the screen: ${JSON.stringify(said)}`);
          assert.equal(said.h, worstBar, `${what}: the bar keeps its height`);
          assert.ok(said.lineH <= 32, `${what}: the line is one line: ${JSON.stringify(said)}`);
          // Cut by a name's middle or by the line's own ellipsis alike, its tip says it whole (FX11 review 1, M2).
          if (said.shown !== said.said || said.cut) assert.equal(said.tip, said.said, `${what}: cut, its tip says it whole`);
          const pieces = said.shown.split('…').map((x) => x.trim()).filter(Boolean);
          let from = 0;
          const inOrder = pieces.every((x) => { const at = said.said.indexOf(x, from); if (at < 0) return false; from = at + x.length; return true; });
          assert.ok((inOrder && said.said.startsWith(pieces[0] ?? '')) || said.cut, `${what}: what shows is its words, its act first: ${JSON.stringify(said)}`);
          boxAt ??= said.box;
          assert.equal(said.box, boxAt, `${what}: the line's box where it was`);
        };
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        const worstBar = await page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
        try {
          // After a change: the look put on, its label at its limit.
          const tried = await send('tryon.start', { look: 'quiet-blue', place: { targets: ['porch'], except: [] } });
          assert.equal(tried.kind, 'done', JSON.stringify(tried));
          // The command's answer and the page's copy of the try-on come by different paths (T-puton): the version Put on
          // names is the started try-on's, read once the page holds it (its item, from the answer), never before.
          await within(page, 'the page holds the started try-on', page.waitForFunction((item) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.item === item), tried.reply.item));
          const version = await page.evaluate(() => window.glowstack.mine()?.tryon?.version);
          const putOnRead = await send('tryon.put_on', { expect: version });
          assert.equal(putOnRead.kind, 'done', `put on: ${JSON.stringify(putOnRead)}`);
          await lineGone('a change after the line');
          await noStepControl('names at their limits');
          // Another hand changes the look: the undo is not exact, and asks first, from the key.
          const on = (await layers()).find((l) => l.preset === 'quiet-blue' && !before.includes(l.id));
          const other = await fetch(`${gs.url}/api/ui/v1/do/look.change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ look: on.id, settings: { brightness: 0.35 } }) });
          assert.equal(other.status, 200, `another hand's change: ${await other.text()}`);
          await blur();
          const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
          const confirm = dialog.getByRole('button', { name: /anyway/ });
          // The question, from the key: the keyboard in it, Escape answering no, nothing undone.
          await page.keyboard.press('Control+z');
          await within(page, 'the undo asks first', confirm.waitFor());
          await refusedHere('undo', 'it asks first: needs_confirm');
          await within(page, 'the keyboard in the question', page.waitForFunction(() => document.activeElement?.closest('[role="dialog"], [role="alertdialog"]') !== null));
          await page.keyboard.press('Escape');
          await within(page, 'Escape answered no', dialog.waitFor({ state: 'detached' }));
          assert.ok((await layers()).some((l) => l.id === on.id), 'Escape: nothing undone');
          await page.keyboard.press('Control+z');
          await within(page, 'the undo asks again', confirm.waitFor());
          await refusedHere('undo', 'it asks first again: needs_confirm');
          await confirm.focus();
          await page.keyboard.press('Enter');
          await lineSays(new RegExp(`^Undone: ${esc(L60)} put on ${esc(place40)}$`), 'the step it took back, whole');
          worst(await header(), 'after a confirmed undo');
          assert.ok(!(await layers()).some((l) => l.id === on.id), 'taken off');
          // Its redo by Ctrl Shift Z: the look back, with the other hand's brightness (what the undo replaced).
          await blur();
          await page.keyboard.press('Control+Shift+z');
          await lineSays(new RegExp(`^Redone: .*${esc(L60)}`), 'what the redo did, from the reply');
          worst(await header(), 'after its redo');
          await within(page, 'the look back on the house, as the undo found it', until(async () => (await layers()).some((l) => l.preset === 'quiet-blue' && l.params?.brightness === 0.35), 'put back'));
          // The cut line's tip: whole under the pointer, on the screen; gone with the pointer (FX2b, SB12).
          const cut = await header();
          if (cut.shown !== cut.said || cut.cut) {
            await page.locator('header [data-house-steps]').hover();
            await within(page, "the line's words whole under the pointer", page.waitForFunction(() => getComputedStyle(document.querySelector('header [data-step-full]')).visibility === 'visible'));
            const tipBox = await page.locator('header [data-step-full]').evaluate((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; });
            assert.ok(tipBox.left >= 0 && tipBox.right <= 1024, `the tip on the screen: ${JSON.stringify(tipBox)}`);
            await page.mouse.move(600, 400);
            await within(page, 'the tip gone with the pointer', page.waitForFunction(() => getComputedStyle(document.querySelector('header [data-step-full]')).visibility === 'hidden'));
          } else assert.fail(`at 1024 px and 130% text a line with a 60-character name is cut: ${JSON.stringify(cut)}`);
          // Each key is pressed once the screen offers what it will do (FX2 review 2, B5): the line said for the key
          // before, which is said only once its answer is in, and the step the key will name in the page's state.
          const offers = (field, re) => within(page, `the screen offers ${re.source}`, page.waitForFunction(([f, src]) => new RegExp(src).test(window.glowstack.mine()?.[f] ?? ''), [field, re.source]));
          // Ctrl Z takes the redo back; Ctrl Y puts it back again.
          await offers('undo_full', new RegExp(`^${esc(L60)} put on`));
          await page.keyboard.press('Control+z');
          await lineSays(new RegExp(`^Undone: ${esc(L60)} put on`), 'the redo taken back');
          await within(page, 'Ctrl Z took the redo back', until(async () => !(await layers()).some((l) => l.preset === 'quiet-blue' && !before.includes(l.id)), 'off again'));
          await offers('redo_full', new RegExp(esc(L60)));
          await page.keyboard.press('Control+y');
          await lineSays(new RegExp(`^Redone: .*${esc(L60)}`), 'Ctrl Y');
          await within(page, 'Ctrl Y put it back', until(async () => (await layers()).some((l) => l.preset === 'quiet-blue' && !before.includes(l.id)), 'on again'));
          worst(await header(), 'after Ctrl Z and Ctrl Y');
          await offers('undo_full', new RegExp(`^${esc(L60)} put on`));
          await page.keyboard.press('Control+z');
          await lineSays(new RegExp(`^Undone: ${esc(L60)} put on`), 'the redo taken back again');
          await within(page, 'the house as before', until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(before), 'as before'));
        } finally {
          await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
          await page.setViewportSize({ width: 1440, height: 900 });
          await send('looks.rename', { look: 'quiet-blue', name: names.look });
          await send('place.rename', { place: 'porch', name: porchName });
        }
        assert.equal(await page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height)), plainBar, 'the top bar keeps its height');
      }

      // Space held on the house shows what is on now; release, or focus moving, ends it (keys.ts, rule 4).
      await page.locator('[data-look="quiet-blue"] [data-try] button').click();
      await page.waitForFunction(() => document.activeElement?.closest('[data-put-on]') !== null);
      const shows = () => page.locator('[data-house]').first().getAttribute('data-show');
      assert.equal(await shows(), 'mine', 'the try-on');
      await page.locator('[data-house] canvas').focus();
      assert.equal(await page.locator('[data-hold] [data-cap="space"]').count(), 1, 'the Space cap, with the keyboard on the house');
      await page.keyboard.down(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'house');
      await page.keyboard.up(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'mine');
      await page.keyboard.down(' ');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'house');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => document.querySelector('[data-house]').getAttribute('data-show') === 'mine');
      await page.keyboard.up(' ');

      // Review 1, M1: Enter while a change to the try-on is unanswered does nothing, now or when the answer comes
      // (keys.ts, putOnReady; the pending cells of keys.test.ts). The change is held at the network, Enter pressed
      // on its slider, then the change answered: once done, once refused. Neither answer sends tryon.put_on.
      const range = page.locator('[data-panel="settings"] input[type=range]').first();
      for (const answer of ['done', 'refused']) {
        // Done: the server has the change as pressed, its answer held (harness.mjs, commandAnswer). Refused: a
        // refusal the server never saw, released at the same moment.
        await range.focus();
        await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
        // With the page's clock stopped (paused, on a live page): the change is unanswered for as long as the read
        // takes, never given up by its 5 s confirm timer (review 2, R2). The answer is staged and served, and the
        // screen has taken it (Put on's cap back), before the clock runs again. The hold is made just before it
        // (ui/tools/holds.test.ts): nothing is pressed between.
        const held = await commandAnswer(page, 'tryon.change', answer === 'done' ? { hold: true } : { hold: true, refuse: { code: 'busy', text: 'Another change to this look is still being made.' } });
        const from = await paused(page, async () => {
          await page.keyboard.press(Number(await range.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
          await held.arrived;
          await page.waitForFunction(() => !document.querySelector('[data-put-on] [data-cap="enter"]'));
          const n = sent.length;
          await page.keyboard.press('Enter');
          await page.keyboard.press('Control+Enter');
          await held.release();
          // Settled: Put on can be pressed again, and its cap is back with the keyboard on the slider. A press kept
          // for the answer would go out as it settled; the page's own request after that marks the end of the read.
          await page.waitForFunction(() => document.querySelector('[data-put-on] [data-cap="enter"]') || !window.glowstack.mine()?.tryon);
          const marker = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?m1'));
          await page.evaluate(() => fetch('/api/ui/v1/site?m1'));
          await marker;
          return n;
        }, { live: true });
        assert.deepEqual(sent.slice(from).filter((c) => c === 'tryon.put_on'), [], `${answer}: the keys pressed while the change was unanswered put nothing on`);
        assert.equal(await waiting(), true, `${answer}: still trying on`);
      }
      assert.deepEqual((await layers()).map((l) => l.id), before, 'the house never changed');
      // On from a page that can act now: each release's barrier (a pong to a ping sent once the clock ran again,
      // harness.mjs) was waited for as paused returned.

      // A field of the settings panel keeps its keys (rule 1, whereOf on a real field): typing, Space, Delete and
      // Ctrl Z there send nothing to the house; one Escape closes the field; with two things waiting, the next
      // Escape drops both.
      await openGroup(page, 'Every look');
      const typeIt = page.locator('[data-panel="settings"]').getByRole('button', { name: /Type it in/ }).first();
      await typeIt.scrollIntoViewIfNeeded();
      await typeIt.click();
      const field = page.locator('[data-panel="settings"] input[inputmode], [data-panel="settings"] input[type=text]').first();
      await field.waitFor();
      await field.focus();
      const count = sent.length;
      for (const k of ['Delete', 'Backspace', 'ArrowLeft', 'Space', 'Control+z', '1', 'Backspace']) await page.keyboard.press(k);
      assert.deepEqual(sent.slice(count).filter((c) => c === 'undo' || c === 'tryon.put_on' || c === 'tryon.clear'), [], 'nothing went to the house from the field');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-panel="settings"] input[inputmode], [data-panel="settings"] input[type=text]'));
      assert.equal(await waiting(), true, 'one Escape closed the field and kept the try-on');
      const stack = await layers();
      await page.evaluate((id) => window.glowstack.send('tryon.add', { edit: id, settings: { brightness: 0.5 } }), stack[0].id);
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.length === 2);
      // S6, S18 (FX2): with a try-on waiting, a look's own time address shows that look's panel, its time open, never
      // the try-on's; a length typed in the bar's forms is that look's edit, and what waits is still listed by Put on.
      const timed = stack[1].id;
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `look/${encodeURIComponent(timed)}/time`);
      await within(page, "the look's own panel at its time", page.locator(`[data-panel="settings"][data-subject="${timed}"] [data-typed-time]`).waitFor());
      await page.getByLabel('Or type a length or an end time').fill('45 min');
      await page.keyboard.press('Enter');
      await within(page, "the look's edit carries the typed time", page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && l.lifetime?.for === '45 min'), timed));
      await within(page, 'the time said in its sentence', page.locator(`[data-panel="settings"][data-subject="${timed}"] [data-part="time"]`, { hasText: '45 minutes' }).waitFor());
      assert.equal(await page.locator('[data-panel="settings"] [data-sends]').getAttribute('data-sends'), '3', 'the two waiting and the edit, listed by Put on');
      // FX2 review 1, M3: Enter in the typed time is the field's own press, through the kit as its button's is, each
      // with the offer drawn with it (the lifetime parsed and the panel's subject). Held, it sends once; a field replaced
      // by another look's sends nothing of the first; disabled (the try-on held while Put on is unanswered), neither
      // Enter nor the button sends.
      const timeChanges = () => sent.filter((c) => c === 'tryon.change').length;
      const timeField = page.getByLabel('Or type a length or an end time');
      const lifetimeOf = (id) => page.evaluate((x) => (window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === x)?.lifetime?.for ?? null, id);
      // A time used closes the time list: open it again.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `look/${encodeURIComponent(timed)}/time`);
      await within(page, "the look's time again", page.locator(`[data-panel="settings"][data-subject="${timed}"] [data-typed-time]`).waitFor());
      await timeField.fill('30 min');
      let atTyped = timeChanges();
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter'); // the key held: its repeat
      await page.keyboard.up('Enter');
      await within(page, 'the held Enter used the 30 minutes', page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && l.lifetime?.for === '30 min'), timed));
      assert.equal(timeChanges() - atTyped, 1, 'a held Enter sends once');
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `look/${encodeURIComponent(timed)}/time`);
      await within(page, "the look's time, once more", page.locator(`[data-panel="settings"][data-subject="${timed}"] [data-typed-time]`).waitFor());
      await timeField.fill('20 min');
      atTyped = timeChanges();
      const otherTimed = stack[0].id;
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `look/${encodeURIComponent(otherTimed)}/time`);
      await within(page, "another look's panel at its time", page.locator(`[data-panel="settings"][data-subject="${otherTimed}"] [data-typed-time]`).waitFor());
      assert.equal(await timeField.inputValue(), '', "the other look's field is its own, empty");
      await timeField.focus();
      await page.keyboard.press('Enter');
      assert.equal(timeChanges(), atTyped, 'Enter in the replacing field sends nothing, of either look');
      assert.equal(await lifetimeOf(timed), '30 min', 'the first look keeps what it had');
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, `look/${encodeURIComponent(timed)}/time`);
      await within(page, "the first look's time again", page.locator(`[data-panel="settings"][data-subject="${timed}"] [data-typed-time]`).waitFor());
      await timeField.fill('50 min');
      const putHeld = await commandAnswer(page, 'tryon.put_on', { refuse: { code: 'stale', text: 'Held for the read.' }, hold: true });
      await paused(page, async () => {
        atTyped = timeChanges();
        await page.locator('[data-panel="settings"] [data-put-on] button').click();
        await within(page, 'Put on sent, its answer held', putHeld.arrived);
        await within(page, 'the typed time disabled while Put on is unanswered', page.waitForFunction(() => document.querySelector('[data-typed-time] input')?.disabled === true));
        await page.locator('[data-typed-time] button').click({ force: true });
        await page.locator('[data-typed-time] input').dispatchEvent('keydown', { key: 'Enter' });
        assert.equal(timeChanges(), atTyped, 'disabled: neither Enter nor the button sends');
        await within(page, 'the held Put on answered (refused: nothing on the house)', putHeld.release());
      }, { live: true });
      await refusedHere('tryon.put_on', 'the held Put on, refused for the read');
      assert.equal(await lifetimeOf(timed), '30 min', 'nothing typed while disabled was used');
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'try');
      await blur();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), stack.map((l) => [l.id, l.params?.brightness]), 'the house never changed');

      // E5 and decision 28: a look that is on, changed from its row. Opening its row sends nothing: the panel shows the
      // look as the house has it, its controls ready, nothing waiting (no Put on, its row as it was, the house what is
      // on). The first change makes the edit (tryon.change {edit}, the server's: decision28_test.go): a drag here. It
      // shows in its row (stack.ts's edit in place); Enter puts it on without changing its order (the server's:
      // TestPutOnInOrderAndOneUndo); Ctrl Z takes it back; Escape, nothing waiting, lets the row go and sends nothing.
      const editOf = (id) => (window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === id && !l.gone) ?? null;
      const marked = async (name) => {
        // The page's own request after what came before it: the end of a read of what the page sent.
        const m = page.waitForRequest((r) => r.url().endsWith(`/api/ui/v1/site?${name}`));
        await page.evaluate((n) => fetch(`/api/ui/v1/site?${n}`), name);
        await m;
      };
      const rowOf = (id) => page.locator(`[data-row-name="${id}"] button`);
      const second = stack[1];
      const opened = sent.length;
      await rowOf(second.id).click();
      await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
      assert.match(new URL(page.url()).pathname, new RegExp(`/look/${second.id}$`));
      await marked('opened');
      assert.deepEqual(sent.slice(opened), [], 'opening a row sends nothing');
      assert.equal(await page.evaluate(editOf, second.id), null, 'no edit before a change');
      assert.equal(await page.locator('[data-put-on]').count(), 0, 'nothing waits: no Put on');
      assert.equal(await page.locator(`[data-stack] [data-row="${second.id}"][data-row-trying]`).count(), 0, 'its row as it was, not marked');
      assert.equal(await page.locator('[data-house]').first().getAttribute('data-show'), 'house', 'the house shows what is on');
      const strip = page.locator('[data-panel="settings"] input[type=range]').first();
      assert.equal(await strip.isDisabled(), false, 'its controls are ready');
      await strip.scrollIntoViewIfNeeded();
      const sb = await strip.boundingBox();
      // S19, S21 (FX2): what a first change must not move: the house's size, the panel's Close, the strip under the pointer.
      const holding = () => page.evaluate(() => {
        const r = (e) => (e ? [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)] : null);
        const strip = document.querySelector('[data-panel="settings"] input[type=range]');
        const view = document.querySelector('[data-panel-scroll]')?.getBoundingClientRect();
        const s = strip?.getBoundingClientRect();
        // Not the settings' window's height: it gives up room at its bottom when Put on arrives (FX2b, SB6).
        return { house: r(document.querySelector('[data-studio] canvas')), close: r(document.querySelector('[data-panel="settings"] button[aria-label="Close"]')), strip: r(strip), shown: !!(view && s && s.top >= view.top && s.bottom <= view.bottom) };
      });
      const unmoved = await holding();
      const footBefore = await page.evaluate(() => [...(document.querySelector('[data-panel="settings"]')?.children ?? [])].map((e) => `${e.className.slice(0, 14)}@${Math.round(e.getBoundingClientRect().top)}+${Math.round(e.getBoundingClientRect().height)}: ${(e.textContent ?? '').slice(0, 160)}`).join(' | '));
      await page.mouse.move(sb.x + sb.width * 0.8, sb.y + sb.height / 2);
      await page.mouse.down();
      await strip.evaluate((el) => { el.__beforeEdit = true; });
      await page.mouse.move(sb.x + sb.width * 0.6, sb.y + sb.height / 2, { steps: 2 });
      // The drag's first step makes the edit while the button is still down (WP7, the studio's controls on the
      // press): the panel's subject turns from the house's look into its edit, and the strip is the same control,
      // its press and its setting alive, the sender the same (keyed by the look's id), so the rest of the drag
      // goes on and its end is sent. Had the edit's appearance remounted the strip, the press would have ended
      // with it, and the brightness would stay at the first step's.
      await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), second.id);
      assert.equal(await strip.evaluate((el) => el.__beforeEdit === true), true, 'the same strip once the edit appeared');
      await page.mouse.move(sb.x + sb.width * 0.35, sb.y + sb.height / 2, { steps: 2 });
      await page.mouse.up();
      await page.waitForFunction((id) => { const l = (window.glowstack.mine()?.tryon?.looks ?? []).find((x) => x.edit === id && !x.gone); return l && l.brightness < 0.5; }, second.id);
      // The row marked, its value waiting beside the house's (FX2b-room: what it means is said in the panel's foot).
      await within(page, 'the row marked, its value waiting', page.locator(`[data-stack] [data-row="${second.id}"][data-row-trying]`, { hasText: 'waiting' }).waitFor());
      const held19 = await holding();
      if (JSON.stringify(held19) !== JSON.stringify(unmoved)) {
        const foot = await page.evaluate(() => {
          const f = document.querySelector('[data-panel="settings"]')?.lastElementChild;
          const parts = [...(f?.querySelectorAll('[data-foot-more] > *, [data-foot-more] [data-sends] > *, button, p') ?? [])].map((e) => `${e.tagName}:${(e.textContent ?? '').slice(0, 24)}@${Math.round(e.getBoundingClientRect().top)}+${Math.round(e.getBoundingClientRect().height)}`);
          const panel = document.querySelector('[data-panel="settings"]');
          const above = [...(panel?.children ?? [])].map((e) => `${e.className.slice(0, 14)}@${Math.round(e.getBoundingClientRect().top)}+${Math.round(e.getBoundingClientRect().height)}: ${(e.textContent ?? '').slice(0, 160)}`).slice(0, 3);
          return { foot: f ? Math.round(f.getBoundingClientRect().height) : null, parts, above, active: document.activeElement?.tagName };
        });
        assert.deepEqual(held19, unmoved, `the house, Close and the strip are where they were once the edit is waiting (the foot before: ${footBefore}; after: ${JSON.stringify(foot)})`);
      }
      assert.ok(sent.slice(opened).every((c) => c === 'tryon.change'), `the drag sent changes only, no start: ${sent.slice(opened)}`);
      assert.deepEqual((await layers()).map((l) => [l.id, l.params?.brightness]), stack.map((l) => [l.id, l.params?.brightness]), 'nothing on the house yet');
      // Enter once every change is answered: Put on shows its cap only then (a press before does nothing, M1).
      await strip.focus();
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
      const enterAt = sent.length;
      await page.keyboard.press('Enter');
      await until(async () => (await layers())[1].params?.brightness !== stack[1].params?.brightness, 'Enter put the edit on').catch(async (e) => {
        assert.fail(`${e.message}; sent after Enter: ${JSON.stringify(sent.slice(enterAt))}; a dialog: ${await page.locator('[role="dialog"], [role="alertdialog"]').count()}; the keyboard on: ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 140))}; Put on: ${await page.locator('[data-put-on] button').getAttribute('aria-label')}`);
      });
      // S55 (FX2): the keyboard stays on the control that changed it, or goes to its row: never to the page.
      await within(page, 'the keyboard not on the page after Enter', page.waitForFunction((id) => { const a = document.activeElement; return a && a !== document.body && (a.closest('[data-panel="settings"]') !== null || a.getAttribute('data-row') === id); }, second.id));
      // and the page has the state after it (its Undo): Ctrl Z presses what the screen shows.
      await page.waitForFunction(() => window.glowstack.mine()?.undo);
      const after = await layers();
      assert.deepEqual(after.map((l) => l.id), stack.map((l) => l.id), 'it kept its place');
      assert.ok(after[1].params?.brightness < 0.5, `the dragged brightness went on: ${after[1].params?.brightness}`);
      await blur();
      // Ctrl Z takes back the step the screen offers: once it offers this change (FX2b: a run met Ctrl Z taking nothing
      // back here; the offer and the layer are said if it happens again). The line says the tweak undone, in the
      // server's words (FX11).
      await within(page, 'the screen offers the brightness put on', page.waitForFunction(() => /Brightness/.test(window.glowstack.mine()?.undo_full ?? '')));
      const undoSaid = await page.evaluate(() => window.glowstack.mine()?.undo_full);
      const undone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo')); // answered before the page is loaded again (S3)
      await page.keyboard.press('Control+z');
      await until(async () => (await layers())[1].params?.brightness === stack[1].params?.brightness, 'Ctrl Z took the edit back').catch(async (e) => {
        assert.fail(`${e.message}; the offer was ${JSON.stringify(undoSaid)}; the layer: ${JSON.stringify((await layers())[1])}; the keyboard on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`);
      });
      await undone;
      await lineSays(new RegExp(`^Undone: ${undoSaid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), 'the tweak undone, in the words offered');
      const leaving = sent.length;
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      await marked('left');
      assert.deepEqual(sent.slice(leaving), [], 'letting the row go sends nothing');

      // Review 7, M1, the reviewer's two schedules: a brightness drag begun on one row, and another row chosen while
      // its pointer is still down (by a click, and by Enter on the focused row). The drag's pointer is one of its own
      // (id 7, dispatched as a mouse's), so the real mouse and the keyboard are free to choose the row. The panel's
      // settings know their subject (SettingTarget): the drag ends at the change, so what is sent names only the
      // first look, the second look's strip shows its own value, and nothing makes an edit of it.
      const changes = [];
      const onChange = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && changes.push(JSON.parse(r.postData()));
      page.on('request', onChange);
      const drag = (type, at) => page.evaluate(([type, at]) => {
        const input = document.querySelector('[data-panel="settings"] input[type=range]');
        const r = input.getBoundingClientRect();
        input.parentElement.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'mouse', isPrimary: false, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 }));
      }, [type, at]);
      const stripValue = () => page.evaluate(() => Number(document.querySelector('[data-panel="settings"] input[type=range]').value));
      // The second look's own value, its row opened with nothing dragged (opening sends nothing), then let go.
      await rowOf(stack[2].id).click();
      await page.waitForSelector(`[data-panel="settings"][data-subject="${stack[2].id}"]`);
      const ownTo = await stripValue();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      for (const how of ['click', 'Enter']) {
        const [from, to] = [stack[1], stack[2]];
        await rowOf(from.id).click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${from.id}"]`);
        const first = changes.length;
        // Far from the second look's own value, so what it shows tells the two apart.
        const at = ownTo > 50 ? 0.15 : 0.85;
        await drag('pointerdown', at - 0.05);
        await drag('pointermove', at); // the first change: it makes the edit of the first look
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), from.id);
        const held = await stripValue();
        assert.ok(Math.abs(held - ownTo) > 20, `the drag holds ${held}, far from the second look's ${ownTo}`);
        // Another row, the drag's pointer still down.
        if (how === 'click') await rowOf(to.id).click();
        else {
          await rowOf(to.id).focus();
          await page.keyboard.press('Enter');
        }
        await page.waitForSelector(`[data-panel="settings"][data-subject="${to.id}"]`);
        const toOwn = await stripValue();
        await drag('pointermove', 1 - at);
        await drag('pointerup', 1 - at);
        await marked(`r7-${how}`);
        assert.ok(changes.slice(first).length > 0 && changes.slice(first).every((c) => c.edit === from.id), `${how}: what was sent names only the first look: ${JSON.stringify(changes.slice(first))}`);
        assert.equal(await page.evaluate(editOf, to.id), null, `${how}: nothing made an edit of the second look`);
        assert.equal(toOwn, ownTo, `${how}: the second look shows its own value (${ownTo}), not the drag's held ${held}`);
        assert.equal(await stripValue(), ownTo, `${how}: and keeps it after the first pointer's move and lift`);
        // The first look's edit, made by the first change, is dropped: Escape with something waiting discards it.
        await blur();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
        // Then the row is let go (Escape with nothing waiting), the keyboard off any field, until the address says so.
        await until(async () => {
          if (!(await page.evaluate(() => /\/look\//.test(location.pathname)))) return true;
          await blur();
          await page.keyboard.press('Escape');
          return !(await page.evaluate(() => /\/look\//.test(location.pathname)));
        }, 'the row let go');
      }
      page.off('request', onChange);

      // Decision 28 (review 4, M1): row A changed, then row B changed: both edits are there, each with its value; the
      // second row's first change replaces nothing. Escape, something waiting, discards them both.
      const [rowA, rowB] = [stack[1], stack[2]];
      const step = async (id) => {
        await rowOf(id).click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${id}"]`);
        const s2 = page.locator('[data-panel="settings"] input[type=range]').first();
        await s2.focus();
        const v = Number(await s2.inputValue());
        await page.keyboard.press(v > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((x) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === x && !l.gone), id);
        return v;
      };
      const wasA = await step(rowA.id);
      const wasB = await step(rowB.id);
      await page.waitForFunction(([a, b]) => { const looks = window.glowstack.mine()?.tryon?.looks ?? []; return [a, b].every((x) => looks.some((l) => l.edit === x && !l.gone)); }, [rowA.id, rowB.id]);
      const both = await page.evaluate(([a, b]) => [a, b].map((x) => (window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === x && !l.gone)?.brightness), [rowA.id, rowB.id]);
      assert.deepEqual(both.map((b) => Math.round(b * 100)), [wasA > 10 ? wasA - 1 : wasA + 1, wasB > 10 ? wasB - 1 : wasB + 1], 'both edits, each with its own value');
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor(); // every change answered
      // Review 5, M1: while Discard (tryon.clear) is unanswered this screen's changes are held (app/lock.ts, ending): the
      // panel's range is disabled with its words; answered, it is enabled, and a change makes a fresh edit. Discard's
      // answer is held (harness.mjs: the server has it as pressed).
      const discarding = await commandAnswer(page, 'tryon.clear', { hold: true });
      const whileHeld = await paused(page, async () => {
        await blur();
        await page.keyboard.press('Escape');
        await discarding.arrived;
        await page.waitForFunction(() => document.querySelector('[data-panel="settings"] input[type=range]')?.disabled === true);
        const read = await page.evaluate(() => {
          const r = document.querySelector('[data-panel="settings"] input[type=range]');
          return (r.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
        });
        await discarding.release();
        return read;
      }, { live: true });
      assert.match(whileHeld, /Wait a moment: this screen's try-on is being started or discarded\./, 'the range says why it waits');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      const freshRange = page.locator('[data-panel="settings"] input[type=range]').first();
      await page.waitForFunction(() => document.querySelector('[data-panel="settings"] input[type=range]')?.disabled === false);
      await freshRange.focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), rowB.id);
      await page.locator('[data-put-on] [data-cap="enter"]').waitFor();
      await blur();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Decision 28: a change whose answer is held (the server has it as pressed; harness.mjs, commandAnswer), then
      // the row left by the brand's link (not Discard, not Escape): the edit and its value stay.
      await rowOf(rowA.id).click();
      await page.waitForSelector(`[data-panel="settings"][data-subject="${rowA.id}"]`);
      const strip3 = page.locator('[data-panel="settings"] input[type=range]').first();
      await strip3.focus();
      const was3 = Number(await strip3.inputValue());
      const change = await commandAnswer(page, 'tryon.change', { hold: true });
      await paused(page, async () => {
        await page.keyboard.press(was3 > 10 ? 'ArrowLeft' : 'ArrowRight');
        await change.arrived;
        await page.getByRole('link', { name: 'Glowstack: the studio' }).click();
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));
        await change.release();
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), rowA.id);
        await marked('held');
      }, { live: true });
      const kept = await page.evaluate(editOf, rowA.id);
      assert.equal(Math.round(kept.brightness * 100), was3 > 10 ? was3 - 1 : was3 + 1, 'the edit and its value survive leaving the row');
      // On from a page that can act now: the release's fresh pong, waited for as paused returned (harness.mjs).
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Review 1, S3: a setting open in the panel is in the address (subRoute.ts, its unit test): loaded straight, it
      // opens; closed (Enter on Back, then Escape), the address follows and the keyboard is back on its row.
      const settingAt = `/v2/look/${second.id}/setting?name=see-through`;
      await goto(page, `${gs.url}${settingAt}`, { waitUntil: 'load' });
      await live(page);
      await page.locator('[data-panel="settings"]').getByRole('heading', { name: 'See-through' }).waitFor();
      await page.waitForFunction(() => document.activeElement?.closest('[data-panel="settings"]') !== null);
      await page.keyboard.press('Enter'); // Back to the settings, where the editor put the keyboard
      await page.waitForFunction((id) => location.pathname.endsWith(`/look/${id}`), second.id);
      await page.waitForFunction(() => document.activeElement?.closest('[data-setting="see-through"]') !== null);
      await page.keyboard.press('Enter'); // open it again from its row
      await page.waitForFunction(() => location.search === '?name=see-through' && /\/setting$/.test(location.pathname));
      await page.locator('[data-panel="settings"]').getByRole('heading', { name: 'See-through' }).waitFor();
      await page.keyboard.press('Escape');
      await page.waitForFunction((id) => location.pathname.endsWith(`/look/${id}`), second.id);
      await page.waitForFunction(() => document.activeElement?.closest('[data-setting="see-through"]') !== null);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      await page.waitForFunction((id) => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && !l.gone), second.id);

      // A look dropped on the house is tried on at the place of the strip it was dropped on (placeFor is
      // stack.test.ts's; the pick is the renderer's, which only the browser has).
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      const box = await page.locator('[data-house] canvas').boundingBox();
      const target = await page.evaluate(([w, h]) => {
        for (let y = 8; y < h; y += 6) for (let x = 8; x < w; x += 6) {
          const p = window.glowstack.house().pick(x, y);
          if (p && p.strip !== null) return { x, y, strip: p.strip };
        }
        return null;
      }, [box.width, box.height]);
      assert.ok(target, 'a strip on screen');
      const s = site.strips[target.strip];
      const want = s.ladder.find((r) => !r.strip)?.place ?? s.place;
      await page.locator('[data-look="quiet-blue"]').dragTo(page.locator('[data-house] canvas'), { targetPosition: { x: target.x, y: target.y } });
      await page.waitForFunction((p) => window.glowstack.mine()?.tryon?.looks?.[0]?.place?.targets?.[0]?.id === p, want);
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      // Review 1, M3: a look that leaves gaps, tried on: the panel's See-through and the stack's row read the try-on's
      // own reading (the server's, TestATryOnSaysItsSeeThrough; stack.test.ts), both see-through.
      await page.locator('[data-look="hoarfrost-twinkle"] [data-try] button').click();
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.[0]?.see_through?.gaps === true);
      const item = (await mine()).tryon.looks[0].item;
      await page.locator(`[data-row-name="${item}"]`).getByText('See-through').waitFor();
      await openGroup(page, 'Every look');
      const seeThrough = page.locator('[data-panel="settings"] [data-setting="see-through"]');
      await seeThrough.scrollIntoViewIfNeeded();
      assert.match(await seeThrough.innerText(), /\bOn\b/, 'the panel\'s See-through is On for a look that leaves gaps');
      assert.doesNotMatch(await seeThrough.innerText(), /\bOff\b/);
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !window.glowstack.mine()?.tryon);

      {
        // WP10, D4, and decision 30: the command bar, from the keyboard alone. The reader and its table are
        // studio/reader.test.ts's; bar.test.ts holds the list and the names Tab fixes; barTry.test.ts what the bar wants
        // tried on and Enter's gate; keys.test.ts the bar's rows of the key table; the slot's orders are Go's (bar_test.go).
        // This reads that the studio wires them: a tie tries on its highlighted candidate and asks; a word that matches
        // nothing takes only the bar's look away; beside a row's edit, the typed look is tried on with it; a held answer
        // keeps Enter disabled and a press then is not kept; Enter is one tryon.put_on and no start, and one Undo takes
        // both back; Escape sends one "none" and leaves the edit; a quick white is tried on and put on by Enter (E2).
        await blur();
        const barSent = [];
        page.on('request', (rq) => { if (rq.url().endsWith('/api/ui/v1/do/tryon.bar')) barSent.push(JSON.parse(rq.postData() ?? '{}')); });
        const tried = async () => ((await mine())?.tryon?.looks ?? []).filter((l) => !l.gone);
        const barLook = async () => (await tried()).find((l) => l.bar) ?? null;
        const counted = (c, from) => sent.slice(from).filter((x) => x === c).length;
        const barButton = page.locator('[data-command-panel] [data-bar-button] button');
        const reads = () => page.locator('[data-command-panel] [data-reads]').innerText();
        const ready = () => page.waitForFunction(() => { const b = document.querySelector('[data-command-panel] [data-bar-button] button'); return b && !b.disabled; });
        const beforeBar = await layers();
        const sentBefore = sent.length;
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth on eave');
        await page.locator('[data-command-panel] [data-ask]').getByText('Which eave?').waitFor();
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && /eave/i.test(l.place?.name ?? '')));
        assert.equal(await barButton.isDisabled(), true, 'asking: the highlighted candidate is tried on, and the button waits for Tab');
        await page.keyboard.press('Enter');
        // FX2b, SB16 and SB15: Enter on the tie is answered under the input, where the person is looking: the line that
        // asks which one, and says Tab takes the highlighted one, is marked, in view, the reading whole above the list.
        {
          await within(page, 'the tie line marked by Enter', page.locator('[data-command-panel] [data-ask][data-nudged]').waitFor());
          const tie = await page.evaluate(() => {
            const ask = document.querySelector('[data-command-panel] [data-ask]').getBoundingClientRect();
            const input = document.querySelector('[data-command-bar] input').getBoundingClientRect();
            const top = document.querySelector('[data-command-panel] [data-ask]').parentElement;
            return { below: ask.top >= input.bottom - 1, inView: ask.top >= 0 && ask.bottom <= innerHeight, whole: top.scrollHeight <= top.clientHeight + 1, says: document.querySelector('[data-command-panel] [data-ask]').textContent };
          });
          assert.ok(tie.below && tie.inView && tie.whole && /Tab takes /.test(tie.says), `the tie's line under the input, in view, whole, saying what Tab takes: ${JSON.stringify(tie)}`);
        }
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => /^Put Hearth glow on (Shed|Loft) eave /.test(document.querySelector('[data-command-panel] [data-reads]')?.textContent ?? ''));
        assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-command-bar]') !== null), true, 'Tab wrote the name in; the caret stays in the bar');
        await page.keyboard.press('Control+z');
        assert.deepEqual([...new Set(sent.slice(sentBefore))], ['tryon.bar'], 'typing, Enter while asking, Tab and Ctrl Z in the bar sent the bar\'s try-on and nothing else');
        await page.keyboard.press('Control+a');
        await page.keyboard.type('purpel');
        await page.locator('[data-command-panel] [data-red]').waitFor();
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });

        // Beside a row's edit: both are tried on and shown.
        const editRow = page.locator(`[data-row-name="${second.id}"] button`);
        await editRow.click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
        const editStrip = page.locator('[data-panel="settings"] input[type=range]').first();
        await editStrip.focus();
        await page.keyboard.press(Number(await editStrip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        const edited = (await tried()).find((l) => l.edit === second.id);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow on porch');
        await ready();
        assert.deepEqual((await tried()).map((l) => [l.edit ? 'edit' : 'bar', l.bar ?? false]), [['edit', false], ['bar', true]], 'the edit, then the bar\'s look');
        assert.equal(await page.locator('[data-try-frame]').count(), 1, 'the cool frame');
        assert.ok(await page.locator('[data-stack]').getByText('Trying on · this screen only').first().isVisible(), 'the try-on under its heading (the edit in place has its own: FX2b, SB31)');
        assert.ok(await page.locator('[data-stack]').getByText('After you put it on').isVisible(), 'the result row');
        // A held answer keeps Enter disabled, and an Enter then is not kept (paused: the page's clock stops, so no timer
        // of the product ends the hold; the hold is the answer's, through the harness).
        const putsBefore = counted('tryon.put_on', 0);
        const held = await commandAnswer(page, 'tryon.bar', { hold: true });
        const heldDisabled = await paused(page, async () => {
          await page.locator('[data-command-bar] input').fill('hearth glow on porch rail');
          await held.arrived;
          const disabled = await barButton.isDisabled();
          await page.keyboard.press('Enter');
          await held.release();
          return disabled;
        }, { live: true });
        assert.equal(heldDisabled, true, 'Enter waits while the bar\'s reading is unanswered');
        await page.waitForFunction(() => /Porch rail/.test(document.querySelector('[data-command-panel] [data-reads]')?.textContent ?? ''));
        await ready();
        assert.equal(counted('tryon.put_on', 0), putsBefore, 'the Enter pressed while it was held put nothing on, and was not kept');
        assert.match(await reads(), /^Put Hearth glow on Porch rail/);
        // S5 (FX2): everything Enter sends is listed above the button, each look by name with its place, whole and in
        // view (the foot never gives way): the row's edit, waiting from before, and the typed look.
        const list = await page.locator('[data-command-panel] [data-sends]').evaluate((e) => {
          const p = e.closest('[data-command-panel]').getBoundingClientRect();
          const r = e.getBoundingClientRect();
          return { n: e.getAttribute('data-sends'), text: e.innerText, whole: r.top >= p.top && r.bottom <= p.bottom && r.bottom <= innerHeight && r.height > 0 };
        });
        assert.equal(list.n, '2', `two looks listed: ${JSON.stringify(list)}`);
        assert.ok(list.text.startsWith('Put on sends these 2:') && list.text.includes(`Change ${edited.name} on `) && list.text.includes('Hearth glow on Porch rail'), `each by name and place: ${JSON.stringify(list)}`);
        assert.ok(list.whole, `the list is whole inside the bar's panel and the window: ${JSON.stringify(list)}`);
        // S9 (FX2): the stack's heading names the place the typed look goes on, never "everything" for one place, and
        // says the edit changes in its place.
        const heading = await page.locator('[data-stack] header [data-shrinks]').innerText();
        assert.match(heading, /^Hearth glow will go on Porch rail, (on top of .+ there|where nothing else is on)\. .+ will change in its place\.$/, `the try-on heading: ${heading}`);
        const atEnter = sent.length;
        await page.keyboard.press('Enter');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await until(async () => (await layers()).length === beforeBar.length + 1, 'Enter put the typed look on');
        const both = await layers();
        assert.deepEqual([both[0].preset, both[0].target], ['hearth-glow', 'porch-rail'], 'the typed look, on top');
        assert.notEqual(both.find((l) => l.id === second.id)?.params?.brightness, beforeBar.find((l) => l.id === second.id)?.params?.brightness, 'and the edit, with it');
        assert.deepEqual([counted('tryon.put_on', atEnter), counted('tryon.start', sentBefore), counted('tryon.add', sentBefore), counted('quick_light', sentBefore)], [1, 0, 0, 0], 'one Put on, no start');
        await blur();
        const bothUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
        await page.keyboard.press('Control+z');
        await bothUndone;
        await until(async () => JSON.stringify((await layers()).map((l) => [l.id, l.params?.brightness])) === JSON.stringify(beforeBar.map((l) => [l.id, l.params?.brightness])), 'one Undo took both back');

        // Escape sends one "none", and the row's edit stays.
        await editStrip.focus();
        await page.keyboard.press(Number(await editStrip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow');
        await ready();
        const atEscape = barSent.length;
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await until(async () => !(await barLook()), 'Escape took the bar\'s look away');
        assert.deepEqual(barSent.slice(atEscape).map((b) => b.none === true), [true], 'one "none"');
        assert.ok((await tried()).some((l) => l.edit === second.id), 'the row\'s edit is still tried on');
        await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
        await blur();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));

        // E2: a quick white is tried on and put on by Enter, as a look is.
        const atWhite = sent.length;
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('porch white for 10 min');
        await page.locator('[data-command-panel] [data-reads]').getByText('Put White on Porch for 10 minutes').waitFor();
        await ready();
        assert.equal((await barLook())?.name, 'White', 'tried on');
        // S46 (FX2): the quick White is drawn in its own color in the stack, not its pattern's default amber.
        const whiteDrawn = await page.evaluate(() => {
          const item = window.glowstack.mine()?.tryon?.looks?.find((l) => l.bar)?.item;
          return document.querySelector(`[data-cell^="${item}:"] [data-mark] [style*="--look"]`)?.getAttribute('style') ?? '';
        });
        assert.match(whiteDrawn, /rgb\(255 255 255\)/, `White is drawn white: ${whiteDrawn}`);
        const enterAt = sent.length;
        await page.keyboard.press('Enter');
        // If the bar stays open, say what it showed, what Enter sent and where the keyboard was (WP9 met this once, not
        // since; its cause is not known yet), rather than a bare timeout.
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' }).catch(async (e) => {
          const panel = await page.locator('[data-command-panel]').innerText().catch(() => '(gone)');
          const at = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160));
          assert.fail(`the bar did not close after Enter: ${e.message.split('\n')[0]}; its panel: ${JSON.stringify(panel)}; sent after Enter: ${JSON.stringify(sent.slice(enterAt))}; keyboard on: ${at}`);
        });
        await until(async () => (await layers()).length === beforeBar.length + 1, 'Enter put the quick light on');
        const white = (await layers())[0];
        assert.deepEqual([white.name, white.target, white.lifetime?.for], ['White', 'porch', '600 s'], 'White on Porch for 10 minutes');
        // FX2b, SB29: its row chosen, the settings panel's chip and its Brightness bar are drawn in the White's own color,
        // as its row is, not in the colors of the look under it.
        {
          await page.locator(`[data-stack] [data-row="${white.id}"]`).click();
          await within(page, "the White's panel", page.locator(`[data-panel="settings"][data-subject="${white.id}"]`).waitFor());
          const drawn = await page.evaluate(() => {
            const p = document.querySelector('[data-panel="settings"]');
            const strip = p.querySelector('input[type=range]')?.getAttribute('style') ?? '';
            const chip = [...p.querySelectorAll('[style*="--look"]')].filter((e) => e.tagName !== 'INPUT').map((e) => e.getAttribute('style')).slice(0, 1).join('') || (p.querySelector('canvas') ? 'canvas' : '');
            return { strip, chip };
          });
          const isWhite = (st) => /255,? 255,? 255/.test(st);
          assert.ok(isWhite(drawn.strip), `the Brightness bar in the White's color: ${JSON.stringify(drawn)}`);
          assert.ok(isWhite(drawn.chip), `the chip in the White's color: ${JSON.stringify(drawn)}`);
          await blur();
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !/\/look\//.test(location.pathname));
        }
        assert.deepEqual([counted('tryon.put_on', atWhite), counted('quick_light', atWhite)], [1, 0], 'the ordinary Put on');
        assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-command-bar]') ?? null), null, 'the bar closed and gave the keyboard back');
        await blur();
        await page.keyboard.press('Control+z');
        await until(async () => JSON.stringify((await layers()).map((l) => l.id)) === JSON.stringify(beforeBar.map((l) => l.id)), 'Ctrl Z took it back');
      }

      // Review 2, M1: an old answer finishes only the opening that pressed it. Enter on a Dim, its answer held; Escape,
      // the bar opened again and a look typed and shown; the old answer released: the new text, the new opening and
      // its try-on stay, and the answer makes no command (barTry.ts finishes; barTry.test.ts and the source rule).
      {
        await blur();
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('dim house to 42%');
        await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 42%').waitFor();
        const dim = await commandAnswer(page, 'dimmer.set', { hold: true });
        const atRelease = await paused(page, async () => {
          await page.keyboard.press('Enter');
          await dim.arrived;
          await page.keyboard.press('Escape');
          await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
          await page.keyboard.press('Control+k');
          await page.locator('[data-command-bar] input').fill('hearth glow on porch');
          await page.clock.runFor(100); // the pacer's gap: the typed reading's step goes
          await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'));
          const n = sent.length;
          // The Dim's answer is outstanding: the bar's button is busy with it.
          const busyBefore = await page.locator('[data-command-panel] [data-bar-button] button[data-pending]').count();
          await dim.release();
          return { n, busyBefore };
        }, { live: true });
        assert.equal(atRelease.busyBefore, 1, 'the Dim\'s answer outstanding');
        // The Dim's answer taken: its callback has run (it ends the busy mark, whichever opening is open).
        await page.waitForFunction(() => !document.querySelector('[data-command-panel] [data-bar-button] button[data-pending]'));
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
        assert.equal(await page.locator('[data-command-bar] input').inputValue(), 'hearth glow on porch', 'the new opening\'s text stays');
        assert.equal(await page.locator('[data-command-panel]').count(), 1, 'the new opening stays open');
        assert.ok(((await mine())?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'), 'its try-on stays');
        assert.deepEqual(sent.slice(atRelease.n), [], 'the old answer made no command');
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        await blur();
        const dimUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
        await page.keyboard.press('Control+z');
        await dimUndone;
        // The dimmer change undone, said in the top bar's line (FX11).
        await lineSays(/^Undone: /, 'the dimmer change undone');
      }

      // FX11 review 1, M1: an answer that comes after this screen has changed again says nothing. For Undo and for Redo:
      // the key's answer held after the server has done it; this screen's next change (a dimmer) made and shown; the
      // answer let go. The line never says the old step (every text its live region takes is recorded), and the next key,
      // which does nothing while an answer is outstanding, says "Nothing to redo" once that answer has been taken.
      {
        const zone = site.zones[0].id;
        // Read from the test's side (until): inside paused the page's own timers are stopped.
        const set = async (level) => {
          const out = await page.evaluate(([z, l]) => window.glowstack.send('dimmer.set', { zone: z, level: l }), [zone, level]);
          assert.equal(out.kind, 'done', `dimmer.set ${level}: ${JSON.stringify(out)}`);
          await within(page, `the set to ${level} shown`, until(() => page.evaluate((r) => (window.glowstack.mine()?.undo_full ?? null) === r.undo_full && window.glowstack.v() >= r.v, out.reply), `the set to ${level} shown`));
        };
        await page.evaluate(() => {
          window.__lineLog = [];
          const region = document.querySelector('header [data-house-steps] [role="status"]');
          new MutationObserver(() => window.__lineLog.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
        });
        for (const which of ['undo', 'redo']) {
          await set(0.41);
          if (which === 'redo') {
            assert.equal((await page.evaluate(() => window.glowstack.send('undo', { step: window.glowstack.mine().undo_step }, { confirm: true }))).kind, 'done', 'undone, so a redo waits');
            await within(page, 'a redo offered', page.waitForFunction(() => !!window.glowstack.mine()?.redo_step));
          }
          const before = await page.evaluate(() => JSON.stringify([window.glowstack.mine()?.undo_step, window.glowstack.mine()?.redo_step]));
          await blur();
          await paused(page, async () => {
            const held = await commandAnswer(page, which, { hold: true });
            try {
              await page.keyboard.press(which === 'undo' ? 'Control+z' : 'Control+Shift+z');
              await held.arrived;
              // The server has done it: the screen's list has moved.
              await within(page, `${which}: done at the server, its answer held`, until(() => page.evaluate((b) => JSON.stringify([window.glowstack.mine()?.undo_step, window.glowstack.mine()?.redo_step]) !== b, before), 'the list moved'));
              await set(0.73);
              await page.evaluate(() => { window.__lineLog.length = 0; });
              await held.release();
            } finally {
              await held.stop();
            }
          }, { live: true });
          await page.keyboard.press('Control+Shift+z');
          await lineSays(/^Nothing to redo$/, `${which}: the next key, once the held answer was taken`);
          const log = await page.evaluate(() => window.__lineLog);
          assert.ok(!log.some((t) => /^(Undone|Redone): /.test(t)), `${which}: a late answer says nothing once this screen has changed again: ${JSON.stringify(log)}`);
        }
      }

      // FX11 review 1, M2: the commonest line, a whole-house dimmer change undone, at 1024 px: whole with 100% text; with
      // 130% text cut by the box's own ellipsis alone (no name in it to shorten), and its tip says it whole, as it does
      // whenever the words are in fact cut; whole, no tip. Words only: nothing to press.
      {
        const lineNow = () => page.evaluate(() => {
          const box = document.querySelector('header [data-house-steps]');
          const w = box.querySelector('[data-step-words]');
          return { said: box.querySelector('[role="status"]')?.textContent ?? '', shown: w.textContent, cut: w.scrollWidth > w.clientWidth + 1, tip: box.querySelector('[data-step-full]')?.textContent ?? null, presses: box.querySelectorAll('button, a, input, [tabindex]').length, width: Math.round(box.getBoundingClientRect().width) };
        });
        for (const [w, h, scale] of [[1024, 768, ''], [1024, 768, '130%'], [1440, 900, '']]) {
          await page.setViewportSize({ width: w, height: h });
          await page.evaluate((sc) => { document.documentElement.style.fontSize = sc; }, scale);
          const out = await page.evaluate(() => window.glowstack.send('dimmer.set', { zone: '', level: 0.38 }));
          assert.equal(out.kind, 'done', JSON.stringify(out));
          await within(page, 'the whole house set, shown', page.waitForFunction((r) => (window.glowstack.mine()?.undo_full ?? null) === r.undo_full && window.glowstack.v() >= r.v, out.reply));
          await blur();
          await page.keyboard.press('Control+z');
          const at = `${w} px${scale ? ` and ${scale}` : ''}`;
          await lineSays(/^Undone: The whole house set to \d+%$/, `the whole house's change undone, at ${at}`);
          const l = await lineNow();
          console.log(`FX11 review 1, M2: at ${at}, the line ${JSON.stringify(l)}`);
          assert.equal(l.presses, 0, 'the line: nothing to press');
          if (scale) assert.ok(l.cut && l.shown === l.said, `at ${at} the line is cut by its box alone: ${JSON.stringify(l)}`);
          if (l.cut || l.shown !== l.said) assert.equal(l.tip, l.said, `at ${at}, cut, its tip says it whole: ${JSON.stringify(l)}`);
          else assert.equal(l.tip, null, `at ${at}, whole: no tip`);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize({ width: 1440, height: 900 });
      }

      // Review 2, M2: the bar's sets are under the one hold. A row's edit waits; Discard, its answer held; the bar opened
      // and a look typed: no tryon.bar goes while the Discard is unanswered; answered, the reading goes once
      // (useBarTry.ts; its table, useBarTry.test.ts).
      {
        const bars = [];
        page.on('request', (rq) => { if (rq.url().endsWith('/api/ui/v1/do/tryon.bar')) bars.push(JSON.parse(rq.postData() ?? '{}')); });
        await page.locator(`[data-row-name="${second.id}"] button`).click();
        await page.waitForSelector(`[data-panel="settings"][data-subject="${second.id}"]`);
        const strip = page.locator('[data-panel="settings"] input[type=range]').first();
        await strip.focus();
        await page.keyboard.press(Number(await strip.inputValue()) > 10 ? 'ArrowLeft' : 'ArrowRight');
        await page.waitForFunction((id) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === id && (l.sets ?? []).length > 0), second.id);
        const clear = await commandAnswer(page, 'tryon.clear', { hold: true });
        const whileHeld = await paused(page, async () => {
          await page.getByRole('button', { name: 'Discard', exact: true }).click();
          await clear.arrived;
          const from = bars.length;
          await page.keyboard.press('Control+k');
          await page.locator('[data-command-bar] input').fill('hearth glow on porch');
          await page.clock.runFor(100); // the pacer's gap: had a step been let through, it would go now
          const during = bars.slice(from);
          await clear.release();
          return { during, from };
        }, { live: true });
        assert.deepEqual(whileHeld.during, [], 'no bar set while the Discard was unanswered');
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow'));
        assert.deepEqual(bars.slice(whileHeld.from).map((b) => b.look ?? (b.none ? 'none' : '?')), ['hearth-glow'], 'answered: the reading the bar has, once');
        assert.ok(!(await mine())?.tryon?.looks?.some((l) => l.edit === second.id), 'the Discard dropped the edit');
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
        await blur();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !/\/look\//.test(location.pathname));
      }

      // Review 2, S1: a look the bar left behind (its none never reached the server) has its own remove; a row's edit
      // waiting beside it stays.
      {
        await blur();
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth glow on porch');
        // The bar's last reading, on the Porch, is in the slot: the bar sends no more sets, so the next tryon.bar is the
        // none its close sends. (An earlier reading, Hearth glow on Everything, matches a name-only wait while the last
        // set is still paced or in flight; the intercept then took that set, the real none removed the bar's look, and
        // the wait below never ended: WP15's full run 2, forced once in WP9.)
        await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar && l.name === 'Hearth glow' && l.place?.name === 'Porch'));
        const lostNone = await commandAnswer(page, 'tryon.bar', { unsent: true });
        await page.keyboard.press('Escape');
        await lostNone.arrived;
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
        // Its outcome read, so a refusal (a stale press under load) is said as one, not as the wait below running out.
        const changed = await page.evaluate((id) => window.glowstack.send('tryon.change', { edit: id, settings: { brightness: 0.3 } }), second.id);
        assert.equal(changed.kind, 'done', `the row's change: ${JSON.stringify(changed)}`);
        await page.waitForFunction((id) => { const l = window.glowstack.mine()?.tryon?.looks ?? []; return l.some((x) => x.bar) && l.some((x) => x.edit === id); }, second.id);
        const remove = page.locator('[data-panel="settings"] [data-bar-leftover] button');
        await remove.waitFor();
        assert.match(await remove.innerText(), /^Remove Hearth glow, from the command bar$/);
        const dropped = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/do/tryon.drop'));
        await remove.click();
        assert.equal(JSON.parse((await dropped).postData() ?? '{}').item, 'b', 'the bar\'s look, by its item');
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.bar));
        assert.ok((await mine())?.tryon?.looks?.some((l) => l.edit === second.id), 'the row\'s edit stays');
        await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        await page.waitForFunction(() => !window.glowstack.mine()?.tryon);
      }

      // Review 1, M5: the Enter that confirms a text composition (an input method) is the composition's, not the bar's:
      // nothing is sent and the bar stays as it was; the ordinary Enter after it sends the reading once.
      const dimsBefore = sent.filter((c) => c === 'dimmer.set').length;
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await page.keyboard.type('dim house to 25%');
      await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 25%').waitFor();
      await page.locator('[data-command-bar] input').evaluate((el) => {
        el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
        el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }));
      });
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.equal(await page.locator('[data-command-panel] [data-bar-button] button[data-pending]').count(), 0, 'the composing Enter pressed nothing');
      assert.equal(await page.locator('[data-command-bar] input').inputValue(), 'dim house to 25%', 'the bar is as it was');
      await page.keyboard.press('Enter');
      await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      assert.equal(sent.filter((c) => c === 'dimmer.set').length - dimsBefore, 1, 'the ordinary Enter sent it, once');
      const dimUndone = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/do/undo'));
      await blur();
      await page.keyboard.press('Control+z');
      await dimUndone;

      // Review 1, M4: with the keyboard on the bar panel's own button, Ctrl K goes back to the field and Escape closes the
      // bar and gives the keyboard back to where it was before Ctrl K (the house's picture here), sending nothing.
      const opener = page.locator('[data-house] canvas');
      await opener.focus();
      const sentAtPanel = sent.length;
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await page.keyboard.type('dim house to 30%');
      const panelButton = page.locator('[data-command-panel] [data-bar-button] button');
      await page.locator('[data-command-panel] [data-reads]').getByText('Dim the whole house to 30%').waitFor();
      await panelButton.focus();
      await page.keyboard.press('Control+k');
      await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
      await panelButton.focus();
      await page.keyboard.press('Escape');
      await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      assert.equal(await opener.evaluate((e) => e === document.activeElement), true, 'the keyboard is back on the picture');
      assert.deepEqual(sent.slice(sentAtPanel).filter((c) => c !== 'tryon.bar'), [], 'nothing but the bar\'s own try-on (a dim tries nothing on) was sent');

      // Review 1, S1: on the busy site (a long "goes on top of" note), the bar's list keeps three whole rows clear of its
      // fade at 1440 and 1024 px, and the row the arrows reach is scrolled into view.
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForFunction((width) => document.documentElement.clientWidth === width, w);
        await page.keyboard.press('Control+k');
        await page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null);
        await page.keyboard.type('hearth on e');
        await page.locator('[data-command-panel] [role=option]').nth(3).waitFor();
        if (w === 1440) {
          // Review 2, N1: each place's row has the dots of what shows there now, hatched where it is not wired yet
          // (placeShows is bar.test.ts's): on the busy site a lit place and a place not wired yet are among these.
          const dots = await page.locator('[data-command-panel] [role=option] [data-dots]').evaluateAll((es) => es.map((e) => e.getAttribute('data-dots')));
          assert.equal(dots.length, await page.locator('[data-command-panel] [role=option]').count(), 'every place row has its dots');
          assert.ok(dots.includes('lit') && dots.includes('hatched'), `lit and hatched among ${dots}`);
        }
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.querySelectorAll('[data-command-panel] [role=option]')[3]?.getAttribute('aria-selected') === 'true');
        const list = await barList(page, `${w}×${h}`);
        assert.ok(list.whole >= 3, `${w}×${h}: ${list.whole} whole rows in the bar's list: ${JSON.stringify(list)}`);
        assert.equal(list.hi, true, `${w}×${h}: the highlighted row is in view, clear of the fade: ${JSON.stringify(list)}`);
        await page.keyboard.press('Escape');
        await page.locator('[data-command-panel]').waitFor({ state: 'detached' });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction(() => document.documentElement.clientWidth === 1440);

      // WP10, D5, and FX7's G: walking the strips on the house (walk.ts's step and wider are walk.test.ts's, the choice
      // choice.test.ts's; the table's house row keys.test.ts's): an arrow puts the keyboard on a strip, Enter on it is a
      // plain click (the strip alone, then the next rung), Shift Enter a Shift click (here, inside its chosen place,
      // the strip excepted, and again back in); Escape widens one rung of the strip's ladder at a time, then lets go
      // of it, then stops the walk.
      await page.locator('[data-house] canvas').focus();
      await page.keyboard.press('ArrowRight');
      const walked = page.locator('[data-walk]');
      await walked.waitFor();
      // S39 (FX2): the strip is read by the nearest named place that holds it; what Enter chooses is the strip (FX7).
      const [, placeName, chooses] = /^On a strip of (.*) · Enter chooses (.*) · Esc stops$/.exec(await walked.innerText()) ?? [];
      const named = (x) => x.ladder.findIndex((r) => !r.strip);
      const walkedStrip = site.strips.find((x) => x.ladder[named(x)]?.name === placeName && x.name === chooses);
      assert.ok(walkedStrip, `the walk names a place that holds the strip, and Enter chooses the strip: ${placeName}, ${chooses}`);
      const forIs = (p, what) => within(page, what, page.waitForFunction((w) => new URLSearchParams(location.search).get('for') === w, p));
      await page.keyboard.press('Enter');
      await forIs(walkedStrip.place, 'the walked strip chosen alone');
      await within(page, 'Looks for the walked strip', page.locator('#looks-title').getByText(`Looks for ${chooses}`).waitFor());
      const k = named(walkedStrip);
      await within(page, 'the walk says Enter now climbs', page.waitForFunction((w) => document.querySelector('[data-walk]')?.textContent?.includes(`Enter chooses ${w}`), walkedStrip.ladder[k].name));
      await page.keyboard.press('Enter');
      await forIs(walkedStrip.ladder[k].place, 'Enter again: the place it belongs to');
      await page.keyboard.press('Shift+Enter');
      await forIs(`${walkedStrip.ladder[k].place},!${walkedStrip.place}`, 'Shift Enter: the strip taken out of its place');
      await page.keyboard.press('Shift+Enter');
      await forIs(walkedStrip.ladder[k].place, 'Shift Enter again: back in');
      await page.keyboard.press('Escape');
      await within(page, 'the next rung chosen', page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, walkedStrip.ladder[k + 1].place));
      for (let i = k + 2; i < walkedStrip.ladder.length; i++) await page.keyboard.press('Escape');
      await page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, walkedStrip.ladder.at(-1).place);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !location.search.includes('for='));
      assert.equal(await walked.count(), 1, 'the walk goes on after the place is let go');
      // Review 1, M2: the walk has its own mark and never stands in for a choice. Nothing chosen (Escape past
      // Everything, and Shift Enter taking out the last strip): nothing is outlined chosen, the walked strip is pointed
      // at; the pointer over another strip takes the mark, and leaving the picture gives it back to the walk.
      const marks = () => page.evaluate(() => window.glowstack.house().marked());
      const walkLights = walkedStrip.last - walkedStrip.first + 1;
      await within(page, 'past Everything: nothing outlined chosen', page.waitForFunction((n) => { const m = window.glowstack.house().marked(); return m.chosen === 0 && m.highlight === n; }, walkLights)).catch(() => {});
      assert.deepEqual(await marks(), { chosen: 0, highlight: walkLights }, `past Everything: nothing outlined chosen, the walked strip ${walkedStrip.id} marked`);
      await page.keyboard.press('Enter');
      await forIs(walkedStrip.place, 'the strip again');
      await page.keyboard.press('Shift+Enter');
      await within(page, 'Shift Enter takes out the last', page.waitForFunction(() => !location.search.includes('for=')));
      assert.equal(await page.locator('[data-chosen-said]').innerText(), 'Nothing chosen');
      assert.deepEqual(await marks(), { chosen: 0, highlight: walkLights }, 'nothing outlined chosen; the walk keeps its own mark');
      const cbox = await page.locator('[data-house] canvas').boundingBox();
      const other = await page.evaluate((w) => { const h = window.glowstack.house(); return h.stripPoints().find((p) => p.strip !== w && h.pick(p.x, p.y)?.strip === p.strip) ?? null; }, site.strips.indexOf(walkedStrip));
      assert.ok(other, 'another strip on screen');
      const otherStrip = site.strips[other.strip];
      await page.mouse.move(cbox.x + other.x, cbox.y + other.y);
      await within(page, 'the pointer takes the mark from the walk', page.waitForFunction((n) => window.glowstack.house().marked().highlight === n, otherStrip.last - otherStrip.first + 1));
      assert.equal(await page.locator('[data-point-tag]').innerText(), `Click: ${otherStrip.name}`, 'and says the strip it outlines');
      await page.mouse.move(cbox.x + cbox.width / 2, cbox.y - 40);
      await within(page, 'the pointer gone, the walk\'s mark back', page.waitForFunction((n) => window.glowstack.house().marked().highlight === n, walkLights));
      await page.locator('[data-house] canvas').focus();
      await page.keyboard.press('Escape');
      await walked.waitFor({ state: 'detached' });
      // Review 3 of WP10, R3-M1: harness.mjs's paused keeps a live hold's page able to act. Inside a live hold, 4.1 s of
      // real time pass with the page's clock stopped (so the page sends no ping of its own), then a command is pressed:
      // it is admitted, its evidence kept fresh by the keep-alive. Without the keep-alive the server refuses it stale
      // (its deadline, commandMaxAge, is 4 s of the server's real time). This read alone waits on the real clock, once,
      // because the server's real deadline is the thing under test; nothing else may.
      {
        const pressedLate = await paused(page, async () => {
          await new Promise((ok) => setTimeout(ok, 4100));
          return page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        }, { live: true });
        assert.equal(pressedLate.kind, 'done', `a press 4.1 s into a live hold is admitted: ${JSON.stringify(pressedLate)}`);
      }

      // The one refusal planted for M1, and the bar's none planted unsent for review 2's S1, as the browser logs them;
      // FX2's own, each where its scenario made it (planted); and nothing else.
      const logged = [...seen.errors];
      for (const command of planted) {
        const at = logged.findIndex((e) => e.startsWith('http 409: ') && e.endsWith(`/do/${command}`));
        assert.ok(at >= 0, `the planted refusal of ${command} is logged`);
        logged.splice(at, 1);
      }
      assert.deepEqual(logged.filter((e) => !/^(http 409: .*\/do\/tryon\.(change|start|add)|console: Failed to load resource: the server responded with a status of 409 \(Conflict\)|failed: .*\/do\/tryon\.bar net::ERR_FAILED|console: Failed to load resource: net::ERR_FAILED)$/.test(e)), [], 'no error on the page but the planted refusals');
    } finally {
      await ctx.close();
    }
  });

  // WP5's settings screens of a look that is on, on a phone, once: the screens wire what unit tests hold
  // (kit/gesture.ts, api/sender.ts, phone/settings/visit.ts, kit/settings.ts, kit/seeThrough.ts) and
  // what /kit's reads show of each control (kit.test.mjs, settingKinds), to the house: the site document
  // refused and Try again (review 1, S2); the house's value shown, a key's step sent, a change from
  // elsewhere shown, a refusal said at its control with the house's value (review 2, R1); Color's swatch on
  // its own screen; lights at the renderer's pitch (review 1, M6); See-through's row following a blend
  // changed elsewhere (review 1, M5); and the whole visit one step of the phone's Undo (review 1, M3).
  // Decision 31: one subject per instance. The walk is generated from the route table: every phone route with an id
  // (a param, or ?item=) is loaded on one id, a control under its screen taken, and the route changed to another id
  // by history (pushState and popstate, the router's own path): the control is disconnected (another subject is
  // another instance), the screen's heading is the one a fresh load of the other id shows, and a look's or a
  // sentence's screen shows the other one's name. Then review 8's own schedule (M1, phone-route.json): a press held
  // on Adjust of one look across the change to another, and a fresh press after: every command names the look its
  // control named when pressed.
  k2.test('decision 31: every phone route with an id is a new instance on another id; a press held across the change sends nothing to the other look', { skip }, async () => {
    const url = k2.gs.url;
    const { ctx, page } = await phone();
    const seen = watch(page);
    try {
      const siteDoc = await (await fetch(url + '/api/ui/v1/site')).json();
      const layersNow = (await (await fetch(url + '/api/v1/layers')).json()).layers;
      const [la, lb] = layersNow.slice(0, 2).map((l) => l.id);
      const strips = (siteDoc.strips ?? []).filter((x) => x.last >= x.first);
      const places = [...new Set(strips.map((x) => x.place))].slice(0, 2);
      // A try-on of two sentences, for the routes that name an item.
      await goto(page, `${url}/v2/`);
      await live(page);
      const library = (await (await fetch(url + '/api/v1/presets')).json()).presets;
      await page.evaluate(async ([a, b]) => {
        await window.glowstack.send('tryon.start', { look: a });
        await window.glowstack.send('tryon.add', { look: b });
      }, [library[0].id, library[1].id]);
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.length === 2);
      const [ia, ib] = await page.evaluate(() => window.glowstack.mine().tryon.looks.map((l) => l.item));
      // Two lights on strips of two places, so the light's screen resolves two places.
      const otherPlace = strips.find((x) => x.place !== strips[0].place);
      const ids = { look: [la, lb], place: places, pixel: [String(strips[0].first), String(otherPlace.first)], strip: [strips[0].id, strips[1].id], item: [ia, ib] };
      // The phone's routes with an id, but those it does not build (a placeholder, no control) and the desk's jobs. A
      // place's and a light's screen keep their house picture across a change of place (P5): what is read there is
      // the part that owns the actions, under the place's subject (decision 31's addendum, item 1).
      // Health's detail (its row's Expected to be off) is walked in workshop.test.mjs, on a server with a controller
      // stopped, where the switch is drawn; a view sends nothing (the house in a view, the wiring's lists).
      const NOT_BUILT = new Set(['health', 'view']);
      const walked = ROUTES.filter((r) => r.phone && r.phone !== 'deskJob' && !r.bare && !NOT_BUILT.has(r.name) && (Object.keys(r.params ?? {}).length > 0 || (r.query ?? []).includes('item')));
      assert.ok(walked.length >= 14, `routes walked: ${walked.map((r) => r.name)}`);
      const pathFor = (r, which) => {
        let p = r.path;
        for (const [name] of Object.entries(r.params ?? {})) p = p.replace(`:${name}`, ids[name === 'look' ? 'look' : name][which]);
        const q = new URLSearchParams();
        if ((r.query ?? []).includes('item')) q.set('item', ids.item[which]);
        if ((r.query ?? []).includes('name')) q.set('name', 'see-through');
        return `/v2/${p}${q.size ? `?${q}` : ''}`;
      };
      const settled = () => page.waitForFunction(() => window.glowstack.ready(), null, { timeout: 15_000 }).catch(() => {});
      // The screen: a sheet (a native dialog, open) over what it is opened on, or else the main screen.
      const heading = () => page.evaluate(() => (document.querySelector('dialog[open] h2, dialog[open] h1, [role="dialog"] h2, main h1')?.textContent ?? '').trim());
      // What it says, its labels included (Eyes up names its look in its controls' labels, not in text).
      // A sheet with the screen under it: Stays on and For how long do not repeat the look's name; the screen they
      // are opened over does.
      const main = () => page.evaluate(() =>
        [document.querySelector('dialog[open], [role="dialog"]'), document.querySelector('main')]
          .filter(Boolean)
          .flatMap((root) => [root.innerText, ...[...root.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label'))])
          .join('\n'),
      );
      // A control of the screen: in a sheet, its first choice or button; on a screen, its first slider, choice or
      // field, or else its last button (the shell's own Close is first).
      const control = () => page.evaluateHandle(() => {
        const root = document.querySelector('dialog[open], [role="dialog"]') ?? document.querySelector('main');
        if (!root) return null;
        const part = root.querySelector('[data-place-actions]') ?? root; // a place's: the part that owns its actions
        return part.querySelector('[role="slider"], [role="radio"], input, [role="switch"]') ?? [...part.querySelectorAll('button, a[href]')].at(-1) ?? null;
      });
      const nameOf = {};
      for (const which of [0, 1]) {
        await goto(page, `${url}/v2/look/${ids.look[which]}`);
        await settled();
        nameOf[ids.look[which]] = await heading();
      }
      for (const which of [0, 1]) nameOf[ids.item[which]] = await page.evaluate((i) => window.glowstack.mine().tryon.looks.find((l) => l.item === i)?.name, ids.item[which]);
      const problems = [];
      for (const r of walked) {
        const [a, b] = [pathFor(r, 0), pathFor(r, 1)];
        await goto(page, url + b);
        await settled();
        const freshB = await heading();
        await goto(page, url + a);
        await settled();
        const handle = await control();
        if (!(await handle.evaluate((e) => !!e))) {
          problems.push(`${r.name}: no control on ${a}`);
          continue;
        }
        await page.evaluate((to) => {
          history.pushState(null, '', to);
          dispatchEvent(new PopStateEvent('popstate'));
        }, b);
        await settled();
        if (await handle.evaluate((e) => e.isConnected)) problems.push(`${r.name}: the control on ${a} is still in the document on ${b}: the same instance`);
        if ((await heading()) !== freshB) problems.push(`${r.name}: on ${b} by history the heading is ${JSON.stringify(await heading())}, a fresh load's ${JSON.stringify(freshB)}`);
        const subjectName = r.params?.look ? nameOf[ids.look[1]] : (r.query ?? []).includes('item') ? nameOf[ids.item[1]] : null;
        if (subjectName && !(await main()).includes(subjectName)) problems.push(`${r.name}: ${b} by history does not name ${subjectName}`);
      }
      assert.deepEqual(problems, [], `the walk over ${walked.map((r) => r.name).join(', ')}`);

      // K2 review 1, M1, the reviewer's schedule: Space held on a place's White, the address changed to another place,
      // Space let go: the button was the first place's, and nothing is sent to the second (nor to the first once its
      // button is gone).
      const sentTo = [];
      const onSent = (r) => r.method() === 'POST' && /\/do\/(quick_light|tryon\.change)$/.test(r.url()) && sentTo.push({ url: r.url().split('/').pop(), body: JSON.parse(r.postData()) });
      page.on('request', onSent);
      const placeName = (id) => siteDoc.places?.find((p) => p.id === id)?.name ?? strips.find((x) => x.place === id)?.name ?? id;
      await goto(page, `${url}/v2/place/${places[0]}`);
      await live(page);
      const white = page.getByRole('button', { name: `White on ${placeName(places[0])}` });
      await white.focus();
      const whiteEl = await white.elementHandle();
      await page.keyboard.down('Space');
      await page.evaluate((to) => {
        history.pushState(null, '', to);
        dispatchEvent(new PopStateEvent('popstate'));
      }, `/v2/place/${places[1]}`);
      await page.getByRole('button', { name: `White on ${placeName(places[1])}` }).waitFor();
      assert.equal(await whiteEl.evaluate((e) => e.isConnected), false, "the first place's White is gone once the second place is shown");
      await page.keyboard.up('Space');
      // K2 review 1, M2, the reviewer's schedule: For how long with no item named (the first sentence, resolved), a time
      // typed for it, the first sentence dropped, then Until then: the sheet is the second sentence's now, a new one,
      // and the time typed for the first is sent to nobody.
      await goto(page, `${url}/v2/try/time`);
      await live(page);
      const field = page.getByLabel(/^Until/).first();
      await field.waitFor();
      await field.fill('23:47');
      const fieldEl = await field.elementHandle();
      await page.evaluate((i) => window.glowstack.send('tryon.drop', { item: i }), ia);
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.length === 1);
      await page.waitForFunction((el) => !el.isConnected, fieldEl);
      // K2b, item 6: the keyboard was in the field the remount took; it lands on the sheet's heading, not on the page.
      await page.waitForFunction(() => document.activeElement?.matches('h1, h2, [data-heading]'));
      await page.getByRole('button', { name: 'Keep it on until this time' }).click();
      // The page's own request after what came before it: the end of a read of what the page sent.
      const mark = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?k2-sheets'));
      await page.evaluate(() => fetch('/api/ui/v1/site?k2-sheets'));
      await mark;
      page.off('request', onSent);
      assert.deepEqual(sentTo.filter((x) => x.url === 'quick_light'), [], `the held White sent nothing: ${JSON.stringify(sentTo)}`);
      assert.deepEqual(sentTo.filter((x) => x.url === 'tryon.change' && x.body.lifetime?.at === '23:47'), [], `the time typed for the first sentence went nowhere: ${JSON.stringify(sentTo)}`);

      // K2b, item 1 (review 2, M3: save-library-destination.json): Save the changes to a sentence's library look, a name
      // typed, Space held on Save, the same sentence's look swapped to another library look by a link, Space let go: the
      // save names the look it named when pressed (or is refused by its version); the other look is never written.
      const saves = [];
      const onSave = (r) => r.method() === 'POST' && r.url().endsWith('/do/looks.save') && saves.push(JSON.parse(r.postData()));
      page.on('request', onSave);
      await page.evaluate(async (first) => {
        await window.glowstack.send('tryon.clear', {});
        await window.glowstack.send('tryon.start', { look: first });
      }, library[0].id);
      await goto(page, `${url}/v2/try`);
      await live(page);
      await page.getByRole('button', { name: `More for ${library[0].name}`, exact: true }).click();
      await page.getByRole('menuitem', { name: new RegExp(`^Save the changes to ${library[0].name}`) }).click();
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Draft for the first');
      const save = page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true });
      await save.focus();
      await page.keyboard.down('Space');
      await page.evaluate((to) => {
        history.pushState(null, '', to);
        dispatchEvent(new PopStateEvent('popstate'));
      }, `/v2/try?look=${library[1].id}&swap=1`);
      await page.waitForFunction((l) => window.glowstack.mine()?.tryon?.looks?.[0]?.look === l, library[1].id);
      await page.keyboard.up('Space');
      const saveMark = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?k2b-save'));
      await page.evaluate(() => fetch('/api/ui/v1/site?k2b-save'));
      await saveMark;
      page.off('request', onSave);
      assert.deepEqual(saves.filter((x) => x.replace === library[1].id), [], `nothing was saved over the look swapped in: ${JSON.stringify(saves)}`);
      const after = (await (await fetch(url + '/api/v1/presets')).json()).presets.find((l) => l.id === library[1].id);
      assert.equal(after?.name, library[1].name, 'the look swapped in keeps its name in Looks');

      // Review 8's schedule: a press held on Adjust of one look, the route changed to another by history, the press's
      // move and lift, then a fresh press on the other look's control. Which side of the change a command is on is the
      // page's to say, not this driver's (K2 review 1, M4): each look.change is recorded in the page as it is sent,
      // with whether the old control was still in the document then. While it is, the screen still shows the first
      // look and a step of the held press may rightly go to it (decision 31, item 5); once it is gone, nothing of that
      // press may go anywhere, and only the fresh press sends, to the look now shown.
      await ctx.addInitScript(() => {
        const real = window.fetch;
        window.__k2posts = [];
        window.fetch = function (input, init) {
          if (String(input).endsWith('/do/look.change')) {
            let look = null;
            let v = null;
            try {
              const body = JSON.parse(String(init?.body ?? '{}'));
              look = body.look;
              v = body.settings?.brightness ?? null;
            } catch {}
            const old = window.__k2old;
            window.__k2posts.push({ look, v, when: window.__k2fresh ? 'fresh' : old === undefined ? 'before' : old.isConnected ? 'old shown' : 'old gone' });
            window.__k2open = (window.__k2open ?? 0) + 1;
            const done = () => (window.__k2open -= 1);
            const sent = real.apply(this, arguments);
            sent.then(done, done);
            return sent;
          }
          return real.apply(this, arguments);
        };
      });
      await goto(page, `${url}/v2/look/${la}`);
      await live(page);
      await page.locator('main input[type=range]').first().waitFor();
      const strip = (type, at, id) => page.evaluate(([type, at, id]) => {
        const input = document.querySelector('main input[type=range]');
        const r = input.getBoundingClientRect();
        input.parentElement.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'mouse', isPrimary: id === 7, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 }));
      }, [type, at, id]);
      const first = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change'));
      first.catch(() => {}); // awaited below; a failure before then is the one reported
      await strip('pointerdown', 0.4, 7);
      await strip('pointermove', 0.45, 7);
      await (await first).finished();
      // The old control, marked in the page, then the route changed: the page's own record says what was sent while
      // it was shown, and what after it was gone.
      await page.evaluate((to) => {
        window.__k2old = document.querySelector('main input[type=range]');
        history.pushState(null, '', to);
        dispatchEvent(new PopStateEvent('popstate'));
      }, `/v2/look/${lb}`);
      await page.locator('main h1', { hasText: nameOf[lb] }).waitFor();
      assert.equal(await page.evaluate(() => window.__k2old.isConnected), false, 'the old control is gone once the other look is shown');
      await strip('pointermove', 0.2, 7);
      await strip('pointerup', 0.2, 7);
      const fresh = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change'));
      fresh.catch(() => {});
      await page.locator('main input[type=range]').first().waitFor();
      await page.evaluate(() => (window.__k2fresh = true));
      await strip('pointerdown', 0.8, 8);
      await strip('pointerup', 0.8, 8);
      await (await fresh).finished();
      const posts = await page.evaluate(() => window.__k2posts);
      const wrong = posts.filter((p) => (p.when === 'fresh' ? p.look !== lb : p.when === 'old gone' ? true : p.look !== la));
      assert.deepEqual(wrong, [], `while the first look was shown its press named it; once its control was gone nothing of it was sent; the fresh press named the other: ${JSON.stringify(posts)}`);
      assert.ok(posts.some((p) => p.when === 'fresh' && p.look === lb), `the fresh press reached the other look: ${JSON.stringify(posts)}`);

      // K2b, item 3 (review 2, M4: phone-escape.json): on Adjust, a brightness drag, a native Escape, then the drag's move
      // and lift: the owner ended the press at the Escape, and nothing more is sent. The Escape is pressed once the
      // drag's work so far is settled: something of it sent, nothing unanswered, and the last value sent the one the
      // strip shows. That is one request or two: the pacer keeps its last send across gestures, so a down and a move
      // within its gap of the previous send are one (FX1 review 1, M2: a count of two waited forever on that legal
      // schedule, which failed a landing run). Fixed here, on K2b's read, by the thread that held the diagnosis.
      const beforeDrag = (await page.evaluate(() => window.__k2posts)).length;
      await strip('pointerdown', 0.3, 9);
      await strip('pointermove', 0.35, 9);
      await page.waitForFunction((n) => {
        const mine = window.__k2posts.slice(n);
        const shown = Number(document.querySelector('main input[type=range]')?.value);
        return mine.length > 0 && window.__k2open === 0 && Math.round((mine.at(-1).v ?? -1) * 100) === Math.round(shown);
      }, beforeDrag);
      const atEscape = (await page.evaluate(() => window.__k2posts)).length;
      await page.keyboard.press('Escape');
      await strip('pointermove', 0.7, 9);
      await strip('pointerup', 0.7, 9);
      const escMark = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?k2b-escape'));
      await page.evaluate(() => fetch('/api/ui/v1/site?k2b-escape'));
      await escMark;
      assert.deepEqual((await page.evaluate(() => window.__k2posts)).slice(atEscape), [], 'nothing sent after the Escape');
      assert.deepEqual(seen.errors.filter((e) => !/status of 4\d\d|http 4\d\d/.test(e)), [], 'no error on the page');
    } finally {
      await ctx.close();
    }
  });

  // K2b, item 8 (E-private's finding): on a phone's try-on opened by a link, from the try-on's arrival on the socket
  // until the seed's replacing tryon.start is answered, the lock holds (waiting for the end, app/lock.ts). Every
  // control it disables says its reason: the top bar's Leave, the raise and Put on included, which sit outside the
  // sentences' block (they share its line, ShareReason). The page is held in that window by the harness (the start's
  // answer held, its clock stopped, live), and each control the lock disables is read for its description.
  // K2c, after K2b review 1, M2: on the phone (no dispatcher), a key held on one dimmer and the keyboard moved to another
  // without its key-up: the repeat sends nothing, for the second or the first; and A to B to A before the repeat: nothing.
  // The rule is the kit's, at the document, before the native range steps (kit/heldKey.ts, listenHeld). Read from what
  // the page sent (dimmer.set), each fresh press's own send answered first.
  k2.test('K2c, M2: a held key on the phone ends with a focus change: on another dimmer, and after A to B to A, nothing is sent', { skip }, async () => {
    const url = k2.gs.url;
    const { ctx, page } = await phone();
    try {
      const posts = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' && r.url().endsWith('/do/dimmer.set')) posts.push(JSON.parse(r.postData()));
      });
      await goto(page, `${url}/v2/dimmers`);
      await live(page);
      const sliders = page.getByRole('slider', { name: / dimmer$/ });
      await within(page, 'the dimmers drawn', sliders.nth(2).waitFor());
      const names = (await sliders.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))).filter((n) => n !== 'Whole house dimmer');
      const a = page.getByRole('slider', { name: names[0], exact: true });
      const b = page.getByRole('slider', { name: names[1], exact: true });
      const mark = async (tag) => {
        const seen = page.waitForRequest((r) => r.url().endsWith(`/api/ui/v1/site?${tag}`));
        await page.evaluate((t) => fetch(`/api/ui/v1/site?${t}`), tag);
        await within(page, `the page's own mark (${tag}) after what came before it`, seen);
      };
      /** A fresh ArrowLeft on el, its send answered: the held sequence begins there. */
      const fresh = async (el) => {
        await el.focus();
        const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/dimmer.set'));
        await page.keyboard.down('ArrowLeft');
        await within(page, "the fresh press's dimmer.set answered", sent);
      };

      // Another control: held on A, the keyboard to B, the repeat.
      await fresh(a);
      const bWas = await b.inputValue();
      let at = posts.length;
      await b.focus();
      await page.keyboard.down('ArrowLeft'); // held: a repeat
      await page.keyboard.up('ArrowLeft');
      await mark('k2c-held-b');
      assert.deepEqual(posts.slice(at), [], `the repeat on another dimmer sent nothing: ${JSON.stringify(posts.slice(at))}`);
      assert.equal(await b.inputValue(), bWas, 'and did not step it');

      // A to B to A before the repeat.
      await fresh(a);
      const aWas = await a.inputValue();
      at = posts.length;
      await b.focus();
      await a.focus();
      await page.keyboard.down('ArrowLeft'); // held: a repeat, back on A
      await page.keyboard.up('ArrowLeft');
      await mark('k2c-held-aba');
      assert.deepEqual(posts.slice(at), [], `the repeat after A, B, A sent nothing: ${JSON.stringify(posts.slice(at))}`);
      assert.equal(await a.inputValue(), aWas, 'and did not step A');

      // A fresh press still steps and sends.
      at = posts.length;
      await fresh(a);
      await page.keyboard.up('ArrowLeft');
      assert.equal(posts.slice(at).length, 1, 'a fresh press sends');
    } finally {
      await ctx.close();
    }
  });

  k2.test('K2b: every control the try-on lock disables says the lock\'s reason while a link\'s start is unanswered', { skip }, async () => {
    const url = k2.gs.url;
    execFileSync(glowctlBin(), ['--server', url, 'bri', '0'], { stdio: ['ignore', 'ignore', 'inherit'] }); // a dark house: the raise is drawn
    const { ctx, page } = await phone();
    await ctx.clock.install(); // the page's clock, so the window can be held (paused)
    try {
      const library = (await (await fetch(url + '/api/v1/presets')).json()).presets;
      const siteDoc = await (await fetch(url + '/api/ui/v1/site')).json();
      const place = siteDoc.places?.[0]?.id ?? siteDoc.strips[0].place;
      // The try-on screen is a lazy part of the phone (PhoneShell, later): its first render in a document can suspend,
      // and React shows suspended content on a timer, which the stopped clock below never runs: the seed would never
      // be sent (K2b review 1, M4). So it is committed once in this document with the clock running (Nothing is being
      // tried on), and left for Tonight in the same document, before the clock stops; then nothing the window needs
      // waits on the page's time. Each wait is bounded and names what it waited for (within, harness.mjs).
      await goto(page, `${url}/v2/try`);
      await live(page);
      await within(page, 'the try-on screen committed once, the clock running', page.getByRole('heading', { name: 'Nothing is being tried on' }).waitFor());
      await page.evaluate(() => {
        history.pushState(null, '', '/v2/');
        dispatchEvent(new PopStateEvent('popstate'));
      });
      await live(page);
      const start = await commandAnswer(page, 'tryon.start', { hold: true });
      const read = await paused(page, async () => {
        await page.evaluate((to) => {
          history.pushState(null, '', to);
          dispatchEvent(new PopStateEvent('popstate'));
        }, `/v2/try?look=${library[0].id}&on=${place}`);
        await start.arrived;
        await within(page, "the seed's try-on on the socket, its start unanswered", page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.length === 1));
        await within(page, "the try-on's Leave drawn", page.getByRole('button', { name: 'Leave, and drop the try-on' }).waitFor());
        const out = await page.evaluate(() =>
          [...document.querySelectorAll('main button, main [role="slider"], main input')]
            .filter((e) => e.disabled || e.getAttribute('aria-disabled') === 'true')
            .map((e) => ({
              name: e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 40),
              says: (e.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim(),
            })),
        );
        await start.release();
        return out;
      }, { live: true });
      const names = read.map((r) => r.name);
      assert.ok(names.some((n) => /^Leave, and drop the try-on/.test(n)), `the Leave is disabled by the lock: ${JSON.stringify(read)}`);
      assert.ok(names.some((n) => /^Raise/.test(n)), `the raise is disabled by the lock: ${JSON.stringify(read)}`);
      assert.ok(names.some((n) => /^Put /.test(n)), `Put on is disabled by the lock: ${JSON.stringify(read)}`);
      const silent = read.filter((r) => !r.says);
      assert.deepEqual(silent, [], `every control disabled while the start is unanswered says why: ${JSON.stringify(read)}`);
      for (const r of read.filter((x) => /^(Leave|Raise|Put )/.test(x.name))) assert.match(r.says, /Wait a moment: this screen's try-on is being started or discarded\./, `${r.name} says the lock's reason`);

      // K2b review 1, S2: the window before the seed reaches the server (the request held unsent): the screen has no
      // try-on yet, and the Leave, disabled by the lock, says why there too.
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      // The read below asks that the page holds no try-on: the clear's state first (T-puton).
      await within(page, 'the page holds no try-on after the clear', page.waitForFunction(() => !window.glowstack.mine()?.tryon));
      await page.evaluate(() => {
        history.pushState(null, '', '/v2/');
        dispatchEvent(new PopStateEvent('popstate'));
      });
      await live(page);
      const unsent = await commandAnswer(page, 'tryon.start', { unsent: true, hold: true });
      const before = await paused(page, async () => {
        await page.evaluate((to) => {
          history.pushState(null, '', to);
          dispatchEvent(new PopStateEvent('popstate'));
        }, `/v2/try?look=${library[0].id}&on=${place}`);
        await unsent.arrived;
        await within(page, "the try-on's Leave drawn, the seed not yet at the server", page.getByRole('button', { name: 'Leave, and drop the try-on' }).waitFor());
        const out = await page.evaluate(() =>
          [...document.querySelectorAll('main button, main [role="slider"], main input')]
            .filter((e) => e.disabled || e.getAttribute('aria-disabled') === 'true')
            .map((e) => ({
              name: e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 40),
              tryon: window.glowstack.mine()?.tryon ?? null,
              says: (e.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim(),
            })),
        );
        await unsent.release();
        return out;
      }, { live: true });
      assert.ok(before.some((r) => /^Leave, and drop the try-on/.test(r.name) && r.tryon === null), `before the seed's try-on, the Leave is disabled by the lock: ${JSON.stringify(before)}`);
      assert.deepEqual(before.filter((r) => !r.says), [], `before the seed's try-on, every disabled control says why: ${JSON.stringify(before)}`);

      // The desk, the same window: the panel's sentence tokens (its place) say it too.
      const desk = await browser.newContext(VIEWPORTS[1]);
      await desk.clock.install();
      const dp = await desk.newPage();
      try {
        await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        await goto(dp, `${url}/v2/`);
        await live(dp);
        const deskStart = await commandAnswer(dp, 'tryon.start', { hold: true });
        const deskRead = await paused(dp, async () => {
          await dp.evaluate((to) => {
            history.pushState(null, '', to);
            dispatchEvent(new PopStateEvent('popstate'));
          }, `/v2/try?look=${library[0].id}&on=${place}`);
          await deskStart.arrived;
          // The studio is loaded at /v2/ and its panel is not lazy: nothing here waits on a first lazy render.
          await within(dp, "the panel's place token drawn, the start unanswered", dp.locator('[data-panel="settings"] [data-part="place"]').waitFor());
          const out = await dp.evaluate(() =>
            [...document.querySelectorAll('[data-panel="settings"] button, [data-panel="settings"] [role="slider"], [data-panel="settings"] input')]
              .filter((e) => e.disabled || e.getAttribute('aria-disabled') === 'true')
              .map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 40), says: (e.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim() })),
          );
          await deskStart.release();
          return out;
        }, { live: true });
        assert.deepEqual(deskRead.filter((r) => !r.says), [], `at a desk, every control the lock disables says why: ${JSON.stringify(deskRead)}`);
        assert.ok(deskRead.length > 0, `the panel's controls are disabled by the lock: ${JSON.stringify(deskRead)}`);
      } finally {
        await desk.close();
      }
    } finally {
      await ctx.close();
      execFileSync(glowctlBin(), ['--server', url, 'bri', '1'], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
  });

  y2.test("a look's settings on a phone: from the house, to the house, and the visit one undo", { skip }, async () => {
    const api = async (method, path, body) => {
      const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!r.ok) throw new Error(`${method} ${path}: ${await r.text()}`);
      return r.status === 204 ? {} : r.json();
    };
    const { id } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000', brightness: 0.5 } });
    const params = async () => (await layers()).find((l) => l.id === id).params;
    const { ctx, page } = await phone();
    // The page's clock, running as real time does, so the abandoned drag below is read with it stopped (paused).
    await ctx.clock.install();
    const seen = watch(page);
    // answered(press) presses, then waits for the page's own look.change to be answered and its body read. The
    // house has the value as soon as the server commits, before the page has read the reply, so a full page
    // load made once the house shows it can cut that request off (net::ERR_ABORTED): every press here that a
    // goto follows waits for its own reply first.
    const answered = async (press) => {
      const reply = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/do/look.change'));
      await press();
      await (await reply).finished();
    };
    const busyChange = { refuse: { code: 'busy', text: 'Another change to this look is still being made.' } };
    try {
      // The site document refused: the screen says so, and comes with Try again.
      // Brightness, the look's main settings and See-through are Adjust's (WP6); More settings has the rest.
      await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
      await goto(page, `${gs.url}/v2/look/${id}`);
      await page.getByText("The house's settings could not be read").waitFor();
      await page.unroute('**/api/ui/v1/site*');
      await page.getByRole('button', { name: 'Try again' }).click();
      const bright = page.getByRole('slider', { name: 'Brightness of Solid', exact: true });
      await bright.waitFor();
      await live(page);
      const says = () => bright.getAttribute('aria-valuetext');
      assert.match(await says(), /^50 percent/, "the house's brightness");
      // A key's step goes to the house; then Color's swatch, on its own screen.
      await bright.focus();
      await answered(() => page.keyboard.press('ArrowRight'));
      await until(async () => (await params()).brightness === 0.51, 'brightness 51% on the house');
      await page.getByRole('button', { name: 'Any color: the wheel' }).click();
      await page.locator('main h1', { hasText: 'Color' }).waitFor();
      await answered(() => page.getByRole('radio', { name: 'Green' }).click());
      await until(async () => (await params()).color === '#00ff40', 'green on the house');
      // The visit is one step: on Tonight, the phone's Undo takes back both.
      await page.getByRole('button', { name: 'Close' }).click();
      await bright.waitFor();
      await goto(page, `${gs.url}/v2/`);
      // FX11: a phone has no Undo, but its session keeps the visit as one step (the server's undo list, unchanged):
      // the session's own undo of its newest step, sent by the page's command path, restores both.
      await live(page);
      await page.waitForFunction(() => window.glowstack.mine()?.undo_step);
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo on Tonight after a visit');
      assert.equal((await page.evaluate(() => window.glowstack.send('undo', { step: window.glowstack.mine()?.undo_step ?? '' }))).kind, 'done', 'the session\'s undo');
      await until(async () => {
        const p = await params();
        return p.color === '#ff0000' && p.brightness === 0.5;
      }, 'one undo restores the color and the brightness');

      // A second visit: a change from elsewhere shows; a refusal is said at its control, which shows the house's value.
      await goto(page, `${gs.url}/v2/look/${id}`);
      await bright.waitFor();
      await live(page);
      await api('PATCH', `/api/v1/layers/${id}`, { params: { brightness: 0.4 } });
      await until(async () => /^40 percent/.test(await says()), 'a change from elsewhere shows');
      const refusing = await commandAnswer(page, 'look.change', busyChange, { times: 0 });
      await bright.focus();
      await page.keyboard.press('ArrowRight');
      // Said where the change was made, and in the phone's dock as well (FX1c, PT20): read in the screen's own place.
      await page.locator('#main').getByText('Another change to this look is still being made.').waitFor();
      await until(async () => /^40 percent/.test(await says()), "refused: the house's value shows");
      await refusing.stop();
      // A drag abandoned while its next step waits behind the command in flight (review 4, M1): its first
      // step's reply is held; the pacer hands the next to the queue; the window blurs. The strip shows
      // the house's value, and when the held reply comes nothing more is sent (sender.test.ts holds
      // the rule, with the real queue; this is the screen wiring it).
      const posts = [];
      const post = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && posts.push(JSON.parse(r.postData() ?? '{}').settings);
      page.on('request', post);
      // A refusal the server never saw, given on release (harness.mjs, commandAnswer).
      await bright.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const b = await bright.boundingBox();
      const y = b.y + b.height / 2;
      const held = await commandAnswer(page, 'look.change', { hold: true, refuse: { code: 'busy', text: 'Held, then refused.' } }, { times: 0 });
      await paused(page, async () => {
        await page.mouse.move(b.x + b.width * 0.25, y);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width * 0.75, y, { steps: 3 });
        await page.clock.runFor(100); // the pacer hands the last step on: it waits behind the first
        await page.evaluate(() => dispatchEvent(new Event('blur')));
        await page.clock.runFor(1); // the blur ends the gesture at once (decision 27); the clock moved on anyway
        await until(async () => /^40 percent/.test(await says()), "the abandoned drag shows the house's value");
        await page.mouse.up();
        assert.equal(posts.length, 1, 'only the first step was sent');
        await held.release();
        await page.locator('#main').getByText('Held, then refused.').waitFor();
      }, { live: true });
      page.off('request', post);
      await held.stop();
      assert.equal(posts.length, 1, `nothing sent after the held reply: ${JSON.stringify(posts)}`);
      assert.equal((await params()).brightness, 0.4, 'and the house keeps its value');
      // 60 lights typed on Porch, of mixed pitches, is what the renderer reads as 60: 0.625 m at its 96 a meter.
      await page.getByRole('button', { name: /^More settings/ }).click();
      await page.locator('main h1', { hasText: 'More settings' }).waitFor();
      const offset = page.locator('[data-setting="offset"]');
      await offset.getByRole('radio', { name: /lights$/ }).click();
      await offset.getByRole('button', { name: 'Type it in lights' }).click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('60');
      await answered(() => page.keyboard.press('Enter'));
      await until(async () => (await params()).offset !== undefined, 'the offset is written');
      const written = (await params()).offset;
      const m = /^([\d.]+) (m|px)/.exec(written);
      const meters = m && (m[2] === 'px' ? Number(m[1]) / 96 : Number(m[1]));
      assert.ok(m && Math.abs(meters - 60 / 96) < 1e-3, `60 lights wrote ${written}, not 0.625 m`);
      // See-through follows a blend changed elsewhere (its row is Adjust's).
      await page.getByRole('button', { name: 'Close' }).click();
      await bright.waitFor();
      await page.getByRole('button', { name: /^See-through/ }).click();
      await page.locator('main h1', { hasText: 'See-through' }).waitFor();
      await api('PATCH', `/api/v1/layers/${id}`, { params: { blend: 'add', opacity: 0.7 } });
      await page.getByRole('radio', { name: /^Adds its light/, checked: true }).waitFor();
      // A look whose palette is its own stops (review 4, N1): its row shows its strip and a plain name, the
      // palette list offers the named ones, and a named one chosen, then undone, gives back the exact stops
      // (settings.test.ts holds the read).
      const OWN = [[0, '#401000'], [0.5, '#ff6a00'], [1, '#ffd27a']];
      const own = (await api('POST', '/api/v1/layers', { effect: 'gradient', target: 'porch', params: { palette: OWN, span: '5 m' } })).id;
      const palette = async () => (await layers()).find((l) => l.id === own).params.palette;
      // Its palette's row is on Adjust when the palette is one of its main settings, else on More settings.
      const probe = await topics(gs.url);
      const main = probe.get('house')?.looks?.find((l) => l.id === own)?.main ?? [];
      probe.close();
      await goto(page, `${gs.url}/v2/look/${own}${main.includes('palette') ? '' : '/more'}`);
      const row = page.getByRole('button', { name: /^Palette/ });
      await row.waitFor();
      await live(page);
      assert.match(await row.innerText(), /This look's own colors/, 'the row names the look\'s own palette');
      await row.click();
      await page.getByRole('radio', { name: "This look's own colors", checked: true }).waitFor();
      await answered(() => page.getByRole('radio', { name: 'Ember', exact: true }).click());
      await until(async () => (await palette()) === 'ember' || (await palette()) === 'Ember', 'Ember on the house');
      // The session's undo of that step (no Undo on a phone, FX11; the desk's Ctrl Z sends the same) gives back the
      // exact stops.
      await within(page, 'the session offers the palette change', page.waitForFunction(() => /ember/i.test(window.glowstack.mine()?.undo_full ?? '')));
      assert.equal((await page.evaluate(() => window.glowstack.send('undo', { step: window.glowstack.mine()?.undo_step ?? '' }))).kind, 'done', 'the session\'s undo');
      await until(async () => JSON.stringify(await palette()) === JSON.stringify(OWN), `the undo gives back the exact stops (now ${JSON.stringify(await palette())})`);
      // the two answers staged above, each reported once as an error and once as a response
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/look\.change|http 503: .*\/api\/ui\/v1\/site|console: Failed to load resource: the server responded with a status of (409 \(Conflict\)|503 \(Service Unavailable\)))$/.test(e)), []);
    } finally {
      await ctx.close();
    }
  });

  // T-main: the stack's key names every mark the stack draws, in view or behind its "N more", in every frame. keyInstall
  // puts in the page: __keyRead, what the stack draws and what the key names now (each mark found by its own sign in the
  // stack's cells, the key's own swatches left out); __keyWatch, a read at every frame from now on, keeping each frame
  // where a drawn mark is not named; __keyBoxes, the boxes that must not move under the hand; and __keyRefit, which
  // makes the title's fit run again at its own moment (the title one pixel wider and back: its ResizeObserver), then
  // waits two frames: its update, made in that observer's callback, is drawn by the second.
  const keyInstall = (page) => page.evaluate(() => {
    if (window.__keyRead) return;
    window.__keyRead = () => {
      const st = document.querySelector('[data-stack]');
      if (!st) return null;
      const mine = (e) => !e.closest('[data-stack-key], [data-stack-key-copy], [data-stack-key-all]');
      const drawn = [];
      const sign = (sel, k) => { if ([...st.querySelectorAll(sel)].some(mine)) drawn.push(k); };
      sign('[data-mark="covered"]', 'covered');
      sign('[data-level]', 'level');
      sign('[data-mark="hatched"]', 'notWired');
      if (st.hasAttribute('data-trying')) drawn.push('tryingOn');
      sign('[class*="_bridge_"]', 'gap');
      sign('[data-mark="dimmed"]', 'dimmed');
      const title = st.querySelector(':scope > header');
      const key = title.querySelector('[data-stack-key]');
      const seen = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().width > 0;
      const entries = key ? [...key.querySelectorAll(':scope > li[data-key]')].filter(seen) : [];
      const inView = entries.map((e) => e.getAttribute('data-key'));
      const more = key?.querySelector('[data-key-more]');
      const moreSeen = !!more && seen(more);
      // Behind "N more": the key's marks not in view, as many as it says (its number, in its words).
      const all = [...title.querySelectorAll('[data-stack-key-copy] [data-key-copy]')].map((e) => e.getAttribute('data-key-copy'));
      const n = moreSeen ? Number(/\d+/.exec(more.textContent)?.[0] ?? 0) : 0;
      const behind = moreSeen ? all.filter((k) => !inView.includes(k)) : [];
      const named = new Set([...inView, ...behind]);
      const missing = drawn.filter((k) => !named.has(k));
      // Each entry in view, and "N more", whole: inside the title, clear of its heading and of Dimmers, which is inside it too.
      const r = (e) => e.getBoundingClientRect();
      const tb = r(title);
      const h2 = r(title.querySelector('h2'));
      const dims = [...title.querySelectorAll('button')].filter((b) => !b.closest('[data-stack-key]')).at(-1);
      const db = dims ? r(dims) : null;
      const parts = [...entries, ...(moreSeen ? [more] : [])].map(r);
      const inside = (b) => b.left >= tb.left - 0.5 && b.right <= tb.right + 0.5 && b.top >= tb.top - 0.5 && b.bottom <= tb.bottom + 0.5;
      const clear = (a, b) => !b || a.right <= b.left + 0.5 || a.left >= b.right - 0.5 || a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5;
      const whole = parts.every((b) => inside(b) && clear(b, h2) && clear(b, db)) && (!db || inside(db));
      return { drawn, inView, behind, n, missing, countOk: !moreSeen || n === behind.length, whole, title: Math.round(tb.height * 10) / 10 };
    };
    window.__keyWatch = { bad: [], frames: 0, on: false };
    const tick = () => {
      if (!window.__keyWatch.on) return;
      const k = window.__keyRead();
      window.__keyWatch.frames++;
      if (k && (k.missing.length || !k.countOk) && window.__keyWatch.bad.length < 5) window.__keyWatch.bad.push(k);
      requestAnimationFrame(tick);
    };
    window.__keyWatchStart = () => { window.__keyWatch.bad = []; window.__keyWatch.frames = 0; if (!window.__keyWatch.on) { window.__keyWatch.on = true; requestAnimationFrame(tick); } };
    window.__keyBoxes = () => {
      const b = (e) => { if (!e) return null; const x = e.getBoundingClientRect(); return [x.left, x.top, x.width, x.height].map((v) => Math.round(v * 10) / 10).join(' '); };
      return {
        title: b(document.querySelector('[data-stack] > header')),
        picture: b(document.querySelector('section[data-house]')),
        rows: b(document.querySelector('[data-stack-rows]')),
        chosen: b(document.querySelector('[data-stack] [data-row][aria-current="true"]')),
        arrangement: ['data-wrap-key', 'data-column'].filter((a) => document.querySelector('[data-stack] > header')?.hasAttribute(a)).join(' '),
      };
    };
    const frame = () => new Promise((f) => requestAnimationFrame(() => f()));
    // Settled: the boxes and what the key draws the same over twenty frames.
    window.__keySettle = async () => {
      const at = () => JSON.stringify([window.__keyBoxes(), window.__keyRead()?.inView, window.__keyRead()?.n]);
      let a = at();
      for (let same = 0; same < 20; ) {
        await frame();
        const b = at();
        same = b === a ? same + 1 : 0;
        a = b;
      }
    };
    window.__keyRefit = async () => {
      const t = document.querySelector('[data-stack] > header');
      t.style.paddingRight = `${parseFloat(getComputedStyle(t).paddingRight) + 1}px`;
      await frame(); await frame();
      t.style.paddingRight = '';
      await frame(); await frame();
    };
  });
  // What the key names now, then again after a refit made at its own moment: the two must be the same (what is drawn
  // goes by the widths and the marks alone), and every mark drawn named, each whole.
  // The two reads are of the same marks: where the stack's marks changed between them (the house's state arrives at the
  // server's frame rate, after the twenty frames of a settle), they are taken again.
  const keyNamesAll = async (page, at) => {
    let now;
    let then;
    for (let i = 0; i < 10; i++) {
      now = await page.evaluate(() => window.__keyRead());
      await page.evaluate(() => window.__keyRefit());
      then = await page.evaluate(() => window.__keyRead());
      if (JSON.stringify(then.drawn) === JSON.stringify(now.drawn)) break;
    }
    assert.deepEqual(then.drawn, now.drawn, `${at}: the stack's marks held still for a read`);
    assert.ok(now.missing.length === 0 && now.countOk, `${at}: every mark the stack draws is named by its key: ${JSON.stringify(now)}`);
    assert.ok(now.whole, `${at}: what the key draws is whole, on the title's row: ${JSON.stringify(now)}`);
    assert.deepEqual({ inView: then.inView, behind: then.behind }, { inView: now.inView, behind: now.behind }, `${at}: the key draws the same after a refit at another moment`);
    return now;
  };

  // WP9's working the stack at a desk, once, on the busy site with its twelve looks: the page wires what the unit
  // tests hold (studio/row.ts, placeSet.ts, barEnd.ts, keys.ts, who.ts, manageMenu.ts) and the Go test of a take-off
  // that keeps an edit (takeoffhere_test.go). Jobs E7 (Delete on its own chosen row, never from the bar or another
  // row), E8 by the keys (the names, Down, Enter, Right, the menu key) and by the pointer (a right-click on the bar),
  // E6 by a handle's keys and by its drag, E3 by the row's strip, each tried on and put on by Enter; E4 and D3b (a
  // dimmer moved in the popover with a try-on waiting, Enter closes it and the try-on still waits); E9 (a zone at 0%,
  // the amber line, Why?, the path and its raise); other hands (another hand's change tags its row and takes away no
  // edit or choice; the top bar names it); a look renamed from the Looks panel; and a Looks click with an edit
  // waiting adds to it. One page load, on a server of its own.
  d1.test('WP9: the stack at a desk: a row chosen, dimmed, moved, taken off and taken off one place, by keys and pointer; dimmers and the light path; other hands; looks managed', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      // starve (FX11, review 1, M5): the page drops the pongs its socket brings until its gate shuts (Checking), then
      // takes them again; it resolves to what the screen held as the gate shut.
      await page.addInitScript(() => {
        let drop = false;
        const Real = window.WebSocket;
        window.WebSocket = class extends Real {
          set onmessage(fn) {
            super.onmessage = fn && ((ev) => {
              if (drop && typeof ev.data === 'string' && JSON.parse(ev.data)?.type === 'pong') return;
              fn.call(this, ev);
            });
          }
          get onmessage() { return super.onmessage; }
        };
        window.__starve = () => new Promise((done) => {
          const gate = document.querySelector('[data-gate]');
          const seen = new MutationObserver(() => {
            if (gate.getAttribute('data-live') !== 'false') return;
            seen.disconnect();
            drop = false;
            done({ menu: !!document.querySelector('[data-row-menu-open]'), off: !!document.querySelector('[data-row-menu-open] [data-action^="takeOffHere"]:disabled'), stale: gate.hasAttribute('data-stale') });
          });
          seen.observe(gate, { attributes: true, attributeFilter: ['data-live'] });
          drop = true;
        });
      });
      const sent = [];
      page.on('request', (r) => { const m = /\/api\/ui\/v1\/do\/([^?]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
      const seen = watch(page);
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await page.waitForSelector('[data-stack] [data-row="busy-12"]');
      // S38 (FX2): a look on the house that a newer look covers everywhere is "On, hidden under …" in Looks, never
      // "On the house now" (the busy site has one: its house says which, by hidden_by).
      await within(page, 'Looks says a look covered everywhere is hidden', page.locator('[data-panel="looks"] [data-look]', { hasText: /On, hidden under / }).first().waitFor());
      // S34, S47 (FX2): with twelve looks on, the house and Looks keep half the studio, and Looks is wider than 300 px.
      const band = await page.evaluate(() => {
        const st = document.querySelector('[data-studio]').getBoundingClientRect();
        const looks = document.querySelector('[data-panel="looks"]').getBoundingClientRect();
        const stack = document.querySelector('[data-stack]').getBoundingClientRect();
        return { share: (stack.top - st.top) / st.height, looks: looks.width };
      });
      assert.ok(band.share >= 0.49 && band.looks > 300, `the house's band and Looks: ${JSON.stringify(band)}`);
      // S26 (FX2): the filter chips are one Tab stop, the chosen chip, and the arrows move along them.
      const chipStops = await page.evaluate(() => [...document.querySelectorAll('[data-panel="looks"] [role="group"] button')].filter((b) => b.tabIndex >= 0).map((b) => b.textContent));
      assert.equal(chipStops.length, 1, `one chip is a Tab stop: ${JSON.stringify(chipStops)}`);
      await page.locator('[data-panel="looks"] [role="group"] button[aria-pressed="true"]').focus();
      await page.keyboard.press('ArrowRight');
      assert.notEqual(await page.evaluate(() => document.activeElement?.textContent), chipStops[0], 'Right moves to the next chip');
      // S66 (FX2): a look's menu in Looks opens inside the panel across, and inside the window.
      await page.locator('[data-panel="looks"] [data-manage-menu] button').first().click();
      const inside = await within(page, "a look's menu open", page.waitForFunction(() => {
        const m = [...document.querySelectorAll('[role="menu"]')].map((e) => e.closest('[data-rac], [class*="_popover_"]') ?? e).find((e) => e.getBoundingClientRect().width > 0);
        if (!m) return null;
        const r = m.getBoundingClientRect();
        const p = document.querySelector('[data-panel="looks"]').getBoundingClientRect();
        return { menu: [r.left, r.right, r.bottom], panel: [p.left, p.right], ok: r.left >= p.left && r.right <= p.right && r.bottom <= innerHeight };
      }).then((h) => h.jsonValue()));
      assert.ok(inside.ok, `the menu inside the panel and the window: ${JSON.stringify(inside)}`);
      await page.keyboard.press('Escape');
      await within(page, 'the Looks menu closed', page.waitForFunction(() => !document.querySelector('[role="menu"]')));
      // S42 (FX2): the palette list names WLED's palettes of the look's colors in words, never with "* ".
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/busy-01/setting?name=palette');
      await within(page, 'the palette list in the panel', page.locator('[data-panel="settings"]').getByText('Its first color', { exact: true }).waitFor());
      assert.equal(await page.locator('[data-panel="settings"]').getByText(/^\* /).count(), 0, 'no palette named with "* "');
      // S57 (FX2): a choice of four (White LED) never leaves one alone on a row of its own.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/busy-08');
      await within(page, "busy-08's panel", page.locator('[data-panel="settings"] [data-groups]').waitFor());
      await openGroup(page, 'Every look');
      await within(page, "busy-08's White LED", page.locator('[data-panel="settings"] [data-setting="white"] button').first().waitFor());
      const rowsOfFour = await page.evaluate(() => {
        const tops = [...document.querySelectorAll('[data-panel="settings"] [data-setting="white"] button')].map((b) => Math.round(b.getBoundingClientRect().top));
        const by = new Map();
        for (const t of tops) by.set(t, (by.get(t) ?? 0) + 1);
        return [...by.values()];
      });
      assert.ok(rowsOfFour.length > 0 && !rowsOfFour.includes(1) || rowsOfFour.length === 1, `no choice alone on its row: ${JSON.stringify(rowsOfFour)}`);
      // S45 (FX2): the panel has one section-heading style and one field-label style.
      const styles = await page.evaluate(() => {
        const p = document.querySelector('[data-panel="settings"] [data-panel-scroll]');
        const seen = new Set();
        for (const e of p.querySelectorAll('h2, h3, [class*="_name_"], [class*="_heading_"]')) { const cs = getComputedStyle(e); seen.add(`${cs.fontSize} ${cs.fontWeight} ${cs.textTransform}`); }
        return [...seen];
      });
      // FX2d: a group of one section draws no title (the groups' row names it), so the heading style may be absent.
      assert.ok(styles.length >= 1 && styles.length <= 2, `at most one heading style and one label style: ${JSON.stringify(styles)}`);
      // S62 (FX2): the travel tiles place their icons one way, over their words, and the chosen tile's check is inside it.
      await openGroup(page, 'Travels');
      const tiles = await page.evaluate(() => [...document.querySelectorAll('[data-panel="settings"] [data-setting="mapping"] [role="radio"], [data-panel="settings"] [data-setting="mapping"] [aria-pressed]')].map((t) => {
        const r = t.getBoundingClientRect();
        const [icon, check] = t.querySelectorAll('svg');
        const word = t.querySelector('span')?.getBoundingClientRect();
        const c = check?.getBoundingClientRect();
        return { over: icon && word ? icon.getBoundingClientRect().bottom <= word.top + 1 : false, inside: c ? c.top >= r.top && c.right <= r.right : true };
      }));
      assert.ok(tiles.length >= 6 && tiles.every((t) => t.over && t.inside), `every tile one way, its check inside: ${JSON.stringify(tiles)}`);
      // S1 (FX2), by the picture with a row chosen (Looks not shown): a place chosen whose lights are not all showing
      // says so over the picture, with Why?.
      await page.locator('[data-stack-names] button[data-place]', { hasText: /^Shed$/ }).first().click();
      await within(page, "the shed's line over the picture", page.locator('[data-place-why-over]', { hasText: /^Shed: .+ Why\?$/ }).waitFor());
      // S50 (FX2): ten quick arrow presses on a look's brightness, while the screen turns to trying it on, are ten steps.
      await openGroup(page, 'Look');
      const bright8 = page.locator('[data-panel="settings"] input[type=range]').first();
      const from8 = Number(await bright8.inputValue());
      await bright8.focus();
      for (let i = 0; i < 10; i++) await page.keyboard.press(from8 > 50 ? 'ArrowLeft' : 'ArrowRight', { delay: 0 });
      const want8 = (from8 > 50 ? from8 - 10 : from8 + 10) / 100;
      await within(page, 'ten presses, ten steps', page.waitForFunction((w) => Math.abs((window.glowstack.mine()?.tryon?.looks ?? []).find((l) => l.edit === 'busy-08')?.brightness - w) < 0.001, want8));
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await within(page, 'the try-on cleared', page.waitForFunction(() => !window.glowstack.mine()?.tryon));
      // S31 (FX2): choosing where: zones with their places under them, narrowed by typing.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/busy-01/place');
      const findPlace = page.locator('[data-place-choice]').getByLabel('Find a place');
      await within(page, 'the place list with its filter', findPlace.waitFor());
      const allPlaces = await page.locator('[data-place-choice] [role="radio"], [data-place-choice] button').count();
      await findPlace.fill('gate');
      await within(page, 'the list narrowed', page.waitForFunction((n) => { const r = document.querySelectorAll('[data-place-choice] [role="radio"], [data-place-choice] button'); return r.length > 0 && r.length < n; }, allPlaces));
      assert.ok((await page.locator('[data-place-choice]').innerText()).toLowerCase().includes('gate'), 'what is left fits the word');
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'looks');
      await within(page, 'Looks back', page.waitForSelector('[data-panel="looks"]'));

      const layer = async (id) => (await layers()).find((l) => l.id === id) ?? null;
      const mine = () => page.evaluate(() => window.glowstack.mine());
      const tried = async () => ((await mine())?.tryon?.looks ?? []).filter((l) => !l.gone).length;
      const row = (id) => page.locator(`[data-stack] [data-row="${id}"]`);
      const choose = async (id) => {
        await row(id).click();
        await page.waitForSelector(`[data-stack] [data-row="${id}"][aria-current="true"]`);
      };
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-row') ?? document.activeElement?.getAttribute('data-handle') ?? document.activeElement?.tagName);
      // The row's edit shown: the row carries the try-on's mark and its value waiting (FX2b-room: what an edit waiting
      // means is said once, in the panel's foot).
      const editShown = (id) => page.waitForFunction((r) => document.querySelector(`[data-stack] [data-row="${r}"][data-row-trying]`)?.textContent?.includes('waiting'), id);
      // Nothing of this screen's is waiting or unanswered: the panel offers no Discard (tryEdit.ts footOf).
      const settledPanel = () => page.waitForFunction(() => ![...document.querySelectorAll('[data-panel="settings"] button')].some((b) => b.textContent.startsWith('Discard')));
      const putOnByEnter = async () => {
        await page.waitForSelector('[data-put-on] [data-cap="enter"]');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone));
      };

      // WP21: the studio's notice over the picture ("That look is no longer on the house") stands on the page's own
      // ground: its fill is see-through, and over the picture the house's lit lines showed behind its words. On a page of
      // its own, so this case's page is untouched.
      {
        const gonePage = await ctx.newPage();
        await goto(gonePage, `${gs.url}/v2/look/no-such-look`, { waitUntil: 'load' });
        const notice = gonePage.locator('[role=alert], [role=status]').filter({ hasText: 'That look is no longer on the house' }).first();
        await within(gonePage, 'the studio says the look is no longer on', notice.waitFor());
        const ground = await notice.evaluate((n) => { for (let e = n.parentElement; e && !e.matches('section, main'); e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (/^rgb\(/.test(c)) return c; } return null; });
        assert.ok(ground, 'the notice over the picture has an opaque ground behind it');
        await gonePage.close();
      }
      // WP21: Tab through the stack from a row stops only on what has a name and is not hidden from assistive technology
      // (a window onto the columns that scrolls and holds nothing focusable was a stop of its own, nameless, inside
      // aria-hidden).
      await row('busy-12').focus();
      const stops = [];
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const stop = await page.evaluate(() => {
          const e = document.activeElement;
          if (!e?.closest('[data-stack]')) return null;
          const named = !!(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent?.trim());
          return { what: `${e.tagName} ${e.className}`, hidden: !!e.closest('[aria-hidden="true"]'), named };
        });
        if (!stop) break;
        stops.push(stop);
      }
      assert.ok(stops.length > 0, 'Tab from a row stays in the stack for a while');
      assert.deepEqual(stops.filter((s) => s.hidden || !s.named), [], 'no Tab stop in the stack is hidden or nameless');
      await page.evaluate(() => document.activeElement?.blur());

      // E7. Delete takes a look off only from its own chosen row: not from the command bar, not from another row.
      await choose('busy-12');
      await page.keyboard.press('Control+k');
      await page.keyboard.press('Delete');
      await page.keyboard.press('Escape');
      await row('busy-12').focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'busy-11', 'Down moves the keyboard to the next row without choosing it');
      await page.keyboard.press('Delete');
      assert.ok(!sent.includes('look.take_off'), 'Delete in the bar or on a row not chosen takes nothing off');
      await page.keyboard.press('ArrowUp');
      const stepBefore12 = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? '');
      await page.keyboard.press('Delete');
      await until(async () => (await layer('busy-12')) === null, 'Delete on its chosen row takes busy-12 off');
      await page.waitForFunction(() => !document.querySelector('[data-stack] [data-row="busy-12"]')); // and the page has drawn it gone
      assert.ok(await layer('busy-11'), 'and nothing else');
      // FX11: Ctrl Z takes the take-off back and the top bar's line says so, in the server's words for the step; Ctrl
      // Shift Z takes it off again, said the same way. Each key once the screen offers what it will do.
      {
        const said = (re, what) => within(page, `the line says ${what}`, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? ''), re.source));
        await within(page, 'the take-off offered', page.waitForFunction((was) => { const n = window.glowstack.mine()?.undo_step ?? ''; return n !== '' && n !== was; }, stepBefore12));
        const offered = await page.evaluate(() => window.glowstack.mine()?.undo_full);
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.keyboard.press('Control+z');
        await until(async () => (await layer('busy-12')) !== null, 'Ctrl Z put busy-12 back');
        await said(new RegExp(`^Undone: ${offered.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), 'the take-off undone');
        await within(page, 'the take-off offered to redo', page.waitForFunction(() => window.glowstack.mine()?.redo_step));
        await page.keyboard.press('Control+Shift+z');
        await until(async () => (await layer('busy-12')) === null, 'Ctrl Shift Z took busy-12 off again');
        await said(/^Redone: /, 'the take-off redone');
        await page.waitForFunction(() => !document.querySelector('[data-stack] [data-row="busy-12"]'));
      }

      // E8 by the keys: the names are the stack's Tab stop; Down to the rows, Enter chooses, Right the bar's first place, the menu key, Enter on Take off here.
      await page.locator('[data-stack-names] [data-stop][tabindex="0"]').focus();
      // S54 (FX2): with the keyboard on the names, the heading's line says how to reach the rows.
      await within(page, "the names' keys said", page.locator('[data-stack] [data-names-keys]', { hasText: '↓ to the looks’ rows' }).waitFor());
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'busy-11', 'Down from the names: the top row');
      await row('busy-01').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-stack] [data-row="busy-01"][aria-current="true"]');
      await page.keyboard.press('ArrowRight');
      const first = await page.evaluate(() => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place'));
      assert.ok(first, 'Right in the chosen row chooses the first place of its bar');
      await page.keyboard.press('ContextMenu');
      await page.waitForSelector('[data-row-menu-open] [data-action^="takeOffHere"]');
      assert.match(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), /^takeOffHere\b/, 'the menu opens with the keyboard on Take off on that place');
      await page.keyboard.press('Enter');
      await until(async () => (await layer('busy-01'))?.except?.includes(first), `busy-01 taken off ${first} alone`);
      // S36 (FX2): its row's place line is the shortest true form, from its lights: Everything, less that one place.
      const firstName = await page.locator(`[data-stack-names] [data-place="${first}"]`).first().getAttribute('aria-label');
      await within(page, "busy-01's place line", page.waitForFunction((n) => document.querySelector('[data-stack] [data-row="busy-01"]')?.getAttribute('aria-label')?.endsWith(`on Everything, except ${n}`), firstName));

      // E8 by the pointer: a right-click on busy-03's bar chooses it and that place, and its menu's Take off here.
      const cell = page.locator('[data-stack] [data-row-line="busy-03"] [data-cell] [data-mark="lit"], [data-stack] [data-row-line="busy-03"] [data-cell] [data-mark="covered"]').first();
      const at = (await cell.evaluate((e) => e.closest('[data-cell]').getAttribute('data-cell'))).split(':')[1];
      // T-menu: a scroll of the person's own stands. busy-01, chosen, was brought into view; the rows are scrolled so
      // busy-03's bar is in view and busy-01 is not (as a wheel does, or the click's own scroll into view), and then a row
      // changes size (busy-01's words grow a line, as a row's why arriving with the house does). The stack used to bring
      // busy-01 back at that resize, moving busy-03's bar out from under the pointer: the click below then found the rows
      // moved and tried again at the window's foot, where the count of the rows below, drawn in the press's own commit,
      // took the right-click (no menu, the address unchanged). Read once the stack's resize observer has run: ours, made
      // after it, is told after it.
      await cell.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const shift = await within(page, 'the rows resized after the scroll', page.evaluate(async () => {
        const line = document.querySelector('[data-stack] [data-row-line="busy-01"]');
        const c = [...document.querySelectorAll('[data-stack] [data-row-line="busy-03"] [data-cell] [data-mark="lit"], [data-stack] [data-row-line="busy-03"] [data-cell] [data-mark="covered"]')][0];
        const rows = c.closest('[data-row-line]').parentElement.parentElement; // the rows' window
        const seen = (el) => { const r = el.getBoundingClientRect(); const w = rows.getBoundingClientRect(); return r.top >= w.top - 1 && r.bottom <= w.bottom + 1; };
        const was = c.getBoundingClientRect().top;
        const grow = (pad) => new Promise((ok) => {
          let n = 0;
          const ro = new ResizeObserver(() => {
            if (n++ === 0) line.style.paddingBottom = pad;
            else { ro.disconnect(); ok(); }
          });
          ro.observe(line, { box: 'border-box' });
        });
        const out = { busy01InView: seen(line), busy03InView: seen(c) };
        await grow('18px');
        out.moved = Math.round(c.getBoundingClientRect().top - was);
        await grow('');
        return out;
      }));
      assert.deepEqual(shift, { busy01InView: false, busy03InView: true, moved: 0 }, "after the person's scroll, a row changing size moves no row: busy-03's bar stays under the pointer");
      await cell.click({ button: 'right' });
      const here = page.locator('[data-row-menu-open] [data-action^="takeOffHere"]');
      await within(page, "busy-03's menu open at the right-click", here.waitFor());
      // FX11, review 1, M5: a moment of Checking (no pong for 3 s, as a loaded machine gives) leaves the menu open and
      // inert, and it acts again when the link answers; it closes only when the link is lost. Forced here: the page
      // drops its pongs until its gate shuts, and no longer (starve, above), so the link answers well before Lost.
      const checked = await within(page, 'a moment of Checking with the menu open', page.evaluate(() => window.__starve()), 15_000);
      assert.deepEqual(checked, { menu: true, off: true, stale: false }, 'Checking: the menu open, inert');
      await live(page);
      await within(page, 'the menu acts again once the link answers', page.locator('[data-row-menu-open] [data-action^="takeOffHere"]:not(:disabled)').waitFor());
      await here.click();
      await until(async () => (await layer('busy-03'))?.except?.includes(at), `busy-03 taken off ${at} alone`);
      assert.ok(await layer('busy-03'), 'and still on the rest');

      // E8 from the menu button, no place chosen (FX2, S16): "Take off on one place…", then the look's places, each its
      // own Take off; one taken off, the rest stays.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'looks');
      await within(page, 'no place chosen', page.waitForFunction(() => !document.querySelector('[data-stack-names] [aria-current="true"]')));
      await choose('busy-01');
      await page.locator('[data-stack]').getByRole('button', { name: /^Menu for / }).click();
      await within(page, "busy-01's menu with Take off on one place…", page.locator('[data-row-menu-open] [data-action^="onePlace"]').waitFor()).catch(async (e) => {
        assert.fail(`${e.message}; the menu: ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-row-menu-open] [data-action]')].map((x) => x.getAttribute('data-action'))))}; the chosen place: ${await page.evaluate(() => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place') ?? null)}; the address: ${await page.evaluate(() => location.pathname + location.search)}; the button: ${await page.evaluate(() => { const b = [...document.querySelectorAll('[data-stack] button')].filter((x) => /^Menu for /.test(x.getAttribute('aria-label') ?? '')); return JSON.stringify(b.map((x) => { const r = x.getBoundingClientRect(); return { r: [r.left, r.top, r.width, r.height].map(Math.round), at: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.outerHTML.slice(0, 100), win: (() => { const w = document.querySelector('[data-stack-rows]').getBoundingClientRect(); return [w.top, w.bottom].map(Math.round); })() }; })); })}`);
      });
      await page.locator('[data-row-menu-open] [data-action^="onePlace"]').click();
      const one = page.locator('[data-row-menu-open] [data-action^="takeOffHere:"]').first();
      await within(page, "the look's places, each its own Take off", one.waitFor());
      const onePlace = (await one.getAttribute('data-action')).split(':')[1];
      assert.match(await one.innerText(), /^Take off .+\nIt stays on /, 'each says where it stays');
      await one.click();
      await until(async () => (await layer('busy-01'))?.except?.includes(onePlace), `busy-01 taken off ${onePlace} alone`);

      // FX2b, SB1: a place chosen by its column in an earlier step is the "here" of a row's menu, and the item that acts
      // on it names it in its own label: the same name the chosen column shows. The menu opens beside the chosen column,
      // never over its name. Pressed, the look's place line reads the wider place except that one. Holds: a column's
      // place, the menu by the row's button, at 1440. Not: a zone's place (its item is "Take off on {zone}", the table's).
      {
        await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'looks');
        await within(page, 'no place chosen, for SB1', page.waitForFunction(() => !document.querySelector('[data-stack-names] [aria-current="true"]')));
        // A look on the house (not one taken off a place above) that lights two places or more each one column (a place
        // drawn as two columns is not one cell's), and the first of those places.
        const [look, here] = await page.evaluate(() => {
          const one = (p) => document.querySelectorAll(`[data-stack-names] [data-col="${CSS.escape(p)}"]`).length === 1;
          for (const r of document.querySelectorAll('[data-stack] [data-row-line]')) {
            const k = r.getAttribute('data-row-line');
            if (k === 'busy-01' || k === 'busy-03') continue;
            const lit = [...new Set([...r.querySelectorAll('[data-cell]')].filter((c) => c.querySelector('[data-mark="lit"], [data-mark="covered"]')).map((c) => c.getAttribute('data-cell').split(':')[1]))].filter(one);
            if (lit.length >= 2) return [k, lit[0]];
          }
          return [null, null];
        });
        assert.ok(look && here, 'a look on the house lights two places, each one column');
        const colName = page.locator(`[data-stack-names] [data-col="${here}"] button[data-place="${here}"]`);
        const shown = await colName.getAttribute('aria-label');
        await colName.click();
        await within(page, 'the column chosen', page.waitForFunction((p) => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place') === p, here));
        await choose(look);
        await page.locator('[data-stack]').getByRole('button', { name: /^Menu for / }).click();
        const item = page.locator(`[data-row-menu-open] [data-action="takeOffHere:${here}"], [data-row-menu-open] [data-action="takeOffHere"]`).first();
        await within(page, "the menu's item for the chosen place", item.waitFor());
        assert.equal((await item.innerText()).split('\n')[0], `Take off on ${shown}`, 'the item names the chosen place, as its column does');
        const overlap = await page.evaluate((p) => {
          const m = document.querySelector('[data-row-menu-open]').getBoundingClientRect();
          const n = document.querySelector(`[data-stack-names] [data-col="${p}"]`).getBoundingClientRect();
          return !(m.right <= n.left || m.left >= n.right || m.bottom <= n.top || m.top >= n.bottom);
        }, here);
        assert.equal(overlap, false, "the menu does not cover the chosen column's name");
        await item.click();
        await within(page, `${look} taken off ${here} alone`, until(async () => (await layer(look))?.except?.includes(here), 'taken off that place'));
        // Its place line, the shortest true form (S36): the wider place "except" that one, or the places it stays on, which
        // do not name it.
        await within(page, `${look}'s place line leaves that place out`, page.waitForFunction(([k, n]) => {
          const said = (document.querySelector(`[data-stack] [data-row="${k}"]`)?.getAttribute('aria-label') ?? '').split(', on ')[1] ?? '';
          return said !== '' && (said.includes(`except ${n}`) || !said.split(/, | and /).includes(n));
        }, [look, shown]));
        // SB38: a look put on the chosen place; the place stays chosen and the address names it.
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.keyboard.press('Escape'); // the row let go; the place stays
        await within(page, 'Looks for the chosen place', page.locator('#looks-title').getByText(`Looks for ${shown}`).waitFor());
        await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
        await within(page, 'Put on pressable', page.locator('[data-put-on] button:not([disabled])').waitFor());
        const putAt = sent.length;
        const houseBefore = JSON.stringify((await layers()).map((l) => l.id));
        const undoWasSB38 = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? '');
        await page.locator('[data-put-on] button').click();
        await within(page, 'put on', until(async () => sent.slice(putAt).includes('tryon.put_on') && !((await mine())?.tryon?.looks ?? []).some((l) => !l.gone), 'nothing waits'));
        await within(page, 'the address names the chosen place', page.waitForFunction((p) => new URLSearchParams(location.search).get('for') === p, here));
        assert.equal(await page.evaluate(() => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place')), here, 'and the place is still chosen');
        await within(page, 'the screen offers the look put on', page.waitForFunction((was) => { const n = window.glowstack.mine()?.undo_step ?? ''; return n !== '' && n !== was; }, undoWasSB38));
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.keyboard.press('Control+z');
        await within(page, 'the look put on taken back', until(async () => JSON.stringify((await layers()).map((l) => l.id)) === houseBefore, 'the house as before'));
      }

      // E6 by a handle's keys (busy-04 out over the next column), then by a drag (busy-06's left end out by one); both
      // are tried on in their rows, and one Enter puts both on.
      const before4 = JSON.stringify((await layer('busy-04')).targets ?? [(await layer('busy-04')).target]);
      await choose('busy-04');
      // S33 (FX2), as FX2d's SC3 has it: no row is left cut at the top of the rows' window under the place names unless
      // the count there says it ("1 newer above"): a row is brought only as far as shows it whole.
      await within(page, 'no row cut at the top of the rows without its count', page.waitForFunction(() => {
        const b = document.querySelector('[data-stack-rows]').getBoundingClientRect();
        const first = [...document.querySelectorAll('[data-stack-rows] [data-row-line]')].find((r) => r.getBoundingClientRect().bottom > b.top + 1);
        return !first || first.getBoundingClientRect().top >= b.top - 1 || document.querySelector('[data-rows-above]') !== null;
      }));
      await page.locator('[data-handle="right"]').focus();
      await page.keyboard.press('ArrowRight');
      await editShown('busy-04');
      await choose('busy-06');
      const h = page.locator('[data-handle="left"]');
      await h.focus(); // brings its column into the window
      await h.scrollIntoViewIfNeeded(); // and its row into the rows' view
      const b = await h.boundingBox();
      assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-handle'), [b.x + b.width / 2, b.y + b.height / 2]), 'left', 'the pointer goes down on the handle');
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x - 40, b.y + b.height / 2, { steps: 3 });
      await page.mouse.move(b.x - 64, b.y + b.height / 2, { steps: 3 });
      await page.waitForSelector('[data-end-note]');
      assert.ok(await page.locator('[data-change="adds"]').count() > 0, 'the cell it adds is drawn as added');
      await page.mouse.up();
      await editShown('busy-06');
      assert.equal(await tried(), 2, 'two edits wait, nothing on the house yet');
      assert.equal(await focused(), 'left', 'the handle has the keyboard after its drag');
      await putOnByEnter();
      assert.notEqual(JSON.stringify((await layer('busy-04')).targets), before4, 'busy-04 is on a bigger place');

      // Another screen replaces a chosen row's place under a handle held here (review 1, M1, the reviewer's schedule):
      // the hold ends and nothing of it is sent; the row stays chosen; the next press starts from the new place.
      // Screen B is a second browser session. The new place is the middle column's; a row is drawn on it when its
      // only cells on a place are that column's.
      const bctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const other = await bctx.newPage();
        await goto(other, `${gs.url}/v2/`, { waitUntil: 'load' });
        await live(other);
        // B's press is made with fresh evidence (decision F3b.10): it waits, in B's page, for the state its gate reads
        // (stamp() not null), and presses in the same task, so a machine that starves B between the two cannot make it
        // a press on old evidence. A press on old evidence is refused, said and never posted: the stalled case below.
        const fromB = async (look, targets) => {
          const out = await other.evaluate(([l, t]) => new Promise((done) => {
            const go = () => (window.glowstack.stamp() === null ? setTimeout(go, 50) : done(window.glowstack.send('look.change', { look: l, place: { targets: t, except: [] } })));
            go();
          }), [look, targets]);
          assert.equal(out.kind, 'done', `screen B moved ${look} to ${targets}: ${JSON.stringify(out)}`);
        };
        const columns = await page.evaluate(() => [...document.querySelectorAll('[data-stack-names] [data-place]')].filter((e) => Number(e.getAttribute('data-stop')) % 2 === 1).map((e) => e.getAttribute('data-place')));
        const mid = columns[Math.floor(columns.length / 2)];
        const cellsOn = (look) => page.evaluate((l) => [...document.querySelectorAll(`[data-stack] [data-row-line="${l}"] [data-cell]`)].filter((c) => c.querySelector('[data-mark="lit"], [data-mark="covered"], [data-mark="hatched"], [data-mark="ghost"]')).map((c) => { const k = c.getAttribute('data-cell'); return k.slice(k.indexOf(':') + 1); }), look);
        const drawnOn = async (look, places) => {
          try {
            await until(async () => { const on = await cellsOn(look); return on.length > 0 && on.every((p) => places.includes(p)); }, `${look} drawn on ${places}`);
          } catch (e) {
            throw new Error(`${e.message}: drawn on ${await cellsOn(look)}`);
          }
        };
        const changes = (from) => sent.slice(from).filter((x) => x === 'tryon.change').length;
        const editPlace = async (look) => ((await mine())?.tryon?.looks ?? []).find((l) => l.edit === look && !l.gone)?.place?.targets?.map((t) => t.id) ?? null;

        // A pointer held on busy-06's left end, out by one; B puts busy-06 on the middle column.
        await choose('busy-06');
        const left = page.locator('[data-handle="left"]');
        await left.focus();
        await left.scrollIntoViewIfNeeded();
        const lb = await left.boundingBox();
        await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
        await page.mouse.down();
        await page.mouse.move(lb.x - 64, lb.y + lb.height / 2, { steps: 3 });
        await page.waitForSelector('[data-end-note]');
        const held = sent.length;
        await fromB('busy-06', [mid]);
        await drawnOn('busy-06', [mid]);
        assert.equal(await page.locator('[data-end-note]').count(), 0, "the drag ends when B's place replaces the one it began on");
        await page.mouse.up();
        assert.equal(await row('busy-06').getAttribute('aria-current'), 'true', 'the row is still chosen');
        assert.equal(await focused(), 'left', 'the keyboard is back on the left end');
        // A fresh press starts from B's place: one change, the middle column and its left neighbour.
        await page.keyboard.press('ArrowLeft');
        await editShown('busy-06');
        assert.equal(changes(held), 1, `nothing of the ended drag was sent, only the fresh press: ${sent.slice(held)}`);
        const after6 = await editPlace('busy-06');
        assert.ok(after6?.includes(mid) && !after6.includes('tower'), `the fresh press is made from B's place: ${after6}`);
        await page.keyboard.press('Escape'); // Discard
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length);
        await settledPanel();

        // K2c review 1, M3 and WP9's N1 (the reviewer's two-handle schedule; decision 34): busy-06's left end dragged out
        // by one and let go, its tryon.change held unsent (it never reaches the server); a second drag held; B then puts
        // busy-06 on exactly the place the first drag proposed. The server lists B's write as B's: the handles are
        // drawn again (the held one gone), and nothing more is sent.
        await choose('busy-06');
        await drawnOn('busy-06', [mid]);
        const proposed = [];
        const heardChange = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && proposed.push(JSON.parse(r.postData()));
        page.on('request', heardChange);
        // FX2d's column: the stack no longer scrolls sideways to follow a choice; with the look's place behind the pill, a
        // press on the pill brings it whole against the column's edge (point 3), as a person brings it.
        const pill = page.locator('[data-stack] button', { hasText: /this look on/ });
        const handleOut = await page.evaluate(() => { const h = document.querySelector('[data-handle="left"]')?.getBoundingClientRect(); const w = document.querySelector('[data-stack-rows] [data-win]')?.getBoundingClientRect(); return !h || !w || h.left < w.left || h.right > w.right; });
        if (handleOut && (await pill.count()) > 0) {
          await pill.click();
          await page.waitForFunction(() => { const h = document.querySelector('[data-handle="left"]')?.getBoundingClientRect(); const w = document.querySelector('[data-stack-rows] [data-win]')?.getBoundingClientRect(); return !!h && !!w && h.left >= w.left && h.right <= w.right; }, null, { timeout: 20_000 });
        }
        const firstHeld = await commandAnswer(page, 'tryon.change', { unsent: true, hold: true });
        const twoHandles = await paused(page, async () => {
          const l1 = await page.locator('[data-handle="left"]').boundingBox();
          await page.mouse.move(l1.x + l1.width / 2, l1.y + l1.height / 2);
          await page.mouse.down();
          await page.mouse.move(l1.x - 64, l1.y + l1.height / 2, { steps: 3 });
          await page.mouse.up();
          const drawnNow = () => page.evaluate(([x, y]) => { const w = document.querySelector('[data-row-line="busy-06"] [data-win]')?.getBoundingClientRect(); return { win: w && [Math.round(w.left), Math.round(w.right)], handles: [...document.querySelectorAll('[data-row-line="busy-06"] [data-handle]')].map((h) => [h.getAttribute('data-handle'), Math.round(h.getBoundingClientRect().left)]), under: document.elementFromPoint(x, y)?.outerHTML.slice(0, 100) }; }, [l1.x + l1.width / 2, l1.y + l1.height / 2]);
          const afterDrag = await drawnNow();
          try {
            await firstHeld.arrived;
          } catch (e) {
            throw new Error(`${e.message}; the first drag from ${JSON.stringify(l1)}: ${JSON.stringify({ afterDrag, handleOut })}`);
          }
          const first = proposed.at(-1)?.place?.targets ?? null;
          const second = page.locator('[data-handle="left"]');
          const held2 = await second.elementHandle();
          const l2 = await second.boundingBox();
          await page.mouse.move(l2.x + l2.width / 2, l2.y + l2.height / 2);
          await page.mouse.down();
          await page.mouse.move(l2.x - 128, l2.y + l2.height / 2, { steps: 4 });
          const before = sent.length;
          await fromB('busy-06', first);
          await within(page, "the handles drawn again on B's place (the held one gone)", page.waitForFunction((e) => !e.isConnected, held2));
          await page.mouse.up();
          await firstHeld.release();
          return { first, sentAfter: sent.slice(before) };
        }, { live: true });
        page.off('request', heardChange);
        assert.ok(Array.isArray(twoHandles.first) && twoHandles.first.length > 0, `the first drag proposed a place: ${JSON.stringify(twoHandles.first)}`);
        assert.deepEqual(twoHandles.sentAfter.filter((x) => x === 'tryon.change'), [], `nothing of the held drag was sent after B's write: ${twoHandles.sentAfter}`);
        assert.equal(await row('busy-06').getAttribute('aria-current'), 'true', 'the row is still chosen');
        await settledPanel(); // nothing waits: the first drag's change never reached the server, the second sent nothing

        // An arrow held on busy-11's right end, at the house's last column (nothing to step to); B puts busy-11 on the
        // middle column; the held arrow's repeats are over (kit/heldKey.ts), and a fresh press steps from B's place.
        await fromB('busy-11', ['everything']);
        await choose('busy-11');
        await drawnOn('busy-11', columns);
        const right = page.locator('[data-handle="right"]');
        await right.focus();
        const pressed = sent.length;
        await page.keyboard.down('ArrowRight');
        await fromB('busy-11', [mid]);
        await drawnOn('busy-11', [mid]);
        await page.keyboard.down('ArrowRight'); // a repeat of the held key
        await page.keyboard.down('ArrowRight');
        await page.keyboard.up('ArrowRight');
        assert.equal(await focused(), 'right', 'the keyboard is back on the right end');
        await page.keyboard.press('ArrowRight');
        await editShown('busy-11');
        assert.equal(changes(pressed), 1, `the held arrow's repeats sent nothing, the fresh press one change: ${sent.slice(pressed)}`);
        const after11 = await editPlace('busy-11');
        assert.ok(after11?.includes(mid) && !after11.includes('everything'), `the fresh press is made from B's place: ${after11}`);
        await page.keyboard.press('Escape'); // Discard
        await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length);
        await settledPanel();
        await page.keyboard.press('Escape'); // the row let go

        // WP21, step 1, the first failure (a cost of decision F3b.10, said, not a fault): a press made on a page that
        // could not run. Enter on B's Take off (trusted input, as the kit requires), its keyup held 3.5 s at the window: a
        // key's press is made in its keyup (React Aria's usePress, a capture listener on the document, which a window
        // capture listener runs before), so the press comes in that same task. No ping went and no pong was read, so
        // the evidence is old while the gate is still drawn open. Held at the keydown instead, the watchdog's check
        // can run between the two keys, shut the gate and void the key's permit: no press at all (the final round at
        // 3fee0d3c). The press is refused, the screen says nothing was
        // sent and to try again, nothing is posted, and the page pings at its first chance: the link is live again
        // with no press of B's.
        // (FX11: B's Undo was the control; with no Undo control at a desk, its chosen row's Take off, a press that
        // changes the lights as Undo's did.)
        await other.locator('[data-stack] [data-row="busy-11"]').first().click();
        await within(other, "B's row chosen", other.waitForSelector('[data-stack] [data-row="busy-11"][aria-current="true"]'));
        const bUndo = other.locator('[data-panel="settings"] [data-take-off] button');
        await within(other, "B's Take off offered", bUndo.waitFor());
        await within(other, "B's evidence fresh before the stall", other.waitForFunction(() => window.glowstack.stamp() !== null));
        const bPosts = [];
        const heardB = (r) => r.method() === 'POST' && r.url().includes('/do/') && bPosts.push(r.url());
        other.on('request', heardB);
        const where11 = JSON.stringify((await layer('busy-11')).targets);
        await other.evaluate(() => {
          const hold = (e) => {
            if (e.key !== 'Enter') return;
            window.removeEventListener('keyup', hold, true);
            const t0 = performance.now();
            while (performance.now() - t0 < 3500);
            window.__stalled = { stamp: window.glowstack.stamp(), gate: document.querySelector('[data-gate]')?.getAttribute('data-live') ?? null };
          };
          window.addEventListener('keyup', hold, true);
          // What B took, for the read's own report: each key and click, where it landed and whether it was prevented.
          window.__took = [];
          const note = (e) => window.__took.push(`${e.type}${e.key ? ' ' + e.key : ''} on ${e.target?.tagName?.toLowerCase()}${e.target?.getAttribute?.('aria-label') ? ` "${e.target.getAttribute('aria-label').slice(0, 40)}"` : ''}${e.defaultPrevented ? ', prevented' : ''}${e.isTrusted ? '' : ', untrusted'}`);
          for (const t of ['keydown', 'keyup', 'click']) window.addEventListener(t, note, false);
        });
        await bUndo.focus();
        await other.keyboard.press('Enter');
        assert.deepEqual(await other.evaluate(() => window.__stalled ?? null), { stamp: null, gate: 'true' }, 'the stall left old evidence under a gate still drawn open');
        const said = other.locator('[role="alert"]', { hasText: 'nothing was sent' });
        try {
          await within(other, 'B says the press was not sent', said.waitFor());
        } catch (e) {
          const seen = await other.evaluate(() => ({ took: window.__took, focus: document.activeElement?.outerHTML?.slice(0, 200), takeOff: document.querySelector('[data-take-off]')?.outerHTML?.slice(0, 600), dialog: document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')?.textContent?.slice(0, 200) ?? null, alerts: [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent.trim()).filter(Boolean) }));
          throw new Error(`${e.message}; B saw: ${JSON.stringify({ ...seen, posts: bPosts })}`);
        }
        assert.match(await said.textContent(), /nothing was sent\..*try again/, 'it says nothing was sent, and to try again');
        await within(other, 'B pings by itself and is live again', other.waitForFunction(() => window.glowstack.stamp() !== null));
        other.off('request', heardB);
        assert.deepEqual(bPosts, [], 'nothing of the refused press was posted');
        assert.equal(JSON.stringify((await layer('busy-11')).targets), where11, 'the house is as it was');
        assert.ok(await bUndo.count() === 1, "B's Take off is still there to press again");
      } finally {
        await bctx.close();
      }

      // E3: the chosen row's brightness (the panel's: FX2b-room, the row has no strip of its own), a step left, then Shift
      // and Left a tenth (review 1, S2), tried on; Enter puts it on.
      await choose('busy-02');
      const strip2 = page.locator('[data-panel="settings"] input[data-track="strip"]');
      await strip2.focus();
      await page.keyboard.press('ArrowLeft');
      await editShown('busy-02');
      await page.keyboard.press('Shift+ArrowLeft');
      await page.waitForFunction(() => document.querySelector('[data-panel="settings"] input[data-track="strip"]')?.value === '89');
      await putOnByEnter();
      await until(async () => Math.abs(((await layer('busy-02')).params?.brightness ?? 1) - 0.89) < 0.001, 'busy-02 at 89%');

      // E4 and D3b: with a try-on waiting, a dimmer in the popover acts on the house at once; Enter closes it and the try-on still waits.
      await settledPanel();
      await page.keyboard.press('Escape'); // the row let go
      await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).length > 0);
      await page.getByRole('button', { name: /^Dimmers ·/ }).click();
      await page.waitForSelector('[data-dimmers-popover] input[type=range]');
      // S24 (FX2): the popover has its own Close and covers neither the house's key nor its count.
      const over = await page.evaluate(() => {
        const p = document.querySelector('[data-dimmers-popover]').getBoundingClientRect();
        const k = document.querySelector('[data-house-keyline]').getBoundingClientRect();
        return { apart: p.bottom <= k.top || p.top >= k.bottom || p.right <= k.left || p.left >= k.right, p: [p.top, p.bottom], k: [k.top, k.bottom] };
      });
      assert.ok(over.apart, `the Dimmers popover is clear of the key and the count: ${JSON.stringify(over)}`);
      assert.equal(await page.locator('[data-dimmers-popover]').getByRole('button', { name: 'Close' }).count(), 1, 'its own Close');
      await page.locator('[data-dimmers-popover] input[type=range]').first().focus();
      await page.keyboard.press('ArrowLeft');
      await page.waitForFunction(() => document.querySelector('[data-stack]')?.textContent?.includes('Dimmers · 99%'));
      const putOns = sent.filter((x) => x === 'tryon.put_on').length;
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[data-dimmers-popover]'));
      assert.ok((await tried()) > 0, 'the try-on still waits');
      assert.equal(sent.filter((x) => x === 'tryon.put_on').length, putOns, 'Enter in the popover put nothing on');
      await page.keyboard.press('Escape'); // Discard
      await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length);

      // WP21: on a light path the screen's heading (the h1 a screen reader starts at) and the tab's title are the panel's
      // own, which follows the state (FX1, D11): "Why is X dark?", the route's own name, said a partly lit look was
      // dark. Read once the panel has answered; the headings it gave, to hold that one is not the route's name.
      const asked = [];
      const headsAgree = async (what) => {
        const r = await within(page, `${what}: the screen's heading and title are the panel's`, page.waitForFunction(() => {
          const panel = document.querySelector('[data-panel="why"]');
          if (!panel?.querySelector('[data-step]')) return null;
          const said = panel.querySelector('#why-title')?.textContent ?? '';
          const h1 = document.querySelector('main [data-heading]')?.textContent ?? '';
          return h1 === said && document.title === `${said} · Glowstack` ? said : null;
        }, null, { timeout: 0 }).then((h) => h.jsonValue()));
        asked.push(r);
      };

      // E9: another hand turns the shed down; the chosen row's amber line, Why?, the path, its raise.
      const shed = site.zones.find((z) => z.name === 'Shed').id;
      const api = (cmd, args) => fetch(`${gs.url}/api/ui/v1/do/${cmd}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) });
      // T-main: the mark comes from another hand while a row is chosen: the key names it in every frame (in view or
      // behind "N more") and nothing under the hand moves: the title's row, the rows, the chosen row and the picture.
      await keyInstall(page);
      const keyRow = await page.evaluate(() => document.querySelector('[data-stack] [data-row-line] [data-row]').getAttribute('data-row'));
      await choose(keyRow);
      await page.evaluate(() => window.__keySettle());
      const boxesBefore = await page.evaluate(() => window.__keyBoxes());
      await page.evaluate(() => window.__keyWatchStart());
      assert.equal((await api('dimmer.set', { zone: shed, level: 0 })).status, 200, 'the shed at 0%');
      await within(page, 'the dimmed mark drawn', page.waitForFunction(() => window.__keyRead()?.drawn.includes('dimmed')));
      await page.evaluate(() => window.__keySettle());
      assert.deepEqual(await page.evaluate(() => window.__keyBoxes()), boxesBefore, `the shed dimmed while ${keyRow} is chosen moves nothing`);
      const watched = await page.evaluate(() => window.__keyWatch);
      assert.ok(watched.frames > 0 && watched.bad.length === 0, `the key named every mark drawn in every frame: ${JSON.stringify(watched)}`);
      await keyNamesAll(page, `1440x900, the shed dimmed while ${keyRow} is chosen`);
      await page.keyboard.press('Escape'); // the row let go
      await within(page, `${keyRow} let go`, page.waitForFunction(() => !document.querySelector('[data-stack] [data-row][aria-current="true"]')));
      // S8 (FX2): with the shed's dimmer at 0%, the result row draws each shed place where a look shows as dark, by its
      // mark (not by brightness alone), the key says what the mark is, and the Dimmers button names the shed.
      await within(page, 'the Dimmers button names the shed off', page.getByRole('button', { name: /^Dimmers · \d+% · Shed off/ }).waitFor());
      const shedPlaces = (site.zones.find((z) => z.id === shed).columns ?? []).map((c) => c.place);
      const shedCells = await page.evaluate((places) => [...document.querySelectorAll('[data-stack] [data-result]')].filter((e) => places.includes(e.getAttribute('data-result')) && e.getAttribute('data-shows')).map((e) => [e.getAttribute('data-result'), e.querySelector('[data-mark]')?.getAttribute('data-mark')]), shedPlaces);
      assert.ok(shedCells.length > 0 && shedCells.every(([, m]) => m === 'dimmed' || m === 'hatched'), `the shed's places dark by their mark: ${JSON.stringify(shedCells)}`);
      assert.ok(shedCells.some(([, m]) => m === 'dimmed'), `one shed place where a look shows is dimmed: ${JSON.stringify(shedCells)}`);
      await page.evaluate(() => window.__keySettle());
      assert.ok((await keyNamesAll(page, '1440x900 at rest')).drawn.includes('dimmed'), 'the key names the mark');
      // T-main: S8's line at 1440x900 and 1024x768, at 100% and 130% text, the left column shown, hidden and laid over (a
      // row chosen with it hidden), at rest and with a row chosen. With a row chosen the shed is raised and dimmed again
      // by another hand: the mark goes and comes, named in every frame, and nothing moves.
      const leftShownNow = async () => (await page.getByRole('button', { name: 'Hide the left panel' }).count()) > 0;
      const leftWas = await leftShownNow();
      const setLeft = async (want) => {
        if ((await leftShownNow()) === want) return;
        await page.getByRole('button', { name: want ? 'Show the left panel' : 'Hide the left panel' }).click();
        await within(page, `the left column ${want ? 'shown' : 'hidden'}`, page.getByRole('button', { name: want ? 'Hide the left panel' : 'Show the left panel' }).waitFor());
      };
      const letGo = async () => {
        if (!(await page.locator('[data-stack] [data-row][aria-current="true"]').count())) return;
        await row(keyRow).focus();
        await page.keyboard.press('Escape');
        await within(page, 'the row let go', page.waitForFunction(() => !document.querySelector('[data-stack] [data-row][aria-current="true"]')));
      };
      // "N more" opens the whole key, by the mouse and by the keyboard; Escape closes it and gives the keyboard back. Made
      // at the first state that puts marks behind it, while it is drawn.
      const more = page.locator('[data-stack-key] [data-key-more]');
      const wholeKey = async (at, how) => {
        const all = page.locator('[data-stack-key-all]');
        await within(page, `the whole key, opened by ${how}`, all.waitFor());
        const listed = await all.evaluate((u) => [...u.querySelectorAll('[data-key-all]')].map((e) => e.getAttribute('data-key-all')));
        const drawn = (await page.evaluate(() => window.__keyRead())).drawn;
        assert.ok(drawn.every((k) => listed.includes(k)), `${at}: the whole key, by ${how}, names every mark drawn: ${JSON.stringify({ listed, drawn })}`);
        await page.keyboard.press('Escape');
        await within(page, `the whole key closed, by ${how}`, page.waitForFunction(() => !document.querySelector('[data-stack-key-all]')));
        await within(page, `the keyboard back on "N more", by ${how}`, page.waitForFunction(() => document.activeElement?.hasAttribute('data-key-more')));
      };
      const openMore = async (at) => {
        await more.click();
        await wholeKey(at, 'the mouse');
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await more.focus();
        await page.keyboard.press('Enter');
        await wholeKey(at, 'the keyboard');
        // Review 1, M3: the sheet is for one screen and one choice. Closed by them changing, the keyboard on "N more"
        // where it is still there, else on the screen's heading.
        const closedBy = async (what) => {
          await within(page, `the whole key closed: ${what}`, page.waitForFunction(() => !document.querySelector('[data-stack-key-all]')));
          const on = await within(page, `the keyboard on "N more" or the heading: ${what}`, page.waitForFunction(() => {
            const a = document.activeElement;
            return a && (a.hasAttribute('data-key-more') || a.hasAttribute('data-heading')) ? a.outerHTML.slice(0, 80) : null;
          }).then((h) => h.jsonValue()));
          console.log(`# M3 ${what}: the keyboard on ${on}`);
        };
        // Another screen within the studio, the stack still drawn under it.
        const pathWas = await page.evaluate(() => location.pathname);
        await more.click();
        await within(page, 'the whole key open again', page.locator('[data-stack-key-all]').waitFor());
        await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, /\/looks$/.test(pathWas) ? `look/${keyRow}` : 'looks');
        await closedBy('another screen');
        await page.evaluate(() => { history.back(); });
        await within(page, 'back where it was', page.waitForFunction((p) => location.pathname === p, pathWas));
        await letGo();
      };
      const keyStates = [];
      const keyState = async ([w, h, size, left, chosen]) => {
        await letGo();
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate((z) => { document.documentElement.style.fontSize = z ?? ''; }, size);
        await setLeft(left);
        if (chosen) await choose(keyRow);
        await page.evaluate(() => window.__keySettle());
      };
      for (const w of [[1440, 900], [1024, 768]])
        for (const size of [null, '130%'])
          for (const left of [true, false])
            for (const chosen of [false, true]) {
              const state = [...w, size, left, chosen];
              const at = `${w.join('x')}, ${size ?? '100%'} text, the left column ${left ? 'shown' : chosen ? 'laid over' : 'hidden'}, ${chosen ? 'a row chosen' : 'at rest'}`;
              await keyState(state);
              if (chosen) {
                const slots = () => page.evaluate(() => [...document.querySelectorAll('[data-stack-key] > li')].map((e) => `${e.getAttribute('data-key') ?? `(${e.getAttribute('data-key-reserved') ?? 'more'})`} ${Math.round(e.getBoundingClientRect().top)}`).join(', '));
                const slotsWas = await slots();
                const was = await page.evaluate(() => window.__keyBoxes());
                await page.evaluate(() => window.__keyWatchStart());
                assert.equal((await api('dimmer.set', { zone: shed, level: 1 })).status, 200, 'the shed raised');
                await within(page, `${at}: the dimmed mark gone`, page.waitForFunction(() => !window.__keyRead()?.drawn.includes('dimmed')));
                await page.evaluate(() => window.__keySettle());
                const raised = await page.evaluate(() => window.__keyBoxes());
                assert.deepEqual(raised, was, `${at}: the shed raised moves nothing; the key was ${slotsWas}, now ${await slots()}`);
                await keyNamesAll(page, `${at}, the shed raised`);
                assert.equal((await api('dimmer.set', { zone: shed, level: 0 })).status, 200, 'the shed at 0% again');
                await within(page, `${at}: the dimmed mark back`, page.waitForFunction(() => window.__keyRead()?.drawn.includes('dimmed')));
                await page.evaluate(() => window.__keySettle());
                assert.deepEqual(await page.evaluate(() => window.__keyBoxes()), was, `${at}: the shed raised and dimmed again moves nothing`);
                const seen = await page.evaluate(() => window.__keyWatch);
                assert.ok(seen.frames > 0 && seen.bad.length === 0, `${at}: the key named every mark drawn in every frame: ${JSON.stringify(seen)}`);
              }
              const k = await keyNamesAll(page, at);
              keyStates.push({ state, at, n: k.n, inView: k.inView, behind: k.behind });
              if (k.n > 0 && keyStates.filter((s) => s.n > 0).length === 1) await openMore(at);
            }
      assert.ok(keyStates.some((s) => s.n > 0), `some state puts marks behind "N more": ${JSON.stringify(keyStates.map((s) => [s.at, s.inView, s.behind]))}`);
      await keyState([1440, 900, null, leftWas, false]);
      // S1 (FX2): from the studio, with no address typed: busy-09, on the shed, has its reason and Why? on its row before
      // it is chosen, and the command bar's "why" opens its light path in the panel.
      await within(page, "busy-09's row says why, not chosen", page.locator('[data-row-why="busy-09"] a', { hasText: 'Why?' }).waitFor());
      const busy9 = (await page.locator('[data-stack] [data-row="busy-09"]').getAttribute('aria-label')).split(', ')[0];
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.keyboard.press('Control+k');
      await page.keyboard.type(`why is ${busy9.toLowerCase()} dark`);
      await within(page, 'the bar reads why', page.locator('[data-command-panel] [data-bar-button] button', { hasText: `Why is ${busy9} dark?` }).waitFor());
      await page.keyboard.press('Enter');
      await within(page, "the bar's why opens the light path", page.waitForSelector('[data-panel="why"] [data-step="dimmers"][data-status="blocking"]'));
      assert.ok(page.url().endsWith('/why/look/busy-09'), page.url());
      await headsAgree('busy-09');
      await page.locator('[data-panel="why"]').getByRole('button', { name: 'Close' }).click();
      // S44 (FX2): a look on several zones: the dimmer step names each zone's factors on its own, not one chain.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'why/look/busy-01');
      const dimStep = page.locator('[data-panel="why"] [data-step="dimmers"]');
      await within(page, "busy-01's dimmer step", dimStep.waitFor());
      // FX2b, SB21: never a paragraph of sums: one sentence when every zone has the same level, else one line a zone.
      // A fine step is its one line at a desk (SB9): its words are its tip.
      const dimSaid = (await dimStep.getAttribute('title')) ?? (await dimStep.innerText());
      assert.match(dimSaid, /Look \d+% × (.+ \d+% each × Whole house \d+%\.|its zone × Whole house \d+%:\n.+ \d+%)/, `one sentence for zones alike, else one line a zone: ${dimSaid}`);
      await headsAgree('busy-01');
      await page.locator('[data-panel="why"]').getByRole('button', { name: 'Close' }).click();
      // The shed chosen as a place (its name, or its strips on the house): where the choice is shown, a line says how many
      // of its strips are dark, from the frame, with Why?.
      await page.locator('[data-stack-names] button[data-place]', { hasText: /^Shed$/ }).first().click();
      const placeWhy = page.locator('[data-panel="looks"] [data-place-why]');
      await within(page, "the chosen shed's line", placeWhy.waitFor());
      assert.match(await placeWhy.innerText(), /strips? (is|are) dark.* Why\?$/, 'how many are dark, measured');
      // Its Why? opens the place's own light path (FX1's why/place) in the panel; and the key's "Not wired yet" opens the
      // whole house's, which names those strips (S1).
      await placeWhy.getByRole('link', { name: /^Why is / }).click();
      await within(page, "the shed's light path in the panel", page.locator('[data-panel="why"] [data-step]').first().waitFor());
      assert.match(new URL(page.url()).pathname, /\/why\/place\//);
      await headsAgree('the shed');
      await page.locator('[data-panel="why"]').getByRole('button', { name: 'Close' }).click();
      await page.getByRole('link', { name: /^Not wired yet/ }).click();
      await within(page, "the whole house's light path from the key", page.waitForFunction(() => /\/why\/place\//.test(location.pathname) && document.querySelector('[data-panel="why"] [data-step]')));
      await headsAgree('the whole house');
      assert.ok(asked.some((t) => !/^Why is .+ dark\?$/.test(t) || /^Why is part of /.test(t)), `one of the light paths read is not the route's own name (partly lit, lit or not known): ${JSON.stringify(asked)}`);
      await page.locator('[data-panel="why"]').getByRole('button', { name: 'Close' }).click();
      // S65, S37 (FX2): the chosen place's band is one unbroken band from its name down to the result row, in each column.
      const gaps = await page.evaluate(() => {
        const by = new Map();
        for (const e of document.querySelectorAll('[data-stack] [data-band]')) {
          const r = e.getBoundingClientRect();
          if (r.height === 0) continue;
          const k = e.getAttribute('data-band');
          const where = e.closest('[data-row-line]')?.getAttribute('data-row-line') ?? (e.closest('[data-stack-names]') ? 'names' : e.closest('[class*="_filler_"]') ? 'filler' : 'result');
          by.set(k, [...(by.get(k) ?? []), [r.top, r.bottom, where]]);
        }
        const out = [];
        for (const [k, rs] of by) {
          rs.sort((a, b) => a[0] - b[0]);
          // Against the furthest bottom so far (FX2b): a row scrolled on under the result row overlaps it, and the result
          // row's band sorts between that row's and the next, though nothing is missing between them.
          let reach = rs[0][1];
          let from = rs[0][2];
          for (let i = 1; i < rs.length; i++) {
            if (rs[i][0] - reach > 1.5) out.push([k, reach, rs[i][0], from, rs[i][2]]);
            if (rs[i][1] > reach) [reach, from] = [rs[i][1], rs[i][2]];
          }
        }
        const between = out.map(([, a, b]) => [...document.querySelectorAll('[data-stack-rows] > div > *')].filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > a + 0.5 && r.top < b - 0.5; }).map((x) => `${x.className.slice(0, 30)}${x.getAttribute('data-section') ?? ''}${x.getAttribute('data-row-line') ?? ''}`));
        return { columns: by.size, gaps: out, between };
      });
      assert.ok(gaps.columns > 0 && gaps.gaps.length === 0, `one band per chosen column, unbroken: ${JSON.stringify(gaps)}`);
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'looks'); // the place let go
      await within(page, 'no place chosen', page.waitForFunction(() => !document.querySelector('[data-stack-names] [aria-current="true"]')));
      // A look on the shed whose light path breaks at the shed's dimmer: the amber line names the cause that explains
      // most of the dark (FX1c, PT14), and busy-09, moved above onto two shed places most of whose lights are on strips
      // not wired yet, now leads with those strips (its one line, not the amber one). Found from the server, never
      // assumed.
      const dimmed = await within(page, 'a look whose path breaks at the dimmers', page.waitForFunction(async () => {
        for (const id of window.glowstack.looksOn()) {
          const w = await (await fetch(`/api/ui/v1/why?look=${encodeURIComponent(id)}`)).json();
          if (w.steps?.[w.first]?.step === 'dimmers') return id;
        }
        return null;
      }, null, { timeout: 0, polling: 500 }).then((h) => h.jsonValue()));
      await choose(dimmed);
      await page.waitForSelector('[data-amber]');
      await page.locator('[data-amber] a').click();
      await page.waitForSelector('[data-panel="why"] [data-step="dimmers"][data-status="blocking"]');
      await page.locator('[data-panel="why"] [data-step="dimmers"] button').click();
      await page.waitForSelector('[data-panel="why"] [data-step="dimmers"][data-status="fine"]', { timeout: 15_000 });
      await page.locator('[data-panel="why"]').getByRole('button', { name: 'Close' }).click();

      // The row menu says what is on, never what will show (review 1, M3; decision 20): with the house's dimmer at 0%
      // and a look of this screen's own tried on above every row, Take off here on busy-01 names the look under it
      // on the house and, apart, the one waiting on this screen; nothing of what shows.
      assert.equal((await api('dimmer.set', { zone: '', level: 0 })).status, 200, 'the house at 0%');
      await page.waitForFunction(() => document.querySelector('[data-stack]')?.textContent?.includes('Dimmers · 0%'));
      const lib = (await (await fetch(`${gs.url}/api/v1/presets`)).json()).presets[0].id;
      const tryOut = await page.evaluate((l) => window.glowstack.send('tryon.start', { look: l, place: { targets: ['everything'], except: [] } }), lib);
      assert.equal(tryOut.kind, 'done', `a look tried on everywhere: ${JSON.stringify(tryOut)}`);
      // Read once the page holds the started try-on (its item, from the answer): the answer comes first, on another path (T-puton).
      await within(page, 'the page holds the try-on started everywhere', page.waitForFunction((item) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.item === item), tryOut.reply.item));
      const tryName = (await mine()).tryon.looks[0].name;
      await page.waitForFunction(() => document.querySelectorAll('[data-stack] [data-row]').length > 11); // its row, above the house's
      await choose('busy-01');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ContextMenu');
      await page.waitForSelector('[data-row-menu-open] [data-action^="takeOffHere:"]');
      const says = await page.locator('[data-row-menu-open] [data-action^="takeOffHere:"]').textContent();
      assert.match(says, /It stays on .+\. (Under it on the house here: .+|No other look on the house is under it here)\. Waiting on this screen here, not on the house: /, `the menu says what is on: ${says}`);
      assert.ok(says.includes(`not on the house: ${tryName}.`), `the look waiting here is named as this screen's: ${says}`);
      assert.ok(!says.includes(`on the house here: ${tryName}`), `this screen's look is never named as the house's: ${says}`);
      assert.ok(!/shows/.test(says), `nothing of what will show: ${says}`);
      await page.keyboard.press('Escape'); // the menu closed
      await page.waitForFunction(() => !document.querySelector('[data-row-menu-open]'));
      // The reviewer's schedule (review 2, M1): busy-04 moved on this screen only onto the first place of busy-09's
      // bar, its house look left where it is. busy-09's Take off here there names busy-04 as a change waiting, never
      // as under it on the house.
      await choose('busy-09');
      await page.keyboard.press('ArrowRight');
      const p9 = await page.evaluate(() => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place'));
      const house4 = JSON.stringify((await layer('busy-04')).targets);
      const moved = await page.evaluate((p) => window.glowstack.send('tryon.change', { edit: 'busy-04', place: { targets: [p], except: [] } }), p9);
      assert.equal(moved.kind, 'done', `busy-04 moved onto ${p9} on this screen: ${JSON.stringify(moved)}`);
      // Read once the page holds the state at the change's answer (its version): the answer comes first, on another path (T-puton).
      await within(page, 'the page holds the moved edit', page.waitForFunction((v) => window.glowstack.v() >= v, moved.reply.v));
      const name4 = ((await mine()).tryon.looks.find((l) => l.edit === 'busy-04')).name;
      assert.equal(JSON.stringify((await layer('busy-04')).targets), house4, 'its house look is where it was');
      await row('busy-09').focus();
      await page.keyboard.press('ContextMenu');
      await page.waitForSelector('[data-row-menu-open] [data-action^="takeOffHere:"]');
      const says9 = await page.locator('[data-row-menu-open] [data-action^="takeOffHere:"]').textContent();
      assert.ok(!says9.includes(`on the house here: ${name4}`), `a change waiting here is never the house's: ${says9}`);
      assert.ok(says9.includes(`a change to ${name4}`), `it is named as a change waiting on this screen: ${says9}`);
      await page.keyboard.press('Escape'); // the menu closed
      await page.waitForFunction(() => !document.querySelector('[data-row-menu-open]'));
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length);

      // FX2 review 1, M2 (S5, S7): five things waiting and the 0% line, at 1024 by 768 and 130% text. Put on's buttons
      // are never cut, and a person sees everything Put on sends before it goes: in the foot when all of it is in
      // view there, else in Put on's question, which every way to send opens first (the button, Enter, Ctrl Enter).
      // In view is read through every box that clips (inView), not each row's own box.
      const inView = (sel) => page.evaluate((q) => {
        const els = [...document.querySelectorAll(q)];
        const clipped = (el) => {
          const r = el.getBoundingClientRect();
          if (r.height === 0 || r.top < 0 || r.bottom > innerHeight + 0.5 || r.left < 0 || r.right > innerWidth + 0.5) return true;
          for (let a = el.parentElement; a; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
            const c = a.getBoundingClientRect();
            if (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5 || r.left < c.left - 0.5 || r.right > c.right + 0.5) return true;
          }
          return false;
        };
        return { n: els.length, cut: els.filter(clipped).map((e) => e.textContent.slice(0, 40)) };
      }, sel);
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
      try {
        const five = (await (await fetch(`${gs.url}/api/v1/presets`)).json()).presets.slice(0, 5).map((p) => p.id);
        await page.evaluate(async (ids) => {
          await window.glowstack.send('tryon.start', { look: ids[0] });
          for (const id of ids.slice(1)) await window.glowstack.send('tryon.add', { look: id });
        }, five);
        await within(page, 'five waiting, listed in the foot', page.locator('[data-panel="settings"] [data-sends="5"]').waitFor());
        await within(page, 'the 0% line', page.locator('[data-panel="settings"] [data-dark]').waitFor());
        const buttons = await inView('[data-panel="settings"] [data-put-on] button, [data-panel="settings"] [data-foot-more] ~ div button');
        assert.ok(buttons.n >= 2 && buttons.cut.length === 0, `Put on and Discard whole in the panel and the window: ${JSON.stringify(buttons)}`);
        const foot = await inView('[data-panel="settings"] [data-sends] [data-sends-item], [data-panel="settings"] [data-sends] [data-sends-head]');
        const whole = await page.locator('[data-panel="settings"] [data-sends][data-sends-whole]').count();
        assert.equal(whole === 1, foot.cut.length === 0, `the list says it is in view exactly when it is: ${JSON.stringify(foot)}`);
        const putOns = () => sent.filter((x) => x === 'tryon.put_on').length;
        const before = putOns();
        const asks = async (how, press) => {
          await press();
          await within(page, `Put on's question, by ${how}`, page.locator('[data-sends-ask] [data-sends="5"]').waitFor());
          const rows = await inView('[data-sends-ask] [data-sends-item], [data-sends-ask] [data-sends-head]');
          assert.ok(rows.n === 6 && rows.cut.length === 0, `by ${how}: all five and the head, whole in the question: ${JSON.stringify(rows)}`);
          assert.equal(putOns(), before, `by ${how}: nothing sent before it is seen`);
        };
        if (foot.cut.length > 0) {
          const onBefore = JSON.stringify((await layers()).map((l) => l.id));
          await asks('the button', () => page.locator('[data-panel="settings"] [data-put-on] button').click());
          await page.keyboard.press('Escape');
          await within(page, 'the question closed by Escape, nothing sent', page.locator('[data-sends-ask]').waitFor({ state: 'detached' }));
          await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
          await asks('Enter', () => page.keyboard.press('Enter'));
          await page.getByRole('button', { name: 'Cancel' }).click();
          await within(page, 'the question closed by Cancel', page.locator('[data-sends-ask]').waitFor({ state: 'detached' }));
          await asks('Ctrl Enter', () => page.keyboard.press('Control+Enter'));
          assert.equal(putOns(), before, 'nothing sent by any of them');
          // Only the question's own Put on sends: everything it listed, once.
          const undoWasFive = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? '');
          await page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') }).getByRole('button', { name: 'Put on the house' }).click();
          await within(page, 'put on from the question', until(async () => !((await mine())?.tryon?.looks ?? []).some((l) => !l.gone), 'nothing waits'));
          assert.equal(putOns(), before + 1, 'one Put on, from the question');
          // Undo offers the Put on (the screen has the step) before Ctrl Z takes it back.
          await within(page, 'the screen offers the five put on', page.waitForFunction((was) => { const n = window.glowstack.mine()?.undo_step ?? ''; return n !== '' && n !== was; }, undoWasFive));
          await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
          await page.keyboard.press('Control+z');
          await within(page, 'one Undo takes back the five', until(async () => JSON.stringify((await layers()).map((l) => l.id)) === onBefore, 'the house as before the five'));
          // FX2 review 2, B3: the bar's own look goes into the question with the rest. Five waiting, the bar's typed look a
          // sixth, the bar settled (its button pressable); Enter opens the question with all six; Cancel sends nothing
          // and leaves the bar and its look; Enter again and the question's Put on puts the six on, and the bar finishes.
          const bodies = [];
          const onDo = (r) => { const m = /\/do\/([^?]+)$/.exec(r.url()); if (m && r.method() === 'POST') bodies.push({ name: m[1], body: JSON.parse(r.postData() ?? '{}') }); };
          page.on('request', onDo);
          try {
            await page.evaluate(async (ids) => {
              await window.glowstack.send('tryon.start', { look: ids[0] });
              for (const id of ids.slice(1)) await window.glowstack.send('tryon.add', { look: id });
            }, five);
            await within(page, 'five waiting again', page.locator('[data-panel="settings"] [data-sends="5"]').waitFor());
            // T-bar: what Put on sends is read where it is when the key goes down, not where it was when its rows last
            // changed. The bar's list is read with the house at 100% (no 0% line above it in the foot: all six in view);
            // then another hand sets the house to 0%, and the 0% line, drawn above the list, moves it out of the panel
            // with nothing it lists changed and no box resized. Enter then asks, as it does for any list partly out of view.
            const barSends = '[data-command-panel] [data-sends] [data-sends-item], [data-command-panel] [data-sends] [data-sends-head]';
            const barSettled = () => page.waitForFunction(() => { const b = document.querySelector('[data-command-panel] [data-bar-button] button'); return b && !b.disabled && !b.hasAttribute('data-pending'); });
            assert.equal((await api('dimmer.set', { zone: '', level: 1 })).status, 200, 'the house at 100% while the bar is read');
            await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
            await page.keyboard.press('Control+k');
            await page.keyboard.type('white porch rail for 10 min');
            await within(page, "the bar's look the sixth, listed in its panel", page.locator('[data-command-panel] [data-sends="6"]').waitFor());
            await within(page, 'the bar settled: its button pressable', barSettled());
            assert.equal(await page.locator('[data-command-panel] [data-dark]').count(), 0, 'no 0% line in the bar at 100%');
            // FX2d (choice 2): the band stops where the stack keeps its title, names and result row, so at 1024x768 and
            // 130% the bar's panel holds five of the six (the names' line is 114 px there) and Enter would ask from the
            // start. The read this step moves needs all six in view first: the window is made as much taller as the
            // list's last row is past the panel's bottom or its own scroll box's (FX2d review, M1), and no more (the bar's own foot under the list stays out of
            // sight), so the 0% line still moves the list out; it then stays as it is until the question is open (no
            // box resized between the read and the press). FX10: the bar's panel is the left column, the whole height of the
            // studio, so it may have room past what it holds, where the 0% line would go without moving the list; the
            // window is then made as much shorter (but 2 px), for the same start: the panel no taller than it needs.
            const lastOut = () => page.evaluate(() => { const p = document.querySelector('[data-command-panel]').getBoundingClientRect(); const b = document.querySelector('[data-command-panel] [data-bar-sends]')?.getBoundingClientRect() ?? p; const l = [...document.querySelectorAll('[data-command-panel] [data-sends-item]')].at(-1).getBoundingClientRect(); return Math.ceil(l.bottom - Math.min(p.bottom, b.bottom)); });
            const short = await lastOut();
            // The panel's room past what it holds (the bar says what it needs: the studio's --bar-need).
            const slack = await page.evaluate(() => Math.floor(document.querySelector('[data-command-panel]').getBoundingClientRect().height - parseFloat(getComputedStyle(document.querySelector('[data-studio]')).getPropertyValue('--bar-need'))));
            const by = short > 0 ? short + 2 : slack > 2 ? -(slack - 2) : 0;
            if (by !== 0) {
              await page.setViewportSize({ width: 1024, height: 768 + by });
              await within(page, "the bar's list given its room", page.waitForFunction(() => { const p = document.querySelector('[data-command-panel]').getBoundingClientRect(); const b = document.querySelector('[data-command-panel] [data-bar-sends]')?.getBoundingClientRect() ?? p; const l = [...document.querySelectorAll('[data-command-panel] [data-sends-item]')].at(-1).getBoundingClientRect(); return l.bottom <= Math.min(p.bottom, b.bottom) + 0.5; }));
              await within(page, 'the bar settled in the resized window', barSettled());
            }
            const fits = await inView(barSends);
            assert.ok(fits.n === 7 && fits.cut.length === 0, `the six and the head in view with no 0% line above them (the read this case moves): ${JSON.stringify(fits)}`);
            assert.equal((await api('dimmer.set', { zone: '', level: 0 })).status, 200, 'the house at 0% from another hand');
            await within(page, "the 0% line in the bar's foot", page.locator('[data-command-panel] [data-dark]').waitFor());
            await within(page, 'the bar settled at 0%', barSettled());
            const moved = await inView(barSends);
            assert.ok(moved.cut.length > 0, `the 0% line moves part of the list out of view: ${JSON.stringify(moved)}`);
            const atBar = putOns();
            const nones = () => bodies.filter((x) => x.name === 'tryon.bar' && x.body.none === true).length;
            const nonesBefore = nones();
            await page.keyboard.press('Enter');
            await within(page, "the question, with the bar's look", page.locator('[data-sends-ask] [data-sends="6"]').waitFor());
            // Back to 1024x768: where the window was made taller, the list is cut again; where it was made shorter (FX10),
            // the question has its room, and the window is made shorter again after it, where the list is cut at the 0% line.
            await page.setViewportSize({ width: 1024, height: 768 });
            assert.ok((await page.locator('[data-sends-ask]').innerText()).includes('White on Porch rail'), "the bar's look in the question");
            const six = await inView('[data-sends-ask] [data-sends-item], [data-sends-ask] [data-sends-head]');
            assert.ok(six.n === 7 && six.cut.length === 0, `all six whole in the question: ${JSON.stringify(six)}`);
            await page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') }).getByRole('button', { name: 'Cancel' }).click();
            await within(page, 'the question closed by Cancel', page.locator('[data-sends-ask]').waitFor({ state: 'detached' }));
            if (by < 0) {
              await page.setViewportSize({ width: 1024, height: 768 + by });
              await within(page, 'the list cut again in the shorter window', page.waitForFunction(() => { const p = document.querySelector('[data-command-panel]').getBoundingClientRect(); const b = document.querySelector('[data-command-panel] [data-bar-sends]')?.getBoundingClientRect() ?? p; const l = [...document.querySelectorAll('[data-command-panel] [data-sends-item]')].at(-1).getBoundingClientRect(); return l.bottom > Math.min(p.bottom, b.bottom) + 0.5; }));
            }
            assert.equal(await page.locator('[data-command-panel]').count(), 1, 'Cancel: the bar still open');
            assert.equal(nones(), nonesBefore, 'Cancel: no "none" sent, the bar keeps its look');
            assert.ok(((await mine())?.tryon?.looks ?? []).some((l) => l.bar && !l.gone), "the bar's look still waiting");
            assert.equal(putOns(), atBar, 'Cancel: nothing put on');
            // FX2 review 3, R3-B3: the question dismissed by its backdrop is Cancel: nothing sent, the bar open with its look.
            await page.locator('[data-command-bar] input').focus();
            await within(page, 'the bar settled for the backdrop', page.waitForFunction(() => { const b = document.querySelector('[data-command-panel] [data-bar-button] button'); return b && !b.disabled && !b.hasAttribute('data-pending'); }));
            await page.keyboard.press('Enter');
            await within(page, 'the question, to be dismissed by its backdrop', page.locator('[data-sends-ask] [data-sends="6"]').waitFor());
            await page.mouse.click(5, 500);
            await within(page, 'the question dismissed by its backdrop', page.locator('[data-sends-ask]').waitFor({ state: 'detached' }));
            assert.equal(await page.locator('[data-command-panel]').count(), 1, 'backdrop: the bar still open');
            assert.equal(nones(), nonesBefore, 'backdrop: no "none" sent');
            assert.ok(((await mine())?.tryon?.looks ?? []).some((l) => l.bar && !l.gone), "backdrop: the bar's look still waiting");
            assert.equal(putOns(), atBar, 'backdrop: nothing put on');
            await page.locator('[data-command-bar] input').focus();
            await within(page, 'the bar settled again', page.waitForFunction(() => { const b = document.querySelector('[data-command-panel] [data-bar-button] button'); return b && !b.disabled && !b.hasAttribute('data-pending'); }));
            await page.keyboard.press('Enter');
            await within(page, 'the question again, six', page.locator('[data-sends-ask] [data-sends="6"]').waitFor());
            if (by < 0) await page.setViewportSize({ width: 1024, height: 768 }); // the question's room: all six seen
            const atSix = JSON.stringify((await layers()).map((l) => l.id));
            const undoWasSix = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? '');
            await page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') }).getByRole('button', { name: 'Put on the house' }).click();
            await within(page, 'put on from the question, the bar finished', page.locator('[data-command-panel]').waitFor({ state: 'detached' }));
            await within(page, 'nothing waits', until(async () => !((await mine())?.tryon?.looks ?? []).some((l) => !l.gone), 'nothing waits'));
            assert.equal(putOns(), atBar + 1, 'one Put on, from the question');
            assert.equal(nones(), nonesBefore, 'no "none" sent: the bar\'s look went on with the rest');
            const added = (await layers()).filter((l) => !JSON.parse(atSix).includes(l.id));
            assert.equal(added.length, 6, `six put on: ${JSON.stringify(added.map((l) => l.name))}`);
            assert.ok(added.some((l) => l.name === 'White'), "the bar's White among them");
            await within(page, 'the screen offers the six put on', page.waitForFunction((was) => { const n = window.glowstack.mine()?.undo_step ?? ''; return n !== '' && n !== was; }, undoWasSix));
            await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
            await page.keyboard.press('Control+z');
            await within(page, 'one Undo takes back the six', until(async () => JSON.stringify((await layers()).map((l) => l.id)) === onBefore, 'the house as before the six'));
            // FX2 review 2, B2: names at their limits (ten looks of 60 characters on a place of 40) make a list taller
            // than the question can show. The question still fits the window, its buttons in view; its Put on is held
            // until the list has been read to its end (Enter on it sends nothing); then it sends what it listed, once.
            const ten = (await (await fetch(`${gs.url}/api/v1/presets`)).json()).presets.slice(0, 10);
            const long = (i) => `Look ${i} with a long name, slow over every gate and the low walls`.slice(0, 60);
            const P40 = 'Porch rail, steps and the long side path';
            try {
              for (const [i, p] of ten.entries()) assert.equal((await page.evaluate(([id, name]) => window.glowstack.send('looks.rename', { look: id, name }), [p.id, long(i)])).kind, 'done');
              assert.equal((await page.evaluate((name) => window.glowstack.send('place.rename', { place: 'porch', name }), P40)).kind, 'done');
              await page.evaluate(async (ids) => {
                await window.glowstack.send('tryon.start', { look: ids[0], place: { targets: ['porch'], except: [] } });
                for (const id of ids.slice(1)) await window.glowstack.send('tryon.add', { look: id, place: { targets: ['porch'], except: [] } });
              }, ten.map((p) => p.id));
              await within(page, 'ten waiting', page.locator('[data-panel="settings"] [data-sends="10"]').waitFor());
              const atTen = putOns();
              const tenBefore = JSON.stringify((await layers()).map((l) => l.id));
              await page.locator('[data-panel="settings"] [data-put-on] button').click();
              await within(page, 'the question, ten', page.locator('[data-sends-ask] [data-sends="10"]').waitFor());
              const ask = page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') });
              const fits = await ask.evaluate((d) => { const r = d.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
              assert.ok(fits.top >= 0 && fits.bottom <= fits.h, `the question fits the window: ${JSON.stringify(fits)}`);
              const askButtons = await inView('[role="dialog"] [data-sends-ask] ~ * button, [role="dialog"] button');
              assert.equal(askButtons.cut.length, 0, `its buttons in view: ${JSON.stringify(askButtons)}`);
              const confirmTen = ask.getByRole('button', { name: 'Put on the house' });
              assert.equal(await confirmTen.isDisabled(), true, 'held until the list is read to its end');
              // Held is disabled: neither a click nor Enter can reach it (a disabled button takes no focus and no click).
              assert.equal(await confirmTen.evaluate((b) => b.disabled && (b.focus(), document.activeElement !== b)), true, 'held: disabled, and takes no focus');
              await page.keyboard.press('Enter');
              assert.equal(putOns(), atTen, 'Enter in the question while Put on is held sends nothing');
              assert.equal(await page.locator('[data-sends-ask]').count(), 1, 'the question still open');
              // Read to its end from the keyboard: the list is a stop of its own.
              await page.locator('[data-sends-ask]').focus();
              await page.keyboard.press('End');
              await within(page, 'the list read to its end', page.locator('[data-sends-ask][data-seen]').waitFor());
              await within(page, 'Put on pressable', page.waitForFunction(() => { const b = [...document.querySelectorAll('[role="dialog"] button')].find((x) => x.textContent === 'Put on the house'); return !!b && !b.disabled; }));
              const undoWasTen = await page.evaluate(() => window.glowstack.mine()?.undo_step ?? '');
              await confirmTen.click();
              await within(page, 'nothing waits after the ten', until(async () => !((await mine())?.tryon?.looks ?? []).some((l) => !l.gone), 'nothing waits')).catch(async (e) => {
                const at = await page.evaluate(() => ({ ask: document.querySelector('[role="dialog"]')?.innerText.slice(-200) ?? null, seen: !!document.querySelector('[data-sends-ask][data-seen]'), foot: document.querySelector('[data-panel="settings"] [data-foot-more]')?.innerText.slice(0, 300) ?? null, waiting: (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length }));
                throw new Error(`${e.message}; sent: ${JSON.stringify(sent.slice(-6))}; page: ${JSON.stringify(at)}`);
              });
              assert.equal(putOns(), atTen + 1, 'one Put on, of what it listed');
              assert.equal((await layers()).filter((l) => !JSON.parse(tenBefore).includes(l.id)).length, 10, 'the ten on');
              await within(page, 'the screen offers the ten', page.waitForFunction((was) => { const n = window.glowstack.mine()?.undo_step ?? ''; return n !== '' && n !== was; }, undoWasTen));
              await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
              await page.keyboard.press('Control+z');
              await within(page, 'one Undo takes back the ten', until(async () => JSON.stringify((await layers()).map((l) => l.id)) === tenBefore, 'the house as before the ten'));
            } finally {
              for (const p of ten) await page.evaluate(([id, name]) => window.glowstack.send('looks.rename', { look: id, name }), [p.id, p.name]);
              await page.evaluate(() => window.glowstack.send('place.rename', { place: 'porch', name: 'Porch' }));
            }
          } finally {
            page.off('request', onDo);
          }
        } else {
          await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
        }
      } finally {
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      await within(page, 'nothing waiting', page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length));
      assert.equal((await api('dimmer.set', { zone: '', level: 1 })).status, 200, 'the house back at 100%');

      // Other hands: another hand's change to the chosen row's look tags its row and takes away neither the choice nor the edit waiting.
      await choose('busy-08');
      await page.locator('[data-panel="settings"] input[data-track="strip"]').focus();
      await page.keyboard.press('ArrowLeft');
      await editShown('busy-08');
      const other = await api('look.change', { look: 'busy-08', settings: { brightness: 0.5 } });
      assert.equal(other.status, 200, `another hand's change: ${await other.text()}`);
      await page.waitForSelector('[data-stack] [data-row-line="busy-08"] [data-tag]');
      assert.match(await page.locator('[data-stack] [data-row-line="busy-08"] [data-tag]').textContent(), /API · just now/);
      assert.equal(await row('busy-08').getAttribute('aria-current'), 'true', 'still chosen');
      assert.equal(await tried(), 1, 'the edit still waits');
      assert.match(await page.getByRole('button', { name: /Who else is here/ }).getAttribute('aria-label'), /API/, 'the top bar names the other hand');

      // A Looks click with the edit waiting adds to it ("Try another look with it"), never a replacing start.
      const starts = sent.filter((x) => x === 'tryon.start').length;
      await page.getByRole('button', { name: 'Try another look with it' }).click();
      await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).length === 2);
      assert.equal(sent.filter((x) => x === 'tryon.start').length, starts, 'no replacing start');
      assert.ok(sent.includes('tryon.add'));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).length);

      // Looks managed from the Looks panel: Rename from a look's menu. The Discard answered first (the panel offers no
      // Discard), so this Escape lets the row go rather than discard again; Looks comes back.
      await settledPanel();
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-panel="looks"] [data-look]');
      const item = page.locator('[data-panel="looks"] [data-look]').first();
      const id = await item.getAttribute('data-look');
      await item.locator('[data-manage-menu] button').click();
      await page.getByRole('menuitem', { name: /^Rename/ }).click();
      await page.getByRole('dialog').getByRole('textbox').fill('Renamed at the desk');
      await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
      await page.waitForFunction((l) => document.querySelector(`[data-panel="looks"] [data-look="${l}"]`)?.textContent?.includes('Renamed at the desk'), id);

      // One light's card at a desk (review 1, S1): /light/{pixel} in the right-hand panel, what is known of the light
      // and what is on it, by membership; Choose chooses its place.
      const strip = site.strips.find((x) => x.last >= x.first && x.place);
      const px = strip.reversed ? strip.last : strip.first; // its light 1
      await goto(page, `${gs.url}/v2/light/${px}`, { waitUntil: 'load' });
      await live(page);
      await page.waitForSelector('[data-panel="light"] [data-light-on="house"]');
      assert.equal(await page.locator('#light-title').textContent(), `${strip.name} · light 1`);
      assert.match(await page.locator('[data-panel="light"] dl').textContent(), new RegExp(`${strip.name}, light 1 of`));
      assert.equal(await page.locator('[data-light-dimmers]').textContent().then((t) => t.startsWith('The house at 100%')), true, 'its dimmers as they are');
      assert.ok(!/shows/.test(await page.locator('[data-panel="light"]').textContent()), 'nothing of what will show');
      await page.locator('[data-panel="light"]').getByRole('button', { name: /^Choose / }).click();
      await page.waitForFunction(() => !document.querySelector('[data-panel="light"]'));
      const known = await (await fetch(`${gs.url}/api/ui/v1/lights/${px}`)).json();
      assert.equal(new URL(page.url()).searchParams.get('for'), known.place, "the light's place chosen: Looks for it");
      // Review 2, S2: a light that could not be read is not said to be absent; Read it again reads it.
      const errs0 = seen.errors.length;
      await page.route('**/api/ui/v1/lights/**', (r) => r.fulfill({ status: 503, body: 'held for the read' }));
      await goto(page, `${gs.url}/v2/light/${px}`, { waitUntil: 'load' });
      await live(page);
      await page.waitForSelector('[data-panel="light"] [data-light-failed]');
      assert.equal(await page.locator('#light-title').textContent(), 'This light couldn’t be read');
      await page.unroute('**/api/ui/v1/lights/**');
      // The forced 503 is this read's own, and nothing else went wrong while it held.
      for (const e of seen.errors.splice(errs0)) assert.match(e, /503/, `only the forced failure: ${e}`);
      await page.locator('[data-panel="light"]').getByRole('button', { name: 'Read it again' }).click();
      await page.waitForFunction((t) => document.querySelector('#light-title')?.textContent === t, `${strip.name} · light 1`);
      await page.locator('[data-panel="light"]').getByRole('button', { name: /^Choose / }).click();
      await page.waitForFunction(() => !document.querySelector('[data-panel="light"]'));

      // Review 2, M2: a hold on the house is the kit's one press, its timer the press's own. The reviewer's schedule:
      // down on a light, the window's blur, the release outside the picture; the page's time then moves on past the
      // hold's 500 ms and nothing opens. Then a hold that is held: the light's card, once, and its release nothing more.
      const canvas = page.locator('canvas[role="img"]');
      await page.waitForFunction(() => window.glowstack.house()?.state === 'drawn');
      const box = await canvas.boundingBox();
      const spot = await page.evaluate(([w, h]) => {
        for (let y = 12; y < h - 12; y += 6) for (let x = 12; x < w - 12; x += 6) {
          const p = window.glowstack.house().pick(x, y);
          if (p) return { x, y, pixel: p.pixel };
        }
        return null;
      }, [box.width, box.height]);
      assert.ok(spot, 'a light on the picture');
      const picksNow = () => page.evaluate(() => window.glowstack.house().picks().map((p) => p.hold));
      const before = (await picksNow()).length;
      const from = page.url();
      await paused(page, async () => {
        await page.mouse.move(box.x + spot.x, box.y + spot.y);
        await page.mouse.down();
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        // Its release, outside the picture (the reviewer's injected event: a real one off the picture would drag the
        // picture round under the held button first).
        await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0 })));
        await page.clock.runFor(1500);
      }, { live: true }); // the link proven at the stopped clock: the blur ends this hold, never the link's loss
      await page.mouse.up(); // the mouse's own button, let go where it went down: no press is live to hear it
      assert.equal(page.url(), from, 'an ended hold opens nothing');
      assert.deepEqual((await picksNow()).slice(before), [], 'and the picture told nothing');
      await paused(page, async () => {
        await page.mouse.move(box.x + spot.x, box.y + spot.y);
        await page.mouse.down();
        await page.clock.runFor(600);
      }, { live: true }); // T-hold: without it the page's own pings stop with its clock, and evidence 2.5 s old at the down
      // shuts the gate inside runFor: the link's loss abandons every press, this hold with it, and nothing opens.
      await page.waitForURL((u) => u.pathname === `/v2/light/${spot.pixel}`);
      await page.mouse.up();
      await page.waitForSelector('[data-panel="light"]');
      assert.deepEqual((await picksNow()).slice(before), [true], 'one hold; its release told nothing more');

      // The one request this case fails on purpose (the two-handle schedule's first drag, held unsent and let fail so
      // the server never sees it) is no error of the page's; every other is.
      const failedOnPurpose = (e) => /\/do\/tryon\.change net::ERR_FAILED$/.test(e) || e === 'console: Failed to load resource: net::ERR_FAILED';
      const onPurpose = seen.errors.filter(failedOnPurpose);
      assert.ok(onPurpose.length <= 2, `only the one request failed on purpose: ${JSON.stringify(onPurpose)}`);
      assert.deepEqual(seen.errors.filter((e) => !failedOnPurpose(e)), []);
    } finally {
      await ctx.close();
    }
  });

  // WP6's Adjust and Eyes up, on a phone, once: the screens wire what unit and Go tests hold (phone/adjust.ts,
  // phone/eyesup.ts, settings/visit.ts; internal/uiapi's conflict_version_test.go) to the house. Opened by a card's
  // arrow, a visit (a key's step, a travel, a bigger place from the title, Stays on) is one step of the session's
  // undo list, though a phone has no Undo (jobs E3, E6; FX11). Put mine back names the conflict shown (review 1, R2). On Eyes up: the surface takes every
  // touch and the column its mockup height (computed); an up drag is brighter; a refusal is said in the mode's own
  // line (S1); no Undo there, before a change or after (FX11). The site
  // document refused is said with Try again on Adjust and Eyes up (S2); a look not on is said; and "Try it on this
  // screen first" makes the look this screen's try-on.
  y2.test('Adjust and Eyes up on a phone: a visit one undo step, a conflict named, no Undo, what did not take said', { skip }, async () => {
    const api = async (method, path, body) => {
      const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!r.ok) throw new Error(`${method} ${path}: ${await r.text()}`);
      return r.status === 204 ? {} : r.json();
    };
    const layer = async (id) => (await layers()).find((l) => l.id === id);
    const { ctx, page } = await phone();
    await ctx.clock.install();
    const seen = watch(page);
    // answered(press, command) presses, then waits for that command's own reply and its body (see the case above).
    const answered = async (press, command = 'look.change') => {
      const reply = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/do/${command}`));
      await press();
      await (await reply).finished();
    };
    const onAdjust = async (id) => {
      await page.waitForURL(new RegExp(`/v2/look/${id}$`));
      await page.getByRole('button', { name: /^Eyes up:/ }).waitFor();
      await live(page);
    };
    /** touchDrag moves one finger as a touch screen does (CDP) and lifts it, or, with cancel, the system takes it. */
    const touchDrag = async (x0, y0, x1, y1, { cancel = false } = {}) => {
      const cdp = await ctx.newCDPSession(page);
      const at = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x0, y0) });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8) });
      await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
      await cdp.detach();
    };
    try {
      // A visit from Tonight's card arrow, one step of the session's undo list (E3, E6).
      const { id } = await api('POST', '/api/v1/layers', { effect: 'chase', target: 'porch-rail', params: { speed: '0.6 m/s', brightness: 0.5 } });
      await goto(page, `${gs.url}/v2/`);
      await live(page);
      await page.locator(`a[href$="look/${id}"]`).first().click();
      await onAdjust(id);
      await page.getByRole('slider', { name: /^Brightness of/ }).focus();
      await answered(() => page.keyboard.press('ArrowRight'));
      await answered(() => page.getByRole('radio', { name: 'Ripple' }).click());
      await page.getByRole('button', { name: /Change where it is/ }).click();
      assert.equal(await page.getByText('Trying on · this screen only').count(), 0, 'the list that moves real light has no cool line');
      await page.getByRole('textbox', { name: /Search places/ }).fill('Porch');
      // Choosing a place completes the choice (FX1, D8): back at Adjust, with no Close to find.
      await answered(() => page.getByRole('button', { name: /^Porch\b/ }).first().click());
      await onAdjust(id);
      await page.getByRole('button', { name: /^Stays on/ }).click();
      await answered(() => page.getByRole('radio', { name: 'For 1 hour from now' }).click());
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      const changed = await layer(id);
      assert.deepEqual([changed.params.brightness, changed.params.mapping, changed.target, Boolean(changed.lifetime)], [0.51, 'from-the-tower', 'porch', true], 'the visit reached the house');
      await page.getByRole('button', { name: 'Close' }).first().click();
      await page.locator('main h1', { hasText: 'Tonight' }).waitFor();
      // FX11: a phone has no Undo: none on Tonight after the visit, nor on Adjust. The visit is still one step of the
      // session's undo list (the server's, unchanged, which a desk's Ctrl Z would send): the session's undo of its
      // newest step, by the page's command path, takes back the whole visit.
      await page.waitForFunction(() => window.glowstack.mine()?.undo_step);
      assert.equal(await page.locator('[data-undo]').count(), 0, 'no Undo row on Tonight');
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo or Redo on Tonight');
      assert.equal((await page.evaluate(() => window.glowstack.send('undo', { step: window.glowstack.mine()?.undo_step ?? '' }))).kind, 'done', 'the session\'s undo');
      await until(async () => {
        const l = await layer(id);
        return l.params.brightness === 0.5 && !l.params.mapping && l.target === 'porch-rail' && !l.lifetime;
      }, 'one undo takes back the whole visit');

      // S50 (FX2, review 1, M1): a key's step is shown until its own command is answered, so the next key steps from
      // it; another hand's write inside the run is shown at once, and the next key steps from that. Whose a value is
      // is the server's to say (a state message's writes), never read from the number: here another hand writes a
      // value between where the run began and its newest. Every answer is held at the boundary, so nothing of this
      // read depends on when an answer arrives.
      await goto(page, `${gs.url}/v2/look/${id}`);
      await onAdjust(id);
      const bright = page.getByRole('slider', { name: /^Brightness of/ });
      assert.equal(await bright.inputValue(), '50');
      const heldChanges = await commandAnswer(page, 'look.change', { hold: true }, { times: 0 });
      // The page's clock stopped while the answers are held, so no limit of its own (an answer's 5 s) ends them.
      try {
        await paused(page, async () => {
          await bright.focus();
          for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
          await within(page, 'the first step at the server, its answer held', heldChanges.arrived);
          await within(page, "five steps shown, each from the one before, none answered", until(async () => (await bright.inputValue()) === '45', 'the strip at 45'));
          await within(page, 'the house has the first step only', until(async () => (await layer(id)).params.brightness === 0.49, 'the first step at the server'));
          await api('PATCH', `/api/v1/layers/${id}`, { params: { brightness: 0.47 } });
          await within(page, "another hand's 47, inside the run, shown at once", until(async () => (await bright.inputValue()) === '47', 'the strip at 47'));
          await page.keyboard.press('ArrowLeft');
          await within(page, 'the next key steps from 47', until(async () => (await bright.inputValue()) === '46', 'the strip at 46'));
          await within(page, 'the held answers', heldChanges.release());
        }, { live: true });
      } finally {
        heldChanges.stop();
      }
      await within(page, 'the newest step at the house', until(async () => (await layer(id)).params.brightness === 0.46, 'the step from 47 is what the house holds'));
      await within(page, 'shown as the house has it', until(async () => (await bright.inputValue()) === '46', 'the strip at 46'));

      // FX2 review 3, R3-B1: a dimmer (useLive, Dimmers) shows another hand's write at once and its next key steps from
      // it: the released value and the completed value end alike. Every dimmer.set answer held, the clock stopped:
      // another hand writes inside the run (97 after 100 to 95), and then outside it (40 after 96 to 91).
      {
        const other = async (level) => {
          const r = await fetch(`${gs.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: 'shed', level }) });
          assert.equal(r.status, 200, `another hand's dimmer.set: ${r.status}`);
          return (await r.json()).v;
        };
        const dimmerLevels = [];
        page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/do/dimmer.set')) dimmerLevels.push(JSON.parse(r.postData() ?? '{}').level); });
        await other(1);
        await goto(page, `${gs.url}/v2/dimmers`);
        const shed = page.getByRole('slider', { name: 'Shed dimmer' });
        await within(page, "the shed's dimmer at 100", until(async () => (await shed.inputValue()) === '100', 'the dimmer at 100'));
        const runOf = async (from, steps, foreign, shown) => {
          const held = await commandAnswer(page, 'dimmer.set', { hold: true }, { times: 0 });
          try {
            await paused(page, async () => {
              await shed.focus();
              for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowLeft');
              await within(page, 'the first step at the server, its answer held', held.arrived);
              await within(page, `${steps} steps shown`, until(async () => (await shed.inputValue()) === String(from - steps), `the dimmer at ${from - steps}`));
              const at = await other(foreign / 100);
              await within(page, "another hand's write arrived", page.waitForFunction((x) => window.glowstack.v() >= x, at));
              await within(page, `another hand's ${foreign} shown`, until(async () => (await shed.inputValue()) === String(foreign), `the dimmer at ${foreign}`));
              await page.keyboard.press('ArrowLeft');
              await within(page, `the next key steps from ${foreign}`, until(async () => (await shed.inputValue()) === String(shown), `the dimmer at ${shown}`));
              await within(page, 'the held answers', held.release());
            }, { live: true });
          } finally {
            held.stop();
          }
          await within(page, `${shown}% the last level sent`, until(async () => dimmerLevels.at(-1) === shown / 100, `the last dimmer.set at ${shown / 100}`));
          await within(page, `${shown}% shown as the house holds it`, until(async () => (await shed.inputValue()) === String(shown), `the dimmer at ${shown}`));
        };
        await runOf(100, 5, 97, 96);
        await runOf(96, 5, 40, 39);
        await other(1);
        await page.keyboard.press('Escape');
      }

      // Put mine back names the conflict shown (R2).
      const solid = (await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } })).id;
      await goto(page, `${gs.url}/v2/look/${solid}`);
      await onAdjust(solid);
      await answered(() => page.getByRole('radio', { name: 'Green' }).click());
      await api('PATCH', `/api/v1/layers/${solid}`, { params: { color: '#0000ff' } });
      await page.getByText(/^Changed on/).waitFor();
      const shownVersion = await page.evaluate(() => window.glowstack.mine()?.conflict?.version);
      const settle = page.waitForRequest((r) => r.url().endsWith('/do/conflict.settle'));
      await answered(() => page.getByRole('button', { name: 'Put mine back' }).click(), 'conflict.settle');
      assert.equal(JSON.parse((await settle).postData()).expect, shownVersion, 'the press names the conflict shown');
      await until(async () => (await layer(solid)).params.color === '#00ff40', 'mine back');

      // A look that crawls a light every 8 seconds (FX1, D1): Adjust's slider and Eyes up say the one speed, at
      // the look's lights per meter, and neither says Stopped; the thumb stands off the zero mark. The words are
      // units.test.ts's; this is each screen's wiring of them. Two page loads.
      const { id: crawl } = await api('POST', '/api/v1/layers', { effect: 'chase', target: 'porch', params: { speed: '1 px/8s' } });
      await goto(page, `${gs.url}/v2/look/${crawl}`);
      await onAdjust(crawl);
      const speed = page.getByRole('slider', { name: 'Speed', exact: true });
      const [spokenAdjust, thumb] = [await speed.getAttribute('aria-valuetext'), Number(await speed.inputValue())];
      await goto(page, `${gs.url}/v2/look/${crawl}/eyes-up`);
      await page.getByText('Drag anywhere on the screen.').waitFor();
      const eyesWords = await page.locator('#eyes-speed').innerText();
      // Eyes up has no Undo (FX11), before a change there or after.
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo)/ }).count(), 0, 'no Undo on Eyes up before a change there');
      assert.match(spokenAdjust, /^1 inch every \d+ seconds, forward$/, `Adjust says the crawl (${spokenAdjust})`);
      assert.equal(eyesWords, `1 in every ${spokenAdjust.match(/every (\d+)/)[1]} s`, 'Eyes up says the speed Adjust says');
      assert.ok(thumb >= 0.05, `the thumb stands off Stopped (${thumb})`);
      // Its light path, with the server's own answer but for the controllers step, marked not checked as it is
      // before any controller is heard from (FX1, D4; practice mode never is): that step draws its own mark and
      // words, never the tick. The rule is the Go test's (TestAFactAboutTheHouseComesBeforeAChoice). One page load.
      // Routed (harness.mjs): a refetch of why still in this handler when it is removed is finished first, never
      // answered after its removal (T-unroute).
      const notChecked = await routed(page, '**/api/ui/v1/why?*', async (r) => {
        const w = await (await r.fetch()).json();
        w.steps[3] = { ...w.steps[3], status: 'not_checked', text: 'Shed high: not checked yet.' };
        await r.fulfill({ json: w });
      });
      await goto(page, `${gs.url}/v2/why/look/${crawl}`);
      const ctl = page.locator('[data-step="controllers"]');
      await ctl.waitFor();
      const marks = await ctl.evaluate((e) => ({ tick: e.innerText.includes('Fine'), mark: e.querySelector('[data-mark="not-checked"]')?.textContent ?? null }));
      await notChecked.stop();
      assert.deepEqual(marks, { tick: false, mark: 'Not checked yet' }, 'a step not checked has its own mark, never a tick');
      // A look taken off while its light path is being asked for (WP21; a landing run under load met it by chance):
      // the question reaches the server after the look has gone, and its answer is a 404. The screen says the look is
      // no longer on, which is so; that 404 is the one allowed below. The order is forced: the page's why is held
      // until the look is off. No page load: the light path open above asks again, as it does when its look changes
      // (claim.ts), and that question is held. (A page load here once let the request held be the old document's, a
      // question of its own the load then cut off, and the new document, the look gone from the house when it came,
      // never asked: no 404, an empty list; FX10 forced it, the old document made to ask just before the load.)
      let letWhyGo;
      const whyHeld = new Promise((ok) => (letWhyGo = ok));
      let whyAsked;
      const whyArrived = new Promise((ok) => (whyAsked = ok));
      const lateWhy = await routed(page, '**/api/ui/v1/why?*', async (r) => {
        whyAsked();
        await whyHeld;
        await r.fallback();
      });
      await api('PATCH', `/api/v1/layers/${crawl}`, { params: { brightness: 0.4 } });
      await within(page, 'the light path asked for again, held', whyArrived);
      await api('DELETE', `/api/v1/layers/${crawl}`);
      letWhyGo();
      await page.locator('main h1', { hasText: 'That look is no longer on' }).waitFor();
      await lateWhy.stop();
      const goneWhy = `http 404: ${gs.url}/api/ui/v1/why?look=${crawl}`;
      // The heading comes from the house topic, which can arrive before the held request's answer is logged (FX7's
      // landing run): the 404 is waited for as a state, bounded.
      await until(async () => seen.errors.includes(goneWhy), `the light path of a look taken off is answered 404: ${seen.errors}`).catch(() => {});
      assert.ok(seen.errors.includes(goneWhy), `the light path of a look taken off is answered 404: ${seen.errors}`);

      // Eyes up: computed values, a drag, a refusal said, and no Undo after a change (FX11).
      const { id: eyes } = await api('POST', '/api/v1/layers', { effect: 'chase', target: 'porch', params: { speed: '0.6 m/s', brightness: 0.5 } });
      await goto(page, `${gs.url}/v2/look/${eyes}/eyes-up`);
      const surface = page.locator('[data-eyes-surface]');
      await page.getByText('Drag anywhere on the screen.').waitFor();
      await live(page);
      assert.equal(await surface.evaluate((e) => getComputedStyle(e).touchAction), 'none', 'the whole window is the dimmer');
      const column = await page.locator('[data-eyes-column]').evaluate((e) => e.getBoundingClientRect().height);
      assert.ok(column >= 400, `the column has the mockup's height at 390 by 844 (${column} px; review 1, S3)`);
      const up = await layer(eyes);
      await answered(async () => {
        await page.mouse.move(195, 600);
        await page.mouse.down();
        await page.mouse.move(195, 600 - 844 * 0.2, { steps: 6 });
        await page.mouse.up();
      });
      await until(async () => (await layer(eyes)).params.brightness > up.params.brightness + 0.1, 'an up drag is brighter');
      assert.equal(await page.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo on Eyes up after a change there');
      assert.equal(await page.locator('[data-undo]').count(), 0, 'no Undo row on Eyes up');
      const late = await commandAnswer(page, 'look.change', { refuse: { code: 'stale', text: 'That change arrived too late.', fix: 'Please try it again.' } }, { times: 0 });
      await surface.focus();
      await page.keyboard.press('ArrowUp');
      await page.getByRole('alert').filter({ hasText: 'That change arrived too late. Please try it again.' }).waitFor();
      await late.stop();
      await answered(() => page.keyboard.press('ArrowUp'));
      await api('PATCH', `/api/v1/layers/${eyes}`, { params: { brightness: 0.3 } });
      await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('30'), 'the other change shows');
      // Decision 34 (K2c review 1, M2): a held ArrowUp's repeats each step from what is committed. The first step
      // answered and its echo shown, then a repeat with the key still down: the two send different values (35 %, then
      // 40 %), never the first again.
      const stepped = [];
      const heard = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && stepped.push(JSON.parse(r.postData()).settings?.brightness);
      page.on('request', heard);
      await surface.focus();
      await answered(() => page.keyboard.down('ArrowUp'));
      await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('35'), "the first step's echo shown");
      await answered(() => page.keyboard.down('ArrowUp')); // a repeat: the key is still down
      await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('40'), "the repeat's echo shown");
      await page.keyboard.up('ArrowUp');
      page.off('request', heard);
      assert.deepEqual(stepped.map((b) => Math.round(b * 100)), [35, 40], `two repeats with a committed echo between them send two values: ${JSON.stringify(stepped)}`);
      await api('PATCH', `/api/v1/layers/${eyes}`, { params: { brightness: 0.3 } });
      await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('30'), 'back to 30 from elsewhere');
      // A touch the system cancels abandons the drag (review 2, M1): on Sparkle's decay, which goes only on
      // release, a sideways drag the slider owns and then a system cancel send nothing, on Adjust's slider
      // and on Eyes up's surface; the house keeps its decay.
      const { id: sparkle } = await api('POST', '/api/v1/layers', { effect: 'sparkle', target: 'porch', params: { decay: '2 s' } });
      const cancelled = [];
      const listen = (r) => r.method() === 'POST' && r.url().includes('/do/look.change') && cancelled.push(r.postData());
      await goto(page, `${gs.url}/v2/look/${sparkle}`);
      await onAdjust(sparkle);
      const decay = page.locator('[data-setting="decay"]').getByRole('slider');
      await decay.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const db = await decay.boundingBox();
      page.on('request', listen);
      await touchDrag(db.x + db.width * 0.3, db.y + db.height / 2, db.x + db.width * 0.8, db.y + db.height / 2, { cancel: true });
      await goto(page, `${gs.url}/v2/look/${sparkle}/eyes-up`);
      await page.getByText('Right is faster').waitFor();
      await live(page);
      await touchDrag(120, 450, 330, 455, { cancel: true });
      // Each route's late judging (a turn later, gesture.ts) has run once the page has answered a round trip of its own.
      await page.evaluate(() => new Promise((ok) => setTimeout(ok, 0)));
      page.off('request', listen);
      assert.deepEqual(cancelled, [], 'a cancelled touch sends nothing, on Adjust or on Eyes up');
      assert.equal((await layer(sparkle)).params.decay, '2 s', 'the house keeps its decay');

      // One owner and one queue (decision 27; review 3). Each read holds the first command's reply, makes a
      // second value wait behind it, ends the gesture another way, then answers: nothing more is sent. The
      // page records each command as its fetch is called, so a send is seen in the task that makes it, and
      // counts each reply handled with a MessageChannel tick, which the paused clock does not hold, so every
      // promise of the reply has run when it counts.
      await page.addInitScript(() => {
        const rec = (window.__sent = { posts: [], answered: 0 });
        const f = window.fetch;
        window.fetch = (u, o) => {
          if (/\/do\//.test(String(u))) rec.posts.push(String(u).replace(/.*\/do\//, '') + ' ' + o?.body);
          return f(u, o);
        };
        const json = Response.prototype.json;
        Response.prototype.json = function () {
          const r = json.call(this);
          if (/\/do\//.test(this.url)) void r.finally(() => { const c = new MessageChannel(); c.port1.onmessage = () => rec.answered++; c.port2.postMessage(0); });
          return r;
        };
      });
      const sent = () => page.evaluate(() => window.__sent.posts.filter((b) => b.startsWith('look.change ')).map((b) => JSON.parse(b.slice(12)).settings));
      const answeredCount = () => page.evaluate(() => window.__sent.answered);
      /** hold holds the next look.change's reply until release() answers it, as the server answered. */
      const hold = async () => {
        const h = await commandAnswer(page, 'look.change', { hold: true }); // fetched at once, answered on release
        return {
          got: h.arrived,
          answer: async () => {
            const was = await answeredCount();
            await h.release();
            await until(async () => (await answeredCount()) > was, 'the held reply handled');
          },
        };
      };

      // The wheel (R3-M1): a mouse drag, a second color waiting, then a system cancel; the reply comes before
      // anything else can run. The owner hears the cancel in its own task: the waiting color is never sent.
      const { id: hue } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      await goto(page, `${gs.url}/v2/look/${hue}/setting?name=color`);
      const wheel = page.getByRole('slider', { name: 'Color wheel' });
      await wheel.waitFor();
      await wheel.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const disc = await wheel.locator('..').boundingBox();
      const wy = disc.y + disc.height / 2;
      await paused(page, async () => {
        const first = await hold();
        await page.mouse.move(disc.x + disc.width * 0.2, wy);
        await page.mouse.down();
        for (const f of [0.3, 0.4, 0.5]) await page.mouse.move(disc.x + disc.width * f, wy);
        await first.got;
        await page.clock.runFor(40);
        await page.mouse.move(disc.x + disc.width * 0.75, wy);
        await page.clock.runFor(40); // the pacer hands the second color on: it waits behind the first
        assert.equal((await sent()).length, 1, 'one color sent, the next waiting');
        await wheel.locator('..').dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', bubbles: true });
        await first.answer();
        assert.equal((await sent()).length, 1, 'the wheel: the color waiting when the system cancelled is never sent');
        await page.mouse.up();
      }, { live: true });

      // Leaving Tonight mid-drag (R3-M2): a card's brightness dragged by a finger that stays down, the first
      // step in flight and the next waiting; a link to another screen (a card's arrow, to Adjust). Nothing is
      // sent on the next screen.
      await goto(page, `${gs.url}/v2/`);
      const card = page.getByRole('slider', { name: /^Brightness of/ }).first();
      await card.waitFor();
      // T-frame: nothing on Tonight moves under the thumb when the page is scrolled and a change the person did not
      // make resizes it. The picture's height is fitted to the newest card (useFitStage): read from the sticky tab bar's
      // top plus the scroll, a re-fit while scrolled gave the picture its full height and moved the cards down 78 px
      // (review 1's schedule: a brightness touch sent look.take_off); a window made shorter re-fitted only at the next
      // card's change (M2); and at the page's end a look taken off by another hand shortened the page, the browser
      // pulled the scroll back, and the strip came down under the finger (M3). Three schedules, each forced by another
      // hand's change or the window's height, each read once the fit made from that change is drawn: the screen's
      // data-fit-asked numbers each fit as it is measured, data-fit the one the picture has (set after its commit), and
      // the test's own observer runs after the screen's (created later), so the number it reads is the change's fit.
      // What else moves on Tonight at that moment is waited for by name first: the older looks' forms ("Hidden
      // under", about a second after the cards), the house drawn with a frame and every lazy part in (ready), Undo's
      // row, the power topic (the strip's bolt), and the fit of all that drawn.
      const fitNow = () => page.evaluate(() => { const el = document.querySelector('[data-fit-asked]'); return { asked: Number(el.dataset.fitAsked), drawn: Number(el.dataset.fit ?? 0), screen: Number(el.dataset.fitScreen ?? 0) }; });
      const fitDrawn = (what, rev) => within(page, what, page.waitForFunction((r) => { const el = document.querySelector('[data-fit-asked]'); return Number(el?.dataset.fit ?? 0) >= (r ?? Number(el?.dataset.fitAsked)); }, rev));
      // Where the strip is, in the page and on screen, and the scroll (the picture's height beside it, said, not compared:
      // the fit may rightly change it when a part above it changes, so long as the strip stays).
      const where = ({ doc, view, scrollY }) => ({ doc, view, scrollY });
      const geo = () => card.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return { doc: Math.round(r.top + scrollY), view: Math.round(r.top), scrollY: Math.round(scrollY), picture: Math.round(document.querySelector('section[data-house]').firstElementChild.getBoundingClientRect().height) };
      });
      /** watchResize arms: once sel's box has resized (with the look gone, when gone is given), the fit asked for then. */
      const watchResize = (sel, gone = null) => page.evaluate(([sel, gone]) => {
        const el = document.querySelector(sel);
        const was = Math.round(el.getBoundingClientRect().height);
        window.__resized = new Promise((ok) => {
          const o = new ResizeObserver(([e]) => {
            if (Math.round(e.contentRect.height) === was || (gone && document.querySelector(`li[data-look="${gone}"]`))) return;
            o.disconnect();
            ok(Number(document.querySelector('[data-fit-asked]').dataset.fitAsked));
          });
          o.observe(el);
        });
      }, [sel, gone]);
      const resized = (what) => within(page, what, page.evaluate(() => window.__resized));
      const holdAt = () => within(page, 'the page held for the scroll it is at', page.waitForFunction(() => document.querySelector('[data-hold-for]')?.dataset.holdFor === String(Math.round(scrollY))));
      // Each in a form the server gives it (its answer returned, not necessarily measured: these forms need no measured
      // light record): hidden under the newest, or, on strips that cannot light,
      // "not wired yet", which FX1 D11 says first (FX1c's merge: the one change to this read).
      await within(page, "the older looks' forms in: each hidden under the newest or not wired", page.waitForFunction(() => { const older = [...document.querySelectorAll('ol li[data-look]')].slice(1); return older.length === 4 && older.every((l) => /Hidden under|not wired yet/.test(l.innerText)); }));
      await within(page, 'the power topic in', page.waitForFunction(() => window.glowstack.power() !== null));
      await within(page, 'Tonight at rest at the top', page.waitForFunction(() => window.glowstack.ready() && scrollY === 0));
      await fitDrawn('the fit of all that drawn');
      const atTop = await geo();
      assert.ok(atTop.picture < 260, `the picture under its cap at the top, so a wrong fit has room to grow (${atTop.picture} px)`);

      // 1. Scrolled 100 px, another hand takes an older look off: the cards' section resizes, and the picture keeps
      // its height (review 1, M1: the fit read once it is drawn, never a count of tasks).
      await page.evaluate(() => scrollTo(0, 100));
      await holdAt();
      const at100 = await geo();
      await page.evaluate(() => { document.querySelector('ol li[data-look]').closest('section').dataset.cardsSection = ''; });
      await watchResize('[data-cards-section]', sparkle);
      await api('DELETE', `/api/v1/layers/${sparkle}`);
      const removedAt = await resized("the cards' section resized without the look taken off");
      await fitDrawn('the fit made from that drawn', removedAt);
      const after100 = await geo();
      assert.deepEqual(where(after100), where(at100), `the picture ${at100.picture} px then ${after100.picture} px; scrolled 100 px, a look taken off by another hand: the strip where it was, in the page and on screen (the picture ${atTop.picture} px at the top)`);

      // 2. Only the window's height changes, on a page that overflows (review 1, M2): the fit is made again for it at
      // once, never left for the next card's change to apply under the hand. The test's own box 100svh tall resizes
      // with the screen's (watchFirstScreen's, created first).
      await page.evaluate(() => { const p = document.createElement('div'); p.dataset.testFirstScreen = ''; p.style.cssText = 'position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden'; document.body.append(p); });
      for (const height of [667, 844]) {
        await watchResize('[data-test-first-screen]');
        await page.setViewportSize({ width: 390, height });
        const asked = await resized(`the first screen ${height} px tall`);
        await fitDrawn(`the fit after the window's change drawn`, asked);
        assert.equal((await fitNow()).screen, height, `the window ${height} px tall: the picture's fit is made for it at once`);
      }
      await page.evaluate(() => document.querySelector('[data-test-first-screen]').remove());
      await holdAt();

      // 3. At the page's end, another hand takes the oldest look off (review 1, M3): the page keeps its length, so the
      // browser keeps its scroll, the strip stays on screen where it was, a touch there is on the strip, and its drag
      // left sends a brightness change, not a take-off.
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await holdAt();
      await fitDrawn('the fit at the end drawn');
      const atEnd = await geo();
      assert.ok(atEnd.scrollY > 0, `the end is scrolled (${JSON.stringify(atEnd)})`);
      // Where the person aims: the strip as it was before the change.
      const endBox = await card.boundingBox();
      const touchAt = { x: endBox.x + endBox.width * 0.85, y: endBox.y + endBox.height / 2 };
      await watchResize('[data-cards-section]', id);
      await api('DELETE', `/api/v1/layers/${id}`);
      const goneAt = await resized("the cards' section resized without the oldest look");
      await fitDrawn('the fit made from that drawn', goneAt);
      const shown = await geo();
      // On the strip: the part of the card that owns its touches and holds this slider (a swipe starts anywhere else).
      const hit = await card.evaluate((s, { x, y }) => document.elementFromPoint(x, y)?.closest('[data-own-touch]')?.contains(s) ?? false, touchAt);
      const [sentBefore, answeredBefore] = await page.evaluate(() => [window.__sent.posts.length, window.__sent.answered]);
      const endCdp = await ctx.newCDPSession(page);
      const endTouch = (type, x) => endCdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: touchAt.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      await endTouch('touchStart', touchAt.x);
      for (let i = 1; i <= 8; i++) await endTouch('touchMove', touchAt.x - i * 20);
      await endTouch('touchEnd');
      await endCdp.detach();
      await within(page, "the touch's command sent and answered", page.waitForFunction(([n, a]) => window.__sent.posts.length > n && window.__sent.answered > a, [sentBefore, answeredBefore]));
      const commands = await page.evaluate((n) => window.__sent.posts.slice(n).map((p) => p.split(' ')[0]), sentBefore);
      assert.deepEqual({ shown: where(shown), hit, commands: [...new Set(commands)] }, { shown: where(atEnd), hit: true, commands: ['look.change'] }, `the picture ${atEnd.picture} px then ${shown.picture} px; at the page's end, the oldest look taken off by another hand: the strip where it was on screen, a touch there on it, its drag a brightness change (the page ${JSON.stringify(atEnd)})`);
      await within(page, 'every step of that drag answered', page.waitForFunction(([n, a]) => window.__sent.answered - a >= window.__sent.posts.length - n, [sentBefore, answeredBefore]));
      // The mid-drag read below counts this page's sends from none: this drag's, all answered, are forgotten.
      await page.evaluate(() => { window.__sent.posts.length = 0; window.__sent.answered = 0; });
      await card.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      // Tonight at rest before the finger goes down (review 1, M2: its state, not frames): then the card scrolled to
      // the middle and its box read, nothing left to move it.
      await within(page, "Tonight at rest", page.waitForFunction((() => {
        // The state read (review 1, M2): the house drawn, and Tonight's fit done for the layout as it stands
        // (useFitStage's data-fit).
        if (!document.querySelector('section[data-house="drawn"]')) return false;
        return (() => { const el = document.querySelector('[data-fit-asked]'); if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false; const end = el.querySelector('[data-fit-end]'); const stage = el.querySelector('section[data-house]'); if (!end || !stage || !el.dataset.fitAt) return true; return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`; })();
      }), null, { timeout: 0 }));
      await card.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const cb = await card.boundingBox();
      const cdp = await ctx.newCDPSession(page);
      const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      const cy = cb.y + cb.height / 2;
      await paused(page, async () => {
        const first = await hold();
        await finger('touchStart', cb.x + cb.width * 0.2, cy);
        for (const f of [0.25, 0.3, 0.35]) await finger('touchMove', cb.x + cb.width * f, cy);
        await first.got;
        await page.clock.runFor(40);
        await finger('touchMove', cb.x + cb.width * 0.7, cy);
        await page.clock.runFor(40);
        assert.equal((await sent()).length, 1, 'one step sent, the next waiting');
        await page.locator('a[href*="/v2/look/"]').first().click({ force: true });
        await page.waitForURL(/\/v2\/look\/[^/]+$/);
        await first.answer();
        assert.equal((await sent()).length, 1, 'Tonight left: the step waiting is never sent on the next screen');
        await finger('touchCancel');
      }, { live: true });
      await cdp.detach();
      await page.getByRole('button', { name: /^Eyes up:/ }).waitFor();

      // Tonight's swipe abandoned (review 4, R4-M1; the review's own probe): a real touch on a card's title
      // goes left past the take-off threshold and stays down; the window blurs; the finger lifts. The swipe
      // was void at the blur: nothing is sent, and the look stays on.
      const { id: swiped } = await api('POST', '/api/v1/layers', { effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      await goto(page, `${gs.url}/v2/`);
      const swipeCard = page.locator(`li[data-look="${swiped}"]`);
      await swipeCard.waitFor();
      await live(page);
      // At rest before the finger goes down, as the drag above: then the card scrolled to the middle and its boxes read.
      await within(page, 'Tonight at rest', page.waitForFunction((() => {
        // The state read (review 1, M2): the house drawn, and Tonight's fit done for the layout as it stands
        // (useFitStage's data-fit).
        if (!document.querySelector('section[data-house="drawn"]')) return false;
        return (() => { const el = document.querySelector('[data-fit-asked]'); if (!el || Number(el.dataset.fit ?? 0) < Number(el.dataset.fitAsked)) return false; const end = el.querySelector('[data-fit-end]'); const stage = el.querySelector('section[data-house]'); if (!end || !stage || !el.dataset.fitAt) return true; return el.dataset.fitAt === `${Math.round(stage.getBoundingClientRect().top + scrollY)}|${Math.round(end.getBoundingClientRect().bottom + scrollY)}`; })();
      }), null, { timeout: 0 }));
      await swipeCard.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const title = await swipeCard.getByText('Solid', { exact: true }).first().boundingBox();
      const sb = await swipeCard.boundingBox();
      const sy = title.y + title.height / 2;
      const firstOwn = await swipeCard.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), sy);
      const sx = Math.min(sb.x + sb.width - 90, firstOwn - 16);
      const swipeCdp = await ctx.newCDPSession(page);
      const swipeTouch = (type, x) => swipeCdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: sy, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      const takeOffs = () => page.evaluate(() => window.__sent.posts.filter((b) => b.startsWith('look.take_off ')).length);
      await swipeTouch('touchStart', sx);
      for (let i = 1; i <= 8; i++) await swipeTouch('touchMove', sx + (sb.x + 30 - sx) * (i / 8));
      assert.equal(await swipeCard.locator('[data-swiping]').count(), 1, 'the card is drawn aside: the swipe is under way');
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await swipeTouch('touchEnd');
      await swipeCdp.detach();
      assert.equal(await takeOffs(), 0, 'a swipe abandoned by the blur takes nothing off at its lift');
      assert.ok((await layers()).some((l) => l.id === swiped), 'the look stays on');

      // A stepper held through a window blur (R3-M3), on the paused clock: the first step taken and answered,
      // the window blurs, the hold's time passes: no further step.
      const { id: striped } = await api('POST', '/api/v1/layers', { effect: 'bands', target: 'porch', params: { bands: [{ color: '#ff0000', width: '20 px' }, { color: '#00ff00', width: '20 px' }] } });
      await goto(page, `${gs.url}/v2/look/${striped}/setting?name=bands`);
      await page.getByRole('button', { name: /Red/ }).first().click();
      const more = page.getByRole('button', { name: /One more/ }).first();
      await more.waitFor();
      await more.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await live(page);
      const mb = await more.boundingBox();
      await paused(page, async () => {
        const was = await answeredCount();
        await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
        await page.mouse.down(); // a mouse steps at once
        await until(async () => (await answeredCount()) > was, 'the first step answered');
        const before = (await sent()).length;
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await page.clock.runFor(451); // past the hold's 450 ms
        assert.equal((await sent()).length, before, 'no step after the window blurred');
        await page.mouse.up();
      }, { live: true });

      // The site document refused (S2), a look not on, and "Try it on this screen first".
      await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
      await goto(page, `${gs.url}/v2/look/${eyes}`);
      await page.getByText("The house's settings could not be read").waitFor();
      await goto(page, `${gs.url}/v2/look/${eyes}/eyes-up`);
      await page.getByText('Speed could not be read').waitFor();
      assert.equal(await page.getByText('This look has no speed to change.').count(), 0, 'not read is not "no speed"');
      await page.unroute('**/api/ui/v1/site*');
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByText('Right is forward').waitFor();
      await goto(page, `${gs.url}/v2/look/no-such-look/time`);
      await page.locator('main h1', { hasText: 'That look is no longer on' }).waitFor();
      assert.equal(await page.locator('dialog[open]').count(), 0, 'no sheet over a look not on');
      await goto(page, `${gs.url}/v2/look/${solid}`);
      await onAdjust(solid);
      await page.getByRole('button', { name: /^More for/ }).click();
      await answered(() => page.getByRole('menuitem', { name: /^Try it on this screen first/ }).click(), 'tryon.start');
      await page.waitForURL(/\/v2\/try$/);
      assert.equal(await page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.edit), solid, 'the try-on edits the look on the house');
      // the answers staged above, each reported once as an error and once as a response; and the 404s of the light
      // path asked for as its look was taken off (each question held then), each with the browser's own line for it
      for (let i; (i = seen.errors.indexOf(goneWhy)) >= 0;) {
        seen.errors.splice(i, 1);
        const c = seen.errors.indexOf('console: Failed to load resource: the server responded with a status of 404 (Not Found)');
        if (c >= 0) seen.errors.splice(c, 1);
      }
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/(look\.change|undo)|http 503: .*\/api\/ui\/v1\/site|console: Failed to load resource: the server responded with a status of (409 \(Conflict\)|503 \(Service Unavailable\)))$/.test(e)), []);
    } finally {
      await ctx.close();
    }
  });

  // WP7, the phone finished, on the large site in practice mode: one phone at the house's address but in another
  // zone (New York; the site's is Amsterdam, glowstack.yaml's location) and with its calendar years ahead. Each read
  // is the one rendered read for a rule held elsewhere (the report lists them): until a time on the house's clock
  // (wallEnd.test.ts, TestUntilATimeIsTheServersNextReading), the time sheet when its try-on goes (timeSheet), a
  // try-on's settings sent to it alone and saved only once settled (subject.test.ts, putOnHeld,
  // TestATryOnsSettingsAreItsOwnUntilSaved), time left on the server's clock (serverClock.test.ts), the lists' one
  // Tab stop and their words at 200% (computed here, the only place they are), the card in a frame, and This phone.
  y2.test('WP7: until a time on the house\'s clock from another zone, Save waits for a change, the card in a frame, This phone, quick White from dark, the lists at 200%', { skip }, async () => {
    const ZONE = 'Europe/Amsterdam';
    const ctx = await browser.newContext({ ...VIEWPORTS[0], timezoneId: 'America/New_York' });
    const link = await socketSwitch(ctx);
    const page = await ctx.newPage();
    await ctx.clock.install({ time: new Date('2030-01-01T12:00:00Z') });
    const seen = watch(page);
    // answered(press, command) presses, then waits for that command's own reply and its body.
    const answered = async (press, command = 'tryon.change', where = page) => {
      const reply = where.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/do/${command}`));
      await press();
      await (await reply).finished();
    };
    const presets = async () => (await (await fetch(gs.url + '/api/v1/presets')).json()).presets;
    const mineLook = () => page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0] ?? null);
    const cleanup = [];
    try {
      await goto(page, `${gs.url}/v2/try?look=signal-amber&on=porch`);
      await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      await live(page);
      assert.match(await page.locator('[data-practice]').first().innerText(), /Practice mode: the real lights are not connected/);

      // A touch on the sentence's brightness grip that the window's blur ends before the slider has decided
      // anything (decision 27's addendum; WP8 review 3, M1): its lift is no tap, and nothing is sent. The blur
      // comes in the same task as the pointerdown, before React has run anything for it, and, again, in the
      // next task. Then a fresh tap is sent, and it is the only change (the check that the pointer reached the
      // grip at all). The rule is the guard's (kit/gestures.ts); the unit table is kit/candidates.test.ts.
      const changes = [];
      const onChange = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && changes.push(JSON.parse(r.postData()).settings?.brightness);
      page.on('request', onChange);
      const touchGrip = (id, at, blur) => page.evaluate(([id, at, blur]) => {
        const input = document.querySelector('[data-part="bright"] input[type=range]');
        const grip = input.parentElement;
        const r = input.getBoundingClientRect();
        const ev = (type) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
        grip.dispatchEvent(ev('pointerdown'));
        const lift = () => grip.dispatchEvent(ev('pointerup'));
        if (blur === 'same') {
          window.dispatchEvent(new Event('blur'));
          lift();
          return null;
        }
        if (blur === 'next') {
          return new Promise((ok) => setTimeout(() => {
            window.dispatchEvent(new Event('blur'));
            setTimeout(() => {
              lift();
              ok(null);
            }, 0);
          }, 0));
        }
        lift();
        return null;
      }, [id, at, blur]);
      await touchGrip(31, 0.42, 'same');
      await touchGrip(32, 0.42, 'next');
      await answered(() => touchGrip(33, 0.7, null));
      page.off('request', onChange);
      assert.equal(changes.length, 1, `only the fresh tap is sent: ${JSON.stringify(changes)}`);
      assert.ok(changes[0] > 0.6, `and it is the tap's value: ${changes[0]}`);

      // Two fingers on the grip (review 5, M2): the first goes down, a second goes down, the first is decided and
      // moves to 48%, the second lifts, then the first moves on and lifts at 30%. The press is the first
      // finger's from its pointerdown (kit/press.ts): the second neither takes the grip nor ends the first, and
      // the first's own end is sent (before decision 29 the second's lift ended it, and the end was lost).
      changes.length = 0;
      page.on('request', onChange);
      // 30% of the input is 25% once its thumb is allowed for; a step the pacer still held is replaced by the end.
      const ended = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/tryon.change') && JSON.parse(r.request().postData()).settings?.brightness < 0.35);
      await page.evaluate(() => {
        const input = document.querySelector('[data-part="bright"] input[type=range]');
        const grip = input.parentElement;
        const r = input.getBoundingClientRect();
        const ev = (type, id, at) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 41, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
        grip.dispatchEvent(ev('pointerdown', 41, 0.6));
        grip.dispatchEvent(ev('pointerdown', 42, 0.9));
        grip.dispatchEvent(new Event('touchmove')); // the browser has decided: not its scroll
        grip.dispatchEvent(ev('pointermove', 41, 0.48));
        grip.dispatchEvent(ev('pointerup', 42, 0.9));
        grip.dispatchEvent(ev('pointermove', 41, 0.3));
        grip.dispatchEvent(ev('pointerup', 41, 0.3));
      });
      await (await ended).finished();
      page.off('request', onChange);
      assert.ok(changes.at(-1) < 0.35, `the first finger's own end went last: ${JSON.stringify(changes)}`);
      assert.ok(changes.every((v) => v < 0.85), `nothing of the second finger: ${JSON.stringify(changes)}`);

      // A link to try another look while this try-on has work in it (FX1, D3): the screen says what the link asks
      // for and that what it shows is the try-on already open, and Keep leaves it as it is. The rule's cases are
      // seedRule.test.ts's; this is the screen wiring it. One page load.
      await goto(page, `${gs.url}/v2/try?look=hearth-glow&on=porch`);
      const asks = page.getByRole('status').filter({ hasText: 'This link asks for Hearth glow on Porch. You are trying on Signal amber, shown below.' });
      await asks.waitFor();
      assert.equal(await page.locator('[data-part="look"][data-look="signal-amber"]').count(), 1, 'the try-on open is what is shown');
      await page.getByRole('button', { name: 'Keep it as it is' }).click();
      await page.waitForURL(/\/v2\/try$/);
      assert.equal(await asks.count(), 0, 'kept: the question is gone with the link');

      // FX1 review 1, M1: an answer never consumes an address newer than the one it answered. Each case holds the
      // answer of an end or a start, opens a link meanwhile by the router's own path, then releases it: the newer link
      // is handled (started, or asked about), never dropped. The rule is useSeed's, lock.ts's and putting.ts's.
      const open = (p) => page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, p);
      const sentence = (look) => page.locator(`[data-part="look"][data-look="${look}"]`);
      // A link arriving during Discard: the Discard's answer leaves the link's address, and the link starts.
      // Each hold is made and released inside a live pause (harness.mjs, holds.test.ts).
      await paused(page, async () => {
        const clearHeld = await commandAnswer(page, 'tryon.clear', { hold: true });
        await page.getByRole('button', { name: 'Leave, and drop the try-on' }).click();
        await clearHeld.arrived;
        await open('try?look=hearth-glow&on=porch');
        await clearHeld.release();
      }, { live: true });
      await sentence('hearth-glow').waitFor();
      await page.waitForURL(/\/v2\/try$/);
      // Two links in a row, the first's start held: its answer does not take the second's address, which is asked about.
      await page.getByRole('button', { name: 'Leave, and drop the try-on' }).click();
      await page.waitForURL((u) => !/\/try/.test(u.pathname));
      await paused(page, async () => {
        const startHeld = await commandAnswer(page, 'tryon.start', { hold: true });
        await open('try?look=meadow-crawl&on=porch');
        await startHeld.arrived;
        await open('try?look=signal-amber&on=porch');
        await startHeld.release();
      }, { live: true });
      await page.getByRole('status').filter({ hasText: 'This link asks for Signal amber on Porch. You are trying on Meadow crawl, shown below.' }).waitFor();
      assert.match(page.url(), /\/v2\/try\?look=signal-amber&on=porch$/, 'the newer link keeps its address');
      await page.getByRole('button', { name: 'Try Signal amber with it' }).click();
      await page.waitForURL(/\/v2\/try$/);
      await sentence('signal-amber').waitFor();
      // Two sentences tried on: the try-on's own key at 390 px, as laid out (FX1 review 1, S1): no item alone on a line. The rows are keyRows.test.ts's.
      const keyRows = await page.locator('ul[aria-label="Key"]').evaluate((ul) => {
        const rows = new Map();
        for (const li of ul.querySelectorAll('li')) if (li.textContent) rows.set(Math.round(li.getBoundingClientRect().top), (rows.get(Math.round(li.getBoundingClientRect().top)) ?? 0) + 1);
        return [...rows.values()];
      });
      assert.ok(keyRows.length > 0 && keyRows.every((n) => n > 1 || keyRows.length === 1), `the try-on's key at 390 px leaves none alone: ${JSON.stringify(keyRows)}`);
      // A link arriving during Put on: Put on's answer leaves the link's address, and the link starts on the empty try-on.
      await paused(page, async () => {
        const putHeld = await commandAnswer(page, 'tryon.put_on', { hold: true });
        await page.getByRole('button', { name: /^Put (on|\d+ looks on)/ }).first().click();
        await putHeld.arrived;
        await open('try?look=hearth-glow&on=porch');
        await putHeld.release();
      }, { live: true });
      await sentence('hearth-glow').waitFor();
      await page.waitForURL(/\/v2\/try$/);
      // The try-on the rest of this case reads, as it began.
      await page.getByRole('button', { name: 'Leave, and drop the try-on' }).click();
      await page.waitForURL((u) => !/\/try/.test(u.pathname));
      await goto(page, `${gs.url}/v2/try?look=signal-amber&on=porch`);
      await sentence('signal-amber').waitFor();
      await live(page);

      // M1 and M3: 23:30 entered on a phone in another zone; what the server answered is what the sentence says and
      // what the field holds again; confirmed unchanged, the field sends the house's reading back as it is. Nothing is
      // compared with a clock, and no two answers are: each Until then is the server's next 23:30 as it answers, which
      // is tomorrow's once its clock has passed 23:30 (review 3, M1). Which day is next is the Go test's
      // (TestUntilATimeIsTheServersNextReading, on a manual clock).
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      assert.match(await page.locator('dialog[open]').innerText(), /on the house's clock, not this phone's/, 'the sheet says whose clock');
      await page.getByLabel('Until').fill('23:30');
      await answered(() => page.getByRole('button', { name: 'Keep it on until this time' }).click());
      await page.locator('[data-part="time"][data-time="at"]').waitFor();
      const first = await mineLook();
      assert.equal(first.ends.clock, '23:30', 'the house\'s clock reads what was entered');
      assert.equal(first.ends.zone, ZONE);
      assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(first.lifetime.until)), '23:30', 'the deadline is 23:30 on the site\'s clock, whatever day the phone thinks it is');
      const token = await page.locator('[data-part="time"]').innerText();
      assert.ok(token.startsWith(`until ${first.ends.words}`) && token.endsWith(', house time'), `the sentence says the house's reading: ${token}`);
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      assert.equal(await page.getByLabel('Until').inputValue(), '23:30', 'reopened, the field holds the house\'s reading');
      const again = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change'));
      await answered(() => page.getByRole('button', { name: 'Keep it on until this time' }).click());
      await page.waitForURL(/\/try$/);
      assert.deepEqual(JSON.parse((await again).postData()).lifetime, { at: '23:30' }, 'confirmed unchanged, the field sends the house\'s reading back as it is');
      const second = await mineLook();
      assert.equal(second.ends.clock, '23:30', 'and the house\'s clock reads it again');
      assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.parse(second.lifetime.until)), '23:30', 'a deadline at 23:30 on the site\'s clock');

      // R2: the try-on goes while the time sheet is open: the app stays, and says so. With nothing tried on the time
      // address is the try-on's one empty state, with the way to the looks, and no sheet over it (FX1b review 1, S3).
      await reach(page, () => page.locator('[data-part="time"]').click({ timeout: 2_000 }), /\/try\/time$/);
      await page.getByRole('radio', { name: '10 minutes' }).waitFor();
      await page.evaluate(() => window.glowstack.send('tryon.clear', {}));
      await page.waitForFunction(() => window.glowstack.mine() && !window.glowstack.mine().tryon);
      await within(page, 'the empty state, the sheet gone', page.getByRole('heading', { name: 'Nothing is being tried on' }).waitFor({ timeout: 0 }));
      assert.equal(await page.locator('dialog[open]').count(), 0, 'no sheet over the empty state');
      assert.equal(await page.getByRole('link', { name: 'See all looks' }).count(), 1, 'one way to the looks');

      // N1 and M2: a saved look's color, edited in a try-on; its change held on its way: Save waits for it, then saves it.
      await goto(page, `${gs.url}/v2/try?look=signal-amber&on=porch`);
      await page.locator('[data-part="look"][data-look="signal-amber"]').waitFor();
      await live(page);
      const houseBefore = (await layers()).map((l) => l.id).sort();
      await reach(page, () => page.getByRole('button', { name: /^Its settings, for Signal amber/ }).click({ timeout: 2_000 }), /\/try\/more$/);
      await page.getByText('Trying on · this screen only').waitFor();
      await page.locator('[data-try-strip="48"]').waitFor(); // the look playing, from the try-on's own frames (S2)
      await reach(page, () => page.getByRole('button', { name: /^Color\b/ }).first().click({ timeout: 2_000 }), /\/try\/setting$/);
      // The wheel's mouse, on its press (review 5, M3 and S2): a press let go off the wheel inside its slack is
      // no tap, and a later hover with no button down reaches nothing; the same pointer down again starts a new
      // press from its own point, so 3 px from it is still a click. Neither changes the color or sends anything.
      const thumb = page.getByRole('slider', { name: 'Color wheel' });
      await thumb.waitFor();
      const hue = () => thumb.getAttribute('aria-valuenow');
      const wheelSent = [];
      const onWheel = (r) => r.method() === 'POST' && r.url().endsWith('/do/tryon.change') && wheelSent.push(r.postData());
      page.on('request', onWheel);
      const before = await hue();
      await page.evaluate(() => {
        const disc = document.querySelector('[role="slider"][aria-label="Color wheel"]').parentElement;
        const b = disc.getBoundingClientRect();
        const ev = (type, x, y, buttons) => new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y });
        const cx = b.left + b.width / 2;
        const cy = b.top + b.height / 2;
        disc.dispatchEvent(ev('pointerdown', cx + b.width * 0.3, cy, 1));
        document.body.dispatchEvent(ev('pointerup', 2, 2, 0)); // let go off the wheel, inside its slack
        disc.dispatchEvent(ev('pointermove', cx, cy - b.height * 0.4, 0)); // a hover over it, no button down
        // The same pointer down again (its lift unseen), at the top, then 3 px from there: a click, not a drag.
        disc.dispatchEvent(ev('pointerdown', cx + b.width * 0.3, cy, 1));
        disc.dispatchEvent(ev('pointerdown', cx, cy - b.height * 0.4, 1));
        disc.dispatchEvent(ev('pointermove', cx + 3, cy - b.height * 0.4, 1));
      });
      assert.equal(await hue(), before, 'neither the hover nor 3 px from the new press moved the wheel');
      // The barrier: the new press's own lift on the wheel is a tap, whose change is sent and answered.
      await answered(() => page.evaluate(() => {
        const disc = document.querySelector('[role="slider"][aria-label="Color wheel"]').parentElement;
        const b = disc.getBoundingClientRect();
        disc.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: b.left + b.width / 2 + 3, clientY: b.top + b.height * 0.1 }));
      }));
      page.off('request', onWheel);
      assert.equal(wheelSent.length, 1, `only the new press's tap was sent: ${JSON.stringify(wheelSent)}`);
      // The color's answer held (the harness's: the server does it at once; the page hears on release), and the
      // whole read from the press to the release with the page's clock stopped (review 7, M3): the change stays
      // unanswered for as long as the read takes, never settled unconfirmed by its 5 s confirm timer.
      const color = page.waitForResponse((r) => r.request().method() === 'POST' && /\/do\//.test(r.url()));
      color.catch(() => {}); // awaited below; a failure before then is the one reported
      const held = await commandAnswer(page, 'tryon.change', { hold: true });
      const saveWaits = await paused(page, async () => {
        await page.getByRole('radio', { name: 'Green' }).click();
        await held.arrived;
        await page.keyboard.press('Escape');
        await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/try$/);
        await page.getByRole('button', { name: 'More for Signal amber' }).click();
        const waits = await page.getByRole('menuitem', { name: /^Save the changes to Signal amber/ }).getAttribute('aria-disabled');
        await page.keyboard.press('Escape');
        await held.release();
        return waits;
      }, { live: true });
      assert.equal(saveWaits, 'true', 'Save waits while a change to the try-on is unanswered');
      const sent = await color;
      await sent.finished();
      assert.match(sent.url(), /\/do\/tryon\.change$/, 'a try-on\'s color is sent to the try-on');
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.color === '#00ff40');
      assert.deepEqual((await layers()).map((l) => l.id).sort(), houseBefore, 'a try-on\'s setting reaches nothing on the house');
      await page.getByRole('button', { name: 'More for Signal amber' }).click();
      await page.getByRole('menuitem', { name: /^Save the changes to Signal amber/ }).click();
      const shown = await page.evaluate(() => window.glowstack.mine().tryon.version);
      const saved = page.waitForRequest((r) => r.url().endsWith('/do/looks.save'));
      await answered(() => page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(), 'looks.save');
      assert.equal(JSON.parse((await saved).postData()).expect, shown, 'Save names the try-on version it saves');
      assert.equal((await presets()).find((p) => p.id === 'signal-amber')?.params?.color, '#00ff40', 'the library keeps the color chosen in the try-on');

      // Two sentences: the second its own block, and one press puts both on.
      await answered(() => page.evaluate(() => window.glowstack.send('tryon.add', { look: 'quiet-blue' })), 'tryon.add');
      await page.locator('[data-item]').nth(1).waitFor();
      assert.match(await page.getByRole('button', { name: /^Put 2 looks on the house/ }).innerText(), /Put all 2 on \(practice\)/);

      // The wall of looks and Manage looks are each one Tab stop; at 200% names and buttons keep their words (S1).
      const tabStops = () => page.evaluate(() => [...document.querySelectorAll('a[href], button, input, [tabindex]')].filter((e) => e.tabIndex >= 0 && !e.closest('[inert]') && e.getClientRects().length && !e.matches(':disabled')).length);
      // The words broken across two lines under root: each word's own range drawn as more than one box.
      const broken = (root) => root.evaluateAll((els) => els.flatMap((el) => {
        const out = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          for (const m of n.data.matchAll(/\S+/g)) {
            const r = document.createRange();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            if (new Set([...r.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top))).size > 1) out.push(m[0]);
          }
        }
        return out;
      }));
      await goto(page, `${gs.url}/v2/looks`);
      await page.getByRole('listbox', { name: 'Looks' }).waitFor();
      const rows = await page.getByRole('option').count();
      const looksStops = await tabStops();
      assert.ok(rows > 100 && looksStops < 40, `the wall of ${rows} looks is one stop (${looksStops} on the page)`);
      await page.getByRole('option').first().focus();
      await page.keyboard.press('ArrowDown');
      assert.match(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''), /^Try on /, 'the arrow keys move from look to look');
      await goto(page, `${gs.url}/v2/looks/manage`);
      await page.getByRole('button', { name: /show what you can do with it$/ }).first().waitFor();
      const manageStops = await tabStops();
      assert.ok(manageStops < 12, `the list of looks is one stop (${manageStops} on the page)`);
      await page.getByRole('button', { name: /show what you can do with it$/ }).first().focus();
      const firstRow = await page.evaluate(() => document.activeElement?.getAttribute('data-opener'));
      await page.keyboard.press('ArrowDown');
      assert.notEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-opener')), firstRow, 'Down moves to the next row');
      await page.getByRole('textbox', { name: 'Search looks' }).fill('signal amber');
      await page.getByRole('button', { name: /^Signal amber: show what you can do with it$/ }).click();
      const row = page.locator('[data-manage="signal-amber"]');
      await row.getByText('Changed here').waitFor();
      assert.equal(await row.getByRole('button', { name: 'Delete' }).count(), 0, 'a config look has no Delete');
      // The look whose name has the longest word, in the list at 200%: its name takes the row's width.
      const words = (n) => Math.max(...n.split(/\s+/).map((w) => w.length));
      const longest = (await presets()).map((p) => p.name).sort((a, b) => words(b) - words(a))[0];
      await page.getByRole('textbox', { name: 'Search looks' }).fill(longest);
      await page.getByRole('button', { name: `${longest}: show what you can do with it` }).first().waitFor();
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      assert.deepEqual(await broken(page.locator('[data-manage]')), [], `no word breaks in Manage looks at 200% (${longest})`);
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));
      // A setting's name and value at 200%, on a try-on's More settings (Palette, the longest one-word name there).
      await goto(page, `${gs.url}/v2/try?look=hearth-glow`);
      await page.locator('[data-part="look"]').first().waitFor();
      await goto(page, `${gs.url}/v2/try/more`);
      await page.getByText('Every look').waitFor();
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.deepEqual(await broken(page.locator('main')), [], 'no word breaks on More settings at 200%');
      const outside = await page.evaluate(() => [...document.querySelectorAll('main [role="radiogroup"]')].flatMap((g) => {
        const box = g.getBoundingClientRect();
        return [...g.querySelectorAll('[role="radio"]')].filter((r) => r.getBoundingClientRect().right > box.right + 1).map((r) => r.textContent.trim());
      }));
      assert.deepEqual(outside, [], 'every choice inside its group at 200%');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing wider than the screen at 200%');
      await page.evaluate(() => (document.documentElement.style.fontSize = ''));

      // This phone: the name sent and taken; ?tools=off kept; try changes on screen first.
      await goto(page, `${gs.url}/v2/?tools=off`);
      await page.getByRole('link', { name: 'This phone' }).click();
      await page.waitForURL(/\/v2\/device$/);
      assert.equal(await page.getByRole('switch', { name: 'Owner tools on this phone' }).getAttribute('aria-checked'), 'false');
      await page.getByRole('textbox', { name: 'This screen’s name' }).fill('Porch tablet');
      const named = page.waitForResponse((r) => r.url().endsWith('/api/ui/v1/sessions'));
      await page.getByRole('button', { name: 'Save the name' }).click();
      const reply = await named;
      assert.deepEqual([JSON.parse(reply.request().postData()).rename, (await reply.json()).resumed], [true, true], 'the session is renamed');
      await page.getByText('Saved.').waitFor();
      await page.getByRole('switch', { name: 'Try changes on screen first' }).click();

      // E2 from a dark house (the whole house's dimmer at 0): quick White on a place, its ten minutes counted on the
      // server's clock (N2; the phone's calendar is 2030, so its own clock would say "ending now"), its Not showing
      // line, and the raise that line leads to.
      // D27 (FX1): a look on the whole house, part of whose strips are not wired, is said once under the house on
      // Tonight, for all that is on (FX1c, PT13), and the line leads to the whole house's light path. The words are tonight.test.ts's and the Go test's. One page load.
      ctl('rm', '--all');
      ctl('push', 'everything', 'solid', 'color="#40ff80"');
      // T-search: a press on Places held across the house's first drawing opens the list. Nothing above Places or in its
      // line may move it as the house draws: the key, none while the house loads, keeps its room on the phone, and the
      // picture is fitted once (HouseStage.module.css; FX1c's de79b36c), where the refit alone once moved Places 54 px.
      // (The case of an Undo row arriving during the press went with the row: FX11.) The house's light table is held,
      // so the picture is still loading at the press.
      const center = (b) => [b.x + b.width / 2, b.y + b.height / 2];
      const stillUnder = async (what, xy) => {
        await within(page, `${what}: the house drawn under a held press on Places`, page.locator('section[data-house="drawn"]').waitFor({ timeout: 0 }));
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
        return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent.trim() ?? null, xy);
      };
      const partLine = page.locator('[data-part-dark]');
      const places = page.getByRole('button', { name: 'Places', exact: true });
      // The press lifts on Places, and the list opens.
      const geometry = await holdAnswer(page, /\/api\/ui\/v1\/geometry(\?|$)/, { times: 0 });
      await goto(page, `${gs.url}/v2/`);
      // Its groups by condition, the largest first (FX1c, E9): what follows "wired yet" may be another cause.
      await partLine.filter({ hasText: /(wired yet\b.*|can't light), so part of .+ stays dark\. Why\?$/ }).waitFor();
      assert.match(await partLine.getAttribute('href'), /\/v2\/why\/place\/[^/]+$/, "the line leads to the whole house's light path (FX1c, PT13)");
      await within(page, 'Places', places.waitFor({ timeout: 0 }));
      assert.equal(await page.locator('section[data-house]').getAttribute('data-house'), 'loading', 'the house still loading at the press');
      const at = center(await places.boundingBox());
      await page.mouse.move(...at);
      await page.mouse.down();
      await geometry.release();
      await geometry.stop();
      const under = await stillUnder('the house drawn under the press', at);
      await page.mouse.up();
      assert.equal(under, 'Places', 'Places still under the press once the house is drawn');
      // D19 (FX1): the list of places finds the porch by another name it is given, and says so. The rule is places.test.ts's.
      // Bounded and said (FX2b, review 1, M7): two runs waited out Playwright's 30 s here with nothing said of the page.
      await within(page, 'the list of places, with its search', page.getByRole('textbox', { name: 'Search places' }).waitFor());
      await page.getByRole('textbox', { name: 'Search places' }).fill('doorstep');
      await page.getByRole('button', { name: /^Porch\b/ }).filter({ hasText: 'Also called Doorstep' }).first().waitFor();
      await leave(page, () => page.goBack());
      await page.waitForURL(`${gs.url}/v2/`);
      ctl('rm', '--all');
      ctl('bri', '0');
      await goto(page, `${gs.url}/v2/place/porch-rail`);
      await live(page);
      await answered(() => page.getByRole('button', { name: 'White on Porch rail' }).click(), 'quick_light');
      // Its ten minutes are said where it was pressed, as Tonight says them (FX1, D12).
      await page.locator('[data-look] [data-left]').filter({ hasText: /^ · (9|10) min left$/ }).waitFor();
      // Left by its own Close (in the app, so nothing of the place's is cut off).
      await reach(page, () => page.getByRole('button', { name: 'Close' }).first().click({ timeout: 2_000 }), /\/v2\/$/);
      const card = page.locator('li[data-look]').first();
      await card.getByText(/^(9|10) min left$/).waitFor();

      // Review 5, M1, the reviewer's probe: on the card's live brightness, a mouse down at 30%, a move to 70% and
      // the window's blur, all in one task, the first command's answer held, no pointer event after. The press
      // ends at the blur with its setting (kit/press.ts), so the step waiting behind the one in flight is retired
      // then, not left to go when the answer comes. The barrier: a fresh press at 50% is sent and answered, and
      // the log is read after it.
      const looked = [];
      const onLook = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.change') && looked.push(JSON.parse(r.postData()).settings?.brightness);
      page.on('request', onLook);
      const firstAnswer = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change'));
      const press = (type, at) => page.evaluate(([type, at]) => {
        const input = document.querySelector('li[data-look] input[type=range]');
        const r = input.getBoundingClientRect();
        input.parentElement.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 }));
      }, [type, at]);
      // The first command's answer held (the harness's): the step behind it waits in the page's queue; from the
      // press to the release with the page's clock stopped (review 7, M3), so the first command stays unanswered
      // however long the read takes, never settled unconfirmed by its confirm timer.
      const answer = await commandAnswer(page, 'look.change', { hold: true });
      await paused(page, async () => {
        await page.evaluate(() => {
          const input = document.querySelector('li[data-look] input[type=range]');
          const r = input.getBoundingClientRect();
          const ev = (type, at) => new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 });
          input.parentElement.dispatchEvent(ev('pointerdown', 0.3));
          input.parentElement.dispatchEvent(ev('pointermove', 0.7));
          window.dispatchEvent(new Event('blur'));
        });
        await answer.arrived;
        await answer.release();
      }, { live: true });
      await (await firstAnswer).finished();
      const control = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/do/look.change') && Math.abs(JSON.parse(r.request().postData()).settings?.brightness - 0.5) < 0.05);
      await press('pointerdown', 0.52);
      await press('pointerup', 0.52);
      await (await control).finished();
      page.off('request', onLook);
      assert.equal(looked.length, 2, `the first step, then the fresh press; nothing the blur ended: ${JSON.stringify(looked)}`);
      assert.ok(looked[0] < 0.4 && Math.abs(looked[1] - 0.5) < 0.05, `${JSON.stringify(looked)}`);

      // Tonight's swipe, blurred before it began (WP7 review 3, M2, on the press since decision 29): a real touch
      // goes down on the card's title, the window blurs, the same touch goes left past the take-off threshold and
      // lifts. The press ended at the blur: nothing is taken off, and the look stays on.
      const offs = [];
      const onOff = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.take_off') && offs.push(1);
      page.on('request', onOff);
      await card.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      const cb = await card.boundingBox();
      const tl = await card.locator('p').first().boundingBox();
      const ty = tl.y + tl.height / 2;
      const own = await card.locator('[data-own-touch] a, [data-own-touch] button').evaluateAll((els, y) => Math.min(...els.map((e) => e.getBoundingClientRect()).filter((r) => r.top <= y && r.bottom >= y).map((r) => r.left)), ty);
      const tx = Math.min(cb.x + cb.width - 90, own - 16);
      const cdp = await ctx.newCDPSession(page);
      const finger = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: ty, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
      await finger('touchStart', tx);
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      for (let i = 1; i <= 8; i++) await finger('touchMove', tx + (cb.x + 30 - tx) * (i / 8));
      await finger('touchEnd');
      await cdp.detach();
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      page.off('request', onOff);
      assert.equal(offs.length, 0, 'a swipe whose touch the blur ended takes nothing off');
      await card.getByText(/^(9|10) min left$/).waitFor();
      await card.getByRole('link', { name: /^Not showing: / }).click();
      await page.getByRole('button', { name: /^Raise / }).waitFor();
      // Try changes on screen first (set on This phone above): the card's arrow leads to a private edit of the look.
      await leave(page, () => page.goBack());
      const lookId = await card.getAttribute('data-look');
      await card.getByRole('link', { name: /^Try changes to .* on this screen first$/ }).click();
      await page.waitForFunction((id) => window.glowstack.mine()?.tryon?.looks?.some((l) => l.edit === id), lookId);

      // One gesture at a time per sender key (review 6, M1; decision 29, item 5): a burst's centers, its list
      // editor's X and Y of one center, each its own setting writing the whole list (look.change's centers).
      // One finger drags X; a second finger on Y of the same center is refused while the first lives: nothing it
      // does is sent, and X's own end goes. Before, Y's press was taken, and either finger's cancel could retire
      // the other's waiting step.
      const burst = (await (await fetch(gs.url + '/api/v1/layers', { method: 'POST', body: JSON.stringify({ effect: 'burst', target: 'porch', params: { centers: [{ x: '20 m', y: '4 m', z: '12 m' }, { x: '6 m', y: '-2 m', z: '6 m' }] } }) })).json()).id;
      await goto(page, `${gs.url}/v2/look/${burst}/setting?name=centers`);
      await page.getByRole('slider', { name: /^X\b/ }).first().waitFor();
      await live(page);
      const lists = [];
      const onList = (r) => r.method() === 'POST' && r.url().endsWith('/do/look.change') && lists.push(JSON.parse(r.postData()).settings?.centers?.[0]);
      page.on('request', onList);
      const yShown = await page.evaluate(() => {
        const grip = (name) => [...document.querySelectorAll('input[type=range]')].find((i) => (i.getAttribute('aria-label') ?? document.querySelector(`label[for="${i.id}"]`)?.textContent ?? '').trim().startsWith(name)).parentElement;
        const at = (g, f) => {
          const r = g.querySelector('input').getBoundingClientRect();
          return { clientX: r.left + r.width * f, clientY: r.top + r.height / 2 };
        };
        const ev = (type, id, g, f) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 61, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...at(g, f) });
        const x = grip('X');
        const y = grip('Y');
        x.dispatchEvent(ev('pointerdown', 61, x, 0.5));
        x.dispatchEvent(new Event('touchmove'));
        x.dispatchEvent(ev('pointermove', 61, x, 0.3)); // X's step
        const before = y.querySelector('input').value;
        y.dispatchEvent(ev('pointerdown', 62, y, 0.5)); // a second finger, on Y of the same center
        y.dispatchEvent(new Event('touchmove'));
        y.dispatchEvent(ev('pointermove', 62, y, 0.8));
        return new Promise((ok) =>
          requestAnimationFrame(() => {
            // What Y shows while the second finger drags it, drawn: its own value, untouched.
            const during = y.querySelector('input').value;
            y.dispatchEvent(ev('pointerup', 62, y, 0.8));
            x.dispatchEvent(ev('pointermove', 61, x, 0.2));
            x.dispatchEvent(ev('pointerup', 61, x, 0.2)); // X's own end
            ok({ before, during });
          }),
        );
      });
      assert.equal(yShown.during, yShown.before, 'the second finger on Y, refused, moves nothing: Y shows its own value');
      // The barrier: X's step and then its end (which waits behind the step until it is answered) are both sent.
      await until(async () => lists.length >= 2, "X's step and its end sent");
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      page.off('request', onList);
      assert.ok(lists.length > 0, 'X was sent');
      assert.ok(lists.every((c) => c.y === lists[0].y && c.y !== undefined), `nothing of the second finger on Y: ${JSON.stringify(lists)}`);
      await fetch(gs.url + `/api/v1/layers/${burst}`, { method: 'DELETE' });

      // The card in a frame, as a dashboard holds it: the dashboard's page served by this test at an origin of its
      // own on this machine (Chrome lets only a page on this machine frame one on it), the card at the server's.
      // Take off from its menu by the keyboard, then its link lost.
      const dashboard = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Home</title><link rel="icon" href="data:,"><iframe src="${gs.url}/v2/card" style="width:380px;height:900px;border:0"></iframe>`));
      await new Promise((ok) => dashboard.listen(0, '127.0.0.1', ok));
      cleanup.push(() => dashboard.close());
      await goto(page, `http://localhost:${dashboard.address().port}/`);
      let frame;
      await until(async () => Boolean(frame = page.frames().find((f) => /\/v2\/card$/.test(f.url()))), 'the card in its frame', 10_000);
      await frame.getByRole('link', { name: 'Open Glowstack' }).waitFor();
      assert.equal(await frame.getByRole('link', { name: 'Open Glowstack' }).getAttribute('target'), '_blank');
      assert.equal(await frame.evaluate(() => typeof window.__THREE__), 'undefined', 'the card loads no three.js');
      // Taken off by the keyboard, from its menu: the card says the house is dark, and with no card left and no Undo
      // to go to (FX11), the keyboard is on those words, named, never on the page.
      await frame.getByRole('button', { name: /^More for / }).first().focus();
      await page.keyboard.press('Enter');
      await frame.getByRole('menuitem', { name: /^Take off/ }).focus();
      await answered(() => page.keyboard.press('Enter'), 'look.take_off');
      await frame.getByText('The house is dark.').waitFor();
      await within(page, 'the keyboard on "The house is dark"', frame.waitForFunction(() => document.activeElement?.hasAttribute('data-house-dark')));
      assert.equal(await frame.getByRole('button', { name: /^(Undo|Redo|Undone|Redone)\b/ }).count(), 0, 'no Undo on the card');
      assert.equal(await frame.locator('[data-undo]').count(), 0, 'no Undo row on the card');
      // Back on by the session's own undo (the card has none to press), for the reads below.
      assert.equal((await frame.evaluate(() => window.glowstack.send('undo', { step: window.glowstack.mine()?.undo_step ?? '' }))).kind, 'done', 'the session\'s undo');
      const strip = frame.getByRole('slider', { name: /^Brightness of / }).first();
      await strip.waitFor();
      await link.down();
      await frame.getByText('Reconnecting…').waitFor();
      assert.ok(await strip.isDisabled(), 'with the link lost, the strip is off');
      assert.ok(await frame.getByRole('link', { name: 'Open Glowstack' }).isVisible(), 'and Open stays');
      link.up();
      assert.deepEqual(seen.errors, []);
    } finally {
      ctl('bri', '1');
      await ctx.close();
      for (const c of cleanup) c();
    }
  });

  // The reply to Put on lost (Checking…, then the truth, and Try again with the same id, once) is
  // putting.test.ts's ("no answer: Checking…"): going straight to "did not go on", and Try again
  // with a new id, are each red there.

  // FX2b, SB4 (with SB31; FX2b-room, read 7): an edit of a look that is on is marked in its own row and never shows the
  // value waiting alone in a row that says it is on the house. With every tryon.change answer held and the clock stopped,
  // a look that is on stepped down to 0% from its panel's Brightness (the row has no strip of its own) and not put on, its
  // tryon.change unanswered: the row says the house's value and the value waiting, each with its word, the cool color on
  // the waiting value only, the row's own mark, no heading over it (none is held or brought: FX2b-room, item 3), the
  // stack's line as it was, and the house as it was. Then a look tried on beside it: the new row's heading is in view.
  // Holds: a brightness edit, from the panel, at 1440. Not: a place edit (rowWords.test.ts's table has it).
  d1.test('FX2b SB4: an edit says the value on the house and the value waiting in its row, each worded, with the row\'s mark and no heading over it', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.clock.install(); // the page's clock, so the reads can stop it (paused)
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
      const house = JSON.stringify((await layers()).map((l) => [l.id, l.brightness]));
      // A look on the house at a brightness above 0%: its row and its percent as the house has it.
      const [key, was] = await page.evaluate(() => {
        for (const r of document.querySelectorAll('[data-stack] [data-row]')) {
          const m = /, (\d+)%, on /.exec(r.getAttribute('aria-label') ?? '');
          if (m && Number(m[1]) > 0) return [r.getAttribute('data-row'), Number(m[1])];
        }
        return [null, null];
      });
      assert.ok(key, 'a look on the house above 0%');
      await page.locator(`[data-stack] [data-row="${key}"]`).click();
      const strip = page.locator('[data-panel="settings"] input[data-track="strip"]');
      await within(page, `${key}'s Brightness in its panel`, strip.waitFor());
      const lineWas = await page.locator('[data-stack-line]').textContent();
      const titleHeightWas = await page.locator('section[data-stack] > header').evaluate((e) => e.getBoundingClientRect().height);
      // Every tryon.change answer held, the clock stopped: stepped to 0% from the panel and read while unanswered, then
      // let go.
      const read = await paused(page, async () => {
        const held = await commandAnswer(page, 'tryon.change', { hold: true }, { times: 0 });
        await strip.focus();
        await page.keyboard.press('Home');
        await held.arrived; // the look's edit, sent and held
        await within(page, 'the page holds the edit at 0%', page.waitForFunction((k) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === k && !l.gone && l.brightness === 0), key));
        const got = await page.evaluate((k) => {
        const row = document.querySelector(`[data-stack] [data-row="${k}"]`);
        const line = document.querySelector(`[data-row-line="${k}"]`);
        const head = line.previousElementSibling;
        const win = document.querySelector('[data-stack-rows]').getBoundingClientRect();
        const h = head?.getBoundingClientRect();
        const cool = getComputedStyle(document.documentElement).getPropertyValue('--screen').trim();
        // What is drawn to be seen: a room's sizer (the widest value, held unseen) is not (review 1, M2).
        const colored = [...row.querySelectorAll('span')].filter((e) => e.children.length === 0 && e.textContent.trim() !== '' && getComputedStyle(e).visibility === 'visible').map((e) => [e.textContent.trim(), getComputedStyle(e).color]);
        return { text: row.innerText, colored, cool, head: head?.hasAttribute('data-section') ? head.textContent : null, headIn: !!h && h.top >= win.top - 0.5 && h.bottom <= win.bottom + 0.5, trying: row.hasAttribute('data-row-trying'), title: document.querySelector('[data-stack-line]')?.textContent ?? '', heading: document.querySelector('#stack-title')?.textContent ?? '', titleHeight: document.querySelector('section[data-stack] > header').getBoundingClientRect().height };
        }, key);
        await held.release();
        await held.stop();
        return got;
      }, { live: true });
      const at = JSON.stringify(read);
      assert.match(read.text, new RegExp(`\\b${was}% on the house\\b`), `the row says the value on the house, with its word: ${at}`);
      assert.match(read.text, /\b0% waiting\b/, `and the value waiting, with its word: ${at}`);
      // The cool color: on the waiting value, and on nothing else in the row.
      const toCss = await page.evaluate((c) => { const e = document.createElement('i'); e.style.color = c; document.body.append(e); const v = getComputedStyle(e).color; e.remove(); return v; }, read.cool);
      assert.deepEqual(read.colored.filter(([, c]) => c === toCss).map(([t]) => t), ['0% waiting'], `the cool color only on the value waiting: ${at}`);
      assert.ok(read.trying, `the row carries the try-on's mark: ${at}`);
      assert.equal(read.head, null, `no heading over it, neither held nor brought by the change: ${at}`);
      // FX2d (SC26, choice 12): with an edit of a look that is on waiting, the title reads as for a new look: "The stack",
      // its line saying what waits (never "On the house" over a value not sent), its row as tall as it was.
      assert.notEqual(read.title, lineWas, `the stack's line says what waits: ${at}`);
      assert.match(read.title, /will change in its place/, `the stack's line says what waits: ${at}`);
      assert.equal(read.heading, 'The stack', `the title reads as for a new look: ${at}`);
      assert.ok(Math.abs(read.titleHeight - titleHeightWas) < 0.5, `the title's row as tall as it was (${titleHeightWas} px): ${at}: ${read.titleHeight}`);
      assert.equal(JSON.stringify((await layers()).map((l) => [l.id, l.brightness])), house, 'the house as it was');
      // SB31: a look tried on beside it; the new row is under the try-on's heading, in view.
      // (Not Escape: on the row it drops the edit.) Add a look, from the panel, and try one on.
      await page.locator('[data-panel="settings"]').getByRole('button', { name: 'Try another look with it' }).click();
      await within(page, 'Looks beside the panel', page.locator('[data-panel="looks"] [data-look] [data-try] button').first().waitFor());
      const tries = await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length);
      await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await within(page, 'a second look tried on', page.waitForFunction((n) => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length > n, tries));
      const item = await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone && !l.edit).at(-1)?.item);
      await within(page, "the new row's heading in the rows' window", page.waitForFunction((k) => {
        const line = document.querySelector(`[data-row-line="${k}"]`);
        let head = line?.previousElementSibling;
        while (head && !head.hasAttribute('data-section')) head = head.previousElementSibling;
        const win = document.querySelector('[data-stack-rows]').getBoundingClientRect();
        const h = head?.getBoundingClientRect();
        return head?.textContent === 'Trying on · this screen only' && h.top >= win.top - 0.5 && h.bottom <= win.bottom + 0.5;
      }, item));
    } finally {
      await ctx.close();
    }
  });

  // FX2b, section 2 (SB5, SB6, SB7, SB8, SB9): at 1440x900 with one look on and its row chosen, the stack is as tall as
  // its parts (no gap under its last row taller than a row), the foot no taller than what is in it, a control for
  // Travels in the first view; Dimmers holds every dimmer inside itself and the window; the light path brings the step
  // that stops the light into its window; and the first change of an edit moves nothing (S19). The settings' window is
  // measured beside milestone 2's (450 px here, measured once at 5ec79079 on this site with one look on: FX2b's
  // m2-figures.md) and held at its figure at FX2b-room's tip (S2_FIGURE). Holds: one look, chosen with its panel open
  // (so no why line: choice (c)), 1440 at 100% text. Not: twelve looks, 1024 (FX2b-room's read 1 holds those).
  d1.test('FX2b section 2: the stack as tall as its parts, the foot as its content, Travels in the first view, every dimmer in view, the stopping step in the light path\'s window', { skip }, async (t) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
      // One look on: the oldest (busy-01, on Everything); the rest taken off.
      for (const l of (await layers()).filter((x) => x.id !== 'busy-01')) await page.evaluate((id) => window.glowstack.send('look.take_off', { look: id }), l.id);
      await within(page, 'one look on', page.waitForFunction(() => document.querySelectorAll('[data-stack] [data-row]').length === 1));
      await page.locator('[data-stack] [data-row="busy-01"]').click();
      await within(page, 'its settings', page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      await within(page, 'the band settled', page.waitForFunction(async () => {
        const at = () => JSON.stringify([document.querySelector('section[data-stack]').getBoundingClientRect().height, document.querySelector('[data-panel-scroll]').getBoundingClientRect().height]);
        const a = at();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return a === at();
      }));
      const m = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const rows = document.querySelector('[data-stack-rows]');
        const lines = [...rows.querySelectorAll('[data-row-line]')];
        const last = lines.at(-1);
        const foot = document.querySelector('[data-panel-scroll]').nextElementSibling;
        const fs = getComputedStyle(foot);
        const inner = [...foot.children].reduce((n, c) => n + box(c).height, 0) + (foot.children.length - 1) * (parseFloat(fs.rowGap) || 0) + parseFloat(fs.paddingTop) + parseFloat(fs.paddingBottom) + parseFloat(fs.borderTopWidth);
        const sc = box(document.querySelector('[data-panel-scroll]'));
        // FX2d: the way to Travels is the second of the settings' groups, in the panel's head (it never scrolls).
        const tr = [...document.querySelectorAll('[data-panel="settings"] [data-groups] button')].find((b) => b.textContent.includes('Travels'));
        const head = box(document.querySelector('[data-panel="settings"] [data-panel-head]'));
        const tb = tr ? box(tr) : null;
        return { gap: box(rows).bottom - box(last).bottom, row: box(last).height, foot: box(foot).height, footInner: inner, settings: sc.height, travels: !!tb && tb.top >= head.top && tb.bottom <= head.bottom };
      });
      const at = JSON.stringify(m);
      assert.ok(m.gap <= m.row, `no gap under the last row taller than a row: ${at}`);
      assert.ok(m.foot <= m.footInner + 1, `the foot as tall as what is in it: ${at}`);
      assert.ok(m.travels, `a control for Travels in the first view: ${at}`);
      // The settings' window held at its figure (FX2b-room): measured in this case at FX2b-room's tip, one look chosen at
      // 1440x900 on this server (in practice, so its top bar is taller than the lit dev house's). Milestone 2's was 450 px
      // (5ec79079). A floor 5 px under the figure: anything more the stack or the foot takes from the settings fails here.
      // FX2d: the window from its top (the sentence, the why, the strip, then the settings), measured at FX2d's build.
      const S2_FIGURE = 392;
      t.diagnostic(`the settings' window: ${Math.round(m.settings)} px; FX2b-room's figure ${S2_FIGURE} px; milestone 2's: 450 px (5ec79079, one look, 1440x900)`);
      assert.ok(m.settings >= S2_FIGURE - 5, `the settings' window no shorter than its figure (${S2_FIGURE} px, floor ${S2_FIGURE - 5}): ${at}`);
      // Travels, a press away: its group opens at the top of the settings' window.
      await openGroup(page, 'Travels');
      // FX2d: the group's start under the strip, its first rows in the window.
      await within(page, 'Travels in view', page.waitForFunction(() => {
        const sc = document.querySelector('[data-panel-scroll]').getBoundingClientRect();
        const strip = document.querySelector('[data-panel="settings"] [data-panel-head]').getBoundingClientRect();
        const t = document.querySelector('[data-panel="settings"] [data-setting="mapping"]')?.getBoundingClientRect();
        return !!t && t.height > 0 && t.top >= strip.bottom - 1 && t.top < sc.bottom - 40;
      }));
      // SB7: every dimmer inside the popover and the window.
      await page.getByRole('button', { name: /^Dimmers/ }).click();
      await within(page, 'Dimmers open', page.locator('[data-dimmers-popover] input[type=range]').first().waitFor());
      const dims = await page.evaluate(() => {
        const p = document.querySelector('[data-dimmers-popover]').getBoundingClientRect();
        const s = [...document.querySelectorAll('[data-dimmers-popover] input[type=range]')].map((i) => i.closest('[data-zone], li, [data-dimmer]') ?? i).map((e) => e.getBoundingClientRect());
        return { n: s.length, all: s.every((b) => b.top >= p.top - 0.5 && b.bottom <= p.bottom + 0.5 && b.bottom <= innerHeight) };
      });
      assert.ok(dims.n > 1 && dims.all, `every dimmer in view: ${JSON.stringify(dims)}`);
      await page.keyboard.press('Escape');
      await within(page, 'Dimmers closed', page.waitForFunction(() => !document.querySelector('[data-dimmers-popover]')));
      // SB9: the light path of the look, the step that stops the light in its window.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'why/look/busy-01');
      await within(page, 'its light path', page.locator('[data-panel="why"] [data-break]').waitFor());
      await within(page, 'the stopping step in view', page.waitForFunction(() => {
        const p = document.querySelector('[data-panel="why"] [class*="_scroll_"]').getBoundingClientRect();
        const b = document.querySelector('[data-panel="why"] [data-break]').getBoundingClientRect();
        return b.top >= p.top - 1 && b.bottom <= p.bottom + 1;
      }));
      // S2 (review 1): a fine step's words, its tip to the pointer, read by keys too: the step is in the tab order, and
      // focused it shows them under its line and is described by them.
      {
        // The step read is the one focused, named by its step: "the first fine step" moves when a step before it is
        // measured (the look's "not measured yet" turns fine) between the focus and the read (T-menu, second piece).
        const firstFine = page.locator('[data-panel="why"] li[data-status="fine"][title]').first();
        assert.ok(await firstFine.count(), 'a fine step at the desk, its words its tip');
        const fine = page.locator(`[data-panel="why"] li[data-step="${await firstFine.getAttribute('data-step')}"]`);
        assert.equal(await fine.getAttribute('tabindex'), '0', 'in the tab order');
        assert.equal(await fine.locator('[data-step-tip]').isVisible(), false, 'its words not shown until asked');
        await fine.focus();
        const tip = await fine.evaluate((li) => { const p = li.querySelector('[data-step-tip]'); return { shown: p.getBoundingClientRect().height > 0, same: p.textContent === li.title, described: li.getAttribute('aria-describedby') === p.id }; });
        assert.deepEqual(tip, { shown: true, same: true, described: true }, 'focused, its words shown and its description');
      }
      // S19, kept: back to its settings; the first change moves nothing a person is holding or reading.
      await page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, 'look/busy-01');
      const strip = page.locator('[data-panel="settings"] input[data-track="strip"]');
      await within(page, 'its strip', strip.waitFor());
      await strip.scrollIntoViewIfNeeded();
      const still = () => page.evaluate(() => {
        const r = (e) => (e ? [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().top)] : null);
        return JSON.stringify({ house: r(document.querySelector('[data-studio] canvas')), close: r(document.querySelector('[data-panel="settings"] button[aria-label="Close"]')), strip: r(document.querySelector('[data-panel="settings"] input[data-track="strip"]')) });
      });
      const before = await still();
      await strip.focus();
      await page.keyboard.press('PageDown');
      await within(page, 'the edit waiting', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === 'busy-01' && !l.gone)));
      await within(page, 'Put on shown', page.locator('[data-put-on]').waitFor());
      assert.equal(await still(), before, 'the house, Close and the strip where they were');
    } finally {
      await ctx.close();
    }
  });

  // FX2b, review 1, M1: an on-house look's panel has its own "Take off {look}": gray, in a group of its own at the foot
  // of the settings, never beside Put on, naming the look it acts on and saying that the house changes now. Its states
  // read: while its look.take_off is unanswered (held, the clock stopped, the link live) it is busy and still names the
  // look, and the look is still in the stack; answered, the look is off the house and the panel closed; refused, the
  // refusal is said at the button and the look stays on; and with an edit of the look waiting in the try-on, what is
  // sent is look.take_off alone, never the try-on. Holds: two looks of the large site's busy twelve, at 1440x900.
  // Not: a look tried on (it is not on the house: the panel has no Take off for it).
  d1.test('FX2b review 1, M1: the panel\'s Take off names its look, acts now, is busy while unanswered, says a refusal, and never sends a try-on waiting', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.clock.install(); // the page's clock, so the reads can stop it (paused)
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row="busy-02"]').waitFor());
      const sent = [];
      page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/ui\/v1\/do\/[^/?]+$/.test(r.url())) sent.push(r.url().slice(r.url().lastIndexOf('/do/') + 4)); });
      const nameOf = (k) => page.evaluate((k) => /^(.*?), \d+%, on /.exec(document.querySelector(`[data-stack] [data-row="${k}"]`)?.getAttribute('aria-label') ?? '')?.[1] ?? null, k);
      const open = async (k) => {
        await page.locator(`[data-stack] [data-row="${k}"]`).click();
        await within(page, `${k}'s Take off in its panel`, page.locator('[data-panel="settings"] [data-take-off] button').waitFor());
      };
      const button = page.locator('[data-panel="settings"] [data-take-off] button');
      // Refused: said at the button; the look stays on.
      {
        const name = await nameOf('busy-03');
        await open('busy-03');
        const refuse = await commandAnswer(page, 'look.take_off', { refuse: { code: 'busy', text: 'Glowstack could not take it off: a test refusal.' } });
        await button.click();
        await refuse.arrived;
        await within(page, 'the refusal said at the button', page.waitForFunction(() => /a test refusal/.test(document.querySelector('[data-panel="settings"] [data-take-off]')?.textContent ?? '')));
        assert.equal((await button.innerText()).trim(), `Take off ${name}`, 'still named after a refusal');
        assert.ok((await layers()).some((l) => l.id === 'busy-03'), 'refused, the look stays on the house');
        await refuse.stop();
        await page.keyboard.press('Escape');
      }
      // T-main review 1, M3: the whole key's sheet closes when its chosen row goes. At 1024x768, busy-12 chosen, the key's
      // "N more" opened, and busy-12 taken off by another hand: the sheet closes, and the keyboard is on "N more" if it
      // is still there, else on the screen's heading.
      {
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.locator('[data-stack] [data-row="busy-12"]').click();
        await within(page, 'busy-12 chosen', page.locator('[data-stack] [data-row="busy-12"][aria-current="true"]').waitFor());
        const more = page.locator('[data-stack-key] [data-key-more]');
        await within(page, '"N more" drawn', more.waitFor());
        await more.click();
        await within(page, 'the whole key open', page.locator('[data-stack-key-all]').waitFor());
        const off = await fetch(`${gs.url}/api/ui/v1/do/look.take_off`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ look: 'busy-12' }) });
        assert.equal(off.status, 200, 'busy-12 taken off by another hand');
        await within(page, "busy-12's row gone", page.waitForFunction(() => !document.querySelector('[data-stack] [data-row="busy-12"]')));
        await within(page, 'the whole key closed with its row', page.waitForFunction(() => !document.querySelector('[data-stack-key-all]')));
        const on = await within(page, 'the keyboard on "N more" or the heading', page.waitForFunction(() => {
          const a = document.activeElement;
          return a && (a.hasAttribute('data-key-more') || a.hasAttribute('data-heading')) ? a.outerHTML.slice(0, 60) : null;
        }).then((h) => h.jsonValue()));
        console.log(`# M3 the chosen row gone: the keyboard on ${on}`);
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      const key = 'busy-02';
      const name = await nameOf(key);
      assert.ok(name, `${key}'s name from its row`);
      await open(key);
      const look = await page.evaluate(() => {
        const g = document.querySelector('[data-panel="settings"] [data-take-off]');
        const b = g.querySelector('button');
        // FX2d (SC6): in the panel's foot, which never scrolls, on its own line, the buttons (if any) after it; it says it
        // acts at once beside it ("At once"; the foot's line says so too while nothing waits), and its spoken name whole.
        const foot = document.querySelector('[data-panel-scroll]').nextElementSibling;
        return { words: b.textContent.trim(), gray: /_gray_/.test(b.className), says: g.textContent.includes('At once') && (b.getAttribute('aria-label') ?? '').includes('The house changes now'), inFoot: foot.contains(g) && (!g.nextElementSibling || !!g.nextElementSibling.querySelector('[data-discard]')) };
      });
      assert.equal(look.words, `Take off ${name}`, `it names the look it acts on: ${JSON.stringify(look)}`);
      assert.ok(look.gray && look.says && look.inFoot, `gray, saying it acts now, on its own line in the panel's foot: ${JSON.stringify(look)}`);
      // S1 (SB24): the secondary rows quieter than the look's own choices: their names in the second text color. The look's
      // own group, then Every look's (FX2d: one group at a time), read together.
      const quietOf = () => page.evaluate(() => {
        const t2 = (() => { const e = document.createElement('i'); e.style.color = 'var(--t2)'; document.body.append(e); const v = getComputedStyle(e).color; e.remove(); return v; })();
        // A row's name: its first element with words of its own.
        const name = (row) => { const e = [...row.querySelectorAll('*')].find((x) => x.children.length === 0 && x.textContent.trim() !== ''); return e ? getComputedStyle(e).color : null; };
        const own = [...document.querySelectorAll('[data-panel="settings"] [data-own-settings] [data-setting]')];
        const isSecond = (r) => ['seeThrough', 'palette'].includes(r.getAttribute('data-kind'));
        const main = own.filter((r) => !isSecond(r));
        const second = [...own.filter(isSecond), ...document.querySelectorAll('[data-panel="settings"] [data-every-settings] [data-setting]')];
        return { main: main.length, second: second.length, mainQuiet: main.filter((r) => name(r) === t2).map((r) => r.getAttribute('data-setting')), secondLoud: second.filter((r) => name(r) !== t2).map((r) => r.getAttribute('data-setting')) };
      });
      const ownQ = await quietOf();
      await openGroup(page, 'Every look');
      const everyQ = await quietOf();
      await openGroup(page, 'Look');
      const quiet = { main: ownQ.main, second: ownQ.second + everyQ.second, mainQuiet: ownQ.mainQuiet, secondLoud: [...ownQ.secondLoud, ...everyQ.secondLoud] };
      assert.ok(quiet.main > 0 && quiet.second > 0 && quiet.mainQuiet.length === 0 && quiet.secondLoud.length === 0, `the secondary rows' names quieter than the main choices': ${JSON.stringify(quiet)}`);
      // An edit of the look waiting in the try-on: Put on shows, apart from Take off.
      const strip = page.locator('[data-panel="settings"] input[data-track="strip"]');
      await strip.focus();
      await page.keyboard.press('PageDown');
      await within(page, 'the edit waiting', page.waitForFunction((k) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === k && !l.gone), key));
      await within(page, 'Put on shown', page.locator('[data-put-on]').waitFor());
      const apart = await page.evaluate(() => {
        const t = document.querySelector('[data-panel="settings"] [data-take-off]');
        const p = document.querySelector('[data-put-on]').closest('button') ?? document.querySelector('[data-put-on]');
        const a = t.getBoundingClientRect(), b = p.getBoundingClientRect();
        return { together: t.contains(p) || p.contains(t), gap: Math.max(b.top - a.bottom, a.top - b.bottom, b.left - a.right, a.left - b.right) };
      });
      assert.ok(!apart.together && apart.gap >= 8, `Take off apart from Put on: ${JSON.stringify(apart)}`);
      // Pressed and not yet acted on (late: the request reaches the server only on release, so the house still has the
      // look): busy, still named, the look still in the stack; nothing but look.take_off sent. (A held answer of a
      // request the server has done shows the look gone, which is then the house's truth.)
      sent.length = 0;
      const pending = await paused(page, async () => {
        const held = await commandAnswer(page, 'look.take_off', { late: true });
        await button.click();
        await held.arrived;
        const got = await page.evaluate((k) => {
          const b = document.querySelector('[data-panel="settings"] [data-take-off] button');
          return { busy: b?.hasAttribute('data-pending') ?? null, words: b?.textContent.trim() ?? null, row: !!document.querySelector(`[data-stack] [data-row="${k}"]`) };
        }, key);
        await held.release();
        await held.stop();
        return got;
      }, { live: true });
      assert.deepEqual(pending, { busy: true, words: `Take off ${name}`, row: true }, 'unanswered: busy, still named, the look still in the stack');
      await within(page, `${key} off the house`, until(async () => !(await layers()).some((l) => l.id === key), `${key} taken off`));
      await within(page, 'the panel closed', page.waitForFunction(() => !document.querySelector('[data-panel="settings"] [data-take-off]')));
      assert.deepEqual(sent.filter((c) => !/^ping/.test(c)), ['look.take_off'], 'only look.take_off sent: the try-on waiting is never put on');
    } finally {
      await ctx.close();
    }
  });

  // FX2b, review 1, M3: hovering a chosen row's menu button moves nothing the stack measures, and the button stays
  // where it is and opens its menu at once. In the state the review met: two looks on (the large site's long-named one
  // on Everything and one on a single place), the long-named one chosen with a place chosen by its column, its row at
  // the foot of the rows' window. Holds: the rows' scroll, the button's box and the stack's figures over forty frames
  // under the pointer, then a plain click opening the menu, at 1440x900. Not: 1024 (WP9 and SB2 hold the click there).
  d1.test('FX2b review 1, M3: a chosen row\'s menu button held still under hover, its tip changing nothing the stack measures', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row="busy-01"]').waitFor());
      for (const l of (await layers()).filter((x) => x.id !== 'busy-01' && x.id !== 'busy-07')) await page.evaluate((id) => window.glowstack.send('look.take_off', { look: id }), l.id);
      await within(page, 'two looks on', page.waitForFunction(() => document.querySelectorAll('[data-stack] [data-row]').length === 2));
      const col = await page.evaluate(() => {
        const r = document.querySelector('[data-stack] [data-row-line="busy-01"]');
        const one = (p) => document.querySelectorAll(`[data-stack-names] [data-col="${CSS.escape(p)}"]`).length === 1;
        return [...new Set([...r.querySelectorAll('[data-cell]')].map((c) => c.getAttribute('data-cell').split(':')[1]))].filter(one)[0] ?? null;
      });
      assert.ok(col, 'a place of busy-01 drawn as one column');
      await page.locator(`[data-stack-names] [data-col="${col}"] button[data-place="${col}"]`).click();
      await within(page, 'the column chosen', page.waitForFunction((p) => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place') === p, col));
      await page.locator('[data-stack] [data-row="busy-01"]').click();
      const menu = page.locator('[data-stack] [data-row-line="busy-01"] [data-row-menu] button').first();
      await within(page, "busy-01's menu button", menu.waitFor());
      // Settled first: the house measured (the newer look covers the older at its place, and the key names it once the
      // record says so, a second or so in: the key then takes another line, which is the data's, not the hover's), and
      // the stack's figures unchanged over thirty frames.
      await within(page, 'the key names the covered look', page.locator('[data-stack-key] [data-key="covered"]').waitFor());
      await within(page, 'the stack settled', page.waitForFunction(async () => {
        const at = () => JSON.stringify([document.querySelector('[data-stack-rows]').scrollTop, document.querySelector('[data-studio]').getAttribute('style'), document.querySelector('section[data-stack] > header').getBoundingClientRect().height]);
        const a = at();
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          if (at() !== a) return false;
        }
        return true;
      }));
      const sample = () => page.evaluate(async () => {
        const out = [];
        const rows = document.querySelector('[data-stack-rows]');
        const btn = [...document.querySelectorAll('[data-stack] [data-row-menu] button')][0];
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          out.push(JSON.stringify([rows.scrollTop, rows.scrollHeight, Math.round(btn.getBoundingClientRect().top), document.querySelector('[data-studio]').getAttribute('style')]));
        }
        return [...new Set(out)];
      });
      const before = await sample();
      const b = await menu.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await within(page, 'its tip shown', page.locator('[data-menu-tip]').waitFor());
      const under = await sample();
      const frames = { under, last: before.at(-1), tipInRows: await page.evaluate(() => document.querySelector('[data-stack-rows]').contains(document.querySelector('[data-menu-tip]'))) };
      // Under the pointer one state, the one it came to before the pointer: the hover moves nothing. (Before it, the
      // stack may still be taking its first change's room a frame late; that is not the hover's.)
      assert.deepEqual(under, [before.at(-1)], `forty frames under the pointer, one state, as it was before: ${JSON.stringify({ before, under })}`);
      assert.equal(frames.tipInRows, false, "the tip is not inside the rows' window, whose size the stack reads");
      await menu.click({ timeout: 5000 });
      await within(page, 'the menu open', page.locator('[data-row-menu-open] [data-action]').first().waitFor());
    } finally {
      await ctx.close();
    }
  });

  // FX2b-room: the settings' room (the council's arrangement, the orchestrator's choices). The studio at a size, the
  // first, a middle or the last row of the large site's busy twelve chosen (or a look by its id), its panel open, and the
  // studio settled: its parts' boxes unchanged over twenty frames. The four sizes the arrangement names.
  const ROOM_SIZES = [[1440, 900, null], [1440, 900, '130%'], [1024, 768, null], [1024, 768, '130%']];
  const roomAt = (w, h, size) => `${w}x${h}${size ? ` at ${size} text` : ''}`;
  const roomSettled = (page) => within(page, 'the studio settled', page.waitForFunction(async () => {
    const at = () => JSON.stringify([...document.querySelectorAll('[data-studio] > *, [data-panel-scroll], [data-stack-rows], [data-stack] > header')].map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height)]; }));
    const a = at();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      if (at() !== a) return false;
    }
    return true;
  }));
  const roomOpen = async (w, h, size, pick, { clock = true } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    if (clock) await ctx.clock.install(); // the page's clock, so a read can stop it (paused)
    const page = await ctx.newPage();
    await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
    await live(page);
    if (size) await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
    await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
    const keys = await page.evaluate(() => [...document.querySelectorAll('[data-stack] [data-row]')].map((r) => r.getAttribute('data-row')));
    const key = pick === 'first' ? keys[0] : pick === 'last' ? keys.at(-1) : pick === 'middle' ? keys[Math.floor(keys.length / 2)] : pick;
    await page.locator(`[data-stack] [data-row="${key}"]`).click();
    await within(page, `${key}'s panel`, page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
    await roomSettled(page);
    return { ctx, page, key };
  };
  // The parts the reads hold, as boxes: the band, the stack, the result row, the panel's scroll and what is in it.
  const roomParts = (page) => page.evaluate(() => {
    const b = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
    const sc = document.querySelector('[data-panel="settings"] [data-panel-scroll]');
    const own = document.querySelector('[data-panel="settings"] [data-own-settings] [data-setting]');
    const ownControl = own?.querySelector('input, button, [role="slider"], [role="radio"]');
    const rows = document.querySelector('[data-stack-rows]');
    const lines = [...rows.querySelectorAll('[data-row-line]')];
    return {
      band: b(document.querySelector('[data-studio]').firstElementChild),
      stack: b(document.querySelector('section[data-stack]')),
      result: b(document.querySelector('[data-stack-frame] [class*="_result_"]')),
      scroll: { ...b(sc), scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight },
      // FX2d: the strip that does not scroll away (the groups, Close), the panel, the why; the way to Travels is the
      // second group.
      panel: b(document.querySelector('[data-panel="settings"]')),
      head: b(document.querySelector('[data-panel="settings"] [data-panel-head]')),
      why: b(document.querySelector('[data-panel-why]')),
      travels: b([...document.querySelectorAll('[data-panel="settings"] [data-groups] [role="radio"]')].find((x) => x.textContent.includes('Travels'))),
      sentence: b(document.querySelector('[data-panel="settings"] [data-sentence]')),
      // Brightness as it is seen: its heading to its strip (FX2d: at 130% text its group also holds the waiting note's
      // own line under the strip, empty until a value waits, SC8; that room is not Brightness).
      bright: (() => { const g = document.querySelector('[data-brightness-group]'); const s = g?.querySelector('input[data-track="strip"]')?.closest('[class*="_strip_"], [class*="_card_"]') ?? g?.querySelector('input[data-track="strip"]'); const gb = b(g); const sb = b(s); return gb && sb ? { ...gb, bottom: Math.max(sb.bottom, gb.top), height: Math.max(sb.bottom, gb.top) - gb.top } : gb; })(),
      ownControl: b(ownControl),
      rows: { ...b(rows), scrollHeight: rows.scrollHeight, clientHeight: rows.clientHeight, lastBottom: lines.length ? Math.max(...lines.map((l) => l.getBoundingClientRect().bottom)) : null },
    };
  });
  const inside = (e, s) => !!e && !!s && e.top >= s.top - 0.5 && e.bottom <= s.bottom + 0.5;

  // FX2b-room, read 1 (settings shown) and read 6 (SB5 as the reviewers worded it). A row chosen, its panel open, its
  // scroll at 0: the panel's Brightness whole inside the settings' window at 1440x900 at 100% and 130% text and at
  // 1024x768 at 100%, in each of the twelve cases (twelve looks with the first row, twelve with the last row, which is the
  // long-named look on Everything, and that look alone); at 1440x900 with 100% text the first control of the next setting
  // too. At 1024x768 with 130% text (the orchestrator's (iv)) the lead and the sentence whole and Brightness the next thing
  // under them, reached by the panel's own scroll: the read prints how far. The settings in view (the window less the lead
  // and the sentence) printed and held at a floor 5 px under each figure measured at FX2b-room's tip. Take off whole where
  // the panel's scroll brings it, Put on and Discard whole once a change waits. SB5: never both more than 16 px of empty
  // room under the last row while the rows do not scroll, and a settings panel that scrolls.
  // Holds: the panel's first view and its foot. Not: a look tried on (no Take off; its lead has no why).
  // The settings in view at FX2b-room's tip, measured in this case (its server is in practice, so its top bar is taller
  // than the dev house's), by size, text and case: twelve looks with the first row, with the last (busy-01), and one look.
  // FX2d: the settings in view under the strip as the panel opens, measured in this case at FX2d's build (K-dense's compact
  // rows; the sentence first, the why, the strip of groups; Take off in the foot).
  const ROOM_FLOORS = {
    '1440x900:100%:first': 220, '1440x900:130%:first': 113, '1024x768:100%:first': 127, '1024x768:130%:first': -10,
    '1440x900:100%:busy-01': 194, '1440x900:130%:busy-01': 41, '1024x768:100%:busy-01': 85, '1024x768:130%:busy-01': -84,
    '1440x900:100%:one': 221, '1440x900:130%:one': 54, '1024x768:100%:one': 85, '1024x768:130%:one': -78,
  };
  d1.test('FX2b-room, reads 1 and 6: Brightness in the panel\'s first view at three sizes, under the sentence at the fourth; the settings in view at their floors; Put on, Discard and Take off whole; never empty room under the rows beside a panel that scrolls', { skip }, async (t) => {
    const cases = [['first', '12 looks, the first row'], ['busy-01', '12 looks, the last row (long name, on Everything)'], ['one', '1 look (long name, on Everything)']];
    for (const [pick, what] of cases) {
      if (pick === 'one') for (const l of (await layers()).filter((x) => x.id !== 'busy-01')) await fetch(`${gs.url}/api/v1/layers/${l.id}`, { method: 'DELETE' });
      if (pick === 'one') await until(async () => (await layers()).length === 1, 'one look on');
      for (const [w, h, size] of ROOM_SIZES) {
        const { ctx, page } = await roomOpen(w, h, size, pick === 'one' ? 'busy-01' : pick, { clock: false });
        try {
          const at = `${roomAt(w, h, size)}, ${what}`;
          const p = await roomParts(page);
          // FX2d: the settings in view are the settings' window, the head (the sentence first, the why, the groups) above
          // it never scrolling.
          // The settings in view: the window under the strip, as the panel opens.
          const inView = Math.round(p.scroll.bottom - p.head.bottom);
          t.diagnostic(`${at}: the settings' window ${Math.round(p.scroll.height)} px; the sentence ${Math.round(p.sentence.height)}, the strip ${Math.round(p.head.height)}; settings in view ${inView} px`);
          assert.equal(p.scroll.scrollTop, 0, `the panel's scroll at 0, ${at}`);
          // FX2d: the sentence the first line (SC9), then the why, then the strip that does not scroll away (the three
          // groups, the way to Travels their second; Close at its end), all in the first view.
          // At 1024x768 with 130% text (the standard of 06:10 and 07:54 UTC): the sentence whole and first; the why and the
          // strip start in the first view and the strip, sticky, is at the window's top once the panel scrolls.
          if (w === 1024 && size === '130%') assert.ok(p.sentence.top < p.scroll.bottom && inside(p.travels, p.head), `the sentence starting in the first view (it may run on, 07:54 UTC), the strip at the window's top once it scrolls, ${at}: ${JSON.stringify(p)}`);
          else assert.ok(inside(p.sentence, p.scroll) && inside(p.head, p.scroll) && inside(p.travels, p.head) && (!p.why || inside(p.why, p.scroll)), `the sentence, the why and the way to Travels whole in the first view, ${at}: ${JSON.stringify(p)}`);
          assert.ok(p.sentence.top - p.scroll.top < 12 && (!p.why || p.sentence.bottom <= p.why.top + 0.5) && p.head.top >= (p.why ?? p.sentence).bottom - 0.5, `the sentence first, then the why, then the groups (SC9), ${at}`);
          const floor = ROOM_FLOORS[`${w}x${h}:${size ?? '100%'}:${pick}`];
          if (floor !== undefined) assert.ok(inView >= floor - 5, `the settings in view no fewer than their figure (${floor} px, floor ${floor - 5}), ${at}: ${inView}`);
          // FX2d: at 130% text with a sentence too long for Brightness to be whole under it and the strip (the long-named
          // look at 1440x900: the foot holds Take off, choice 3, and the strip the groups, choice 1; the report says it),
          // the standard of 1024x768 at 130% (the orchestrator's (iv)) holds there too, and the read says how far.
          if (size === '130%' && (w === 1024 || !inside(p.bright, p.scroll))) {
            // (iv): Brightness the next thing under the sentence, reached by the panel's own scroll.
            const above = p.head.bottom;
            assert.ok(p.bright.top >= above - 0.5 && p.bright.top - above < 24, `Brightness the next thing under the panel's head and the why, ${at}: ${JSON.stringify(p)}`);
            const far = Math.max(0, Math.ceil(p.bright.bottom - p.scroll.bottom));
            t.diagnostic(`${at}: Brightness reached by the panel's own scroll, ${far} px`);
            await page.evaluate((d) => { document.querySelector('[data-panel="settings"] [data-panel-scroll]').scrollTop = d; }, far);
            await roomSettled(page);
            const q = await roomParts(page);
            assert.ok(inside(q.bright, q.scroll), `Brightness whole once the panel has scrolled ${far} px, ${at}`);
            await page.evaluate(() => { document.querySelector('[data-panel="settings"] [data-panel-scroll]').scrollTop = 0; });
          } else {
            assert.ok(inside(p.bright, p.scroll), `Brightness whole in the first view, ${at}: ${JSON.stringify(p)}`);
            if (w === 1440 && !size) assert.ok(inside(p.ownControl, p.scroll), `and the first control of the next setting, ${at}: ${JSON.stringify(p)}`);
          }
          // Read 6, SB5: not both.
          const scrolls = p.rows.scrollHeight > p.rows.clientHeight + 1;
          const empty = scrolls || p.rows.lastBottom === null ? 0 : p.rows.bottom - p.rows.lastBottom;
          const panelScrolls = p.scroll.scrollHeight > p.scroll.clientHeight + 1;
          assert.ok(!(empty > 16 && panelScrolls), `never ${Math.round(empty)} px of empty room under the rows beside a panel that scrolls, ${at}`);
          // Take off whole in the panel (FX2d: in its foot, with no scroll) and on top at its center.
          await page.locator('[data-panel="settings"] [data-take-off] button').scrollIntoViewIfNeeded();
          const off = await page.locator('[data-panel="settings"] [data-take-off] button').evaluate((e) => { const r = e.getBoundingClientRect(); const s = document.querySelector('[data-panel="settings"]').getBoundingClientRect(); const x = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return { whole: r.top >= s.top - 0.5 && r.bottom <= s.bottom + 0.5, top: !!x && e.contains(x) }; });
          assert.deepEqual(off, { whole: true, top: true }, `Take off whole and on top, ${at}`);
          // Put on and Discard whole once a change waits (a key step on Brightness).
          await page.evaluate(() => { document.querySelector('[data-panel="settings"] [data-panel-scroll]').scrollTop = 0; });
          await page.locator('[data-panel="settings"] input[data-track="strip"]').focus();
          await page.keyboard.press('PageDown');
          await within(page, 'Put on shown', page.locator('[data-put-on]').waitFor());
          const foot = await page.evaluate(() => {
            const panel = document.querySelector('[data-panel="settings"]').getBoundingClientRect();
            const whole = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); const x = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return r.top >= panel.top - 0.5 && r.bottom <= panel.bottom + 0.5 && r.bottom <= innerHeight && !!x && e.contains(x); };
            const putOn = document.querySelector('[data-put-on] button');
            const discard = [...document.querySelectorAll('[data-panel="settings"] button')].find((b) => b.textContent.startsWith('Discard'));
            return { putOn: whole(putOn), discard: whole(discard) };
          });
          assert.deepEqual(foot, { putOn: true, discard: true }, `Put on and Discard whole, ${at}`);
        } finally {
          await ctx.close();
        }
      }
    }
  });

  // FX2b-room, read 2: a first change in the panel moves nothing. On Brightness by a held pointer drag and by keys, and on
  // one Travels choice, each with every tryon.change answer held and the clock stopped with the link live, each a first
  // change (Discard between them): the control's box is the same within 1 px before, at the first change and after a
  // second; the band's height, the stack's height, the result row's top and the panel's scroll are unchanged. At the four
  // sizes, with twelve looks (the first row) and with one. At 1024x768 with 130% text Brightness is first brought into
  // view by the panel's own scroll (read 1), and that scroll held. Not: a place or a time chosen (their lists open in the
  // panel's place: the panel is what changes).
  d1.test('FX2b-room, read 2: a first change in the panel, by a held drag and by keys on Brightness and by a Travels choice, moves nothing', { skip }, async () => {
    for (const looks of [12, 1]) {
      if (looks === 1) for (const l of (await layers()).slice(1)) await fetch(`${gs.url}/api/v1/layers/${l.id}`, { method: 'DELETE' });
      if (looks === 1) await until(async () => (await layers()).length === 1, 'one look on');
      for (const [w, h, size] of ROOM_SIZES) {
        const { ctx, page } = await roomOpen(w, h, size, 'first');
        try {
          const at = `${roomAt(w, h, size)}, ${looks} look${looks > 1 ? 's' : ''}`;
          const figure = async (sel) => {
            const p = await roomParts(page);
            const c = await page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; });
            return { c, band: Math.round(p.band.height), stack: Math.round(p.stack.height), result: Math.round(p.result.top), scroll: p.scroll.scrollTop };
          };
          const same = (a, b) => a.c[0] === b.c[0] && a.c[2] === b.c[2] && Math.abs(a.c[1] - b.c[1]) <= 1 && a.band === b.band && a.stack === b.stack && a.result === b.result && a.scroll === b.scroll;
          const discard = async () => {
            await page.locator('[data-panel="settings"] button', { hasText: /^Discard/ }).click();
            await within(page, 'nothing waiting', page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
            await roomSettled(page);
          };
          const strip = '[data-panel="settings"] input[data-track="strip"]';
          await page.locator(strip).scrollIntoViewIfNeeded();
          await roomSettled(page);
          for (const how of ['drag', 'keys', 'travels']) {
            if (how === 'travels') {
              // FX2d: the Travels group opened first (one group at a time).
              await openGroup(page, 'Travels');
              await roomSettled(page);
              // One tile the house has a travel for and the look does not travel by: marked, and that same tile read.
              await page.evaluate(() => {
                document.querySelector('[data-room-pick]')?.removeAttribute('data-room-pick');
                const t = [...document.querySelectorAll('[data-panel="settings"] [data-setting="mapping"] [role="radio"]')].find((e) => e.getAttribute('aria-checked') !== 'true' && !e.hasAttribute('disabled') && e.getAttribute('aria-disabled') !== 'true');
                t?.setAttribute('data-room-pick', '');
              });
              await page.locator('[data-room-pick]').scrollIntoViewIfNeeded();
              await roomSettled(page);
            }
            const sel = how === 'travels' ? '[data-room-pick]' : strip;
            const box = await page.locator(sel).first().boundingBox();
            const reads = await paused(page, async () => {
              const held = await commandAnswer(page, 'tryon.change', { hold: true }, { times: 0 });
              const out = [await figure(sel)];
              if (how === 'drag') {
                const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
                await page.mouse.move(cx, cy);
                await page.mouse.down();
                await page.mouse.move(cx - box.width * 0.2, cy, { steps: 4 });
                await held.arrived;
                await page.clock.runFor(50);
                out.push(await figure(sel));
                await page.mouse.move(cx - box.width * 0.3, cy, { steps: 3 });
                await page.clock.runFor(50);
                out.push(await figure(sel));
                await page.mouse.up();
              } else if (how === 'keys') {
                await page.locator(sel).focus();
                await page.keyboard.press('PageDown');
                await held.arrived;
                await page.clock.runFor(50);
                out.push(await figure(sel));
                await page.keyboard.press('PageDown');
                await page.clock.runFor(50);
                out.push(await figure(sel));
              } else {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                await held.arrived;
                await page.clock.runFor(50);
                out.push(await figure(sel));
                await page.clock.runFor(50);
                out.push(await figure(sel));
              }
              await held.release();
              await held.stop();
              return out;
            }, { live: true });
            assert.ok(reads.every((r) => same(r, reads[0])), `${how}: the control, the band, the stack, the result row and the panel's scroll as they were through a first change and a second, ${at}: ${JSON.stringify(reads)}`);
            await discard();
          }
        } finally {
          await ctx.close();
        }
      }
    }
  });

  // FX2b-room, read 3: a first change in the stack, by a drag of a bar's end, moves nothing: the handle is under the
  // pointer while it is held one column in, and the row's box and the band's height are as they were before the press,
  // while it is held and once it is let go (the edit waiting). At the four sizes, twelve looks, the first row.
  d1.test('FX2b-room, read 3: a first change by a drag of a bar\'s end moves neither the row nor the band, the handle under the pointer', { skip }, async () => {
    for (const [w, h, size] of ROOM_SIZES) {
      const { ctx, page, key } = await roomOpen(w, h, size, 'first', { clock: false });
      try {
        const at = roomAt(w, h, size);
        const read = () => page.evaluate((k) => {
          const r = document.querySelector(`[data-row-line="${k}"]`).getBoundingClientRect();
          return { row: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], band: Math.round(document.querySelector('[data-studio]').firstElementChild.getBoundingClientRect().height) };
        }, key);
        // An end of the bar whose handle is inside the columns' window, one column in (one column out where the bar is one
        // column wide).
        const planOf = () => page.evaluate((k) => {
          const line = document.querySelector(`[data-row-line="${k}"]`);
          const win = line.querySelector('[data-win]').getBoundingClientRect();
          const cells = [...line.querySelectorAll('[data-cell]')].filter((c) => c.querySelector('[data-mark="lit"], [data-mark="covered"], [data-mark="hatched"], [data-mark="ghost"]'));
          const col = (cells[0]?.getBoundingClientRect().width ?? 60) + 3;
          for (const end of ['right', 'left']) {
            const h = line.querySelector(`[data-handle="${end}"]`)?.getBoundingClientRect();
            if (!h) continue;
            const x = h.left + h.width / 2;
            if (x < win.left + 4 || x > Math.min(win.right, innerWidth) - 4) continue;
            const inward = end === 'right' ? -col : col;
            // Inward first (a bar of one place can only grow); an end against the column's edge grows outward instead.
            for (const dx of cells.length > 1 ? [inward, -inward] : [-inward]) {
              if (x + dx < win.left + 4 || x + dx > Math.min(win.right, innerWidth) - 4) continue;
              return { end, x, y: h.top + h.height / 2, dx };
            }
          }
          return null;
        }, key);
        // FX2d's column: a bar whose ends are behind the column is brought by the pill (the look's nearest hidden place).
        let plan = await planOf();
        if (!plan && (await page.locator('[data-stack] button', { hasText: /this look on/ }).count()) > 0) {
          await page.locator('[data-stack] button', { hasText: /this look on/ }).click();
          await roomSettled(page);
          plan = await planOf();
        }
        assert.ok(plan, `an end of ${key}'s bar with its handle in the columns' window, ${at}: ${JSON.stringify(await page.evaluate((k) => { const line = document.querySelector(`[data-row-line="${k}"]`); const w = line?.querySelector('[data-win]')?.getBoundingClientRect(); return { win: w && [Math.round(w.left), Math.round(w.right)], handles: [...(line?.querySelectorAll('[data-handle]') ?? [])].map((h) => [h.getAttribute('data-handle'), Math.round(h.getBoundingClientRect().left)]), pills: [...document.querySelectorAll('[data-stack] button')].filter((b) => / more/.test(b.textContent)).map((b) => b.textContent) }; }, key))}`);
        const before = await read();
        // The press from down to up on the page's own clock (no answer is held here, and nothing waits on the clock), read
        // while held.
        await page.mouse.move(plan.x, plan.y);
        await page.mouse.down();
        await page.mouse.move(plan.x + plan.dx, plan.y, { steps: 6 });
        const held = await read();
        const under = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-handle]'), [plan.x + plan.dx, plan.y]);
        await page.mouse.up();
        await within(page, `the edit waiting, ${at}: ${JSON.stringify({ plan, held, under })}`, page.waitForFunction((k) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === k && !l.gone), key));
        await roomSettled(page);
        const after = await read();
        assert.ok(under, `the handle under the pointer while held, ${at}`);
        assert.deepEqual([held, after], [before, before], `the row's box and the band as they were, held and let go, ${at}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX2b-room, read 4: the chosen row whole in the rows' window with the first, a middle and the last row chosen, its menu
  // button whole and hit at its center; the menu opens by a click, and with a place chosen it has "Take off here". Where
  // the house is at its floor and the row cannot be whole (the orchestrator's (a)), the row's bottom (its last line, its
  // menu, its bar) is at the window's bottom, and the read prints the figures. At the four sizes, twelve looks.
  d1.test('FX2b-room, read 4: the chosen row whole, first, middle and last, its menu button whole and hit, its menu with Take off here', { skip }, async (t) => {
    for (const [w, h, size] of ROOM_SIZES) {
      for (const pick of ['first', 'middle', 'last']) {
        const { ctx, page, key } = await roomOpen(w, h, size, pick, { clock: false });
        try {
          const at = `${roomAt(w, h, size)}, the ${pick} row (${key})`;
          const r = await page.evaluate((k) => {
            const win = document.querySelector('[data-stack-rows]').getBoundingClientRect();
            const line = document.querySelector(`[data-row-line="${k}"]`);
            const lb = line.getBoundingClientRect();
            const menu = line.querySelector('[data-row-menu] button');
            const mb = menu.getBoundingClientRect();
            const hit = document.elementFromPoint((mb.left + mb.right) / 2, (mb.top + mb.bottom) / 2);
            const head = line.previousElementSibling?.hasAttribute('data-section') ? line.previousElementSibling.getBoundingClientRect().height : 0;
            // Within 1.5 px: the rows' scroll is in whole pixels, the rows' places are not.
            return { whole: lb.top >= win.top - 1.5 && lb.bottom <= win.bottom + 1.5, fits: head + lb.height <= win.height + 0.5, bottomAt: Math.round(lb.bottom - win.bottom), menuIn: mb.top >= win.top - 0.5 && mb.bottom <= win.bottom + 0.5, menuHit: !!hit && menu.contains(hit), menuSize: [Math.round(mb.width), Math.round(mb.height)], row: Math.round(lb.height), win: Math.round(win.height) };
          }, key);
          if (r.fits) assert.ok(r.whole, `the chosen row whole in the rows' window, ${at}: ${JSON.stringify(r)}`);
          else {
            t.diagnostic(`${at}: the row (${r.row} px) taller than the rows' window (${r.win} px): its bottom at the window's bottom`);
            assert.ok(Math.abs(r.bottomAt) <= 1, `taller than the window: its last line, menu and bar at the window's bottom, ${at}: ${JSON.stringify(r)}`);
          }
          assert.ok(r.menuIn && r.menuHit && r.menuSize[0] >= 24 && r.menuSize[1] >= 24, `its menu button whole, 24 px or more, hit at its center, ${at}: ${JSON.stringify(r)}`);
          await page.locator(`[data-row-line="${key}"] [data-row-menu] button`).click();
          await within(page, 'the menu open', page.locator('[data-row-menu-open] [data-action]').first().waitFor());
          await page.keyboard.press('Escape');
          if (pick === 'last') {
            // A place chosen by its column (a place of the row drawn as one column): the menu has Take off here. The place
            // chosen first, the row then (as a person does it: the place, then the look to take off there).
            await page.locator('[data-panel="settings"] button[aria-label="Close"]').click();
            await within(page, 'nothing chosen', page.waitForFunction(() => !document.querySelector('[data-stack] [data-row][aria-current="true"]')));
            await roomSettled(page);
            const col = await page.evaluate((k) => {
              const one = (p) => document.querySelectorAll(`[data-stack-names] [data-col="${CSS.escape(p)}"]`).length === 1;
              const cells = [...document.querySelector(`[data-row-line="${k}"]`).querySelectorAll('[data-cell]')].filter((c) => c.querySelector('[data-mark="lit"], [data-mark="covered"], [data-mark="hatched"]'));
              // Its button in view in the names' window (a column scrolled out of it cannot be pressed).
              const win = document.querySelector('[data-stack-names]').closest('[data-win]').getBoundingClientRect();
              // Well inside it: a name at its edge is brought further in when pressed (its focus reveals it), and the press is
              // lost under a moving name (seen at 1024: not this read's to fix).
              const shown = (p) => { const r = document.querySelector(`[data-stack-names] [data-col="${CSS.escape(p)}"] button[data-place="${CSS.escape(p)}"]`)?.getBoundingClientRect(); return !!r && r.left >= win.left + 70 && r.right <= win.right - 70; };
              return [...new Set(cells.map((c) => c.getAttribute('data-cell').split(':')[1]))].filter((p) => one(p) && shown(p))[0] ?? null;
            }, key);
            assert.ok(col, `a place of ${key} drawn as one column`);
            await page.locator(`[data-stack-names] [data-col="${col}"] button[data-place="${col}"]`).click();
            await within(page, `the column ${col} chosen, ${at}`, page.waitForFunction((p) => document.querySelector('[data-stack-names] [aria-current="true"]')?.getAttribute('data-place') === p, col));
            await page.locator(`[data-stack] [data-row="${key}"]`).click();
            await roomSettled(page);
            await page.locator(`[data-row-line="${key}"] [data-row-menu] button`).click();
            await within(page, '"Take off here" in the menu', page.locator('[data-row-menu-open] [data-action^="takeOffHere"]').first().waitFor());
          }
        } finally {
          await ctx.close();
        }
      }
    }
  });

  // FX2b-room, read 8: changes of state. Choosing a row, Escape and closing the panel may change the band by the chosen
  // row's values line; a look tried on beside a chosen row changes the number of rows. So: with A chosen the band is what
  // it is with A chosen whenever it is chosen (after B, after Escape, after a look tried beside it and discarded); with
  // nothing chosen, what it is with nothing chosen. At the four sizes, twelve looks.
  d1.test('FX2b-room, read 8: the band is what the state says, choosing, Escape, closing and a look tried beside', { skip }, async () => {
    for (const [w, h, size] of ROOM_SIZES) {
      const { ctx, page, key: a } = await roomOpen(w, h, size, 'first', { clock: false });
      try {
        const at = roomAt(w, h, size);
        const band = async () => {
          await roomSettled(page);
          return page.evaluate(() => Math.round(document.querySelector('[data-studio]').firstElementChild.getBoundingClientRect().height));
        };
        const withA = await band();
        const b = await page.evaluate(() => { const k = [...document.querySelectorAll('[data-stack] [data-row]')].map((r) => r.getAttribute('data-row')); return k[Math.floor(k.length / 2)]; });
        await page.locator(`[data-stack] [data-row="${b}"]`).click();
        const withB = await band();
        await page.locator(`[data-stack] [data-row="${a}"]`).click();
        assert.equal(await band(), withA, `A chosen again after B (${withB}): its band, ${at}`);
        await page.locator('[data-panel="settings"] button[aria-label="Close"]').click();
        await within(page, 'nothing chosen', page.waitForFunction(() => !document.querySelector('[data-stack] [data-row][aria-current="true"]')));
        const none = await band();
        await page.locator(`[data-stack] [data-row="${a}"]`).click();
        assert.equal(await band(), withA, `A chosen again after closing its panel (${none}): its band, ${at}`);
        await page.locator(`[data-stack] [data-row="${a}"]`).focus();
        await page.keyboard.press('Escape');
        await within(page, 'nothing chosen after Escape', page.waitForFunction(() => !document.querySelector('[data-stack] [data-row][aria-current="true"]')));
        assert.equal(await band(), none, `nothing chosen after Escape: the band with nothing chosen, ${at}`);
        await page.locator(`[data-stack] [data-row="${a}"]`).click();
        assert.equal(await band(), withA, `A chosen again after Escape: its band, ${at}`);
        // A change of A (its band as it was: read 2's), then a look tried beside it (the rows change), then both
        // discarded: A's band again.
        // Brightness at the top of the panel's window, so the foot's list (and its Add a look) has its room (SB6).
        await page.locator('[data-panel="settings"] input[data-track="strip"]').evaluate((e) => { e.scrollIntoView({ block: 'start' }); e.focus({ preventScroll: true }); });
        await page.keyboard.press('PageDown');
        await within(page, 'a change of A waiting', page.waitForFunction((k) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.edit === k && !l.gone), a));
        assert.equal(await band(), withA, `a change of A waiting: its band as it was, ${at}`);
        // FX2d: the pointer comes into the foot (its Discard), as a person reaching for it: a list held under the control
        // just used comes back with its Add a look.
        await page.locator('[data-panel="settings"] [data-discard] button').hover();
        await page.locator('[data-panel="settings"]').getByRole('button', { name: 'Try another look with it' }).click();
        await within(page, 'Looks beside the panel', page.locator('[data-panel="looks"] [data-look] [data-try] button').first().waitFor());
        await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
        await within(page, 'a look tried on beside', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone && !l.edit)));
        await band();
        await page.locator('[data-panel="settings"] button', { hasText: /^Discard/ }).click();
        await within(page, 'nothing waiting', page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
        if (!(await page.locator(`[data-stack] [data-row="${a}"][aria-current="true"]`).count())) await page.locator(`[data-stack] [data-row="${a}"]`).click();
        assert.equal(await band(), withA, `A chosen, the look beside it discarded: its band, ${at}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX2b-room, read 9 (SB10): no place name changes with a panel open: each column's name, its lines and its box's height
  // the same with nothing chosen and with a row chosen and its panel open. At the four sizes, twelve looks.
  d1.test('FX2b-room, read 9: no place name changes with a panel open', { skip }, async () => {
    for (const [w, h, size] of ROOM_SIZES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      try {
        const page = await ctx.newPage();
        await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
        await live(page);
        if (size) await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
        await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
        await roomSettled(page);
        // Each name drawn (a column scrolled out of the names' window draws none): its words and its height, by column.
        const names = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-stack-names] [data-col]')].filter((c) => c.innerText.trim() !== '').map((c) => [c.getAttribute('data-col'), [c.innerText, Math.round(c.getBoundingClientRect().height)]])));
        const was = await names();
        await page.locator('[data-stack] [data-row]').first().click();
        await within(page, 'its panel', page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
        await roomSettled(page);
        const now = await names();
        const both = Object.keys(was).filter((k) => k in now);
        assert.ok(both.length >= 3, `names drawn in both, ${roomAt(w, h, size)}: ${both.length}`);
        assert.deepEqual(both.map((k) => [k, ...now[k]]), both.map((k) => [k, ...was[k]]), `the place names as they were, ${roomAt(w, h, size)}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX2d's column (launch/FX2d-column.md), the reads that guard what works; from FX10 the column is at the left, the
  // whole height of the studio, and holds Looks at rest (launch/FX10.md). Each read is on the busy site, its own server.
  const colStudio = async (w, h, size = null, init = null) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
    await live(page);
    if (size) await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
    await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
    await roomSettled(page);
    return { ctx, page };
  };
  // Every cell, place name and row name wholly left of x, by its box to a tenth of a px; the stack's top, the band's
  // bottom and the columns' sideways scroll.
  const colFrame = (page, x) => page.evaluate((x) => {
    const box = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10).join(','); };
    const left = (q, key) => Object.fromEntries([...document.querySelectorAll(q)].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right <= x; }).map((e) => [e.getAttribute(key), box(e)]));
    return {
      cells: left('[data-stack] [data-cell]', 'data-cell'),
      names: left('[data-stack] [data-col]', 'data-col'),
      rows: left('[data-stack] [data-row]', 'data-row'),
      lines: Object.fromEntries([...document.querySelectorAll('[data-stack-rows] [data-row-line]')].map((e) => [e.getAttribute('data-row-line'), box(e)])),
      stackTop: Math.round(document.querySelector('section[data-stack]').getBoundingClientRect().top * 10) / 10,
      bandBottom: Math.round(document.querySelector('[data-studio]').firstElementChild.getBoundingClientRect().bottom * 10) / 10,
      scroll: document.querySelector('[data-stack-rows] [data-win]')?.scrollLeft ?? 0,
    };
  }, x);
  // What moved between two frames, at most five, for a failure's words. With give, the chosen row's own height may
  // change by give.by (decided: the chosen row gives its second line's 18 px) and every box under its top moves by it.
  const colMoved = (a, b, give = null) => {
    const out = [];
    const want = (k, id, v) => {
      if (!give || v === undefined || k === 'names') return v;
      const [x, y, w, h] = v.split(',').map(Number);
      const own = k === 'cells' ? id.startsWith(`${give.key}:`) : id === give.key;
      const r = (n) => Math.round(n * 10) / 10;
      // The chosen row's name block may grow inside its line (its values, its menu): only its place is held.
      if (own && k === 'rows') return [x, y, w].join(',');
      return own ? [x, y, w, r(h + give.by)].join(',') : y > give.top + 0.5 ? [x, r(y + give.by), w, h].join(',') : v;
    };
    const seen = (k, id, v) => (give && k === 'rows' && id === give.key && v !== undefined ? v.split(',').slice(0, 3).join(',') : v);
    for (const k of ['cells', 'names', 'rows']) for (const id of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (want(k, id, a[k][id]) !== seen(k, id, b[k][id])) out.push(`${k} ${id}: ${a[k][id]} -> ${b[k][id]}`);
    for (const k of ['stackTop', 'bandBottom', 'scroll']) if (a[k] !== b[k]) out.push(`${k}: ${a[k]} -> ${b[k]}`);
    return out.slice(0, 5);
  };
  // A lit cell of a house row, wholly in its columns' window: left of the edge (side 'left', 8 px clear) or under where
  // the column lands (side 'under'). Not of the rows in skip; with whole, only of a row already whole in the rows'
  // window, else its row is scrolled whole into the rows' window first (before any frame is read).
  const colCell = async (page, edge, side, { skip = [], from = 'top', whole = false } = {}) => {
    const found = await page.evaluate(([edge, side, skip, from, whole]) => {
      const rows = document.querySelector('[data-stack-rows]').getBoundingClientRect();
      const lines = [...document.querySelectorAll('[data-stack-rows] [data-row-line]')];
      for (const line of from === 'top' ? lines : lines.reverse()) {
        const key = line.getAttribute('data-row-line');
        const l = line.getBoundingClientRect();
        if (skip.includes(key) || (whole && (l.top < rows.top - 0.5 || l.bottom > rows.bottom + 0.5))) continue;
        const win = line.querySelector('[data-win]')?.getBoundingClientRect();
        if (!win) continue;
        for (const c of line.querySelectorAll('[data-cell]')) {
          if (!c.querySelector('[data-mark="lit"], [data-mark="covered"]')) continue;
          const b = c.getBoundingClientRect();
          if (b.left < win.left - 0.5 || b.right > win.right + 0.5) continue;
          if (side === 'left' ? b.right < edge - 8 : b.left > edge + 8) return { key, cell: c.getAttribute('data-cell') };
        }
      }
      return null;
    }, [edge, side, skip, from, whole]);
    if (!found) return null;
    await page.evaluate((k) => document.querySelector(`[data-row-line="${k}"]`).scrollIntoView({ block: 'nearest' }), found.key);
    await roomSettled(page);
    return { ...found, ...(await colAt(page, found.cell)) };
  };
  const colAt = (page, cell) => page.evaluate((c) => { const b = document.querySelector(`[data-cell="${c}"]`).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, cell);
  const colOpen = (page) => within(page, 'the column open with the settings', page.locator('[data-column-panel]:not([hidden]) [data-panel="settings"]').waitFor());
  const colClosed = (page) => within(page, 'the column closed', page.waitForFunction(() => !document.querySelector('[data-panel="settings"]')));
  const chosenIs = (page, key) => within(page, `${key} chosen`, page.locator(`[data-stack] [data-row="${key}"][aria-current="true"]`).waitFor());
  const focusOn = (page) => page.evaluate(() => document.activeElement?.closest('[data-row-line]')?.getAttribute('data-row-line') ?? document.activeElement?.closest('[data-row]')?.getAttribute('data-row') ?? null);

  // FX10's rule 1 (launch/FX10.md): one left column, the whole height of the studio, holds Looks at rest and a look's
  // settings when one is tried on or a row is chosen, in the same place; the picture and the stack are to its right and
  // keep their boxes. Each press, and the state after it settled: the picture's canvas and the stack have the same left
  // edge and width as at rest, the picture's top is where it was, and the room between the picture and the stack is
  // what it was, so the picture's height changes only by what the stack's does (point 4). Shown: a click on a look,
  // Discard, a click on a row, Escape, and (at 100% text) a look put on; at 1024x768, 1440x900, 1920x1080 and 2560x1440,
  // at 100% and 130% text. Hidden (its button, kept on the device): the settings come over the left of the picture and
  // the stack; a click on a row, Escape, at the four sizes. Plant: the upper band's padding back to the column's room
  // only while it is open (Studio.module.css) fails at the first click, "the picture's canvas left".
  const fx10Boxes = (page) => page.evaluate(() => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left * 10) / 10, width: Math.round(b.width * 10) / 10, top: Math.round(b.top * 10) / 10, bottom: Math.round(b.bottom * 10) / 10 }; };
    const canvas = r(document.querySelector('section[data-house] canvas'));
    const stack = r(document.querySelector('[data-studio] > section[data-stack]'));
    // The room between the canvas and the stack, all of it: the key's line under the picture (under 1280 px) is in it,
    // and whatever it gains the picture would pay for (review 1, M2: the read once took the key's height out of it, and
    // so let a try-on's key take 30 px of the picture that were not the stack's).
    return { canvas, stack, gap: Math.round((stack.top - canvas.bottom) * 10) / 10, column: document.querySelector('[data-left-column]')?.getAttribute('data-left-column') ?? null };
  });
  const fx10Same = (a, b, what) => {
    const pick = (x) => ({ canvasLeft: x.canvas.left, canvasWidth: x.canvas.width, canvasTop: x.canvas.top, stackLeft: x.stack.left, stackWidth: x.stack.width, gap: x.gap });
    assert.deepEqual(pick(b), pick(a), `${what}: the picture's canvas and the stack where they were (${JSON.stringify(a)} -> ${JSON.stringify(b)})`);
  };
  const fx10Studio = async (w, h, size, hidden) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    if (hidden) await ctx.addInitScript(() => localStorage.setItem('glowstack.device', JSON.stringify({ leftPanel: false })));
    const page = await ctx.newPage();
    await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
    await live(page);
    if (size) await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
    await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
    await page.locator('[data-house="drawn"]').waitFor();
    await roomSettled(page);
    return { ctx, page };
  };
  const fx10Settled = async (page, open) => {
    await within(page, open ? 'the settings open' : 'the settings closed', open ? page.locator('[data-left-column] [data-column-panel]:not([hidden]) [data-panel="settings"]').waitFor() : page.waitForFunction(() => !document.querySelector('[data-panel="settings"]')));
    await roomSettled(page);
  };
  const fx10Row = (page) => page.evaluate(() => {
    // A row's name, clear of the column (over it while hidden), whole in the rows' window.
    const col = document.querySelector('[data-left-column]').getBoundingClientRect();
    const win = document.querySelector('[data-stack-rows]').getBoundingClientRect();
    for (const r of document.querySelectorAll('[data-stack] [data-row-line] [data-row]')) {
      const b = r.getBoundingClientRect();
      if (b.top >= win.top && b.bottom <= win.bottom && (b.left > col.right + 8 || document.querySelector('[data-left-column="away"]'))) return { key: r.getAttribute('data-row'), x: b.left + 12, y: b.top + b.height / 2 };
    }
    return null;
  });
  for (const hidden of [false, true]) {
    d1.test(`FX10, rule 1: a click on a look or a row moves neither the picture nor the stack, the column ${hidden ? 'hidden' : 'shown'}`, { skip }, async () => {
      for (const [w, h] of [[1024, 768], [1440, 900], [1920, 1080], [2560, 1440]]) {
        for (const size of hidden ? [null] : [null, '130%']) {
          const at = `${w}x${h}${size ? ` at ${size}` : ''}, ${hidden ? 'hidden' : 'shown'}`;
          const { ctx, page } = await fx10Studio(w, h, size, hidden);
          try {
            const rest = await fx10Boxes(page);
            assert.equal(rest.column, hidden ? 'away' : 'shown', `the column ${hidden ? 'away' : 'shown'} at rest, ${at}`);
            if (!hidden) {
              const look = page.locator('[data-left-column] [data-panel="looks"] [data-look] [data-try] :is(button, [role="button"])').first();
              await look.click();
              await fx10Settled(page, true);
              fx10Same(rest, await fx10Boxes(page), `a click on a look, ${at}`);
              await page.locator('[data-discard] button').first().click();
              await fx10Settled(page, false);
              fx10Same(rest, await fx10Boxes(page), `Discard, ${at}`);
            }
            const row = await fx10Row(page);
            assert.ok(row, `a row whole in the rows' window, ${at}`);
            await page.mouse.click(row.x, row.y);
            await fx10Settled(page, true);
            const chosen = await fx10Boxes(page);
            assert.equal(chosen.column, hidden ? 'over' : 'shown', `the settings ${hidden ? 'over the picture' : 'in the column'}, ${at}`);
            fx10Same(rest, chosen, `a click on a row, ${at}`);
            await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]').focus();
            await page.keyboard.press('Escape');
            await fx10Settled(page, false);
            fx10Same(rest, await fx10Boxes(page), `Escape, ${at}`);
            if (!hidden && !size) {
              await page.locator('[data-left-column] [data-panel="looks"] [data-look] [data-try] :is(button, [role="button"])').first().click();
              await fx10Settled(page, true);
              await page.locator('[data-put-on] button').first().click();
              await within(page, 'put on: nothing waits', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length === 0));
              await fx10Settled(page, false);
              const after = await fx10Boxes(page);
              // A look put on is a look more on the house: the stack may grow by its row, and the picture gives only that.
              const pick = (x) => ({ canvasLeft: x.canvas.left, canvasWidth: x.canvas.width, canvasTop: x.canvas.top, stackLeft: x.stack.left, stackWidth: x.stack.width, gap: x.gap });
              assert.deepEqual(pick(after), pick(rest), `Put on, ${at}: the picture's canvas and the stack where they were (${JSON.stringify(rest)} -> ${JSON.stringify(after)})`);
            }
          } finally {
            await ctx.close();
          }
        }
      }
    });
  }

  // FX10, point 3a: the column's button. In the top bar's slot before the command bar, in one place shown and hidden,
  // named for what it does and saying what it shows; a press hides the column (the picture and the stack take its room:
  // the one press allowed to move them) and a reload keeps it hidden; the keyboard reaches it and Enter shows it again.
  // The slide is waited for as a state (the studio's data-sliding goes at its end), never a time.
  d1.test('FX10, point 3a: the left column\'s button hides and shows it, in one place, kept across a reload', { skip }, async () => {
    const { ctx, page } = await fx10Studio(1440, 900, null, false);
    try {
      const button = page.locator('header [aria-controls="studio-left-column"]');
      const was = await button.boundingBox();
      assert.equal(await button.getAttribute('aria-label'), 'Hide the left panel');
      assert.equal(await button.getAttribute('aria-expanded'), 'true');
      const shown = await fx10Boxes(page);
      await button.click();
      await within(page, 'the slide over', page.waitForFunction(() => document.querySelector('[data-left-column="away"]') && !document.querySelector('[data-studio][data-sliding]')));
      await roomSettled(page);
      const hid = await fx10Boxes(page);
      assert.deepEqual(await button.boundingBox(), was, 'the button where it was');
      assert.equal(await button.getAttribute('aria-label'), 'Show the left panel');
      assert.equal(await button.getAttribute('aria-expanded'), 'false');
      assert.ok(hid.canvas.left < shown.canvas.left && hid.canvas.width > shown.canvas.width && hid.stack.left < shown.stack.left, `the picture and the stack take the column's room: ${JSON.stringify({ shown, hid })}`);
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-left-column]')).visibility), 'hidden', 'the column away is out of the Tab order');
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' }); // a new load of the page
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
      await roomSettled(page);
      assert.equal(await page.locator('[data-left-column]').getAttribute('data-left-column'), 'away', 'hidden after a reload');
      await button.focus();
      await page.keyboard.press('Enter');
      await within(page, 'shown again', page.waitForFunction(() => document.querySelector('[data-left-column="shown"]') && !document.querySelector('[data-studio][data-sliding]')));
      await roomSettled(page);
      fx10Same(shown, await fx10Boxes(page), 'shown again');
    } finally {
      await ctx.close();
    }
    // Point 3b: with motion reduced, a snap: the press's own commit has the column away and nothing sliding.
    const still = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    try {
      const page = await still.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
      await page.locator('header [aria-controls="studio-left-column"]').click();
      await within(page, 'the column away', page.locator('[data-left-column="away"]').waitFor({ state: 'attached' }));
      assert.deepEqual(await page.evaluate(() => ({ sliding: !!document.querySelector('[data-studio][data-sliding]'), hidden: getComputedStyle(document.querySelector('[data-left-column]')).visibility })), { sliding: false, hidden: 'hidden' }, 'motion reduced: no slide, the column gone at once');
    } finally {
      await still.close();
    }
  });

  // FX10, point 3b, interrupted (review 1, M1): a press during a slide, or during the frame a slide holds at its start,
  // starts the next slide from where everything is drawn at that moment, to the new layout; it never draws the stack a
  // column away. The schedule is forced, never timed: the page's animation callbacks held (the hold's frames), and its
  // animations' clock stopped (CDP, a playback rate of 0) before each press that starts a slide to be interrupted, so the
  // slide comes into being stopped at its start whatever the host's time (review 2, R2-M1: the clock was stopped only
  // once a slide was seen running, and a host held up past the slide's 200 ms found none). Its own transitions, found as
  // a state once its held frame is let go, are set half-way (currentTime), and the next press is made there, still
  // stopped, so "where it is drawn" before a press and after it are the same moment of the slide. Each read compares
  // those, and every one ends at the boxes of a plain press. Holds: 1440x900. Plant: the slide's "motion reduced" read back to the column's own transition time
  // (still(col)) fails at "Show in Hide's held frame: the stack where it was drawn" (the stack at 784).
  d1.test('FX10, point 3b: a press during a slide, or in its held first frame, slides from where things are drawn', { skip }, async () => {
    const { ctx, page } = await fx10Studio(1440, 900, null, false);
    const cdp = await ctx.newCDPSession(page);
    const clock = (rate) => cdp.send('Animation.setPlaybackRate', { playbackRate: rate });
    try {
      const button = page.locator('header [aria-controls="studio-left-column"]');
      // Drawn now: the canvas's and the stack's boxes (their transforms in them), the column's translation, its state.
      const drawn = () => page.evaluate(() => {
        const r = (e) => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left * 10) / 10, width: Math.round(b.width * 10) / 10 }; };
        const col = document.querySelector('[data-left-column]');
        return { canvas: r(document.querySelector('section[data-house] canvas')), stack: r(document.querySelector('[data-studio] > section[data-stack]')), col: Math.round(new DOMMatrix(getComputedStyle(col).transform).e * 10) / 10, state: col.getAttribute('data-left-column'), ghosts: col.querySelectorAll('[data-column-ghost]').length };
      });
      // Where each is drawn: the stack's width is compared only where a slide is over (during one it is laid out at its
      // new width and moved by its transform).
      const near = (a, b, what, { col = true, width = true } = {}) => {
        const d = Math.max(Math.abs(a.canvas.left - b.canvas.left), Math.abs(a.canvas.width - b.canvas.width), Math.abs(a.stack.left - b.stack.left), width ? Math.abs(a.stack.width - b.stack.width) : 0, col ? Math.abs(a.col - b.col) : 0);
        assert.ok(d <= 0.5, `${what}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
      };
      // A slide stopped at its start, the clock at 0, set half-way: its held first frame let go (the studio holds no
      // --dur-slide), its own transitions (the picture's room, the stack's or the column's transform) there, each set to
      // half its time. What is drawn then is part way: checked by the caller.
      const midway = async (what) => {
        await within(page, what, page.waitForFunction(() => {
          if (document.querySelector('[data-studio]').style.getPropertyValue('--dur-slide') !== '') return false;
          const at = [document.querySelector('[data-studio] > div'), document.querySelector('[data-studio] > section[data-stack]'), document.querySelector('[data-left-column]')];
          return document.getAnimations().some((a) => a instanceof CSSTransition && at.includes(a.effect?.target) && (a.transitionProperty === 'padding-left' || a.transitionProperty === 'transform'));
        }));
        await page.evaluate(() => {
          const at = [document.querySelector('[data-studio] > div'), document.querySelector('[data-studio] > section[data-stack]'), document.querySelector('[data-left-column]')];
          for (const a of document.getAnimations()) {
            if (a instanceof CSSTransition && at.includes(a.effect?.target) && (a.transitionProperty === 'padding-left' || a.transitionProperty === 'transform')) a.currentTime = a.effect.getComputedTiming().duration / 2;
          }
        });
        return drawn();
      };
      // Strictly between two values: a slide part way.
      const between = (x, p, q, what) => assert.ok(x > Math.min(p, q) + 0.5 && x < Math.max(p, q) - 0.5, `${what}: ${x} between ${p} and ${q}`);
      // The slide over, as a state: nothing sliding, no transition of the three running, nothing carried.
      const over = async (what) => {
        await within(page, what, page.waitForFunction(() => {
          const at = [document.querySelector('[data-studio] > div'), document.querySelector('[data-studio] > section[data-stack]'), document.querySelector('[data-left-column]')];
          return !document.querySelector('[data-studio][data-sliding]') && !document.querySelector('[data-column-ghost]') && !document.getAnimations().some((a) => a.playState === 'running' && at.includes(a.effect?.target));
        }));
        await roomSettled(page);
      };
      const hold = () => page.evaluate(() => {
        window.fx10Raf = [requestAnimationFrame, cancelAnimationFrame];
        window.fx10Held = new Map();
        let n = 1e6;
        window.requestAnimationFrame = (cb) => { window.fx10Held.set(++n, cb); return n; };
        window.cancelAnimationFrame = (id) => { if (!window.fx10Held.delete(id)) window.fx10Raf[1].call(window, id); };
      });
      const letGo = () => page.evaluate(() => {
        [window.requestAnimationFrame, window.cancelAnimationFrame] = window.fx10Raf;
        for (const cb of window.fx10Held.values()) requestAnimationFrame(cb);
        window.fx10Held.clear();
      });
      const shown = await drawn();
      await button.click();
      await over('hidden');
      const hidden = await drawn();
      await button.click();
      await over('shown');
      near(shown, await drawn(), 'shown again');

      // 1. Hide, then Show in Hide's held frame (the reviewer's schedule): the stack never a column to the right.
      await hold();
      await button.click();
      near(shown, await drawn(), "Hide's held frame: everything where it was", { width: false });
      await button.click();
      const reversed = await drawn();
      near(shown, reversed, "Show in Hide's held frame: the stack where it was drawn");
      assert.ok(reversed.stack.left + reversed.stack.width <= 1440.5, `the stack inside the window: ${JSON.stringify(reversed)}`);
      await letGo();
      await over('nothing to slide after the reversal');
      near(shown, await drawn(), 'after the reversal, as shown');

      // 2. Hide, Show and Hide again, each press half-way through the slide before it, the clock stopped throughout.
      await clock(0);
      await button.click();
      const a = await midway('the slide out, stopped');
      between(a.canvas.left, shown.canvas.left, hidden.canvas.left, 'the slide out half-way: the picture');
      between(a.stack.left, shown.stack.left, hidden.stack.left, 'the slide out half-way: the stack');
      await button.click();
      near(a, await drawn(), 'Show during the slide out: from where it is drawn', { width: false });
      const b = await midway('the slide back, stopped');
      between(b.canvas.left, a.canvas.left, shown.canvas.left, 'the slide back half-way from where the slide out was: the picture');
      await button.click();
      near(b, await drawn(), 'Hide during the slide back: from where it is drawn', { width: false });
      await clock(1);
      await over('hidden after three presses');
      near(hidden, await drawn(), 'after three presses, as hidden');

      // 3. Hidden, the settings come over the picture's left, and go and come again before each slide's end; the copy
      //    the slide out carries goes as soon as they come back, and at the slide's end.
      const row = await fx10Row(page);
      assert.ok(row, 'a row whole in the rows\' window');
      await clock(0);
      await page.mouse.click(row.x, row.y);
      const c = await midway('the settings sliding in, stopped');
      assert.equal(c.state, 'over');
      between(c.col, hidden.col, 0, 'the settings half-way in');
      await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]').focus();
      await page.keyboard.press('Escape');
      const d = await drawn();
      assert.equal(d.state, 'away');
      assert.equal(d.ghosts, 1, 'the slide out carries what was open');
      near(c, d, 'Escape during the slide in: from where it is drawn');
      const e = await midway('the settings sliding out, stopped');
      between(e.col, c.col, hidden.col, 'the settings half-way out again');
      await page.mouse.move(row.x, row.y);
      await page.mouse.click(row.x, row.y);
      await within(page, 'the settings again', page.locator('[data-left-column="over"] [data-column-panel]:not([hidden]) [data-panel="settings"]').waitFor());
      const f = await drawn();
      assert.equal(f.ghosts, 0, 'the copy gone as the settings come back');
      near(e, f, 'a row during the slide out: from where it is drawn');
      await clock(1);
      await over('the settings over the picture');
      near(hidden, await drawn(), 'the settings over: the picture and the stack as hidden', { col: false });
      await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]').focus();
      await page.keyboard.press('Escape');
      await over('the settings gone, and their copy');
      const g = await drawn();
      near(hidden, g, 'all gone: as hidden');
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-left-column]')).visibility), 'hidden', 'the column away, out of the Tab order');
    } finally {
      await clock(1).catch(() => {});
      await ctx.close();
    }
  });

  // FX10, review 2, R2-N1: the keyboard walk's sentence (FX7) whole at the narrowest desk, 900x768 at 130% text, a look
  // tried on, the column shown and laid over: it wraps within the key's line under the picture, inside the picture's box
  // and the window, nothing of it cut (it ran 27 px past the window on one line). Plant: the walk's words back on one
  // line (white-space: nowrap) fails at "the walk's words inside the window".
  d1.test('FX10, review 2, R2-N1: the walk\'s sentence whole in the key\'s line at 900 px and 130% text', { skip }, async () => {
    for (const over of [false, true]) {
      const at = over ? 'the column laid over' : 'the column shown';
      const { ctx, page } = await fx10Studio(900, 768, '130%', false);
      try {
        await page.locator('[data-left-column] [data-panel="looks"] [data-look] [data-try] :is(button, [role="button"])').first().click();
        await fx10Settled(page, true);
        if (over) {
          await page.locator('header [aria-controls="studio-left-column"]').click();
          await within(page, 'the column laid over', page.waitForFunction(() => document.querySelector('[data-left-column="over"]') && !document.querySelector('[data-studio][data-sliding]')));
          await roomSettled(page);
        }
        await page.locator('section[data-house] canvas').focus();
        await page.keyboard.press('ArrowRight');
        await within(page, 'the walk said', page.locator('[data-walk]').waitFor());
        await roomSettled(page);
        const r = await page.evaluate(() => {
          const w = document.querySelector('[data-walk]');
          const b = w.getBoundingClientRect();
          const area = document.querySelector('section[data-house]').getBoundingClientRect();
          return { left: Math.round(b.left), right: Math.round(b.right), area: [Math.round(area.left), Math.round(area.right)], window: innerWidth, cut: w.scrollWidth > w.clientWidth + 0.5, text: w.textContent };
        });
        assert.ok(r.right <= r.window + 0.5, `the walk's words inside the window, ${at}: ${JSON.stringify(r)}`);
        assert.ok(r.left >= r.area[0] - 0.5 && r.right <= r.area[1] + 0.5, `the walk's words inside the picture's box, ${at}: ${JSON.stringify(r)}`);
        assert.equal(r.cut, false, `nothing of the walk's words cut, ${at}: ${JSON.stringify(r)}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX10, review 1, S1: hidden, a row chosen, the column laid over the stack's left. The chosen row's menu button is in
  // the column's head, beside Close, where it is seen, and opens by the keyboard; the stack's names under the column are
  // out of the keyboard's way. A walk with Tab through the whole page, and the arrows along the stack's names, never puts
  // the keyboard on something the column covers (outside the column, the column drawn at its middle). The
  // picture and the stack keep their boxes. Holds: 1440x900 and 1024x768. Plant: the menu button left at the row's end
  // (menuAt never given) fails at "the menu button in the column's head". Review 2, R2-S1: the arrows right until the
  // window leaves its start and left until it is back; plant: the arrows' check read before the focus's own layout (no
  // flushSync, no later check) fails at "the window leaving its start and coming back".
  d1.test('FX10, review 1, S1: with the column laid over the stack, its menu in the column\'s head and nothing under it reached', { skip }, async () => {
    for (const [w, h] of [[1440, 900], [1024, 768]]) {
      const at = `${w}x${h}`;
      const { ctx, page } = await fx10Studio(w, h, null, true);
      try {
        const rest = await fx10Boxes(page);
        const row = await fx10Row(page);
        assert.ok(row, `a row whole in the rows' window, ${at}`);
        await page.mouse.click(row.x, row.y);
        await fx10Settled(page, true);
        await chosenIs(page, row.key);
        fx10Same(rest, await fx10Boxes(page), `a row chosen, hidden, ${at}`);
        const menu = page.locator('[data-left-column="over"] [data-panel-close] [data-row-menu="over"] button');
        assert.equal(await menu.count(), 1, `the menu button in the column's head, ${at}`);
        assert.equal(await page.locator('[data-stack] [data-row-menu]').count(), 0, `no menu button left under the column, ${at}`);
        const seen = (sel) => page.evaluate((sel) => {
          const e = sel ? document.querySelector(sel) : document.activeElement;
          if (!e || e === document.body) return { what: null, seen: true };
          const b = e.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          // Under the column: outside it, with the column drawn at its middle (what the column holds is its own).
          const col = document.querySelector('[data-left-column]');
          const under = !col.contains(e) && !!hit && col.contains(hit);
          return { what: `${e.tagName.toLowerCase()} ${e.getAttribute('aria-label') ?? e.textContent.trim().slice(0, 30)}`, seen: !under, inStack: !!e.closest('[data-stack]'), x: Math.round(b.left), y: Math.round(b.top) };
        }, sel);
        assert.ok((await seen('[data-left-column="over"] [data-row-menu="over"] button')).seen, `the menu button seen, ${at}`);
        await menu.focus();
        await page.keyboard.press('Enter');
        await within(page, 'the row menu open', page.locator('[role="menu"]').first().waitFor());
        await page.keyboard.press('Escape');
        await within(page, 'the row menu closed', page.waitForFunction(() => !document.querySelector('[role="menu"]')));
        assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-row-menu="over"]') !== null), true, `the keyboard back on the menu button, ${at}`);
        // The whole page by Tab, from the top bar's button round to it again.
        await page.locator('header [aria-controls="studio-left-column"]').focus();
        const unseen = [];
        let stack = 0;
        for (let i = 0; i < 200; i++) {
          await page.keyboard.press('Tab');
          const f = await seen(null);
          if (f.inStack) stack++;
          if (!f.seen) unseen.push(f);
          if (await page.evaluate(() => document.activeElement?.getAttribute('aria-controls') === 'studio-left-column')) break;
        }
        assert.ok(stack > 0, `the Tab walk reached the stack, ${at}`);
        assert.deepEqual(unseen, [], `no Tab stop under the column, ${at}`);
        // The arrows along the stack's names (its one Tab stop) and along the rows.
        await page.locator('[data-stack-names] [data-stop][tabindex="0"]').focus();
        for (const key of ['Home', ...Array(8).fill('ArrowRight'), 'Home', 'ArrowLeft', 'End', 'Home']) {
          await page.keyboard.press(key);
          const f = await seen(null);
          if (!f.seen) unseen.push({ key, ...f });
        }
        assert.deepEqual(unseen, [], `no arrow's stop under the column, ${at}`);
        // Review 2, R2-S1: right along the names until the window has left its start (the left "more places" pill comes),
        // then left until it is back at its start (the pill goes, and every name moves), each step read once what it
        // laid out holds still: the focused name, where it is drawn, the same over three frames.
        const still = () => page.evaluate(async () => {
          const at = () => { const a = document.activeElement; const b = a?.getBoundingClientRect(); return JSON.stringify([a?.getAttribute('data-stop'), b && Math.round(b.left), document.querySelector('[data-stack-frame]')?.querySelector('button[aria-label*="to the left"]') ? 1 : 0]); };
          let last = '', same = 0;
          for (;;) {
            const now = at();
            same = now === last ? same + 1 : 0;
            if (same >= 3) return;
            last = now;
            await new Promise((ok) => requestAnimationFrame(ok));
          }
        });
        const leftPill = () => page.evaluate(() => !!document.querySelector('[data-stack-frame]')?.querySelector('button[aria-label*="more place"][aria-label*="to the left"]'));
        let steps = 0;
        for (; steps < 80 && !(await leftPill()); steps++) {
          await page.keyboard.press('ArrowRight');
          await still();
          const f = await seen(null);
          if (!f.seen) unseen.push({ key: 'ArrowRight', step: steps, ...f });
        }
        assert.ok(await leftPill(), `the window left its start, its left pill drawn, after ${steps} steps right, ${at}`);
        let back = 0;
        for (; back < 80 && (await leftPill()); back++) {
          await page.keyboard.press('ArrowLeft');
          await still();
          const f = await seen(null);
          if (!f.seen) unseen.push({ key: 'ArrowLeft', step: back, ...f });
        }
        assert.equal(await leftPill(), false, `the window back at its start, its left pill gone, ${at}`);
        for (let k = 0; k < 3; k++) {
          await page.keyboard.press('ArrowLeft');
          await still();
          const f = await seen(null);
          if (!f.seen) unseen.push({ key: 'ArrowLeft', step: `start ${k}`, ...f });
        }
        assert.deepEqual(unseen, [], `no arrow's stop under the column, the window leaving its start and coming back, ${at}`);
        fx10Same(rest, await fx10Boxes(page), `after the walks, ${at}`);
        // The desk's page itself never scrolls (a focus near the foot scrolled it a pixel, moving the whole studio: a
        // hidden status line hung below the window).
        assert.equal(await page.evaluate(() => document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight), 0, `the page has no room to scroll, ${at}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // Read 3: a press cannot land on what just appeared (FX2d's column, point 7), where the column now comes under the
  // pointer: hidden, over the stack's left, a double click on a bar there sends nothing, nothing waits, the house is as
  // it was, and the guard is under the pointer; once the pointer has moved, a press in the column presses (a group).
  // Shown, a double click on a look in Looks starts one try-on and the second click presses nothing of the settings that
  // came under it. Holds: 1440x900. Plant: the shield not drawn fails at "the guard under the pointer" (hidden).
  d1.test('FX10, read 3: a double click where the column comes under the pointer presses nothing of it', { skip }, async () => {
    for (const hidden of [true, false]) {
      const { ctx, page } = await fx10Studio(1440, 900, null, hidden);
      try {
        const sent = [];
        page.on('request', (r) => { const m = /\/do\/([^?]+)$/.exec(r.url()); if (m && r.method() === 'POST') sent.push(m[1]); });
        if (hidden) {
          // The column's right edge when it comes over: its width from the left, 16 px in.
          const edge = await page.evaluate(() => { const c = document.querySelector('[data-left-column]'); return 16 + c.getBoundingClientRect().width; });
          const cell = await colCell(page, edge, 'left', { from: 'bottom' });
          assert.ok(cell, 'a lit cell under where the column comes over');
          const before = await colFrame(page, 1e6);
          const house = JSON.stringify((await layers()).map((l) => [l.id, l.params?.brightness ?? null]));
          await page.mouse.dblclick(cell.x, cell.y);
          await fx10Settled(page, true);
          await chosenIs(page, cell.key);
          assert.deepEqual(sent, [], 'a double click on the bar sends nothing');
          assert.equal(await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length), 0, 'nothing waits');
          assert.equal(JSON.stringify((await layers()).map((l) => [l.id, l.params?.brightness ?? null])), house, 'the house as it was');
          assert.equal((await colFrame(page, 1e6)).scroll, before.scroll, 'the stack did not scroll to follow the click');
          assert.ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-column-shield]'), [cell.x, cell.y]), 'the guard under the pointer');
          await page.mouse.move(cell.x + 40, cell.y - 40, { steps: 4 });
          await within(page, 'the guard gone once the pointer moved', page.waitForFunction(() => !document.querySelector('[data-column-shield]')));
          await openGroup(page, 'Travels');
          assert.deepEqual(sent, [], 'nothing sent by the group');
        } else {
          const look = page.locator('[data-left-column] [data-panel="looks"] [data-look] [data-try] :is(button, [role="button"])').first();
          const b = await look.boundingBox();
          const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
          await page.mouse.dblclick(x, y);
          await fx10Settled(page, true);
          assert.ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-column-shield]'), [x, y]), 'the guard under the pointer');
          assert.deepEqual(sent.filter((n) => n !== 'tryon.start'), [], `the second click pressed nothing of the settings: ${sent.join(', ')}`);
          assert.equal(sent.filter((n) => n === 'tryon.start').length, 1, 'one tryon.start');
        }
      } finally {
        await ctx.close();
      }
    }
  });

  // Read 4: a second row, then Escape, then Close. FX2d's point 8: the column's box does not change, the same group stays
  // open, the clicked row's top is where it was. Point 9: Escape and then Close each leave the stack's frame as it was
  // before the column opened, and the keyboard on the row. FX10: the whole stack's frame, every row's, not only what
  // was left of the old column's edge. Holds: 1440x900, nothing waiting.
  d1.test('FX10, read 4: a second row, then Escape, then Close', { skip }, async () => {
    const [w, h] = [1440, 900];
    const { ctx, page } = await colStudio(w, h);
    try {
      const all = 1e6;
      const edge = await page.evaluate(() => document.querySelector('[data-left-column]').getBoundingClientRect().right);
      // a, then b above it, both whole in the rows' window (b scrolled in, then a read again where it is).
      const first = await colCell(page, edge, 'under', { from: 'bottom' });
      const b = first && ((await colCell(page, edge, 'under', { skip: [first.key], whole: true })) ?? (await colCell(page, edge, 'under', { skip: [first.key] })));
      const a = first && { ...first, ...(await colAt(page, first.cell)) };
      assert.ok(a && b, 'two rows with a lit cell');
      const whole = await page.evaluate((ks) => { const r = document.querySelector('[data-stack-rows]').getBoundingClientRect(); return ks.every((k) => { const l = document.querySelector(`[data-row-line="${k}"]`).getBoundingClientRect(); return l.top >= r.top - 0.5 && l.bottom <= r.bottom + 0.5; }); }, [a.key, b.key]);
      assert.ok(whole, `both rows whole in the rows' window: ${a.key}, ${b.key}`);
      const frame0 = await colFrame(page, all);
      await page.mouse.click(a.x, a.y);
      await colOpen(page);
      await chosenIs(page, a.key);
      await openGroup(page, 'Travels');
      await roomSettled(page);
      const col = await page.locator('[data-column-panel]:not([hidden])').boundingBox();
      const topOf = (k) => page.evaluate((k) => document.querySelector(`[data-row-line="${k}"]`).getBoundingClientRect().top, k);
      const bTop = await topOf(b.key);
      await page.mouse.click(b.x, b.y);
      await chosenIs(page, b.key);
      await roomSettled(page);
      assert.deepEqual(await page.locator('[data-column-panel]:not([hidden])').boundingBox(), col, "the column's box the same for the second row");
      assert.equal(await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]').textContent(), 'Travels', 'the same group open');
      const bNow = await topOf(b.key);
      assert.ok(Math.abs(bNow - bTop) <= 1, `the clicked row's top where it was: ${JSON.stringify({ a: a.key, b: b.key, bTop, bNow })}`);
      await page.locator('[data-panel="settings"] [data-groups] [aria-checked="true"]').focus();
      await page.keyboard.press('Escape');
      await colClosed(page);
      await roomSettled(page);
      assert.deepEqual(colMoved(frame0, await colFrame(page, all)), [], 'after Escape, the stack as before the column opened');
      assert.equal(await focusOn(page), b.key, 'after Escape, the keyboard on the row');
      await page.mouse.click(a.x, a.y);
      await colOpen(page);
      await page.locator('[data-panel-close] button').click();
      await colClosed(page);
      await roomSettled(page);
      assert.deepEqual(colMoved(frame0, await colFrame(page, all)), [], 'after Close, the stack as before the column opened');
      assert.equal(await focusOn(page), a.key, 'after Close, the keyboard on the row');
    } finally {
      await ctx.close();
    }
  });

  // Read 5: 1024x768 is usable. The first row chosen, at 100% and 130% text: Brightness whole in the settings' first
  // view, and the band at its floor of 280 px or more (the picture inside it is said).
  d1.test('FX2d column, read 5: at 1024x768 Brightness in the first view and the band at its floor', { skip }, async (t) => {
    for (const size of [null, '130%']) {
      const { ctx, page } = await roomOpen(1024, 768, size, 'first', { clock: false });
      try {
        const at = roomAt(1024, 768, size);
        const p = await roomParts(page);
        assert.ok(inside(p.bright, p.scroll), `Brightness whole in the first view, ${at}: ${JSON.stringify({ bright: p.bright, scroll: p.scroll })}`);
        assert.ok(p.band.height >= 280 - 0.5, `the band 280 px or more, ${at}: ${p.band.height}`);
        const pic = await page.evaluate(() => Math.round(document.querySelector('section[data-house]').getBoundingClientRect().height));
        t.diagnostic(`${at}: the band ${Math.round(p.band.height)} px, the picture in it ${pic} px`);
      } finally {
        await ctx.close();
      }
    }
  });

  // Read 9: Close is always Close. The first row chosen at 1440x900, each group open, the settings at the top, the middle
  // and the end of their scroll: what is drawn at Close's center and a pixel in from its corners is Close.
  d1.test('FX2d column, read 9: nothing of the settings under Close, in any group, at any scroll', { skip }, async () => {
    const { ctx, page } = await roomOpen(1440, 900, null, 'first', { clock: false });
    try {
      for (const g of ['Look', 'Travels', 'Every look']) {
        await openGroup(page, g);
        for (const where of ['top', 'middle', 'end']) {
          await page.evaluate((w) => { const s = document.querySelector('[data-panel="settings"] [data-panel-scroll]'); s.scrollTop = w === 'top' ? 0 : w === 'middle' ? (s.scrollHeight - s.clientHeight) / 2 : s.scrollHeight; }, where);
          await roomSettled(page);
          const r = await page.evaluate(() => {
            const close = document.querySelector('[data-panel-close] button');
            const c = close.getBoundingClientRect();
            const pts = [[(c.left + c.right) / 2, (c.top + c.bottom) / 2], [c.left + 1, c.top + 1], [c.right - 1, c.top + 1], [c.left + 1, c.bottom - 1], [c.right - 1, c.bottom - 1]];
            return { name: close.getAttribute('aria-label') ?? close.textContent.trim(), crossing: pts.filter(([x, y]) => { const e = document.elementFromPoint(x, y); return !e || !(close.contains(e) || e.closest('[data-panel-close]')); }).length };
          });
          assert.deepEqual(r, { name: 'Close', crossing: 0 }, `Close whole and on top, ${g}, scrolled to its ${where}`);
        }
      }
    } finally {
      await ctx.close();
    }
  });

  // T-bar's rule in the column: a press of Put on reads its lists where they are at the press. Looks waiting until the
  // foot's list is whole and within 90 px of the foot's room (the house at 100%, so no 0% line); another hand then sets
  // the house to 0%: the 0% line, drawn above the list in the foot, moves part of the list out of view with no row of it
  // changed. The page's resize observers' deliveries are held from just before that until after the press (FX2d
  // review, M3), so the list's last observed read is still "whole" at the press, as its mark (data-sends-whole) shows.
  // Put on then asks, and sends nothing. Plant: sendsInView() answering from the last observed read (return whole.size >
  // 0) fails at "Put on asks".
  const holdObservers = () => {
    const RO = window.ResizeObserver;
    const held = [];
    window.__ro = { hold: false, release() { this.hold = false; for (const f of held.splice(0)) f(); } };
    window.ResizeObserver = class extends RO {
      constructor(cb) {
        super((entries, o) => (window.__ro.hold ? held.push(() => cb(entries, o)) : cb(entries, o)));
      }
    };
  };
  d1.test('FX2d column: a press of Put on reads the foot\'s list where it is at the press', { skip }, async () => {
    const { ctx, page } = await colStudio(1440, 900, null, holdObservers);
    const doIt = (name, body) => fetch(`${gs.url}/api/ui/v1/do/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      assert.equal((await doIt('dimmer.set', { zone: '', level: 1 })).status, 200, 'the house at 100%');
      const presets = (await (await fetch(`${gs.url}/api/v1/presets`)).json()).presets.map((p) => p.id);
      const waiting = () => page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length);
      const foot = () => page.evaluate(() => { const f = document.querySelector('[data-panel="settings"] [data-foot-more]'); return f ? { cap: parseFloat(getComputedStyle(f).maxHeight), sh: f.scrollHeight } : null; });
      let n = 0;
      let f = null;
      for (const id of presets) {
        // A look the server will not try (its answer says so) is passed over; one it takes is waited for.
        const kind = await page.evaluate(async ([id, first]) => (await window.glowstack.send(first ? 'tryon.start' : 'tryon.add', { look: id }))?.kind, [id, n === 0]);
        if (kind !== 'done') continue;
        await within(page, `${n + 1} waiting`, page.waitForFunction((k) => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length >= k, n + 1));
        n = await waiting();
        await within(page, 'the foot lists them', page.locator(`[data-panel="settings"] [data-sends="${n}"]`).waitFor());
        await roomSettled(page);
        f = await foot();
        if (f && f.sh > f.cap - 90) break;
      }
      // A try-on holds twelve: where twelve leave more room than the 0% line, the window is made shorter (the foot's room
      // is half the column) until the room is just over the list, before anything is read.
      if (f && f.sh <= f.cap - 90) {
        const h = Math.round(900 - 2 * (f.cap - (f.sh + 40)));
        await page.setViewportSize({ width: 1440, height: h });
        await within(page, "the foot's room just over its list", page.waitForFunction(() => { const e = document.querySelector('[data-panel="settings"] [data-foot-more]'); const cap = parseFloat(getComputedStyle(e).maxHeight); return cap - e.scrollHeight < 60 && cap >= e.scrollHeight; }));
        await roomSettled(page);
        f = await foot();
      }
      assert.ok(f && f.sh > f.cap - 90 && f.sh <= f.cap + 0.5, `the foot's list within 90 px of its room and whole: ${JSON.stringify({ n, f })}`);
      const listed = '[data-panel="settings"] [data-sends] [data-sends-item], [data-panel="settings"] [data-sends] [data-sends-head]';
      const cut = () => page.evaluate((q) => {
        const f = document.querySelector('[data-panel="settings"] [data-foot-more]').getBoundingClientRect();
        return [...document.querySelectorAll(q)].filter((e) => { const b = e.getBoundingClientRect(); return b.top < f.top - 0.5 || b.bottom > f.bottom + 0.5 || b.bottom > innerHeight; }).map((e) => e.textContent.slice(0, 40));
      }, listed);
      assert.deepEqual(await cut(), [], 'every line of the list in view');
      const seenWhole = () => page.locator('[data-panel="settings"] [data-sends]').evaluate((e) => e.hasAttribute('data-sends-whole'));
      assert.equal(await seenWhole(), true, 'the list read whole by its observers');
      const putOns = [];
      page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/do/tryon.put_on')) putOns.push(r.url()); });
      await page.evaluate(() => { window.__ro.hold = true; });
      assert.equal((await doIt('dimmer.set', { zone: '', level: 0 })).status, 200, 'the house at 0% from another hand');
      await within(page, "the 0% line in the foot", page.locator('[data-panel="settings"] [data-dark]').waitFor());
      await within(page, 'part of the list out of view', page.waitForFunction((q) => {
        const f = document.querySelector('[data-panel="settings"] [data-foot-more]').getBoundingClientRect();
        return [...document.querySelectorAll(q)].some((e) => { const b = e.getBoundingClientRect(); return b.top < f.top - 0.5 || b.bottom > f.bottom + 0.5 || b.bottom > innerHeight; });
      }, listed, { timeout: 0 }));
      assert.equal(await seenWhole(), true, 'the last observed read still "whole" at the press');
      await page.locator('[data-panel="settings"] [data-put-on] button').click();
      await within(page, 'Put on asks', page.locator('[data-sends-ask]').waitFor());
      assert.deepEqual(putOns, [], 'nothing put on by the press');
      await page.evaluate(() => window.__ro.release());
      await page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') }).getByRole('button', { name: 'Cancel' }).click();
      await within(page, 'the question closed', page.locator('[data-sends-ask]').waitFor({ state: 'detached' }));
      assert.deepEqual(putOns, [], 'nothing put on by Cancel');
    } finally {
      await ctx.close();
    }
  });

  // FX2d, SC4: the command bar beside the keys' line (FX11). A take-off of the long-named look on the long-named place
  // and Ctrl Z (the line saying it, as long as the site's labels are), at 1440x900 and 1024x768: the command bar 320 px
  // or more, its hint whole in the field's room (by the field's font), and the header not overflowing. Plant: the
  // line's box of a fixed width (.end not giving way) fails at "the bar 320 px or more".
  d1.test('FX2d, SC4: the command bar never narrower than 320 px beside the keys\' line, its hint whole', { skip }, async () => {
    const { ctx, page } = await colStudio(1440, 900);
    try {
      const said = await page.evaluate(async () => (await window.glowstack.send('look.take_off', { look: 'busy-01', place: 'far-west-fence-sections-past-the-cart-gate' }))?.kind);
      assert.equal(said, 'done', 'busy-01 taken off one place');
      // Ctrl Z, once the screen offers the take-off: the top bar's line says its long words (FX11).
      await within(page, 'the take-off offered', page.waitForFunction(() => /far west fence/i.test(window.glowstack.mine()?.undo_full ?? '')));
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.keyboard.press('Control+z');
      await within(page, 'the line says the take-off undone', page.waitForFunction(() => /^Undone: /.test(document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? '')));
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await roomSettled(page);
        const r = await page.evaluate(() => {
          const bar = document.querySelector('[data-command-bar]');
          const inp = bar.querySelector('input');
          const cs = getComputedStyle(inp);
          const pen = document.createElement('canvas').getContext('2d');
          pen.font = cs.font;
          const top = document.querySelector('header');
          return { bar: bar.getBoundingClientRect().width, hint: inp.placeholder, words: pen.measureText(inp.placeholder).width, room: inp.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), over: top.scrollWidth > top.clientWidth + 1 };
        });
        const at = `${w}x${h}: ${JSON.stringify(r)}`;
        assert.ok(r.bar >= 320 - 0.5, `the bar 320 px or more, ${at}`);
        assert.ok(r.words <= r.room + 0.5, `the bar's hint whole, ${at}`);
        assert.equal(r.over, false, `nothing pushed off the top bar, ${at}`);
      }
    } finally {
      await ctx.close();
    }
  });

  // FX2d review, M1: the command bar's Put on is in its panel at every size. At 1024x768 at 130% text, with six looks
  // waiting (five tried on and the bar's own) and with ten long-named ones, the panel is shorter than its foot was: the
  // button's box is inside the panel and the point at its middle is the button (a pointer can press it), and the list of
  // what it sends scrolls in its own box; Enter, with that list not wholly in view, asks first and sends nothing.
  // Plant: the foot that never gives way (CommandBar.module.css .foot flex: none) fails at "the button inside the panel".
  d1.test('FX2d review, M1: the command bar\'s Put on inside its panel at 1024x768 at 130%, six and ten waiting', { skip }, async () => {
    for (const [what, looks] of [['six', ['quiet-blue', 'signal-amber', 'hearth-glow', 'plum-dusk', 'peppermint-twist']], ['ten long-named', Array(9).fill('lanterns-past-the-far-cart-gate')]]) {
      const { ctx, page } = await colStudio(1024, 768, '130%');
      try {
        const putOns = [];
        page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/do/tryon.put_on')) putOns.push(r.url()); });
        for (const look of looks) assert.equal(await page.evaluate(async (l) => (await window.glowstack.send('tryon.add', { look: l }))?.kind, look), 'done', `${what}: ${look} tried on`);
        await page.getByRole('combobox').fill('quiet blue on everything');
        await within(page, `${what}: the bar reads it`, page.waitForFunction(() => document.querySelector('[data-command-panel]')?.dataset.result === 'resolved', null, { timeout: 0 }));
        await within(page, `${what}: every look listed`, page.waitForFunction((n) => document.querySelectorAll('[data-command-panel] [data-sends-item]').length === n, looks.length + 1, { timeout: 0 }));
        await roomSettled(page);
        const r = await page.evaluate(() => {
          const panel = document.querySelector('[data-command-panel]');
          const button = panel.querySelector('[data-bar-button] button');
          const box = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.top * 10) / 10, Math.round(b.bottom * 10) / 10]; };
          const b = button.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          const list = panel.querySelector('[data-bar-sends]');
          return { panel: box(panel), button: box(button), hit: hit !== null && button.contains(hit), list: list ? [list.clientHeight, list.scrollHeight] : null };
        });
        const at = `${what}: ${JSON.stringify(r)}`;
        assert.ok(r.button[0] >= r.panel[0] && r.button[1] <= r.panel[1], `the button inside the panel, ${at}`);
        assert.equal(r.hit, true, `the point at the button's middle is the button, ${at}`);
        if (r.list && r.list[1] > r.list[0] + 1) {
          await page.getByRole('combobox').press('Enter');
          await within(page, `${what}: Enter asks first`, page.locator('[data-sends-ask]').waitFor({ timeout: 0 }));
          assert.deepEqual(putOns, [], `${what}: nothing put on by Enter`);
          await page.getByRole('dialog').filter({ has: page.locator('[data-sends-ask]') }).getByRole('button', { name: 'Cancel', exact: true }).click();
          await within(page, `${what}: the question closed`, page.locator('[data-sends-ask]').waitFor({ state: 'detached', timeout: 0 }));
        }
        assert.deepEqual(putOns, [], `${what}: nothing put on`);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX2d, the picture keeps its size while the same looks are on (the orchestrator's rule; T-house's hunt, HS4's report).
  // Northern veil on the shed, then a look put over it, at 1440x900 and 1024x768. The server's states pass until the one
  // that brings the new look's row; every state after it is held, in order, until the picture has been read with that
  // row there and the page settled, and only then let go (FX2d review, M4: no clock), so the words saying why Northern
  // veil is covered come after that read however slow it is. Holds: the look added, the picture gives way, as
  // designed (its box changes); then, once Northern veil's row has lost its line (covered, its row has none: the
  // stack draws it cell by cell; WP21, F2: before, the server called it not showing because the shed's side does not
  // answer, and the row gained "Not showing:"), the picture's box and the band's bottom edge are what they were before
  // that answer came. Plant: the stack's flex basis back to auto (it follows its rows' height) fails at "the picture
  // the same", with a slow first read too.
  hk.test('FX2d: the picture keeps its size while the same looks are on; it gives way when a look is added', { skip }, async () => {
    const url = hk.gs.url;
    const ctl = (...a) => execFileSync(glowctlBin(), ['--server', url, ...a], { stdio: ['ignore', 'ignore', 'inherit'] });
    ctl('push', 'shed', 'northern-veil');
    for (const [i, [w, h]] of [[1440, 900], [1024, 768]].entries()) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const hold = { id: null, passed: false, queue: [], ws: null };
      await ctx.routeWebSocket(/./, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((m) => {
          const state = typeof m === 'string' && m.startsWith('{"type":"state"');
          if (hold.id && hold.passed && state) {
            hold.queue.push(m);
            hold.ws = ws;
            return;
          }
          if (hold.id && state && m.includes(`"${hold.id}"`)) hold.passed = true;
          ws.send(m);
        });
        ws.onMessage((m) => server.send(m));
      });
      const release = () => {
        hold.id = null;
        for (const m of hold.queue.splice(0)) hold.ws.send(m);
      };
      try {
        const page = await ctx.newPage();
        await goto(page, `${url}/v2/`, { waitUntil: 'load' });
        await within(page, 'the house drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
        await within(page, "Northern veil's row", page.locator('[data-stack] [data-row-line]').first().waitFor());
        await roomSettled(page);
        const box = () => page.evaluate(() => { const c = document.querySelector('canvas[role="img"]').getBoundingClientRect(); const band = document.querySelector('[data-studio]').firstElementChild.getBoundingClientRect(); return [c.left, c.top, c.width, c.height, band.bottom].map((v) => Math.round(v * 10) / 10).join(','); });
        const before = await box();
        const id = `fx2d-over-${i}`;
        hold.id = id;
        ctl('push', '--id', id, 'shed', 'solid', 'color="#ffb040"', 'fade_in=0s', 'fade_out=0s');
        await within(page, 'the new look\'s row', page.locator(`[data-stack] [data-row-line="${id}"]`).waitFor());
        await roomSettled(page);
        const added = await box();
        assert.notEqual(added, before, `a look added: the picture gives way as designed, ${w}x${h}`);
        const said = await page.evaluate(() => document.querySelector('a[aria-label="Why is Northern veil dark?"]')?.parentElement?.textContent ?? null);
        assert.ok(said !== null, `Northern veil's row still has its line when the picture was read (the server's covered answer not come yet), ${w}x${h}`);
        release();
        await within(page, "Northern veil said covered, from the later sample: its row's line gone", page.waitForFunction(() => !!document.querySelector('[data-stack] [data-row-line]') && !document.querySelector('a[aria-label="Why is Northern veil dark?"]')));
        await roomSettled(page);
        assert.equal(await box(), added, `the picture the same and the band's edge where it was once the words under the new look came, ${w}x${h}`);
        ctl('rm', id);
      } finally {
        await ctx.close();
      }
    }
  });

  // FX7, the owner's rule (choice.ts's unit reads hold every case of it): on the large site, which has the owner's case
  // (strips that share their smallest named place, the porch's steps), clicks at real strips' middles (the stage's
  // stripPoints, picked back to the same strip). A plain click chooses the strip alone; further clicks climb its ladder
  // to Everything and start over; the pointer says what a click would choose, and follows Shift with the pointer still;
  // a choice moves nothing on the picture; a click off the strips chooses nothing, and with Shift changes nothing;
  // Shift builds a set and takes a strip out, on the picture and on a name over the stack; a wider place takes an
  // exception; the set survives a reload, names itself as the server names it, is what a look is tried on and put on,
  // and the fakes light exactly it. With a try-on waiting, a click off lets go of the place and nothing else.
  fx7.test('FX7: a click chooses a strip alone and climbs, a click off chooses nothing, Shift adds and takes out; a set reloads and goes on the fakes whole', { skip }, async () => {
    const url = fx7.gs.url;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const seen = watch(page);
    const sent = [];
    page.on('request', (r) => { const m = /\/api\/ui\/v1\/do\/([\w.]+)$/.exec(r.url()); if (m) sent.push(m[1]); });
    try {
      await goto(page, `${url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the house drawn', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      let box = await page.locator('[data-house] canvas').boundingBox();
      // The strips whose middle is drawn and picks back to the strip itself.
      const hits = await page.evaluate(() => { const h = window.glowstack.house(); return h.stripPoints().filter((p) => h.pick(p.x, p.y)?.strip === p.strip); });
      const strip = (p) => site.strips[p.strip];
      const shares = (p) => { const s = strip(p); const r = s.ladder[1]; return !!r && !r.strip && r.lights > s.lights && s.ladder.length >= 3; };
      const a = hits.find((p) => shares(p) && hits.some((q) => q.strip !== p.strip && strip(q).ladder[1]?.place === strip(p).ladder[1].place));
      assert.ok(a, `a strip on screen that shares its smallest named place with another on screen: ${hits.length} strips hit`);
      const A = strip(a);
      const sib = hits.find((q) => q.strip !== a.strip && strip(q).ladder[1]?.place === A.ladder[1].place);
      const b = hits.find((q) => !strip(q).ladder.slice(0, -1).some((r) => A.ladder.slice(0, -1).some((x) => x.place === r.place)));
      assert.ok(b, 'a strip on screen that shares no place with it but Everything');
      const B = strip(b);
      const SIB = strip(sib);
      const at = (p) => [box.x + p.x, box.y + p.y];
      const clickAt = async (p, shift = false) => {
        if (shift) await page.keyboard.down('Shift');
        await page.mouse.click(...at(p));
        if (shift) await page.keyboard.up('Shift');
      };
      const forIs = (want, what) => within(page, what, page.waitForFunction((w) => new URLSearchParams(location.search).get('for') === w, want));
      const said = () => page.locator('[data-chosen-said]').innerText();
      const marked = () => page.evaluate(() => window.glowstack.house().marked());
      const tag = () => page.locator('[data-point-tag]').innerText();
      const tagIs = (want, what) => within(page, what, page.waitForFunction((w) => document.querySelector('[data-point-tag]')?.textContent === w, want));
      const looksFor = (name, what) => within(page, what, page.locator('#looks-title').getByText(`Looks for ${name}`, { exact: true }).waitFor());
      // What a choice could move (H): the canvas's box, the camera, and where two fixed points are drawn.
      const view = () => page.evaluate(() => { const c = document.querySelector('[data-house] canvas').getBoundingClientRect(); const h = window.glowstack.house(); return JSON.stringify({ box: [c.left, c.top, c.width, c.height].map((v) => Math.round(v)), moved: h.moved(), at: h.project([[0, 0, 0], [5, 5, 3]]).map((q) => [Math.round(q.x), Math.round(q.y)]) }); });
      const before = await view();

      // F: over the strip, the pointer says the strip and outlines it alone.
      await page.mouse.move(...at(a));
      await tagIs(`Click: ${A.name}`, 'the pointer says the strip');
      assert.equal((await marked()).highlight, A.lights, 'the strip alone is outlined under the pointer');
      // A1: a plain click chooses it alone, though its smallest named place has other strips.
      await clickAt(a);
      await forIs(A.place, 'the strip alone chosen');
      await looksFor(A.name, 'Looks for the strip');
      assert.equal(await said(), `Chosen: ${A.name}`, 'a screen reader hears it (I)');
      assert.equal((await marked()).chosen, A.lights, 'the picture outlines the strip alone');
      // F: the pointer, still, says the next rung; Shift down says the strip comes out; Shift up says the rung again.
      await tagIs(`Click: ${A.ladder[1].name}`, 'the pointer says the next rung');
      await page.keyboard.down('Shift');
      await tagIs(`Shift-click: take out ${A.name}`, 'Shift down, the pointer still');
      await page.keyboard.up('Shift');
      await tagIs(`Click: ${A.ladder[1].name}`, 'Shift up, the pointer still');
      // A2: each further click climbs a rung, to Everything, then starts over at the strip.
      for (let k = 1; k < A.ladder.length; k++) {
        await clickAt(a);
        await forIs(A.ladder[k].place, `rung ${k}, ${A.ladder[k].place}`);
        assert.equal((await marked()).chosen, A.ladder[k].lights, `rung ${k} outlined`);
      }
      await clickAt(a);
      await forIs(A.place, 'past the top: the strip again');
      // H: nothing moved under the hand, and the same spot still picks the strip.
      assert.equal(await view(), before, 'the climb moved, turned or resized nothing on the picture');
      assert.equal(await page.evaluate((p) => window.glowstack.house().pick(p.x, p.y)?.strip, a), a.strip, 'the strip is still under the pointer');

      // B: a click where there is no strip chooses nothing; with Shift it changes nothing.
      const off = await page.evaluate(([w, h]) => {
        const d = window.glowstack.house();
        for (let y = 40; y < h - 80; y += 8) for (let x = 40; x < w - 40; x += 8) if (!d.pick(x, y)) return { x, y };
        return null;
      }, [box.width, box.height]);
      assert.ok(off, 'a point of the picture with no light');
      const sentBefore = sent.length;
      await clickAt(off, true);
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('for')), A.place, 'Shift and a click off: no change');
      await clickAt(off);
      await within(page, 'nothing chosen', page.waitForFunction(() => !new URLSearchParams(location.search).has('for')));
      assert.equal(await said(), 'Nothing chosen');
      assert.equal((await marked()).chosen, 0, 'nothing outlined');
      assert.deepEqual(sent.slice(sentBefore), [], 'a click off sends nothing');

      // C: Shift builds a set, takes a strip out, and a Shift miss keeps it.
      await clickAt(a);
      await forIs(A.place, 'the strip again');
      await page.mouse.move(...at(b));
      await page.keyboard.down('Shift');
      await tagIs(`Shift-click: add ${B.name}`, 'Shift over another strip says it is added');
      assert.equal((await marked()).highlight, B.lights, 'the strip added is outlined under the pointer');
      await page.mouse.click(...at(b));
      await page.mouse.click(...at(sib));
      await page.keyboard.up('Shift');
      await forIs(`${A.place},${B.place},${SIB.place}`, 'three strips');
      await clickAt(sib, true);
      const two = `${A.place},${B.place}`;
      await forIs(two, 'Shift on a strip chosen by itself takes it out');
      await clickAt(off, true);
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('for')), two, 'a Shift miss keeps the set');
      assert.equal((await marked()).chosen, A.lights + B.lights, 'the set outlined, both strips');
      // E: Shift and a click on a column's name adds that place, and again takes it out; a plain click chooses it alone.
      const col = site.columns.find((c) => ![A, B].some((s) => s.ladder.some((r) => r.place === c.place)));
      const name = page.locator(`[data-stack-names] button[data-place="${col.place}"]`);
      await name.click({ modifiers: ['Shift'] });
      await forIs(`${two},${col.place}`, 'Shift on a column name adds it');
      assert.equal(await name.getAttribute('aria-current'), 'true', 'its name marked chosen');
      await name.click({ modifiers: ['Shift'] });
      await forIs(two, 'and takes it out');
      // D: the set is named as the server names a place of several, survives a reload, and is what a look is tried on.
      const setName = (await said()).replace(/^Chosen: /, '');
      await looksFor(setName, 'Looks for the set');
      await leave(page, () => page.reload({ waitUntil: 'load' }));
      await live(page);
      await within(page, 'the house drawn again', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      await looksFor(setName, 'the set after a reload');
      await within(page, 'the set outlined after a reload', page.waitForFunction((n) => window.glowstack.house()?.marked()?.chosen === n, A.lights + B.lights));
      await page.locator('[data-look="quiet-blue"] [data-try] button').click();
      await within(page, 'tried on the set', page.waitForFunction((t) => JSON.stringify((window.glowstack.mine()?.tryon?.looks?.[0]?.place?.targets ?? []).map((r) => r.id)) === t, JSON.stringify([A.place, B.place])));
      const serverName = await page.evaluate(() => window.glowstack.mine().tryon.looks[0].place.name);
      assert.equal(setName, serverName, 'the studio names the set as the server names it');
      // B's reading: with a try-on waiting, a click off lets go of the place only: what waits, its panel and its place stay.
      const waitingSent = sent.length;
      await page.mouse.click(...at(off));
      await within(page, 'nothing chosen while trying on', page.waitForFunction(() => !new URLSearchParams(location.search).has('for')));
      assert.ok(await page.locator('[data-panel="settings"]').isVisible(), 'the panel stays');
      assert.deepEqual(await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks?.[0]?.place?.targets ?? []).map((r) => r.id)), [A.place, B.place], 'what waits keeps its place');
      assert.deepEqual(sent.slice(waitingSent), [], 'and nothing was sent');
      // Put on sends the set: the house has it, and the fakes light exactly the two strips, not the sibling.
      await page.locator('[data-put-on] button').click();
      await within(page, 'put on', page.waitForFunction(() => window.glowstack.mine() && !window.glowstack.mine().tryon));
      // Exactly (S1): every light of every running fake, lit in the look's blue where the set is and nowhere else. A
      // strip with dead lights may show a light of it dark; a fake not running is not counted as seen.
      const blue = ([r, g, bl]) => bl > 40 && bl > 2 * r && bl > g;
      const inside = (spans, i) => spans.some(([lo, hi]) => i >= lo && i <= hi);
      const exactly = async (spans) => {
        let seenN = 0;
        const wrong = [];
        for (const [k, c] of site.controllers.entries()) {
          const res = await fetch(`http://127.0.0.1:${fx7.gs.fakeBase + k}/frame`).catch(() => null);
          if (!res?.ok) continue;
          const ch = Number(res.headers.get('X-Channels')) || 3;
          const bytes = new Uint8Array(await res.arrayBuffer());
          for (const si of c.strips ?? []) {
            const s = site.strips[si];
            for (let i = s.first; i <= s.last; i++) {
              const o = (i - c.first) * ch;
              if (o + 2 >= bytes.length) continue;
              seenN++;
              const lit = blue([bytes[o], bytes[o + 1], bytes[o + 2]]);
              const want = inside(spans, i);
              if (lit !== want && !(want && s.dead > 0)) wrong.push(i);
            }
          }
        }
        return { seen: seenN, wrong: wrong.length, first: wrong.slice(0, 5) };
      };
      const lightsExactly = async (spans, what) => {
        let last = null;
        await until(async () => ((last = await exactly(spans)), last.seen > 0 && last.wrong === 0), what).catch(() => {});
        assert.ok(last && last.seen > 0 && last.wrong === 0, `${what}: ${JSON.stringify(last)}`);
        return last;
      };
      const setLights = [[A.first, A.last], [B.first, B.last]];
      const seenSet = await lightsExactly(setLights, 'the fakes light exactly the two strips of the set');
      // Off the house again, so what the next look lights is its own.
      const houseOff = async () => {
        for (const l of (await (await fetch(url + '/api/v1/layers')).json()).layers ?? []) await fetch(`${url}/api/v1/layers/${l.id}`, { method: 'DELETE' });
        await lightsExactly([], 'the fakes dark again');
      };
      await houseOff();

      // M1 (review 1): a strip, then Shift on its place's name (the place, said the short way); Shift on the strip takes
      // its lights out: an exception, and the pointer says so. And from an address written long (the strip and its
      // place both targets), the same.
      const P = A.ladder[1];
      const pName = page.locator(`[data-stack-names] button[data-place="${P.place}"]`);
      await clickAt(a);
      await forIs(A.place, 'the strip alone, again');
      await pName.click({ modifiers: ['Shift'] });
      await forIs(P.place, 'Shift on its place\'s name: the place');
      await page.mouse.move(...at(a));
      await page.keyboard.down('Shift');
      await tagIs(`Shift-click: take out ${A.name}`, 'Shift over the strip inside the chosen place');
      await page.mouse.click(...at(a));
      await page.keyboard.up('Shift');
      await forIs(`${P.place},!${A.place}`, 'the strip taken out of its place: an exception');
      assert.equal((await marked()).chosen, P.lights - A.lights, 'none of the strip\'s lights still chosen');
      await goto(page, `${url}/v2/looks?for=${encodeURIComponent(`${A.place},${P.place}`)}`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the house drawn at the long address', page.waitForFunction(() => window.glowstack.house()?.state === 'drawn'));
      // A fresh load lays the picture out again: the strip's point and the canvas are read again from it.
      box = await page.locator('[data-house] canvas').boundingBox();
      const again = await page.evaluate((k) => { const h = window.glowstack.house(); return h.stripPoints().find((p) => p.strip === k && h.pick(p.x, p.y)?.strip === k) ?? null; }, a.strip);
      assert.ok(again, 'the strip still drawn where a click picks it');
      Object.assign(a, again);
      await clickAt(a, true);
      await forIs(`${P.place},!${A.place}`, 'from the long address: the same exception');

      // C and S1: in a wider place, Shift and a click takes the strip out as an exception; a look tried on it and put on
      // lights exactly the place less the strip on the fakes; Escape lets go of the whole.
      const except = `${P.place},!${A.place}`;
      assert.equal((await marked()).chosen, P.lights - A.lights, 'the place less the strip outlined');
      assert.match(await said(), new RegExp(`except ${A.name}$`), 'said with its exception');
      const deskName = (await said()).replace(/^Chosen: /, '');
      const placeSpans = site.places.find((p) => p.id === P.place).spans;
      const exceptLights = placeSpans.flatMap(([lo, hi]) => (A.first > hi || A.last < lo ? [[lo, hi]] : [[lo, A.first - 1], [A.last + 1, hi]].filter(([x, y]) => y >= x)));
      await page.locator('[data-look="quiet-blue"] [data-try] button').click();
      await within(page, 'tried on the place less the strip', page.waitForFunction((w) => { const p = window.glowstack.mine()?.tryon?.looks?.[0]?.place; return JSON.stringify([(p?.targets ?? []).map((r) => r.id), (p?.except ?? []).map((r) => r.id)]) === w; }, JSON.stringify([[P.place], [A.place]])));
      await page.locator('[data-put-on] button').click();
      await within(page, 'put on with its exception', page.waitForFunction(() => window.glowstack.mine() && !window.glowstack.mine().tryon));
      const seenExcept = await lightsExactly(exceptLights, 'the fakes light exactly the place less the strip');
      console.error(`FX7: the fakes' lights read: ${seenSet.seen} for the set, ${seenExcept.seen} for the place less the strip`);
      await forIs(except, 'the place less the strip still chosen');
      await page.locator('[data-house] canvas').focus();
      await page.keyboard.press('Escape');
      await within(page, 'Escape lets go of the set', page.waitForFunction(() => !new URLSearchParams(location.search).has('for')));
      await houseOff();
      assert.deepEqual(seen.errors, [], 'no error on the page');

      // M3 (review 1): the same address opened in the phone's layout: Looks' line names it as the desk does, and a look
      // tapped there is tried on exactly it, its exception kept, and put on, the fakes light exactly it.
      const phoneCtx = await browser.newContext(VIEWPORTS[0]);
      try {
        const ph = await phoneCtx.newPage();
        const phSeen = watch(ph);
        await goto(ph, `${url}/v2/looks?for=${encodeURIComponent(except)}`, { waitUntil: 'load' });
        await live(ph);
        await within(ph, 'the phone names the set as the desk does', ph.waitForFunction((n) => [...document.querySelectorAll('header a')].some((x) => x.textContent.trim() === `for ${n}`), deskName));
        await ph.getByLabel(/^Try on Quiet blue/).click();
        await within(ph, 'the phone tried it on the set, its exception kept', ph.waitForFunction((w) => { const p = window.glowstack.mine()?.tryon?.looks?.[0]?.place; return JSON.stringify([(p?.targets ?? []).map((r) => r.id), (p?.except ?? []).map((r) => r.id)]) === w; }, JSON.stringify([[P.place], [A.place]])));
        await ph.getByRole('button', { name: 'Put on the house', exact: true }).click();
        await within(ph, 'put on from the phone', ph.waitForFunction(() => window.glowstack.mine() && !window.glowstack.mine().tryon));
        await lightsExactly(exceptLights, 'from the phone, the fakes light exactly the place less the strip');
        assert.deepEqual(phSeen.errors, [], 'no error on the phone');
      } finally {
        await phoneCtx.close();
      }
    } finally {
      await ctx.close();
    }
  });

  // FX2b, review 2, R2-M1: the bar's list read under the reviewer's schedule. A row chosen at 1024x768, the socket's
  // state held while its pongs keep the link live; the bar opened, "hearth on e" typed, the arrows on the fourth row;
  // then the state let go, which resizes the reading, the foot and the list after the row is chosen. The read (barList)
  // waits for what it reads, and finds three rows whole and the chosen one clear of the fade. Holds: the state arriving
  // after the arrows. Not: the state arriving between two arrows (each press is read only at the end).
  d1.test('FX2b review 2, R2-M1: the bar\'s list read once the state that resizes it has come', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const link = await socketSwitch(ctx);
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await within(page, 'the house drawn', page.locator('section[data-house="drawn"]').waitFor());
      await page.locator('[data-stack] [data-row="busy-01"]').click();
      await within(page, "busy-01's panel", page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      link.holdState();
      await page.keyboard.press('Control+k');
      await within(page, 'the bar open', page.waitForFunction(() => document.activeElement?.closest('[data-command-bar]') !== null));
      await page.keyboard.type('hearth on e');
      await within(page, 'four rows in its list', page.locator('[data-command-panel] [role=option]').nth(3).waitFor());
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
      await within(page, 'the fourth row chosen', page.waitForFunction(() => document.querySelectorAll('[data-command-panel] [role=option]')[3]?.getAttribute('aria-selected') === 'true'));
      assert.ok(link.heldStates() > 0, 'the state held while the row was chosen');
      link.releaseState();
      const list = await barList(page, '1024×768, the state let go');
      assert.ok(list.whole >= 3, `${list.whole} whole rows in the bar's list: ${JSON.stringify(list)}`);
      assert.equal(list.hi, true, `the highlighted row is in view, clear of the fade: ${JSON.stringify(list)}`);
    } finally {
      await ctx.close();
    }
  });

  // FX2c, item 1 (the show editor's TB9 and TB16): the studio's own Looks panel is unchanged to the pixel by the options
  // the editor takes (no title, no foot sentence): its title, its chips, its list's top, its foot and its sentence, as
  // boxes and words, at 1440x900 and 1024x768 with nothing chosen. The figures were measured at FX2c's tip and are the
  // same at main (54caaf39), where the options did not exist (the report: the read run against main's LooksPanel.tsx).
  const LOOKS_FIGURES = {
    // FX10: the panel the whole height of the studio (the left column), so more looks show: its list and its foot lower.
    1440: { panel: [121, 767], title: [134, 28], titleWords: 'Looks', chips: [172, 52], list: [224, 596], foot: [820, 67], sentence: 'Click a look to try it on' },
    1024: { panel: [121, 635], title: [134, 28], titleWords: 'Looks', chips: [172, 52], list: [224, 464], foot: [688, 67], sentence: 'Click a look to try it on' },
  };
  d1.test('FX2c, item 1: the studio\'s own Looks panel unchanged by the editor\'s options', { skip }, async (t) => {
    for (const [w, h] of [[1440, 900], [1024, 768]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      try {
        const page = await ctx.newPage();
        await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
        await live(page);
        await within(page, 'Looks', page.locator('[data-panel="looks"] [data-look]').first().waitFor());
        await roomSettled(page);
        const got = await page.evaluate(() => {
          const p = document.querySelector('[data-panel="looks"]');
          const b = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; };
          // The foot by its mark, or by its class where it has none (main's panel, read against this one: the report).
          const foot = p.querySelector('[data-looks-foot]') ?? p.querySelector('[class*="_foot_"]');
          return { panel: b(p), title: b(p.querySelector('#looks-title')), titleWords: p.querySelector('#looks-title')?.textContent ?? null, chips: b(p.querySelector('[role="group"], [class*="_chips_"]')), list: b(p.querySelector('ul')), foot: b(foot), sentence: foot?.querySelector('span')?.textContent ?? null };
        });
        t.diagnostic(`${w}: ${JSON.stringify(got)}`);
        assert.equal(got.titleWords, 'Looks', `its title, ${w}`);
        assert.equal(got.sentence, 'Click a look to try it on', `its foot's sentence, ${w}`);
        if (LOOKS_FIGURES[w]) assert.deepEqual(got, LOOKS_FIGURES[w], `the panel as it was, ${w}`);
      } finally {
        await ctx.close();
      }
    }
  });

  // The chosen chip of Looks's row, and whether it is whole in the row's window and clear of the fade at each end that
  // has more (kit/Chip.tsx: --fade-l, --fade-r): FX2c, TB17, and review 1, M3.
  const chosenChip = (page) =>
    page.evaluate(() => {
      const c = document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]');
      const s = c?.closest('[role="group"]');
      if (!c || !s) return null;
      const fade = (k) => parseFloat(s.style.getPropertyValue(k)) || 0;
      const row = s.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      const [l, rr] = [row.left + fade('--fade-l'), row.right - fade('--fade-r')];
      return { text: c.textContent.trim(), clear: r.left >= l - 0.5 && r.right <= rr + 0.5, chip: [Math.round(r.left), Math.round(r.right)], clearOf: [Math.round(l), Math.round(rr)], scroll: Math.round(s.scrollLeft), fonts: document.fonts.status };
    });
  // Looks on the shows, its Shows chip chosen, whole and clear of the fades (a bounded wait: it is the row's measured
  // layout that brings it, so it holds once the layout has settled).
  const onShows = async (page, what) => {
    await within(page, `${what}: Looks on the shows`, page.waitForFunction(() => location.pathname.endsWith('/looks') && new URLSearchParams(location.search).get('only') === 'shows'));
    await within(page, `${what}: a show's row in the list`, page.locator('[data-panel="looks"] [data-look]').first().waitFor());
    await roomSettled(page);
    await within(page, `${what}: the Shows chip chosen, whole and clear of the row's fades`, page.waitForFunction(() => {
      const c = document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]');
      const s = c?.closest('[role="group"]');
      if (!c || !s || c.textContent.trim() !== 'Shows') return false;
      const fade = (k) => parseFloat(s.style.getPropertyValue(k)) || 0;
      const row = s.getBoundingClientRect();
      const r = c.getBoundingClientRect();
      return r.left >= row.left + fade('--fade-l') - 0.5 && r.right <= row.right - fade('--fade-r') + 0.5;
    }));
  };
  const nothingWaits = (page, what) => within(page, `${what}: nothing waiting`, page.waitForFunction(() => !(window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
  const tried = (page, what) => within(page, `${what}: tried on, at /try`, page.waitForFunction(() => location.pathname.endsWith('/try') && (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
  const tryFirst = async (page, what) => {
    await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
    await tried(page, what);
    await within(page, `${what}: its panel`, page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
  };
  const discard = (page) => page.locator('[data-panel="settings"] button', { hasText: /^Discard/ }).click();
  // On the house's studio, All chosen: where a try-on that did not come from the shows goes back to.
  const atStudio = async (page, what) => {
    await within(page, `${what}: the studio, All chosen`, page.waitForFunction(() => location.pathname.endsWith('/v2/') && /^All/.test(document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]')?.textContent.trim() ?? '')));
  };

  // FX2c, item 2 (the show editor's TB10 and TB17): a try-on begun from Looks on the shows comes back to them. From
  // /looks?only=shows the Shows chip is chosen and in view in its row; a show's row pressed tries it on at /try;
  // Discard comes back to /looks?only=shows, the Shows chip chosen and in view. Then the same by Escape. At 1440x900.
  // Not: Put on (it goes to the house, as every try-on's Put on does).
  d1.test('FX2c, item 2: a try-on begun from Looks on the shows comes back to the shows by Discard and by Escape', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      for (const how of ['Discard', 'Escape']) {
        await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
        await live(page);
        await onShows(page, `arriving (${how})`);
        await tryFirst(page, `the show (${how})`);
        if (how === 'Discard') await discard(page);
        else await page.keyboard.press('Escape');
        await nothingWaits(page, how);
        await onShows(page, `after ${how}`);
      }
    } finally {
      await ctx.close();
    }
  });

  // FX2c review 1, M1 and M2: where a try-on came from is the try-on's, set once by the press that began it, not the
  // address's. At 1024x768, where the reviewer found each:
  //   1. a setting opened (/try/time) and closed by Escape, then Discard: back on the shows;
  //   2. a place chosen on the house while it waits (/looks?for=), then Discard: Looks on the shows, the place still
  //      chosen (the address keeps its for=, which is the studio's chosen place: state.ts);
  //   3. a reload with it waiting, then Discard: back on the shows (the tab's session keeps where it came from);
  //   4. All after Shows: one from the shows discarded, All chosen, a look tried from All, Discard: the studio;
  //   5. the old shared link /try?from=shows with nothing tried on, a look from All, Discard: the studio, not the shows.
  d1.test('FX2c review 1, M1 and M2: a try-on keeps where it came from through a setting, a place and a reload, and a new one never inherits it', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    try {
      const page = await ctx.newPage();
      const fromShows = async (what) => {
        await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
        await live(page);
        await onShows(page, `${what}, arriving`);
        await tryFirst(page, what);
      };

      await fromShows('1, a setting');
      await page.locator('[data-panel="settings"]').getByRole('button', { name: 'until I take it off', exact: true }).click();
      await within(page, '1: the time open, at /try/time', page.waitForFunction(() => location.pathname.endsWith('/try/time')));
      await page.keyboard.press('Escape');
      await within(page, '1: the time closed, at /try', page.waitForFunction(() => location.pathname.endsWith('/try')));
      await discard(page);
      await nothingWaits(page, '1');
      await onShows(page, '1, after Discard');

      await fromShows('2, a place');
      await page.locator('canvas[tabindex]').first().focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await within(page, '2: a place chosen, at /looks?for=', page.waitForFunction(() => location.pathname.endsWith('/looks') && new URLSearchParams(location.search).has('for')));
      const place = await page.evaluate(() => new URLSearchParams(location.search).get('for'));
      assert.equal((await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone))), true, '2: the try-on still waits with the place chosen');
      await discard(page);
      await nothingWaits(page, '2');
      await onShows(page, '2, after Discard');
      assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('for')), place, '2: the place still chosen');

      await fromShows('3, a reload');
      await leave(page, () => page.reload({ waitUntil: 'load' }));
      await live(page);
      await within(page, '3: the try-on back after the reload', page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      await discard(page);
      await nothingWaits(page, '3');
      await onShows(page, '3, after Discard');

      await fromShows('4, from the shows');
      await discard(page);
      await nothingWaits(page, '4, the shows');
      await onShows(page, '4, after the shows');
      await page.locator('[data-panel="looks"] [role="group"] button', { hasText: /^All/ }).click();
      await within(page, '4: All chosen', page.waitForFunction(() => /^All/.test(document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]')?.textContent.trim() ?? '')));
      await tryFirst(page, '4, from All');
      await discard(page);
      await nothingWaits(page, '4, All');
      await atStudio(page, '4, after Discard');

      await goto(page, `${gs.url}/v2/try?from=shows`, { waitUntil: 'load' });
      await live(page);
      await within(page, '5: the shared link, nothing tried on: All', page.waitForFunction(() => /^All/.test(document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]')?.textContent.trim() ?? '')));
      await nothingWaits(page, '5, the link');
      await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await within(page, '5: a look from All tried on', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
      await within(page, '5: its panel', page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      await discard(page);
      await nothingWaits(page, '5');
      await atStudio(page, '5, after Discard');
    } finally {
      await ctx.close();
    }
  });

  // FX2c review 2, R2-M1: the mark is the request's. At 1024x768, on the large site's shows:
  //   1. The start's answer lost (the server takes it; the page's request fails: unconfirmed) and its state held, so the
  //      try-on is seen only after the answer; the page stays on /looks?only=shows. A place is then chosen on the house
  //      (/looks?for=, which drops only=), and Discard goes to Looks on the shows with the place: the origin the lost
  //      answer's start saved, not the address, says so.
  //   2. Two shows pressed while the first start's answer and the state are held: the second is refused here (the
  //      lock) and sends nothing; the first, answered, is the try-on, and Discard goes back to the shows.
  d1.test('FX2c review 2, R2-M1: a start whose answer is lost keeps where it was begun, and a second press refused here takes nothing from the first', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    await ctx.clock.install(); // the page's clock, so case 2 can stop it while its answer is held (paused)
    const link = await socketSwitch(ctx);
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
      await live(page);
      await onShows(page, '1, arriving');

      const lost = await commandAnswer(page, 'tryon.start', { lost: true });
      link.holdState();
      await page.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await lost.arrived;
      await within(page, '1: the page says it could not confirm the start', page.getByText("We couldn't confirm the try-on started.", { exact: false }).first().waitFor());
      await lost.stop();
      assert.ok(link.heldStates() > 0, '1: the try-on\'s state held past the lost answer');
      link.releaseState();
      await within(page, '1: the try-on the server took, seen after its answer was lost', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => !l.gone)));
      assert.equal(await page.evaluate(() => location.pathname.endsWith('/looks')), true, '1: no start answered, so the address did not move to /try');
      await page.locator('canvas[tabindex]').first().focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await within(page, '1: a place chosen, at /looks?for= (only= dropped)', page.waitForFunction(() => location.pathname.endsWith('/looks') && new URLSearchParams(location.search).has('for') && !new URLSearchParams(location.search).has('only')));
      const place = await page.evaluate(() => new URLSearchParams(location.search).get('for'));
      // The lost answer's start holds the lock for its confirm window (app/lock.ts, ending): its words drawn until then,
      // and a Discard pressed under it does nothing. The page ready again (app/ready.ts: no lock's words) first.
      await within(page, '1: the lost start no longer holding the lock', page.waitForFunction(() => window.glowstack.ready()));
      await discard(page);
      await nothingWaits(page, '1');
      await onShows(page, '1, after Discard');
      assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get('for')), place, '1: the place still chosen');

      await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
      await live(page);
      await onShows(page, '2, arriving');
      const rows = page.locator('[data-panel="looks"] [data-look] [data-try] button');
      // The first start's answer held (inside paused, so no confirm timer settles it meanwhile: harness.mjs).
      await paused(page, async () => {
        const held = await commandAnswer(page, 'tryon.start', { hold: true });
        // By the keyboard (a row's Enter tries it, as its press does): with the page's clock stopped a click cannot
        // wait for the row to be still, so the presses are the focus and Enter.
        // The state held too, so the list is still drawn for the second press (its try-on would take Looks's place).
        link.holdState();
        await rows.nth(0).focus();
        await page.keyboard.press('Enter');
        await held.arrived;
        await rows.nth(1).focus();
        await page.keyboard.press('Enter');
        link.releaseState();
        await held.release();
        await held.stop();
      }, { live: true });
      await tried(page, '2, the first show');
      const looks = await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).filter((l) => !l.gone).length);
      assert.equal(looks, 1, '2: one show tried on, the first; the second press sent nothing');
      await discard(page);
      await nothingWaits(page, '2');
      await onShows(page, '2, after Discard');
    } finally {
      await ctx.close();
    }
  });

  // FX2c review 2, R2-M2: the origin is its group's. At 1440x900: a show tried on from Looks on the shows (origin: the
  // shows). This screen's link cut (socketSwitch); a second context resumes the same session (its stored session and
  // seq, as a duplicated tab carries them), Discards that show, tries a look from All and closes. The link back: this
  // screen is sent the state as it is now, with the second group, never the empty one between. Discard here then goes
  // to the studio (the group's origin is none), not to the shows.
  d1.test('FX2c review 2, R2-M2: a group replaced while this screen was away does not inherit its origin', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const link = await socketSwitch(ctx);
    let other = null;
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
      await live(page);
      await onShows(page, 'arriving');
      await tryFirst(page, 'the show');
      const first = await page.evaluate(() => (window.glowstack.mine()?.tryon?.looks ?? []).map((l) => l.item));
      const kept = await page.evaluate(() => ({ session: sessionStorage.getItem('glowstack.session'), seq: sessionStorage.getItem('glowstack.seq'), from: sessionStorage.getItem('glowstack.tryFrom') }));
      assert.ok(kept.session, 'this screen has a stored session');
      assert.deepEqual(JSON.parse(kept.from ?? 'null'), { from: 'shows', items: first }, 'the origin kept with its group');
      await link.down();

      other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await other.addInitScript((k) => {
        if (!sessionStorage.getItem('glowstack.session')) {
          sessionStorage.setItem('glowstack.session', k.session);
          if (k.seq) sessionStorage.setItem('glowstack.seq', k.seq);
        }
      }, kept);
      const there = await other.newPage();
      await goto(there, `${gs.url}/v2/try`, { waitUntil: 'load' });
      await live(there);
      await within(there, 'the other screen: the same session, the show waiting', there.waitForFunction((items) => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => items.includes(l.item)), first));
      await within(there, 'the other screen: its panel', there.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      await discard(there);
      await nothingWaits(there, 'the other screen');
      await within(there, 'the other screen: Looks drawn', there.locator('[data-panel="looks"] [data-look] [data-try] button').first().waitFor());
      await there.locator('[data-panel="looks"] [data-look] [data-try] button').first().click();
      await within(there, 'the other screen: a look from All waiting', there.waitForFunction((items) => { const l = (window.glowstack.mine()?.tryon?.looks ?? []).filter((x) => !x.gone); return l.length > 0 && l.every((x) => !items.includes(x.item)); }, first));
      await other.close();
      other = null;

      link.up();
      await live(page);
      await within(page, 'back: this screen sees the other group', page.waitForFunction((items) => { const l = (window.glowstack.mine()?.tryon?.looks ?? []).filter((x) => !x.gone); return l.length > 0 && l.every((x) => !items.includes(x.item)); }, first));
      await within(page, 'back: its panel', page.locator('[data-panel="settings"] [data-panel-scroll]').waitFor());
      await within(page, 'back: ready', page.waitForFunction(() => window.glowstack.ready()));
      await discard(page);
      await nothingWaits(page, 'back');
      await atStudio(page, 'back, after Discard');
    } finally {
      await other?.close();
      await ctx.close();
    }
  });

  // FX2c review 1, M3: the chosen chip kept in view by the row's measured layout, not by a guess at its timing.
  //   1. The fonts held: the page drawn on the shows with its three fonts unanswered (the chips in the fallback face),
  //      then let go; once they are loaded, the Shows chip whole and clear of the fades. The reviewer's schedule.
  //   2. A resize: on the shows at 1440x900, the window made 1024x768 with nothing else done; the chip is brought in.
  d1.test('FX2c review 1, M3: the Shows chip stays whole in its row when the fonts come late and when the window narrows', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    try {
      const page = await ctx.newPage();
      // The fonts' answers held (harness.mjs: holdAnswer, every one until stop()).
      const fonts = await holdAnswer(page, /\.woff2(?:\?|$)/, { times: 0 });
      await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'domcontentloaded' });
      await fonts.arrived;
      await within(page, '1: the shows drawn, the fonts held', page.waitForFunction(() => document.querySelector('[data-panel="looks"] [role="group"] [aria-pressed="true"]')?.textContent.trim() === 'Shows' && document.fonts.status !== 'loaded'));
      const before = await chosenChip(page);
      await fonts.release();
      await fonts.stop();
      await within(page, '1: the fonts loaded', page.waitForFunction(() => document.fonts.status === 'loaded'));
      await live(page);
      await onShows(page, `1, the fonts arrived (before them: ${JSON.stringify(before)})`);

      await page.setViewportSize({ width: 1440, height: 900 });
      await goto(page, `${gs.url}/v2/looks?only=shows`, { waitUntil: 'load' });
      await live(page);
      await onShows(page, '2, at 1440');
      const wide = await chosenChip(page);
      await page.setViewportSize({ width: 1024, height: 768 });
      await onShows(page, `2, narrowed to 1024 (at 1440: ${JSON.stringify(wide)})`);
    } finally {
      await ctx.close();
    }
  });

  // FX2b, SB33: after a look is taken off, no row is left partly under the place names: three looks on, the top one
  // chosen and taken off by its menu, the next row's box inside the rows' window. At 1440x900 and 1024x768 at 130% text.
  d1.test('FX2b SB33: a look taken off leaves the next row whole in the rows\' window', { skip }, async () => {
    for (const [w, h, size] of [[1440, 900, null], [1024, 768, '130%']]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      try {
        const page = await ctx.newPage();
        await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
        await live(page);
        if (size) await page.evaluate((z) => { document.documentElement.style.fontSize = z; }, size);
        await within(page, 'the stack', page.locator('[data-stack] [data-row]').first().waitFor());
        // Three looks on: the newest three kept (the stack's top), on the first pass; the second has two.
        const keep = (await layers()).slice(0, 3).map((l) => l.id);
        for (const l of (await layers()).filter((x) => !keep.includes(x.id))) await page.evaluate((id) => window.glowstack.send('look.take_off', { look: id }), l.id);
        await within(page, 'three looks or fewer', page.waitForFunction(() => document.querySelectorAll('[data-stack] [data-row]').length <= 3));
        const top = await page.locator('[data-stack] [data-row]').first().getAttribute('data-row');
        await page.locator(`[data-stack] [data-row="${top}"]`).click();
        await within(page, `${top}'s menu button`, page.locator(`[data-row-line="${top}"] [data-row-menu] button[aria-label^="Menu for"]`).waitFor());
        await page.locator(`[data-row-line="${top}"] [data-row-menu] button[aria-label^="Menu for"]`).click();
        await page.locator('[data-row-menu-open] [data-action^="takeOff:"]').click();
        await within(page, `${top} gone from the stack`, page.waitForFunction((k) => !document.querySelector(`[data-stack] [data-row="${k}"]`), top));
        const next = await page.locator('[data-stack] [data-row]').first().getAttribute('data-row');
        await within(page, `the next row (${next}) whole in the rows' window at ${w}`, page.waitForFunction((k) => {
          const b = document.querySelector('[data-stack-rows]').getBoundingClientRect();
          const first = [...document.querySelectorAll('[data-stack-rows] [data-row-line]')].find((r) => r.getBoundingClientRect().bottom > b.top + 1);
          const n = document.querySelector(`[data-row-line="${k}"]`)?.getBoundingClientRect();
          return !!n && n.top >= b.top - 1 && (!first || first.getBoundingClientRect().top >= b.top - 1);
        }, next));
      } finally {
        await ctx.close();
      }
    }
  });

  // FX2b, SB13 (S11's read, in a state it did not reach): during a reconnect the top bar keeps its height and every
  // control its place. FX11: Undo and Redo have no control; Ctrl Z while the link is down sends nothing, and the
  // keys' line says why, in its box, never a paragraph that grows the bar. The link dropped through the harness
  // (socketSwitch), with a step to redo and the line saying the undo.
  d1.test('FX2b SB13: the top bar keeps its height and its controls their places during a reconnect', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const link = await socketSwitch(ctx);
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      // A look taken off, then that undone by Ctrl Z (a redo waiting, the line saying the undo).
      const top = (await layers())[0].id;
      await page.evaluate((id) => window.glowstack.send('look.take_off', { look: id }), top);
      await within(page, 'the screen offers the take-off', page.waitForFunction(() => window.glowstack.mine()?.undo_step));
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.keyboard.press('Control+z');
      const said = () => page.evaluate(() => document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? '');
      await within(page, 'the line says the undo', page.waitForFunction(() => /^Undone: /.test(document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? '')));
      await within(page, 'live again after the undo', page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true'));
      const bar = () => page.evaluate(() => {
        const h = document.querySelector('header');
        const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
        return JSON.stringify({ h: Math.round(h.getBoundingClientRect().height), controls: [...h.querySelectorAll('button, input, a, [data-step-line]')].map(r) });
      });
      const before = await bar();
      await link.down();
      await within(page, 'the link dropped', page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false'));
      assert.equal(await bar(), before, 'the top bar the same height, every control in its place');
      // Ctrl Z with the link down: nothing sent, and the line says why, in its place.
      const undos = [];
      const onUndo = (r) => r.method() === 'POST' && /\/do\/(undo|redo)$/.test(r.url()) && undos.push(r.url());
      page.on('request', onUndo);
      await page.keyboard.press('Control+z');
      await within(page, 'the line says why the key did nothing', page.waitForFunction(() => { const t = document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? ''; return t !== '' && !/^Undone: /.test(t); }));
      page.off('request', onUndo);
      assert.deepEqual(undos, [], 'nothing sent while the link is down');
      assert.ok(!/^(Undone|Redone|Nothing to)/.test(await said()), `the link's reason: ${await said()}`);
      assert.equal(await bar(), before, 'the line said moves nothing');
      link.up();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await live(page);
    } finally {
      await ctx.close();
    }
  });

  // WP20, the show editor on the engine of decision 32 (one desk page on the d1 server: the large site, busy). The
  // rendered reads of its rules, each unit-tested in ui/src/show (timeline, drags, playhead, closure, trail, around)
  // and studio/keys.test.ts: arriving sends nothing and both pictures draw the show's rehearsal; the thirty-act show
  // laid out with nothing overlapping at 1440 and 1024 px; a drag as the first change makes the draft with one
  // command; keys, the scrub and the transport change only this screen's copy and its rehearsal; review 1's endings
  // (Escape during a drag, a held key, a look's drag ended any other way); the studio's picture unchanged by what is
  // left behind; a show inside a show opened, changed, undone and saved with its outer; then job O4 from the studio,
  // in which only "Put the show on the house" reaches the house.
  // WP21 (WP20's read 3 at 1024 x 768 at 130%, failed in the round at 4fcb5d55 and the landing run at 66c54ee1 with
  // nothing said): an end before its start, refused, stays said when the echo of this screen's own change before it
  // arrives after. Forced order: Lasts lengthened with its change held unsent (so its value, and the cue's end with it,
  // comes later); the end before its start said; then the change let go, and the cue's end arrives changed. The
  // refusal is still said, the message and its field whole in the body above the foot, and after Tab moves on.
  d1.test('an end before its start stays refused and said when the echo of this screen\'s change before it arrives after, and when Tab moves on, at 1024 x 768 at 130% (FX4b TB7)', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    try {
      const page = await ctx.newPage();
      await goto(page, `${gs.url}/v2/shows/almanac`);
      await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
      await within(page, 'almanac drawn', page.locator('[data-timeline] [data-cue-box]').first().waitFor({ timeout: 0 }));
      await page.locator('[data-show-part=cue]').first().click();
      const ends = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Ends at', exact: true });
      await within(page, "the cue's panel", ends.waitFor({ timeout: 0 }));
      const lasts = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Lasts', exact: true });
      const held = await commandAnswer(page, 'show.cue.change', { late: true });
      const [m, sec] = (await lasts.inputValue()).split(':').map(Number);
      await lasts.fill(`${m}:${String(Math.floor(sec) + 1).padStart(2, '0')}`);
      await lasts.press('Enter');
      await within(page, "Lasts' answer held", held.arrived);
      await within(page, 'Lasts says Applying…', page.locator('[data-line="Lasts"] [data-field-says="waiting"]').waitFor({ timeout: 0 }));
      await ends.fill('0:00');
      await ends.press('Enter');
      await within(page, 'an end before its start, said', page.locator('[data-panel=show] [data-line="Ends at"] [data-typed-field][data-state=refused]').waitFor({ timeout: 0 }));
      await held.release();
      await within(page, "Lasts' change arrived (its line without Applying…)", page.waitForFunction(() => document.querySelector('[data-line="Lasts"] [data-field-says]')?.textContent === '', null, { timeout: 0 }));
      const whole = () => page.evaluate(() => {
        const panel = document.querySelector('[data-panel=show]');
        const foot = panel.querySelector('[data-put-show]')?.getBoundingClientRect() ?? null;
        const isWhole = (el) => {
          const b = el.getBoundingClientRect();
          let top = -Infinity;
          let bottom = foot ? foot.top : Infinity;
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
            if (getComputedStyle(a).overflowY === 'visible') continue;
            const c = a.getBoundingClientRect();
            top = Math.max(top, c.top);
            bottom = Math.min(bottom, c.bottom);
          }
          return b.height > 0 && b.top >= top - 0.5 && b.bottom <= bottom + 0.5;
        };
        const said = [...panel.querySelectorAll('[data-typed-field] *')].find((e) => e.children.length === 0 && /It must end after it starts/.test(e.textContent ?? ''));
        const line = panel.querySelector('[data-line="Ends at"]');
        return { said: !!said, whole: !!said && isWhole(said) && !!line && isWhole(line), focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName };
      });
      // Read once the page has drawn the change (two frames, each a paint: what a person sees).
      const drawn = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      await drawn();
      const w = await whole();
      assert.ok(w.said && w.whole, `the message and its field whole in the body, above the foot, once Lasts' line changed: ${JSON.stringify(w)}`);
      // FX11 landing run (feb1facb): where the body's scroll leaves the next field depended on what came before (the
      // body is 153 px here, the line and its message 82), and a next field out of view is scrolled to the body's
      // middle by its focus, which carried the line past the body's top. Forced: the line whole at the body's foot, the
      // next field just under it, a place a person scrolls to; then Tab. The line and the field with the keyboard whole.
      await page.evaluate(() => {
        const line = document.querySelector('[data-panel=show] [data-line="Ends at"]');
        let body = line.parentElement;
        while (body && !/(auto|scroll)/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
        body.scrollTop += line.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 1;
      });
      await drawn();
      await ends.press('Tab');
      await within(page, 'the keyboard moved on', page.waitForFunction(() => !document.activeElement?.closest('[data-line="Ends at"]')));
      await drawn();
      const t = await whole();
      assert.ok(t.said && t.whole, `the message and its field whole in the body, above the foot, after Tab: ${JSON.stringify(t)}`);
      const next = await page.evaluate(() => {
        const f = document.activeElement.getBoundingClientRect();
        let body = document.activeElement.parentElement;
        while (body && !/(auto|scroll)/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
        const b = body.getBoundingClientRect();
        return { top: f.top >= b.top - 0.5, bottom: f.bottom <= b.bottom + 0.5 };
      });
      assert.deepEqual(next, { top: true, bottom: true }, `the field with the keyboard whole in the body too (${t.focus})`);
    } finally {
      await ctx.close();
    }
  });

  d1.test('WP20: the show editor draws a show with nothing sent, lays out the thirty-act show, changes only this screen\'s copy, opens a show inside a show, and a new show is made, rehearsed, saved, put on and undone', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const link = await socketSwitch(ctx); // to lose the link during a look's drag (review 1, S2)
      const page = await ctx.newPage();
      const sent = [];
      page.on('request', (r) => {
        const m = /\/api\/ui\/v1\/do\/([^?]+)$/.exec(r.url());
        if (m) sent.push({ name: m[1], body: JSON.parse(r.postData() ?? '{}') });
      });
      const names = (from = 0) => sent.slice(from).map((c) => c.name);
      const HOUSE = ['show.put_on', 'undo', 'tryon.put_on', 'look.change', 'look.take_off', 'quick_light', 'dimmer.set'];
      const before = (await layers()).length;
      // FX4b review 2, R2-S3: the foot's measured mark is honest, read with its source held. In a context of its own, the
      // house topic's coverage is held as unknown (each look's showing 'unknown', no hidden_by) by its content, never by
      // time: the mark must be absent and the walk's read of it unfinished; let go, the real publication completes it.
      {
        const held = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        try {
          let hold = true;
          let latest = null;
          let socket = null;
          await held.routeWebSocket(/\/api\/ui\/v1\/ws\?/, (ws) => {
            socket = ws;
            const server = ws.connectToServer();
            server.onMessage((message) => {
              if (typeof message === 'string' && hold) {
                let m = null;
                try {
                  m = JSON.parse(message);
                } catch {
                  m = null;
                }
                if (m?.topics?.house) {
                  latest = structuredClone(m);
                  m.topics.house.looks = (m.topics.house.looks ?? []).map((l) => ({ ...l, showing: 'unknown', hidden_by: null }));
                  ws.send(JSON.stringify(m));
                  return;
                }
              }
              ws.send(message);
            });
          });
          const hp = await held.newPage();
          await goto(hp, `${gs.url}/v2/shows/night-market`);
          await hp.getByRole('button', { name: 'Put the show on the house', exact: true }).click();
          await within(hp, 'R2-S3: the show on, its coverage held', hp.locator('[data-on-house]').waitFor({ timeout: 0 }));
          let readDone = false;
          const read = within(hp, "R2-S3: the house's measure of it", hp.locator('[data-put-show][data-measured]').waitFor({ timeout: 0 })).then(() => {
            readDone = true;
          });
          // Held: the statement is drawn from the held message itself, so the page has the held coverage now.
          assert.equal(await hp.locator('[data-put-show]').getAttribute('data-measured'), null, 'R2-S3: coverage held as unknown: the measured mark absent');
          assert.equal(readDone, false, "R2-S3: coverage held: the walk's read of the mark not finished");
          hold = false;
          assert.ok(latest && socket, 'R2-S3: the real publication kept, to let go');
          socket.send(JSON.stringify(latest));
          await read;
          assert.equal(await hp.locator('[data-put-show]').getAttribute('data-measured'), 'true', 'R2-S3: let go: the mark there, from the real coverage');
          const on = await hp.evaluate(() => window.glowstack.looksOn().length);
          await hp.locator('[data-on-house]').getByRole('button', { name: 'Take it off', exact: true }).click();
          await within(hp, 'R2-S3: taken off again', hp.waitForFunction((n) => window.glowstack.looksOn().length < n, on, { timeout: 0 }));
        } finally {
          await held.close();
        }
        // The take-off fades: the case goes on once the house has as many layers as before the held read.
        await until(async () => (await layers()).length === before, 'R2-S3: the house as it was before the held read');
      }
      // A show as this screen draws it: its changes here, else the library's view.
      const view = (show) => page.evaluate((s) => window.glowstack.mine()?.editing?.shows?.find((v) => v.show === s) ?? window.glowstack.shows()?.shows?.find((v) => v.show === s) ?? null, show);
      const editing = () => page.evaluate(() => window.glowstack.mine()?.editing ?? null);
      // What this screen's drafts are now (each show's version): what a change, an undo or a redo moves (decision 35;
      // the list's own version is the engine's no longer).
      const versions = () => page.evaluate(() => JSON.stringify((window.glowstack.mine()?.editing?.shows ?? []).map((x) => [x.show, x.version])));
      const changedFrom = (v) => page.waitForFunction((was) => JSON.stringify((window.glowstack.mine()?.editing?.shows ?? []).map((x) => [x.show, x.version])) !== was, v);
      // The panel's foot read whole (review 1, M4): every part of it inside the panel and on one piece, no button broken
      // inside its words, and the body above it at least 96 px. Put on is in it as the button, as its one quiet line
      // when it waits, or as the statement that the show is on the house (FX4b, TB8).
      const footFits = (pg) => pg.evaluate(() => {
        const panel = document.querySelector('[data-panel=show]')?.getBoundingClientRect();
        const f = document.querySelector('[data-panel=show] [data-put-show]');
        const fr = f?.getBoundingClientRect();
        const body = f?.parentElement?.querySelector('[class*=scroll]') ?? document.querySelector('[data-panel=looks]');
        const br = body?.getBoundingClientRect();
        const put = [...(f?.querySelectorAll('button') ?? [])].find((b) => /Put the show on the house/.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
        const buttons = [...(f?.querySelectorAll('button') ?? [])].map((b) => { const r = b.getBoundingClientRect(); return { words: b.textContent?.trim(), oneLine: r.height <= 56 }; });
        const placed = !!put || !!f?.querySelector('[data-put-why]') || !!f?.querySelector('[data-on-house]');
        const ok = !!panel && !!fr && placed && fr.top >= panel.top - 0.5 && fr.bottom <= panel.bottom + 0.5 && fr.bottom <= innerHeight + 0.5 && !put?.closest('[class*=scroll]') && !!br && br.height >= 96 && buttons.every((b) => b.oneLine);
        // Failing, it says what it read (FX4b): the panel, the foot, the body and each button.
        return ok || JSON.stringify({ panel: panel && [panel.top, panel.bottom], foot: fr && [fr.top, fr.bottom], placed, body: br && br.height, buttons });
      });
      const rehearsal = () => page.evaluate(() => window.glowstack.mine()?.rehearsal ?? null);

      // Arriving: nothing is sent, the show is drawn from the library's view, and both pictures draw its rehearsal.
      await goto(page, `${gs.url}/v2/shows/almanac`, { waitUntil: 'load' });
      await live(page);
      await within(page, '[data-timeline] [data-cue-box] on the page', page.waitForSelector('[data-timeline] [data-cue-box]'));
      await within(page, '[...document.querySelectorAll(\'[data-rehearsal] [data-house]\')].every(', page.waitForFunction(() => [...document.querySelectorAll('[data-rehearsal] [data-house]')].every((e) => e.getAttribute('data-house') === 'drawn')));
      assert.deepEqual(names(), [], 'arriving sends nothing');
      // FX4, T32: the top bar's height with nothing to undo, which no offer may change (and which is the studio's, below).
      const bar = () => page.evaluate(() => document.querySelector('header')?.getBoundingClientRect().height);
      const barAt = await bar();
      // FX4, review 1, S3: the trail's Shows and the playhead are at least 24 px each way.
      assert.deepEqual(await page.evaluate(() => [document.querySelector('nav a'), document.querySelector('[data-playhead]')].map((e) => { const r = e.getBoundingClientRect(); return r.width >= 24 && r.height >= 24; })), [true, true], 'Shows and the playhead at least 24 x 24');
      // FX4, T45: the transport's width, which an act's name coming or going does not change.
      const transportW = () => page.evaluate(() => Math.round(document.querySelector('[data-transport]').getBoundingClientRect().width));
      const transportAt = await transportW();
      // FX4, T28 and T53: one key for both pictures, its first two items "Lit" and "Not wired yet, shown as it will
      // look" in fixed places, then only the site's own conditions; read again while the show plays, it is the same.
      const keyNow = () => page.evaluate(() => ({ keys: document.querySelectorAll('[data-rehearsal] [data-key]').length, entries: [...document.querySelectorAll('[data-rehearsal] [data-key-entry]')].map((e) => [e.getAttribute('data-key-entry'), e.textContent]) }));
      const keyAt = await keyNow();
      assert.equal(keyAt.keys, 1, 'one key for both pictures');
      assert.deepEqual(keyAt.entries.slice(0, 2), [['lit', 'Lit'], ['tried_on', 'Not wired yet, shown as it will look']], 'its two items, first');
      assert.ok(keyAt.entries.slice(2).every(([k]) => ['repair', 'replace', 'unanswered'].includes(k)), `then only the site's conditions: ${JSON.stringify(keyAt.entries)}`);
      assert.deepEqual(await page.evaluate(() => window.glowstack.frames()), { fps: 20, show: 'rehearsal', of: 'almanac', areas: null }, 'the pictures watch the show\'s rehearsal');
      assert.deepEqual(await page.locator('[data-rehearsal] [data-house]').evaluateAll((els) => els.map((e) => e.getAttribute('data-show'))), ['rehearsal', 'rehearsal']);
      assert.equal((await view('almanac')).draft, false, 'no copy is made by looking');

      // T1: the thirty-act show at each width and at the deepest zoom too: no cue covers another as drawn, every
      // name stays inside its cue, a row per zone, and the page does not scroll.
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await within(page, 'document.documentElement.clientWidth === width, w', page.waitForFunction((width) => document.documentElement.clientWidth === width, w));
        for (const deepest of [false, true]) {
          if (deepest) await zoomToEnd(page, 'Zoom the timeline in');
          const g = await within(page, `the timeline's layout read at ${w}×${h}${deepest ? ', deepest zoom' : ''} (a frame drawn)`, page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
            const cues = [...document.querySelectorAll('[data-cue-box]')].map((e) => ({ key: e.getAttribute('data-cue-box'), r: e.getBoundingClientRect(), plate: e.querySelector('[data-plate]')?.getBoundingClientRect() ?? null }));
            const over = [];
            for (let a = 0; a < cues.length; a++) for (let b = a + 1; b < cues.length; b++) {
              const p = cues[a].r, q = cues[b].r;
              if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) over.push(`${cues[a].key}/${cues[b].key}`);
            }
            // FX4b, TB28 (choice 9): a name may run on past its cue into empty room, never over another cue.
            const out = cues.filter((c) => c.plate && cues.some((o) => o !== c && c.plate.left < o.r.right - 0.5 && o.r.left < c.plate.right - 0.5 && c.plate.top < o.r.bottom - 0.5 && o.r.top < c.plate.bottom - 0.5)).map((c) => c.key);
            // Review 2, S2: each cue's button is a 24 px target, and no two overlap.
            const hits = [...document.querySelectorAll('[data-show-part=cue]')].map((e) => ({ key: e.getAttribute('data-cue'), r: e.getBoundingClientRect() }));
            const small = hits.filter((x) => x.r.width < 24 - 0.5 || x.r.height < 24 - 0.5).map((x) => `${x.key} ${Math.round(x.r.width)}×${Math.round(x.r.height)}`);
            const hitOver = [];
            for (let a = 0; a < hits.length; a++) for (let b = a + 1; b < hits.length; b++) {
              const p = hits[a].r, q = hits[b].r;
              if (p.left < q.right - 0.5 && q.left < p.right - 0.5 && p.top < q.bottom - 0.5 && q.top < p.bottom - 0.5) hitOver.push(`${hits[a].key}/${hits[b].key}`);
            }
            ok({ n: cues.length, over, out, small, hitOver, rows: document.querySelectorAll('[data-row]').length, scrolls: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1 });
          }))));
          const at = `${w}×${h}${deepest ? ', deepest zoom' : ''}`;
          assert.equal(g.n, 121, `${at}: every cue drawn`);
          assert.deepEqual(g.over, [], `${at}: cues overlap`);
          assert.deepEqual(g.out, [], `${at}: names over another cue`);
          assert.deepEqual(g.small, [], `${at}: cue buttons under the desk's 24 px`);
          assert.deepEqual(g.hitOver, [], `${at}: cue buttons overlap`);
          assert.equal(g.rows, 1 + site.zones.length, `${at}: Everything and a row per zone`);
          assert.equal(g.scrolls, false, `${at}: the page scrolls`);
          if (deepest) await zoomToEnd(page, 'Zoom the timeline out');
        }
      }
      // FX4b review 1, S1: the overlays take the least they can at each size; at 1440 the whole key is on its one line.
      for (const [w, h, t] of [[1440, 900, 1], [1440, 900, 1.3], [1024, 768, 1], [1024, 768, 1.3]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.evaluate((x) => { document.documentElement.style.fontSize = x === 1 ? '' : `${x * 100}%`; }, t);
        const o = await overlays(page, `the thirty-act show at ${w}×${h} at ${t * 100}%`);
        if (w === 1440) assert.equal(o.rest, 0, `${w} at ${t * 100}%: every entry of the key on its one line`);
        console.log(`FX4b S1, the thirty-act show at ${w}×${h} at ${t * 100}%: ${JSON.stringify(o)}`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await page.setViewportSize({ width: 1440, height: 900 });

      // The transport: Space plays and pauses this show's rehearsal; Enter and Ctrl Enter on the timeline send nothing.
      let from = sent.length;
      await page.locator('[data-timeline] [data-scroller]').focus();
      await page.keyboard.press('Space');
      await within(page, 'mine()?.rehearsal?.show === \'almanac\' && mine().rehearsal.clock.playin', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.show === 'almanac' && window.glowstack.mine().rehearsal.clock.playing === true));
      assert.deepEqual(await keyNow(), keyAt, 'the key while the show plays is the key at its start (T28)');
      await page.keyboard.press('Space');
      await within(page, 'mine()?.rehearsal?.clock.playing === false', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.clock.playing === false));
      const at = (await rehearsal()).clock.at;
      await within(page, 'Math.abs(Number(document.querySelector(\'[data-playhead]\')?.getAttribut', page.waitForFunction((t) => Math.abs(Number(document.querySelector('[data-playhead]')?.getAttribute('aria-valuenow')) - t) < 0.11, at));
      await page.keyboard.press('Enter');
      await page.keyboard.press('Control+Enter');
      assert.deepEqual(names(from), ['rehearse', 'rehearse']);
      assert.equal((await view('almanac')).draft, false, 'rehearsing makes no copy');
      // FX4, T56: at the end of a show that holds, the transport offers Play, which starts the show again. Sought to its
      // very end and played there, it is at its end at once (nothing waits on the clock).
      {
        const len = (await view('almanac')).length;
        // FX4, T7: the rows scrolled a little, a click on the ruler and the playhead's keys leave them where they are.
        const rowsAt = () => page.evaluate(() => document.querySelector('[data-scroller]').scrollTop);
        await page.evaluate(() => { document.querySelector('[data-scroller]').scrollTop = 30; });
        const top = await rowsAt();
        assert.ok(top > 0, 'the rows can scroll');
        const rb = await page.locator('[data-ruler]').boundingBox();
        await page.mouse.click(rb.x + rb.width / 3, rb.y + rb.height / 2);
        assert.equal(await rowsAt(), top, 'a click on the ruler does not scroll the rows');
        assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-playhead')), true, 'and the keyboard is on the playhead');
        // Review 2, R2-M3: the end set by one acknowledged seek, sent as a control sends it; the playhead's key read apart,
        // from the position the editor has drawn, so a press never works from a moment the page has not committed.
        await page.evaluate((l) => window.glowstack.send('rehearse', { show: 'almanac', at: l }), len);
        await within(page, 'sought to the end', page.waitForFunction((l) => window.glowstack.mine()?.rehearsal?.clock.at >= l - 0.05, len, { timeout: 0 }));
        await within(page, 'the playhead drawn at the end', page.waitForFunction((l) => Math.abs(Number(document.querySelector('[data-playhead]')?.getAttribute('aria-valuenow')) - l) < 0.11, len, { timeout: 0 }));
        // The playhead's key, from that drawn end: one press, its own request ten seconds back.
        const k0 = sent.length;
        await page.locator('[data-playhead]').focus();
        await page.keyboard.press('Shift+ArrowLeft');
        await until(async () => sent.slice(k0).some((c) => c.name === 'rehearse' && Math.abs(c.body.at - (len - 10)) < 0.11), 'the key sends ten seconds back from the drawn end');
        await within(page, 'the key answered', page.waitForFunction((l) => Math.abs(window.glowstack.mine()?.rehearsal?.clock.at - (l - 10)) < 0.11, len, { timeout: 0 }));
        // Back to the end by the same one seek, the keyboard still on the playhead (Space plays from there).
        await page.evaluate((l) => window.glowstack.send('rehearse', { show: 'almanac', at: l }), len);
        await within(page, 'at the end again', page.waitForFunction((l) => window.glowstack.mine()?.rehearsal?.clock.at >= l - 0.05, len, { timeout: 0 }));
        assert.equal(await rowsAt(), top, 'the playhead\'s keys do not scroll the rows (T7)');
        assert.equal(await transportW(), transportAt, 'at the last act, the transport as wide as at the first (T45)');
        await page.keyboard.press('Space');
        await within(page, 'playing, held at its end', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.clock.playing === true, null, { timeout: 0 }));
        const playBtn = page.locator('[data-transport]').getByRole('button', { name: 'Play', exact: true });
        await within(page, 'the button says Play at the end', playBtn.waitFor({ timeout: 0 }));
        // WP21 (a whole-file run met it by chance): held at its end, the clock is sent again with every change to this
        // screen's topic, its since the server's now; a pong read late by a busy page puts the page's estimate of the
        // server's time behind. Forced: a ping, the page busy for a second, a change that sends the clock again, and the
        // page busy two more, so the pong and then the clock are read late. The button stays Play throughout; with the end counted from since, it
        // said Pause and the press paused.
        const sinceWas = (await rehearsal()).clock.since;
        await page.evaluate(() => {
          window.__labels = [];
          const t = document.querySelector('[data-transport]');
          new MutationObserver(() => window.__labels.push([...t.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent).join('|'))).observe(t, { subtree: true, childList: true, attributes: true, characterData: true });
          // A page that stays busy: six tasks of 800 ms in a row, so every pong is read late and the estimate stays
          // behind; the change that sends the clock again goes in the second.
          window.__chain = 0;
          const busy = (n) => setTimeout(() => {
            const t0 = performance.now();
            if (n === 1) void window.glowstack.send('rehearse', { show: 'almanac', loop: false });
            while (performance.now() - t0 < 800);
            window.__chain = n + 1;
            if (n < 5) busy(n + 1);
          }, 0);
          window.glowstack.pingNow();
          busy(0);
        });
        await within(page, 'the busy tasks run', page.waitForFunction(() => window.__chain === 6, null, { timeout: 0 }));
        await within(page, 'the clock sent again', page.waitForFunction((was) => { const c = window.glowstack.mine()?.rehearsal?.clock; return c && c.since !== was; }, sinceWas, { timeout: 0 }));
        await within(page, 'a pong after the busy page', page.waitForFunction(() => window.glowstack.stamp()?.ago < 400, null, { timeout: 0 }));
        const labels = await page.evaluate(() => window.__labels);
        assert.ok(!labels.some((l) => /\bPause\b/.test(l)), `held at its end, the transport never says Pause: ${JSON.stringify([...new Set(labels)])}`);
        from = sent.length;
        await playBtn.click();
        await until(async () => sent.length > from, 'the press sent');
        assert.deepEqual([names(from), sent.at(-1)?.body.at, sent.at(-1)?.body.play], [['rehearse'], 0, true], 'Play at the end starts the show again');
        // Review 1, M7: restarted is read from what stays true for minutes, not a passing moment: the clock playing and
        // no longer held at the show's end. What the button draws is read apart: Pause, the show playing again.
        await within(page, 'started again: playing, away from its end', page.waitForFunction((l) => { const c = window.glowstack.mine()?.rehearsal?.clock; return c?.playing === true && c.at < l - 5; }, len, { timeout: 0 }));
        await within(page, 'the button says Pause again', page.locator('[data-transport]').getByRole('button', { name: 'Pause', exact: true }).waitFor({ timeout: 0 }));
        await page.keyboard.press('Space');
        await within(page, 'paused again', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.clock.playing === false, null, { timeout: 0 }));
        await page.evaluate(() => { const sc = document.querySelector('[data-scroller]'); sc.scrollTop = 0; sc.scrollLeft = 0; });
      }
      // FX4, T18: each cue's spoken name says its row; a skip link before the timeline goes past it.
      assert.match(await page.locator('[data-show-part=cue]').first().getAttribute('aria-label'), /, on (Everything|[A-Z][\w ]+)$/, 'a cue says its row');
      await page.locator('[data-skip-timeline]').focus();
      assert.ok((await page.locator('[data-skip-timeline]').boundingBox()).x >= 0, 'the skip link is seen when the keyboard is on it');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-after-timeline')), true, 'and goes past the timeline');
      // FX4, T39, T51, T11: the ruler's last label whole; a cue at 0:00 has its whole start handle beside the names; every
      // cue's extent is drawn whatever its look.
      {
        const startCue = page.locator('[data-cue-box][data-at-start] [data-show-part=cue]').first();
        await startCue.click();
        const got = await page.evaluate(() => {
          const sc = document.querySelector('[data-scroller]').getBoundingClientRect();
          const end = document.querySelector('[data-tick-end]')?.getBoundingClientRect();
          const names = document.querySelector('[data-row-name]').getBoundingClientRect().right;
          const h = document.querySelector('[data-cue-box][data-at-start] [data-edge=start], [data-cue-box][data-at-start] [class*=hStart]')?.getBoundingClientRect();
          const brackets = [...document.querySelectorAll('[data-cue-box]')].every((e) => getComputedStyle(e, '::after').content !== 'none' && getComputedStyle(e, '::after').borderBottomStyle === 'solid');
          return { end: !!end && end.right <= sc.right + 0.5 && end.left >= sc.left, handle: !!h && h.left >= names - 0.5, brackets };
        });
        assert.deepEqual(got, { end: true, handle: true, brackets: true }, 'the last label, the 0:00 handle, every cue\'s extent');
        await page.keyboard.press('Escape');
      }
      // FX4, T33: zooming keeps the chosen cue where it was on the screen, in and back out.
      {
        const c = page.locator('[data-show-part=cue]').nth(12);
        await c.click();
        const xOf = async () => (await page.locator(`[data-cue-box="${await c.getAttribute('data-cue')}"]`).boundingBox()).x;
        const x0 = await xOf();
        const pps0 = await page.locator('[data-timeline]').getAttribute('data-pps');
        await page.getByRole('button', { name: 'Zoom the timeline in' }).click();
        await within(page, 'zoomed in', page.waitForFunction((p) => document.querySelector('[data-timeline]')?.getAttribute('data-pps') !== p, pps0, { timeout: 0 }));
        assert.ok(Math.abs((await xOf()) - x0) <= 2, `the chosen cue where it was, zoomed in: ${x0} then ${await xOf()}`);
        await page.getByRole('button', { name: 'Zoom the timeline out' }).click();
        await within(page, 'zoomed out again', page.waitForFunction((p) => document.querySelector('[data-timeline]')?.getAttribute('data-pps') === p, pps0, { timeout: 0 }));
        assert.ok(Math.abs((await xOf()) - x0) <= 2, `and zoomed out again: ${x0} then ${await xOf()}`);
        // Four steps in, so the cues are wide enough for a name to move along them; back out after.
        for (let k = 0; k < 4; k++) {
          const p = await page.locator('[data-timeline]').getAttribute('data-pps');
          await page.getByRole('button', { name: 'Zoom the timeline in' }).click();
          await within(page, 'zoomed in a step', page.waitForFunction((q) => document.querySelector('[data-timeline]')?.getAttribute('data-pps') !== q, p, { timeout: 0 }));
        }
        // FX4, T44: a cue scrolled partly under the row names keeps its name beside them, fitted to the part in view.
        const under = await page.evaluate(() => {
          const sc = document.querySelector('[data-scroller]');
          const names = document.querySelector('[data-row-name]').getBoundingClientRect().right;
          const long = [...document.querySelectorAll('[data-cue-box]')].filter((e) => e.querySelector('[data-plate]')).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
          if (!long) return null;
          sc.scrollLeft += long.getBoundingClientRect().left - names + 30;
          return long.getAttribute('data-cue-box');
        });
        assert.ok(under, 'a long cue to scroll under the names');
        await within(page, 'its name beside the names', page.waitForFunction((k) => {
          const names = document.querySelector('[data-row-name]').getBoundingClientRect().right;
          const box = document.querySelector(`[data-cue-box="${k}"]`).getBoundingClientRect();
          const plate = document.querySelector(`[data-cue-box="${k}"] [data-plate]`)?.getBoundingClientRect();
          return !!plate && box.left < names - 20 && plate.left >= names - 0.5 && plate.right <= box.right + 0.5;
        }, under, { timeout: 0 }), 5000).catch(async () => assert.fail(`its name beside the names: ${JSON.stringify(await page.evaluate((k) => ({ names: document.querySelector('[data-row-name]').getBoundingClientRect().right, box: [document.querySelector(`[data-cue-box="${k}"]`).getBoundingClientRect().left, document.querySelector(`[data-cue-box="${k}"]`).getBoundingClientRect().right], plate: [document.querySelector(`[data-cue-box="${k}"] [data-plate]`)?.getBoundingClientRect().left, document.querySelector(`[data-cue-box="${k}"] [data-plate]`)?.getBoundingClientRect().right] }), under))}`));
        await page.evaluate(() => { document.querySelector('[data-scroller]').scrollLeft = 0; });
        for (let k = 0; k < 4; k++) await page.getByRole('button', { name: 'Zoom the timeline out' }).click();
        await within(page, 'back to the whole show', page.waitForFunction((p) => document.querySelector('[data-timeline]')?.getAttribute('data-pps') === p, pps0, { timeout: 0 }));
        await page.keyboard.press('Escape');
        await page.evaluate(() => { const sc = document.querySelector('[data-scroller]'); sc.scrollTop = 0; sc.scrollLeft = 0; });
      }

      // A drag as the first change: one command, naming the show and the base shown, and it makes the draft.
      from = sent.length;
      const cue = page.locator('[data-show-part=cue]').first();
      const key = await cue.getAttribute('data-cue');
      const was = (await view('almanac')).cues.find((c) => c.key === key);
      const base = (await view('almanac')).version;
      const pps = Number(await page.locator('[data-timeline]').getAttribute('data-pps'));
      const b = await cue.boundingBox();
      // The drag is held across waits: inside a live hold, so no scheduling can end the press (review 1, M7).
      await paused(page, async () => {
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 4 });
        await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2, { steps: 4 });
        assert.deepEqual(names(from), [], 'nothing is sent while the cue is dragged');
        await page.mouse.up();
        await within(page, 'mine()?.editing?.shows?.some((v) => v.show === \'almanac\' && v.draft)', page.waitForFunction(() => window.glowstack.mine()?.editing?.shows?.some((v) => v.show === 'almanac' && v.draft)));
      }, { live: true });
      assert.deepEqual(names(from), ['show.cue.change']);
      assert.equal(sent.at(-1).body.show, 'almanac');
      assert.equal(sent.at(-1).body.base, base, 'the first change names the base the screen showed');
      assert.equal((await view('almanac')).cues.find((c) => c.key === key).at, Math.round((was.at + 80 / pps) * 10) / 10, 'moved by what was dragged');
      // Its keys, on the cue: Right moves it a second; Ctrl Z is the editor's undo; Delete takes it out.
      from = sent.length;
      let v = await versions();
      await page.locator(`[data-show-part=cue][data-cue="${key}"]`).focus();
      await page.keyboard.press('ArrowRight');
      await within(page, 'the change answered', changedFrom(v));
      v = await versions();
      await page.keyboard.press('Control+z');
      await within(page, 'the change answered', changedFrom(v));
      v = await versions();
      await page.locator(`[data-show-part=cue][data-cue="${key}"]`).focus();
      await page.keyboard.press('Delete');
      await within(page, 'the change answered', changedFrom(v));
      assert.deepEqual(names(from), ['show.cue.change', 'show.undo', 'show.cue.remove']);
      assert.equal((await view('almanac')).cues.some((c) => c.key === key), false, 'Delete on the cue took it out');
      // The scrub: a press on the ruler and a move send the rehearsal's moments, the last at the release.
      from = sent.length;
      const ruler = await page.locator('[data-ruler]').boundingBox();
      // The scrub, held: inside a live hold (review 1, M7).
      await paused(page, async () => {
        await page.mouse.move(ruler.x + 200, ruler.y + ruler.height / 2);
        await page.mouse.down();
        await page.mouse.move(ruler.x + 320, ruler.y + ruler.height / 2, { steps: 6 });
        await page.mouse.up();
      }, { live: true });
      const left = (await page.locator('[data-row]').first().boundingBox()).x;
      const end = Math.round((ruler.x + 320 - left) / pps * 10) / 10;
      await within(page, 'mine()?.rehearsal?.clock.at === t, end', page.waitForFunction((t) => window.glowstack.mine()?.rehearsal?.clock.at === t, end));
      assert.ok(names(from).length >= 2 && names(from).every((n) => n === 'rehearse'), `the scrub sent ${names(from)}`);
      assert.equal(sent.at(-1).body.at, end, 'the last sent is the release');

      // Review 1, M3: Escape during a cue's drag ends the drag (the owner's first rule of Escape): its release sends nothing.
      {
        from = sent.length;
        const c = page.locator('[data-show-part=cue]').nth(1);
        const k = await c.getAttribute('data-cue');
        const at0 = (await view('almanac')).cues.find((x) => x.key === k).at;
        await c.scrollIntoViewIfNeeded();
        const r = await c.boundingBox();
        // The drag Escape ends, held across a wait: inside a live hold (review 1, M7).
        await paused(page, async () => {
          await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
          await page.mouse.down();
          await page.mouse.move(r.x + r.width / 2 + 60, r.y + r.height / 2, { steps: 4 });
          await within(page, '[data-cue-box="${k}"][data-moving] on the page', page.waitForSelector(`[data-cue-box="${k}"][data-moving]`));
          await page.keyboard.press('Escape');
          assert.equal(await page.locator(`[data-cue-box="${k}"][data-moving]`).count(), 0, 'Escape ended the drag at once');
          await page.mouse.move(r.x + r.width / 2 + 90, r.y + r.height / 2, { steps: 2 });
          await page.mouse.up();
        }, { live: true });
        // A command that went would be named by now: the next press is answered after it, in order.
        await page.locator('[data-show-part=cue]').first().focus();
        v = await versions();
        await page.keyboard.press('ArrowRight');
        await within(page, 'the change answered', changedFrom(v));
        assert.deepEqual(names(from), ['show.cue.change'], 'Escape ended the drag: only the key that came after was sent');
        assert.equal((await view('almanac')).cues.find((x) => x.key === k).at, at0, 'the dragged cue did not move');
      }
      // Review 1, M4: a held arrow belongs to the cue it went down on: focus moved to another cue, its repeats do nothing.
      {
        from = sent.length;
        const [a, bb] = [page.locator('[data-show-part=cue]').nth(2), page.locator('[data-show-part=cue]').nth(3)];
        const kb = await bb.getAttribute('data-cue');
        const bAt = (await view('almanac')).cues.find((x) => x.key === kb).at;
        // The arrow held across a wait for its answer: inside a live hold (review 1, M7).
        await paused(page, async () => {
          await a.focus();
          v = await versions();
          await page.keyboard.down('ArrowRight');
          await within(page, 'the change answered', changedFrom(v));
          await bb.focus();
          await page.keyboard.down('ArrowRight'); // a repeat: the key is held
          await page.keyboard.down('ArrowRight');
          await page.keyboard.up('ArrowRight');
        }, { live: true });
        v = await versions();
        await page.keyboard.press('ArrowRight');
        await within(page, 'the change answered', changedFrom(v));
        assert.deepEqual(names(from), ['show.cue.change', 'show.cue.change'], 'the first press on A and the fresh press on B; no repeat');
        assert.equal((await view('almanac')).cues.find((x) => x.key === kb).at, Math.round((bAt + 1) * 10) / 10, 'B moved once');
        // Review 2, S3: a hold the keyboard left stays over even when it comes back. A held on A, the keyboard to B and
        // back, a repeat: nothing. The fresh press after it is the second change, so a repeat sent would be the third.
        from = sent.length;
        const ka = await a.getAttribute('data-cue');
        const aAt = (await view('almanac')).cues.find((x) => x.key === ka).at;
        // The arrow held across a wait and two moves of the keyboard: inside a live hold (review 1, M7).
        await paused(page, async () => {
          await a.focus();
          v = await versions();
          await page.keyboard.down('ArrowRight');
          await within(page, 'the change answered', changedFrom(v));
          await bb.focus();
          await a.focus();
          await page.keyboard.down('ArrowRight'); // a repeat, back on A
          await page.keyboard.up('ArrowRight');
        }, { live: true });
        v = await versions();
        await page.keyboard.press('ArrowRight');
        await within(page, 'the change answered', changedFrom(v));
        assert.deepEqual(names(from), ['show.cue.change', 'show.cue.change'], 'the first press and the fresh one; no repeat after the keyboard came back');
        assert.equal((await view('almanac')).cues.find((x) => x.key === ka).at, Math.round((aAt + 2) * 10) / 10, 'A moved twice, not three times');
      }
      // WP20b: a cue's own brightness, from its panel: a step of the strip is one change of that cue (its own sender),
      // drawn in the view, and Ctrl Z takes it back on the one list.
      {
        from = sent.length;
        const c0 = page.locator('[data-show-part=cue]').nth(1);
        const k0 = await c0.getAttribute('data-cue');
        await c0.click();
        const strip = page.locator('[data-cue-brightness] input[type=range]');
        await within(page, 'strip shown', strip.waitFor());
        v = await versions();
        await strip.focus();
        await page.keyboard.press('Shift+ArrowLeft');
        await within(page, 'the change answered', changedFrom(v));
        assert.deepEqual(names(from), ['show.cue.change'], 'one change');
        assert.deepEqual([sent.at(-1).body.cue, sent.at(-1).body.brightness], [k0, 0.9], 'of that cue, its brightness');
        assert.equal((await view('almanac')).cues.find((x) => x.key === k0).brightness, 0.9);
        v = await versions();
        await page.keyboard.press('Control+z');
        await within(page, 'the change answered', changedFrom(v));
        assert.equal((await view('almanac')).cues.find((x) => x.key === k0).brightness, 1, 'undone on the one list');
        // FX2 review 2, B1: the cue's brightness is the draft's, this session's own (decision 32): steps shown before
        // their answers are not ended by another hand's write of anything else. Every answer held, the clock stopped:
        // five steps shown, an unrelated write of a dimmer arrives, the next key steps from the fifth.
        const heldCue = await commandAnswer(page, 'show.cue.change', { hold: true }, { times: 0 });
        try {
          await paused(page, async () => {
            await strip.focus();
            for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
            await within(page, 'the first step at the server, its answer held', heldCue.arrived);
            await within(page, 'five steps shown', until(async () => (await strip.inputValue()) === '95', 'the strip at 95'));
            const dim = await fetch(`${gs.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: 'shed', level: 0.32 }) });
            const at = (await dim.json()).v;
            await within(page, "the unrelated write's state arrived", page.waitForFunction((x) => window.glowstack.v() >= x, at));
            assert.equal(await strip.inputValue(), '95', "an unrelated write ends nothing of this screen's own value");
            await page.keyboard.press('ArrowLeft');
            await within(page, 'the next key steps from 95', until(async () => (await strip.inputValue()) === '94', 'the strip at 94'));
            await within(page, 'the held answers', heldCue.release());
          }, { live: true });
        } finally {
          heldCue.stop();
        }
        await within(page, 'the draft holds the step from 95', until(async () => (await view('almanac')).cues.find((x) => x.key === k0).brightness === 0.94, 'the cue at 94%'));
        assert.equal(sent.filter((c) => c.name === 'show.cue.change').at(-1)?.body.brightness, 0.94, 'the last change sent is 94%');
        await fetch(`${gs.url}/api/ui/v1/do/dimmer.set`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zone: 'shed', level: 1 }) });
        // FX4, review 1, N1 (decision 36): one adjustment, one step. The arrow held for three steps, the keyboard away and
        // back, held for two more: every change carries its adjustment's group, and one Ctrl Z takes back the second whole.
        {
          from = sent.length;
          const bri = async () => (await view('almanac')).cues.find((x) => x.key === k0).brightness;
          await paused(page, async () => {
            await strip.focus();
            await page.keyboard.down('ArrowLeft');
            await page.keyboard.down('ArrowLeft');
            await page.keyboard.down('ArrowLeft');
            await page.keyboard.up('ArrowLeft');
            await within(page, 'three steps', until(async () => Math.abs((await bri()) - 0.91) < 1e-6, 'the cue at 91%'));
            await page.locator('[data-show-part=cue]').nth(1).focus();
            await strip.focus();
            await page.keyboard.down('ArrowLeft');
            await page.keyboard.down('ArrowLeft');
            await page.keyboard.up('ArrowLeft');
            await within(page, 'two more', until(async () => Math.abs((await bri()) - 0.89) < 1e-6, 'the cue at 89%'));
          }, { live: true });
          const groups = sent.slice(from).filter((c) => c.name === 'show.cue.change').map((c) => c.body.group ?? null);
          // The sender paces a hold's steps (one in flight, the newest waiting), so a hold is one or more changes; every
          // one carries its adjustment's group, the first hold's one group and the second's another, never interleaved.
          const runs = groups.filter((g, i) => i === 0 || g !== groups[i - 1]);
          assert.ok(groups.length >= 2 && groups.every(Boolean) && runs.length === 2 && runs[0] !== runs[1], `two adjustments, each its own group: ${JSON.stringify(groups)}`);
          v = await versions();
          await page.keyboard.press('Control+z');
          await within(page, 'one undo', changedFrom(v));
          assert.ok(Math.abs((await bri()) - 0.91) < 1e-6, `one Undo takes back the second adjustment whole: ${await bri()}`);
        }
        await page.keyboard.press('Escape');
      }
      // FX4, T3: a typed time is applied by any way of leaving its field. A new length typed and Tab: one change of that
      // cue, its length on the wire and in the show, which is changed; then typed again and another cue clicked: the
      // change names the cue it was typed for, not the one arrived at.
      {
        const c1 = page.locator('[data-show-part=cue]').nth(2);
        const c2 = page.locator('[data-show-part=cue]').nth(4);
        const [k1, k2] = [await c1.getAttribute('data-cue'), await c2.getAttribute('data-cue')];
        await c1.click();
        const lasts = page.getByRole('textbox', { name: 'Lasts', exact: true });
        await within(page, 'the cue\'s Lasts', lasts.waitFor({ timeout: 0 }));
        const was = (await view('almanac')).cues.find((c) => c.key === k1);
        const want = Math.round(was.for > 0 ? was.for : was.end - was.at) + 2;
        from = sent.length;
        v = await versions();
        await lasts.fill(String(want));
        await page.keyboard.press('Tab');
        await within(page, 'Tab applied it', changedFrom(v));
        assert.deepEqual(names(from), ['show.cue.change'], 'Tab applied it: one change');
        assert.deepEqual([sent.at(-1).body.cue, sent.at(-1).body.for], [k1, want], 'of that cue, its length');
        assert.equal((await view('almanac')).cues.find((c) => c.key === k1).for, want, 'the cue has it');
        assert.equal((await view('almanac')).unsaved, true, 'and the show is changed, not saved');
        from = sent.length;
        v = await versions();
        await c1.click();
        await lasts.fill(String(want + 1));
        await c2.click();
        await within(page, 'leaving by another cue applied it', changedFrom(v));
        assert.deepEqual(names(from).filter((n) => n === 'show.cue.change'), ['show.cue.change']);
        assert.deepEqual([sent.at(-1).body.cue, sent.at(-1).body.for], [k1, want + 1], 'to the cue it was typed for, not the one arrived at');
        assert.notEqual(k1, k2);
        // FX4, T25: a cue's end set directly, its length changed by it, one change.
        const c2now = (await view('almanac')).cues.find((c) => c.key === k2);
        from = sent.length;
        v = await versions();
        const endsAt = page.getByRole('textbox', { name: 'Ends at', exact: true });
        await endsAt.fill(String(Math.round(c2now.end) + 1));
        await page.keyboard.press('Enter');
        await within(page, 'Ends at applied', changedFrom(v));
        assert.deepEqual([names(from), sent.at(-1).body.cue, sent.at(-1).body.for], [['show.cue.change'], k2, Math.round((Math.round(c2now.end) + 1 - c2now.at) * 10) / 10], 'its length, from the end set');
        // FX4, T24: Escape undoes one thing, the innermost first: the typing, then the choice.
        await lasts.fill('99');
        await page.keyboard.press('Escape');
        assert.notEqual(await lasts.inputValue(), '99', 'the typing put back');
        assert.equal(await page.locator('[data-show-part=cue][aria-pressed=true]').count(), 1, 'and the cue still chosen');
        await page.keyboard.press('Escape');
        await within(page, 'the choice let go', page.locator('[data-show-part=cue][aria-pressed=true]').waitFor({ state: 'detached', timeout: 0 }));
      }
      // Review 1, S2: a look's drag ended any way but a drop on a row sends nothing: Escape (a dragend with no drop), a
      // drop outside every row, and a drop while the link is lost.
      {
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, '[data-panel=looks] [data-look] on the page', page.waitForSelector('[data-panel=looks] [data-look]'));
        from = sent.length;
        const drag = (where, drop) => page.evaluate(([w, d]) => {
          const item = document.querySelector('[data-panel=looks] [data-look]');
          const dt = new DataTransfer();
          dt.setData('application/x-glowstack-look', item.getAttribute('data-look'));
          item.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
          const target = document.querySelector(w);
          const r = target.getBoundingClientRect();
          const at = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + r.height / 2 };
          target.dispatchEvent(new DragEvent('dragover', at));
          if (d) target.dispatchEvent(new DragEvent('drop', at));
          item.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
        }, [where, drop]);
        // FX4, T15: a look dragged over a row marks that row and shows the moment it would start at; gone on leaving.
        await page.evaluate(() => {
          const item = document.querySelector('[data-panel=looks] [data-look]');
          const dt = new DataTransfer();
          dt.setData('application/x-glowstack-look', item.getAttribute('data-look'));
          window.__t15 = { item, dt };
          item.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
          const r = document.querySelector('[data-row=shed]').getBoundingClientRect();
          document.querySelector('[data-row=shed]').dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 120, clientY: r.top + r.height / 2 }));
        });
        await within(page, 'the row under the look marked', page.locator('[data-row=shed][data-drop-over]').waitFor({ timeout: 0 }));
        assert.match(await page.locator('[data-drop-at]').innerText(), /^\d+:\d\d\.\d$/, 'and the moment it would start at');
        await page.evaluate(() => window.__t15.item.dispatchEvent(new DragEvent('dragend', { dataTransfer: window.__t15.dt, bubbles: true })));
        await within(page, 'both gone once the drag ends', page.locator('[data-drop-at]').waitFor({ state: 'detached', timeout: 0 }));
        assert.equal(await page.locator('[data-drop-over]').count(), 0, 'no row marked');
        await drag('[data-row=shed]', false);
        await drag('[data-ruler]', true);
        await link.down();
        await within(page, 'document.querySelector(\'[data-gate]\')?.getAttribute(\'data-live\') !== \'', page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') !== 'true'));
        await drag('[data-row=shed]', true);
        link.up();
        await live(page);
        const n = (await view('almanac')).cues.length;
        await drag('[data-row=shed]', true);
        await within(page, 'mine()?.editing?.shows?.find((x) => x.show === \'almanac\')?.cues.length', page.waitForFunction((m) => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.cues.length === m + 1, n));
        assert.deepEqual(names(from), ['show.cue.add'], 'only the drop on a row, live, sent its cue');
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
      }
      assert.equal(names().filter((x) => HOUSE.includes(x)).length, 0, 'nothing of the house was sent');
      assert.equal((await layers()).length, before, 'the house is as it was');

      // What is left behind changes nobody's picture: in the studio, with almanac changed and its rehearsal paused here,
      // the studio's pictures watch the house's frames, not a rehearsal.
      await page.getByRole('link', { name: 'The house' }).click();
      await within(page, '[data-studio]:not([data-loading]) on the page', page.waitForSelector('[data-studio]:not([data-loading])'));
      await within(page, 'frames()?.show === \'house\'', page.waitForFunction(() => window.glowstack.frames()?.show === 'house'));
      assert.equal(await page.locator('[data-studio] [data-house]').getAttribute('data-show'), 'house');
      // FX4, T32: the editor's bar, with nothing to undo, was the studio's height.
      assert.equal(barAt, await bar(), 'the editor\'s top bar is the studio\'s height');

      // A show inside a show: opened by navigation (nothing sent), changed, undone across both shows on one list, and
      // saved with its outer show in one Save.
      await goto(page, `${gs.url}/v2/shows/night-market`);
      await within(page, '[data-cue-box] on the page', page.waitForSelector('[data-cue-box]'));
      // FX4b, TB2 (in place of FX4's T9, which grew the timeline at the frame's cost): the frame does not give; the rows
      // that do not fit go on under the window's foot, the scroller scrolls to them, and d-show's fade at its foot
      // says there is more. Scrolled to the end, every row is reached.
      {
        const rows = await page.evaluate(() => {
          const scroller = document.querySelector('[data-scroller]');
          const sc = scroller.getBoundingClientRect();
          const fade = document.querySelector('[data-rows-fade]')?.getBoundingClientRect();
          const seen = () => [...document.querySelectorAll('[data-row-name]')].map((e) => { const r = e.getBoundingClientRect(); return r.top >= sc.top - 0.5 && r.bottom <= sc.bottom + 0.5; });
          const first = seen();
          const more = first.some((x) => !x);
          const fadeAtFoot = !!fade && Math.abs(fade.bottom - sc.bottom) < 1.5;
          scroller.scrollTop = scroller.scrollHeight;
          const after = seen();
          scroller.scrollTop = 0;
          return { n: first.length, more, fadeAtFoot, scrolls: scroller.scrollHeight > scroller.clientHeight + 1, lastReached: after.at(-1) };
        });
        assert.ok(rows.n > 0 && (!rows.more || (rows.scrolls && rows.fadeAtFoot && rows.lastReached)), `the rows under the window's foot: scrolled to, with the fade: ${JSON.stringify(rows)}`);
        // T6, T8, T40: the panel's foot is outside what scrolls, under the show's panel and under Looks alike; "At its
        // end" is one line, each of its options one line.
        // The whole foot (data-put-show) inside the panel, in view, outside what scrolls, with Put on in it; and the body
        // above it of a usable height (review 1, M4: the foot read whole, not one button).
        const foot = () => footFits(page);
        assert.equal(await foot(), true, 'Put on in the foot, in view, outside what scrolls');
        const ends = await page.locator('[data-panel=show] [role=radio]').evaluateAll((els) => els.slice(0, 3).map((e) => [e.textContent?.trim(), Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().height)]));
        assert.equal(new Set(ends.map(([, t]) => t)).size, 1, `"At its end" on one line: ${JSON.stringify(ends)}`);
        assert.ok(ends.every(([, , h]) => h <= ends[0][2] + 0.5) && ends[0][2] < 44, `each option one line: ${JSON.stringify(ends)}`);
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, 'Looks open', page.locator('[data-panel=looks]').waitFor({ timeout: 0 }));
        assert.equal(await foot(), true, 'and with Looks open, the foot still there (T4, T21)');
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
      }
      // Review 1, M5: a show inside a show is named once on its plate, inside its cue, at both widths.
      const plates = () => page.evaluate(() => [...document.querySelectorAll('[data-cue-box]')].map((e) => {
        const r = e.getBoundingClientRect();
        const p = e.querySelector('[data-plate]');
        const q = p?.getBoundingClientRect();
        // FX4b, TB28 (choice 9): its plate starts inside its cue and runs over no other cue.
        const others = [...document.querySelectorAll('[data-cue-box]')].filter((o) => o !== e).map((o) => o.getBoundingClientRect());
        return { key: e.getAttribute('data-cue-box'), text: p?.textContent ?? null, inside: !q || (q.left >= r.left - 0.5 && !others.some((o) => q.left < o.right - 0.5 && o.left < q.right - 0.5 && q.top < o.bottom - 0.5 && o.top < q.bottom - 0.5)) };
      }));
      for (const [w, h] of [[1440, 900], [1024, 768]]) {
        await page.setViewportSize({ width: w, height: h });
        await within(page, 'document.documentElement.clientWidth === width, w', page.waitForFunction((width) => document.documentElement.clientWidth === width, w));
        const ps = await plates();
        assert.deepEqual(ps.filter((p) => !p.inside).map((p) => p.key), [], `${w}×${h}: a plate leaves its cue`);
        assert.ok(ps.every((p) => p.text === null || (p.text.match(/a show/g) ?? []).length <= 1), `${w}×${h}: "a show" said once: ${ps.map((p) => p.text)}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      from = sent.length;
      const outerCue = page.locator('[data-show-part=cue][data-show-cue]').first();
      const outerKey = await outerCue.getAttribute('data-cue');
      const innerId = (await view('night-market')).cues.find((c) => c.key === outerKey).pattern;
      v = await versions();
      await outerCue.focus();
      await page.keyboard.press('ArrowRight'); // the outer show changed: its copy
      await within(page, 'the change answered', changedFrom(v));
      await outerCue.click();
      assert.equal(await page.locator('[data-cue-brightness]').count(), 1, 'a show\'s cue has its brightness too (WP20b)');
      // Its block made ten seconds shorter than the show inside (its end handle, Shift for ten seconds), so the show
      // around moves on before the show inside ends (review 2, S5).
      v = await versions();
      await page.locator('[data-show-part=handle][data-edge=end]').focus();
      await page.keyboard.press('Shift+ArrowLeft');
      await within(page, 'the change answered', changedFrom(v));
      await outerCue.press('Enter'); // opens the show inside, from this cue
      await within(page, 'the address: (u) => u.pathname.endsWith(`/shows/${innerId}`) && u.searchP', page.waitForURL((u) => u.pathname.endsWith(`/shows/${innerId}`) && u.searchParams.get('in') === `night-market:${outerKey}`));
      await within(page, '[data-around] [data-opened] on the page', page.waitForSelector('[data-around] [data-opened]'));
      assert.equal(await page.locator('[data-around] [data-opened]').getAttribute('data-around-cue'), outerKey, 'the row The show around: the cue it was opened from');
      // Review 2, S5: the row is the one the opened cue plays in, its cues alone, named for it; where that block is
      // shorter than the show inside, the inner timeline marks where the show around moves on, the cues after it quiet.
      {
        const siteDoc = await (await fetch(`${gs.url}/api/ui/v1/site`)).json();
        const outer = await view('night-market');
        const opened = outer.cues.find((c) => c.key === outerKey);
        const want = outer.cues.filter((c) => rowOf(siteDoc, c.place) === rowOf(siteDoc, opened.place)).map((c) => c.key).sort();
        const drawn = (await page.locator('[data-around] [data-around-cue]').evaluateAll((els) => els.map((e) => e.getAttribute('data-around-cue')))).sort();
        assert.deepEqual(drawn, want, 'the row the opened cue plays in, its cues alone');
        assert.match(await page.locator('[data-around-row]').innerText(), /^.+, in Night market$/, 'named for its row');
        // FX4, T30: the row's label is read whole, never cut, at this width and at 1024 px.
        for (const width of [1440, 1024]) {
          await page.setViewportSize({ width, height: 900 });
          assert.equal(await page.locator('[data-around-row]').evaluate((e) => e.scrollWidth <= e.clientWidth + 0.5 && e.scrollHeight <= e.clientHeight + 0.5), true, `${width} px: the strip's row label whole`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        // FX4, T31: in this show's Looks, the show around (which contains it) is disabled, its reason in its own row.
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        const outerRow = page.locator('[data-panel=looks] [data-look="night-market"]');
        for (let k = 0; k < 80 && !(await outerRow.count()); k++) await page.locator('[data-panel=looks] [data-look]').last().scrollIntoViewIfNeeded();
        await outerRow.scrollIntoViewIfNeeded();
        assert.match(await outerRow.innerText(), /It contains this show/, 'its reason with its row');
        assert.equal(await outerRow.evaluate((li) => {
          const at = [...li.querySelectorAll('*')].find((e) => e.children.length === 0 && /It contains this show/.test(e.textContent ?? ''));
          const row = li.querySelector('[data-try] button, [data-try] [role=button], [data-try] a');
          return !!at && !!row && row.contains(at);
        }), true, 'inside the row itself, not a line under it');
        const next = await outerRow.evaluate((li) => li.nextElementSibling?.textContent ?? '');
        assert.ok(!/It contains this show/.test(next), 'and not in the row after it');
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        const inner = await view(innerId);
        const span = spanOf(outer.length, outer.cues.map((c) => ({ key: c.key, name: c.name, at: c.at, end: c.end, fadeIn: 0, fadeOut: 0, place: c.place })), []);
        const at = movesOnOf(opened, span, inner.length);
        assert.notEqual(at, null, 'the block made shorter than the show inside');
        assert.equal(await page.locator('[data-moves-on]').count(), 1, `the line where the show around moves on (${at})`);
        {
          assert.equal(Number(await page.locator('[data-moves-on]').getAttribute('data-moves-on')), at);
          const quiet = (await page.locator('[data-cue-box][data-quiet]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cue-box')))).sort();
          assert.deepEqual(quiet, inner.cues.filter((c) => c.at >= at - 1e-9).map((c) => c.key).sort(), 'the cues after it quiet');
          assert.match(await page.locator('[data-around-moves-on]').innerText(), /^Moves on at /);
        }
      }
      await within(page, 'frames()?.of === id, innerId', page.waitForFunction((id) => window.glowstack.frames()?.of === id, innerId));
      // A cue of the inner show that starts after 0:00, so a step back moves it.
      const innerKey = (await view(innerId)).cues.find((c) => c.at >= 1).key;
      const innerCue = page.locator(`[data-show-part=cue][data-cue="${innerKey}"]`);
      v = await versions();
      await innerCue.focus();
      await page.keyboard.press('ArrowLeft'); // the inner show changed: its own copy
      await within(page, 'the change answered', changedFrom(v));
      assert.deepEqual(names(from), ['show.cue.change', 'show.cue.change', 'show.cue.change'], 'opening sent nothing (the outer cue: a step and its end; then the inner cue: a step)');
      assert.deepEqual([sent.at(-2).body.show, sent.at(-1).body.show], ['night-market', innerId]);
      // One undo list, across both shows: the inner change, then the outer, with the keyboard inside.
      from = sent.length;
      v = await versions();
      await page.keyboard.press('Control+z');
      await within(page, 'the change answered', changedFrom(v));
      assert.equal((await editing()).offers['night-market'].undo.show, 'night-market', 'the next step back offered, for the show opened, is the outer show\'s');
      // FX4, T2; FX11: the editor's Undo and Redo have no control, only their keys; the top bar's line says what a key
      // did, and a step of the show around says which show it changed; the view does not change.
      const editorSaid = () => page.evaluate(() => document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? null);
      const editorSays = (re, what) => within(page, `the editor's line says ${what}`, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? ''), re.source, { timeout: 0 }));
      assert.equal(await page.locator('[data-editor-undo] button, [data-editor-undo] a').count(), 0, 'no Undo or Redo control in the editor\'s top bar');
      assert.equal(await page.locator('header').getByRole('button', { name: /^(Undo|Redo|Nothing to)/ }).count(), 0, 'nor anywhere in the bar');
      const inInner = (await view(innerId)).version;
      const here = page.url();
      v = await versions();
      await page.locator('[data-scroller]').focus();
      await page.keyboard.press('Control+z');
      await within(page, 'the change answered', changedFrom(v));
      await editorSays(/^Undone in Night market: /, 'that it was undone in the show around');
      assert.equal(page.url(), here, 'the view did not change');
      assert.equal((await view(innerId)).version, inInner, 'nor the show in view');
      assert.deepEqual(names(from), ['show.undo', 'show.undo']);
      const { within: w, step, expect } = sent.at(-1).body;
      assert.deepEqual([w, /^step-/.test(step), expect], ['night-market', true, undefined], 'naming the show opened and the offered step, never the old expect');
      // FX4, T32: the line is one line in the bar, which keeps its height, at 1440 px and at 1024 px; cut, its tip
      // says it whole.
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await within(page, `the bar at ${width} px as it was`, page.waitForFunction((h) => document.querySelector('header')?.getBoundingClientRect().height === h, barAt, { timeout: 0 }));
        const line = await page.evaluate(() => { const e = document.querySelector('[data-editor-undo] [data-step-words]'); return { shown: e?.textContent ?? '', h: Math.round(e?.getBoundingClientRect().height ?? 0), tip: document.querySelector('[data-editor-undo] [data-step-full]')?.textContent ?? null }; });
        assert.ok(line.h <= 32, `${width} px: one line: ${JSON.stringify(line)}`);
        assert.match(line.shown, /^Undone in /, `${width} px: led by its verb: ${JSON.stringify(line)}`);
        if (line.shown !== (await editorSaid())) assert.equal(line.tip, await editorSaid(), `${width} px: cut, its tip says it whole`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      // FX4, review 1, M2: Ctrl Shift Z on the timeline puts that step back and says so; Ctrl Z takes it back again and
      // says so; in a text field both are the field's own, nothing sent.
      {
        await page.locator('[data-scroller]').focus();
        from = sent.length;
        v = await versions();
        await page.keyboard.press('Control+Shift+z');
        await within(page, 'Ctrl Shift Z: redone', changedFrom(v));
        await editorSays(/^Redone in Night market: /, 'the redo');
        v = await versions();
        await page.keyboard.press('Control+z');
        await within(page, 'Ctrl Z: undone', changedFrom(v));
        await editorSays(/^Undone in Night market: /, 'the undo again');
        assert.deepEqual(names(from), ['show.redo', 'show.undo'], 'one redo and one undo, by the keys');
        assert.equal(page.url(), here, 'the view did not change');
        await page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true }).focus();
        from = sent.length;
        await page.keyboard.press('Control+Shift+z');
        await page.keyboard.press('Control+y');
        await page.keyboard.press('Control+z');
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
        assert.deepEqual(names(from).filter((n) => /^show\.(undo|redo)$/.test(n)), [], "in a text field the keys are the field's own");
        await page.locator('[data-scroller]').focus(); // not Escape: in an empty field it backs out of the show inside
      }
      // Changed again, inside and out; Put on waits for Save, which keeps both in one write.
      v = await versions();
      await innerCue.focus();
      await page.keyboard.press('ArrowLeft');
      await within(page, 'the change answered', changedFrom(v));
      assert.equal((await view(innerId)).changed, true, 'the inner show is changed');
      // Review 2, S1: inside a show, from 1440 to 900 px and then 130% text, the trail is measured again each time: the
      // current name stays in its bar and clear of Undo.
      const clear = (at) => within(page, `the trail measured again at ${at}: its current name in its bar, clear of Undo`, page.waitForFunction(() => {
        const t = document.querySelector('nav [aria-current=page]')?.getBoundingClientRect();
        const nav = document.querySelector('nav [aria-current=page]')?.closest('nav')?.getBoundingClientRect();
        const undo = document.querySelector('[data-editor-undo]')?.getBoundingClientRect();
        return !!t && !!nav && !!undo && t.right <= nav.right + 0.5 && (t.right <= undo.left + 0.5 || t.left >= undo.right - 0.5);
      }, null, { timeout: 0 }));
      await clear('1440 px');
      await page.setViewportSize({ width: 900, height: 800 });
      await clear('900 px');
      await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
      await clear('900 px and 130% text');
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await page.setViewportSize({ width: 1440, height: 900 });
      await clear('1440 px again');
      // Review 3, M1, inside a show: a step of the show inside, its answer held, and then backed out (nothing chosen,
      // Escape): the outer show's Save waits for it, and says why; answered, it can be pressed.
      await paused(page, async () => {
        const held = await commandAnswer(page, 'show.cue.change', { hold: true });
        await innerCue.focus();
        await page.keyboard.press('ArrowLeft');
        await held.arrived;
        await page.keyboard.press('Escape'); // back out to the show around
        await within(page, 'backed out to the show around', page.waitForURL((u) => u.pathname.endsWith('/shows/night-market') && !u.searchParams.get('in'), { timeout: 0 }));
        const outerSave = page.locator('[data-save] button', { hasText: /^Save / });
        await within(page, 'the show around\'s Save', outerSave.waitFor({ timeout: 0 }));
        assert.ok(await outerSave.isDisabled(), 'the show around\'s Save waits for the step left inside');
        assert.match(await page.locator('[data-panel=show]').innerText(), /Your last change is still on its way/);
        await held.release();
      }, { live: true });
      await within(page, 'the show around\'s Save, the step answered', page.waitForFunction(() => [...document.querySelectorAll('[data-save] button')].find((b) => /^Save /.test(b.textContent ?? ''))?.disabled === false, null, { timeout: 0 }));
      // Review 2, M1: Save never gets ahead of this screen's own last change. The outer cue's step is held unanswered
      // (the server has it; its answer has not come): Save and Save as wait, saying why, and the form's Enter sends
      // nothing; once it is answered, Save keeps the step with the rest.
      const outerAt = (await view('night-market')).cues.find((c) => c.key === outerKey).at;
      const saveBtn = page.locator('[data-save] button', { hasText: /^Save / });
      // From the press to the release with the page's clock stopped, so the step stays unanswered however long the
      // read takes (the harness's rule for a held answer).
      await paused(page, async () => {
        const step = await commandAnswer(page, 'show.cue.change', { hold: true });
        await page.locator(`[data-show-part=cue][data-cue="${outerKey}"]`).focus();
        await page.keyboard.press('ArrowRight');
        await step.arrived;
        await page.keyboard.press('Escape');
        await within(page, 'saveBtn shown', saveBtn.waitFor());
        from = sent.length;
        assert.ok(await saveBtn.isDisabled(), 'Save waits while the step is unanswered');
        assert.ok(await page.getByRole('button', { name: 'Save as a new show…' }).isDisabled(), 'and Save as a new show');
        assert.equal((await page.locator('[data-panel=show]').innerText()).match(/Your last change is still on its way/g)?.length, 1, 'said once, why');
        await page.keyboard.press('Control+s'); // Ctrl S presses Save (FX4, T21): it must wait too
        // The press found the step still on its way (the foot marks a press that had to wait).
        await within(page, 'Ctrl S\'s press waiting', page.waitForSelector('[data-save][data-waited]', { timeout: 0 }));
        assert.deepEqual(names(from), [], 'nothing saved while the step is on its way');
        await step.release();
      }, { live: true });
      await within(page, '[...document.querySelectorAll(\'[data-save] button\')].find((b) => /^Sav', page.waitForFunction(() => [...document.querySelectorAll('[data-save] button')].find((b) => /^Save /.test(b.textContent ?? ''))?.disabled === false, null, { timeout: 5000 }));
      // FX4b, TB8: a Put on that waits is one quiet line in its place, not a disabled button with a paragraph under it.
      assert.equal(await page.getByRole('button', { name: 'Put the show on the house' }).count(), 0, 'Put on waits while shows have changes: no button');
      assert.equal(await page.locator('[data-put-show] [data-put-why]').count(), 1, 'its one quiet line');
      from = sent.length;
      assert.match(await saveBtn.innerText(), /^Save Night market and /);
      await saveBtn.click();
      // The two shows of this closure kept; almanac's copy, changed above and outside it, is left as it was.
      await within(page, '!(mine()?.editing?.shows ?? []).some((x) => ids.includes(x.show) && x.', page.waitForFunction((ids) => !(window.glowstack.mine()?.editing?.shows ?? []).some((x) => ids.includes(x.show) && x.unsaved), ['night-market', innerId]));
      assert.equal((await view('almanac')).unsaved, true, 'a changed show outside the closure is not saved with it');
      assert.deepEqual(names(from), ['show.save']);
      assert.deepEqual(sent.at(-1).body.expect.map((e) => e.show).sort(), ['night-market', innerId].sort(), 'Save named both changed shows');
      assert.equal(sent.at(-1).body.show, 'night-market');
      assert.equal((await view('night-market')).cues.find((c) => c.key === outerKey).at, Math.round((outerAt + 1) * 10) / 10, 'the step held during the wait is kept');
      await within(page, 'e.getByRole(\'button\', { name: \'Put the show on the house\' }) shown', page.getByRole('button', { name: 'Put the show on the house' }).waitFor());
      await within(page, '!document.querySelector(\'[data-put-show] button\')?.disabled', page.waitForFunction(() => !document.querySelector('[data-put-show] button')?.disabled));
      assert.equal((await layers()).length, before, 'saving changes no light');

      // Review 3, M1: a cue's pattern setting stepped twice, the first answer held and the second end queued behind it;
      // the cue let go (Escape), so its panel and its setting's sender's control go. Save still waits for both, saying
      // why, and the form's Enter sends nothing; both answered, Save keeps the second value (the reviewer's sequence).
      {
        await goto(page, `${gs.url}/v2/shows/night-market-act-1`);
        await within(page, 'the show\'s timeline', page.waitForSelector('[data-cue-box]', { timeout: 0 }));
        const lanterns = page.locator('[data-show-part=cue][aria-label^="lanterns, on "]');
        await lanterns.click();
        const slider = page.locator('[data-cue-settings] input[type=range]').first();
        await within(page, 'the lanterns cue\'s first slider', slider.waitFor({ timeout: 0 }));
        const key = await lanterns.getAttribute('data-cue');
        const saveBtn = page.locator('[data-save] button', { hasText: /^Save / });
        from = sent.length;
        await paused(page, async () => {
          const first = await commandAnswer(page, 'show.cue.change', { hold: true });
          await slider.focus();
          await page.keyboard.press('ArrowRight');
          await first.arrived;
          await page.keyboard.press('ArrowRight'); // a second completed change, queued behind the first
          await page.keyboard.press('Escape'); // the cue let go: its settings and their sender's control go
          await within(page, 'the show\'s own panel', saveBtn.waitFor({ timeout: 0 }));
          assert.ok(await saveBtn.isDisabled(), 'Save waits for the settings of a cue let go');
          assert.match(await page.locator('[data-panel=show]').innerText(), /Your last change is still on its way/);
          await page.keyboard.press('Control+s'); // Ctrl S presses Save (FX4, T21): it must wait too
          await within(page, 'Ctrl S\'s press waiting', page.waitForSelector('[data-save][data-waited]', { timeout: 0 }));
          assert.deepEqual(names(from).filter((n) => n === 'show.save'), [], 'nothing saved while the settings are on their way');
            await first.release();
        }, { live: true });
        await within(page, 'both changes sent and answered', page.waitForFunction(() => [...document.querySelectorAll('[data-save] button')].find((b) => /^Save /.test(b.textContent ?? ''))?.disabled === false, null, { timeout: 0 }));
        const changes = sent.slice(from).filter((c) => c.name === 'show.cue.change');
        assert.equal(changes.length, 2, 'the two steps');
        const [k, second] = Object.entries(changes[1].body.settings)[0];
        await saveBtn.click();
        await within(page, 'saved', page.waitForFunction(() => !(window.glowstack.mine()?.editing?.shows ?? []).some((x) => x.show === 'night-market-act-1' && x.unsaved), null, { timeout: 0 }));
        assert.deepEqual(names(from).filter((n) => n !== 'rehearse'), ['show.cue.change', 'show.cue.change', 'show.save'], 'Save after both');
        assert.deepEqual((await view('night-market-act-1')).cues.find((c) => c.key === key).settings[k], second, 'the second value is kept');
      }
      // FX4, review 2, R2-M4 (decision 36): a held key on a cue's pattern setting is one step. The lanterns cue's first
      // slider held three steps, the keyboard away and back, held two more: each change carries its adjustment's group
      // (one per hold, never interleaved), and one Ctrl Z takes back the second hold whole.
      {
        const lanterns = page.locator('[data-show-part=cue][aria-label^="lanterns, on "]');
        const key = await lanterns.getAttribute('data-cue');
        if (!(await page.locator(`[data-show-part=cue][data-cue="${key}"][aria-pressed=true]`).count())) await lanterns.click();
        const slider = page.locator('[data-cue-settings] input[type=range]').first();
        await within(page, "the lanterns cue's first slider", slider.waitFor({ timeout: 0 }));
        from = sent.length;
        const value = () => slider.inputValue();
        let afterFirst = '';
        await paused(page, async () => {
          await slider.focus();
          for (let i = 0; i < 3; i++) await page.keyboard.down('ArrowRight');
          await page.keyboard.up('ArrowRight');
          await until(async () => names(from).filter((n) => n === 'show.cue.change').length >= 1, 'the first hold sent');
          // The draft holding the first hold's last value sent: the slider's value then is the first hold's end.
          await until(async () => {
            const last = sent.filter((c) => c.name === 'show.cue.change').at(-1).body.settings;
            const [k, v] = Object.entries(last)[0];
            return JSON.stringify((await view('night-market-act-1')).cues.find((c) => c.key === key).settings[k]) === JSON.stringify(v);
          }, 'the first hold in the draft');
          afterFirst = await value();
          await lanterns.focus();
          await slider.focus();
          for (let i = 0; i < 2; i++) await page.keyboard.down('ArrowRight');
          await page.keyboard.up('ArrowRight');
        }, { live: true });
        await until(async () => {
          const changes = sent.slice(from).filter((c) => c.name === 'show.cue.change');
          if (changes.length < 2) return false;
          const [k, v] = Object.entries(changes.at(-1).body.settings)[0];
          return JSON.stringify((await view('night-market-act-1')).cues.find((c) => c.key === key).settings[k]) === JSON.stringify(v);
        }, 'the second hold in the draft');
        const groups = sent.slice(from).filter((c) => c.name === 'show.cue.change').map((c) => c.body.group ?? null);
        const runs = groups.filter((g, i) => i === 0 || g !== groups[i - 1]);
        assert.ok(groups.length >= 2 && groups.every(Boolean) && runs.length === 2 && runs[0] !== runs[1], `two adjustments of a pattern setting, each its own group: ${JSON.stringify(groups)}`);
        const v0 = await versions();
        await page.keyboard.press('Control+z');
        await within(page, 'one undo', changedFrom(v0));
        await until(async () => (await value()) === afterFirst, `one Undo takes back the second hold whole, to ${afterFirst}`);
      }

      // Review 2, S4: a show opened inside one that is not there is its own state: what is gone is said once, in the
      // foot, and Put on and Save as wait; nothing is put on or saved for the show in view in its place.
      from = sent.length;
      await goto(page, `${gs.url}/v2/shows/${innerId}?in=no-such-show:c1`);
      await within(page, 'the foot saying the show opened is gone', page.locator('[data-put-show]', { hasText: /no-such-show, the show you opened, is not in the library any more/ }).waitFor({ timeout: 0 }));
      assert.equal(await page.getByRole('button', { name: 'Put the show on the house' }).count(), 0, 'Put on waits: its quiet line, no button');
      assert.ok(await page.getByRole('button', { name: 'Save as a new show…' }).isDisabled(), 'Save as waits');
      assert.equal((await page.locator('[data-show-editor]').innerText()).match(/is not in the library any more/g)?.length, 1, 'said once');
      assert.deepEqual(names(from), [], 'nothing sent');

      // Job O4: a new show, two cues, rehearsed, saved, put on the house, undone; from the studio, by its New show (M6).
      await goto(page, `${gs.url}/v2/`);
      await page.getByRole('button', { name: 'New show', exact: true }).click();
      await within(page, 'the address: /\\/shows\\/(%3A|:)new$/', page.waitForURL(/\/shows\/(%3A|:)new$/));
      await within(page, '[data-show-editor][data-show=":new"] on the page', page.waitForSelector('[data-show-editor][data-show=":new"]'));
      from = sent.length;
      await within(page, '[data-panel=looks] [data-look] on the page', page.waitForSelector('[data-panel=looks] [data-look]'));
      assert.deepEqual(names(from), [], 'a new show sends nothing until its first change');
      // FX4, T22: the timeline's scale is the one it opened with, a cue added or not: never squeezed by what the show holds.
      const ppsNow = async () => Number(await page.locator('[data-timeline]').getAttribute('data-pps'));
      const ppsAt = await ppsNow();
      // FX4, T50: the empty-state box has no row's divider through it: it is drawn over the rows (which carry the
      // dividers) on an opaque ground. (It lets the pointer through, so it is read by its drawing, not by a hit.)
      assert.equal(await page.evaluate(() => {
        const box = document.querySelector('[data-timeline] [class*=empty]');
        if (!box) return false;
        const cs = getComputedStyle(box);
        const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(cs.backgroundColor)?.[1];
        const row = document.querySelector('[data-row]');
        const rowZ = row ? Number(getComputedStyle(row).zIndex) || 0 : 0;
        return (alpha === undefined ? cs.backgroundColor !== 'transparent' : Number(alpha) === 1) && Number(cs.zIndex) > rowZ;
      }), true, 'no divider through the empty-state box');
      // FX4, T42: the chip rows' scroll buttons say what they bring into view.
      const arrows = await page.locator('[data-panel=looks]').evaluate((p) => [...p.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? '').filter((n) => /^(More|Earlier) /.test(n)));
      assert.ok(arrows.length > 0 && arrows.every((n) => /^(More|Earlier) (filters|rows)$/.test(n)), `the scroll buttons: ${JSON.stringify(arrows)}`);
      const look = page.locator('[data-panel=looks] [data-look]');
      await look.nth(0).locator('button, [role=button]').first().press('Enter');
      await within(page, 'mine()?.editing?.shows?.find((x) => x.show === \':new\')?.cues.length ==', page.waitForFunction(() => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === ':new')?.cues.length === 1));
      assert.equal(sent.at(-1).body.show, ':new');
      // FX4, review 1, M5: the second look is dropped into the empty room after the first cue, on the shed's row, at
      // about 0:26 of the minute the timeline opened with: the rows and the drop reach as far as the scale shown.
      {
        const target = await page.evaluate(() => {
          const row = document.querySelector('[data-row=shed]').getBoundingClientRect();
          const pps = Number(document.querySelector('[data-timeline]').getAttribute('data-pps'));
          const origin = document.querySelector('[data-row=shed]').getBoundingClientRect().left;
          return { x: origin + 26 * pps, y: row.top + row.height / 2, inRow: origin + 26 * pps < row.right };
        });
        assert.ok(target.inRow, 'the shed\'s row reaches 0:26');
        from = sent.length;
        await page.evaluate(({ x, y }) => {
          const item = document.querySelectorAll('[data-panel=looks] [data-look]')[2];
          const dt = new DataTransfer();
          dt.setData('application/x-glowstack-look', item.getAttribute('data-look'));
          item.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
          const at = document.elementFromPoint(x, y);
          const ev = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y };
          at.dispatchEvent(new DragEvent('dragover', ev));
          at.dispatchEvent(new DragEvent('drop', ev));
          item.dispatchEvent(new DragEvent('dragend', { dataTransfer: dt, bubbles: true }));
        }, target);
        await within(page, 'the second cue, dropped', page.waitForFunction(() => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === ':new')?.cues.length === 2, null, { timeout: 0 }));
        const second = (await view(':new')).cues[1];
        assert.deepEqual([names(from), second.place, Math.abs(second.at - 26) <= 1], [['show.cue.add'], site.zones.find((z) => z.id === 'shed').place, true], `one cue added, on the shed's row, at about 0:26: ${second.at}`);
      }
      assert.equal(await ppsNow(), ppsAt, 'two cues added, the scale as it opened (T22)');
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await within(page, 'mine()?.rehearsal?.show === \':new\' && mine().rehearsal.clock.playing =', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.show === ':new' && window.glowstack.mine().rehearsal.clock.playing === true));
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await within(page, 'mine()?.rehearsal?.clock.playing === false', page.waitForFunction(() => window.glowstack.mine()?.rehearsal?.clock.playing === false));
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.keyboard.press('Escape'); // the newest cue is chosen: Escape lets it go, and the panel is the show's own
      // FX4, T5: a new show has one name; the foot's Save keeps it under that name.
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Lantern trial');
      await page.keyboard.press('Tab');
      await within(page, 'the foot\'s Save, named for the show', page.locator('[data-save] button', { hasText: 'Save Lantern trial' }).waitFor({ timeout: 0 }));
      await page.locator('[data-save] button', { hasText: 'Save Lantern trial' }).click();
      await within(page, 'the address: /\\/shows\\/lantern-trial$/', page.waitForURL(/\/shows\/lantern-trial$/));
      await within(page, 'shows()?.shows?.some((x) => x.show === \'lantern-trial\')', page.waitForFunction(() => window.glowstack.shows()?.shows?.some((x) => x.show === 'lantern-trial')));
      await within(page, '!document.querySelector(\'[data-put-show] button\')?.disabled', page.waitForFunction(() => !document.querySelector('[data-put-show] button')?.disabled));
      assert.equal((await layers()).length, before, 'saving changes no light');
      assert.equal(names().filter((x) => HOUSE.includes(x)).length, 0, 'nothing of the house was sent before Put on');
      from = sent.length;
      await page.getByRole('button', { name: 'Put the show on the house' }).click();
      await within(page, 'async (n) => (await (await fetch(\'/api/v1/layers\')).json()).layers.len', page.waitForFunction(async (n) => (await (await fetch('/api/v1/layers')).json()).layers.length === n, before + 1));
      assert.deepEqual(names(from), ['show.put_on']);
      assert.equal(sent.at(-1).body.show, 'lantern-trial');
      assert.ok((await layers()).some((l) => l.effect === 'lantern-trial'), 'the saved show is on the house');
      // FX4, T1 and T20: the press is answered where it was made, and the editor says, from the house, that the show
      // is on: the status region names it and its place, the foot's line is there, a second press sends nothing, and
      // Take it off takes it off (the house's take-off), the line going with it.
      await within(page, 'the status region saying it went on', page.locator('[data-put-said]', { hasText: /^Put Lantern trial on the house, on / }).waitFor({ timeout: 0 }));
      // FX4b review 1, M1, M3: read once the house's measure of it has come; with looks under it, the statement is short
      // and what it covers is said once beside it; with none, the long form.
      await within(page, 'the house\'s measure of it', page.locator('[data-put-show][data-measured]').waitFor({ timeout: 0 }));
      if (await page.locator('[data-put-show] [data-over]').count()) {
        assert.match(await page.locator('[data-on-house] p').innerText(), /^Lantern trial is on the house, on [^.]+\.$/, 'the foot\'s line, from the house');
        assert.match(await page.locator('[data-put-show] [data-over]').innerText(), /^It covers \d+ looks?\.$/, 'what it covers, once');
      } else assert.match(await page.locator('[data-on-house] p').innerText(), /^Lantern trial is on the house, on .*These pictures are still the rehearsal\./, 'the foot\'s line, from the house');
      const putOn = page.getByRole('button', { name: 'Put the show on the house' });
      // FX4b, TB8: on the house as saved, the foot says so once, with Take it off on its line, and offers no second copy.
      assert.equal(await putOn.count(), 0, 'not offered for a second copy');
      assert.equal((await page.locator('[data-put-show]').innerText()).match(/Lantern trial is on the house/g)?.length, 1, 'said once');
      assert.deepEqual(names(from), ['show.put_on'], 'one show.put_on on the wire');
      from = sent.length;
      await page.locator('[data-on-house]').getByRole('button', { name: 'Take it off' }).click();
      await within(page, 'taken off: the house as it was', page.waitForFunction(async (n) => (await (await fetch('/api/v1/layers')).json()).layers.length === n, before, { timeout: 0 }));
      assert.deepEqual(names(from), ['look.take_off'], 'the house\'s take-off');
      await within(page, 'the line gone', page.locator('[data-on-house]').waitFor({ state: 'detached', timeout: 0 }));
      await within(page, 'Put on offered again', putOn.waitFor({ timeout: 0 }));
      assert.ok(await putOn.isEnabled(), 'and Put on is offered again');
      // The take-off is on the house's undo list: the studio's Ctrl Z puts it back, and again takes the show off (FX11:
      // the keys; each pressed once the line has said the one before, its answer in).
      await page.getByRole('link', { name: 'The house' }).click();
      await within(page, 'the studio, its step offered', page.waitForFunction(() => document.querySelector('[data-studio]:not([data-loading])') && document.querySelector('header [data-house-steps]') && window.glowstack.mine()?.undo_step, null, { timeout: 0 }));
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await page.keyboard.press('Control+z');
      // Read by the show itself on the house, not by a count the busy looks' own ends can also meet (review 1).
      await within(page, 'the take-off undone', page.waitForFunction(async () => (await (await fetch('/api/v1/layers')).json()).layers.some((l) => l.effect === 'lantern-trial'), null, { timeout: 0 }));
      await within(page, 'the line says it', page.waitForFunction(() => /^Undone: /.test(document.querySelector('header [data-house-steps] [role="status"]')?.textContent ?? ''), null, { timeout: 0 }));
      await page.keyboard.press('Control+z');
      await within(page, 'the put on undone', page.waitForFunction(async () => !(await (await fetch('/api/v1/layers')).json()).layers.some((l) => l.effect === 'lantern-trial'), null, { timeout: 0 }));

      // FX4, review 1, M3: the line never says which saved version is older. Lantern trial (v1) put on; changed and saved
      // (v2); a second screen takes v1 off and puts v2 on; this screen's Undo in the studio takes its save back, the
      // library at v1 and this screen keeping v2's changes unsaved: the house has the newer version. The line says "a
      // different saved version" and that the pictures are this screen's changes; thrown away, the version saved now.
      {
        const layersNow = (n) => (async (k) => (await (await fetch('/api/v1/layers')).json()).layers.length === k);
        const saved = async () => (await page.evaluate(() => window.glowstack.shows()?.shows?.find((x) => x.show === 'lantern-trial')?.saved?.version ?? null));
        await goto(page, `${gs.url}/v2/shows/lantern-trial`);
        await within(page, 'Lantern trial drawn', page.waitForSelector('[data-show-editor][data-show="lantern-trial"]', { timeout: 0 }));
        await live(page);
        // What the house has of it now, whatever came before: off first, and counted from there.
        if (await page.locator('[data-on-house]').count()) {
          await page.locator('[data-on-house]').getByRole('button', { name: 'Take it off' }).click();
          await within(page, 'Lantern trial off first', page.locator('[data-on-house]').waitFor({ state: 'detached', timeout: 0 }));
        }
        const base = (await layers()).length;
        await page.getByRole('button', { name: 'Put the show on the house' }).click();
        await within(page, 'v1 on the house', page.waitForFunction(layersNow(), base + 1, { timeout: 0 }));
        const v1 = await saved();
        const speeds = page.locator('[data-panel=show]').getByRole('radio');
        const options = await speeds.evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label') ?? e.textContent, e.getAttribute('aria-checked') === 'true' || e.checked]));
        await speeds.nth(options.findLastIndex(([label, on]) => /×$/.test(label ?? '') && !on)).click();
        await within(page, 'the change made', page.locator('[data-save] button').waitFor({ timeout: 0 }));
        await page.locator('[data-save] button').click();
        await within(page, 'v2 saved', page.waitForFunction((v) => window.glowstack.shows()?.shows?.find((x) => x.show === 'lantern-trial')?.saved?.version !== v, v1, { timeout: 0 }));
        const v2 = await saved();
        const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const b = await ctxB.newPage();
        await goto(b, `${gs.url}/v2/shows/lantern-trial`);
        await live(b);
        await within(b, 'B: the line, v1 on the house', b.locator('[data-on-house]').waitFor({ timeout: 0 }));
        await b.locator('[data-on-house]').getByRole('button', { name: 'Take it off' }).click();
        await within(b, 'B: v1 off', b.waitForFunction(layersNow(), base, { timeout: 0 }));
        await b.getByRole('button', { name: 'Put the show on the house' }).click();
        await within(b, 'B: v2 on', b.waitForFunction(layersNow(), base + 1, { timeout: 0 }));
        await ctxB.close();
        await page.getByRole('link', { name: 'The house' }).click();
        await within(page, '[data-studio]:not([data-loading]) on the page', page.waitForSelector('[data-studio]:not([data-loading])'));
        // The studio's Ctrl Z of this screen's save: the library no longer has v2 (it takes the save back, decision 32).
        await within(page, 'the save offered', page.waitForFunction(() => /^Lantern trial saved/.test(window.glowstack.mine()?.undo_full ?? window.glowstack.mine()?.undo_label ?? ''), null, { timeout: 0 }));
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.keyboard.press('Control+z');
        await within(page, 'the save taken back', page.waitForFunction((v) => !!document.querySelector('dialog[open]') || window.glowstack.shows()?.shows?.find((x) => x.show === 'lantern-trial')?.saved?.version !== v, v2, { timeout: 0 }));
        if (await page.locator('dialog[open]').count()) await page.locator('dialog[open] button').last().click();
        await within(page, 'the library without v2', page.waitForFunction((v) => window.glowstack.shows()?.shows?.find((x) => x.show === 'lantern-trial')?.saved?.version !== v, v2, { timeout: 0 }));
        await goto(page, `${gs.url}/v2/shows/lantern-trial`);
        const line = page.locator('[data-on-house]');
        await within(page, 'A: the line', line.waitFor({ timeout: 0 }));
        const said = await line.locator('p').innerText();
        // With Put on beside it the statement is its short form (FX4b, TB8; review 1, M1): still "different", never which.
        assert.match(said, /^A different saved version is on\.$/, `the house newer, this screen's changes not saved: ${said}`);
        assert.ok(!/before|earlier|older|new one/.test(said), 'never which is older');
        // Review 1, M4: this is the foot's longest state (Save, the house's line with Take it off, Put on held with its
        // reason): the whole foot fits, the body keeps its room, at 1440 x 900 and 1024 x 768.
        for (const [width, height] of [[1440, 900], [1024, 768]]) {
          await page.setViewportSize({ width, height });
          await within(page, `${width} px: the whole foot and a usable body`, page.waitForFunction(() => document.querySelector('[data-on-house]') !== null, null, { timeout: 0 }));
          assert.equal(await footFits(page), true, `${width} px: the whole foot in the panel, the body usable, no button broken`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.locator('[data-panel=show]').getByRole('button', { name: /^Throw away/ }).click();
        // Thrown away: Put on is offered beside the different version, and says it goes on top of it, which shows again
        // when this one is taken off (FX4b review 1, M4).
        // Its words as drawn (innerText): the count's tip, with the names, is not drawn until hovered or focused.
        await within(page, 'thrown away: Put on beside the different version', page.waitForFunction(() => /^(Goes on top of it( and \d+ looks?)?; taking this one off shows it again|Over it( and \d+ looks?)?; taken off, it shows again)\.$/.test(document.querySelector('[data-put-show] [data-over]')?.innerText ?? ''), null, { timeout: 0 }));
        await line.getByRole('button', { name: 'Take it off' }).click();
        await within(page, 'taken off again', page.waitForFunction(layersNow(), base, { timeout: 0 }));
        await goto(page, `${gs.url}/v2/`);
        await within(page, 'back in the studio', page.waitForSelector('[data-studio]:not([data-loading])', { timeout: 0 }));
      }

      // Review 2, M2: a show saved as "New" is a saved show like any other, at its own address, never the creation
      // slot's: saved, it opens with its cue; opened again by its address and from the studio's Looks, it is that show.
      await page.getByRole('button', { name: 'New show', exact: true }).click();
      await within(page, '[data-show-editor][data-show=":new"] on the page', page.waitForSelector('[data-show-editor][data-show=":new"]'));
      await within(page, '[data-panel=looks] [data-look] on the page', page.waitForSelector('[data-panel=looks] [data-look]'));
      await page.locator('[data-panel=looks] [data-look]').nth(1).locator('button, [role=button]').first().press('Enter');
      await within(page, 'mine()?.editing?.shows?.find((x) => x.show === \':new\')?.cues.length ==', page.waitForFunction(() => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === ':new')?.cues.length === 1));
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.keyboard.press('Escape');
      // FX4, T5: a new show has one name; the foot's Save keeps it under that name.
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill('New');
      await page.keyboard.press('Tab');
      await within(page, 'the foot\'s Save, named for the show', page.locator('[data-save] button', { hasText: 'Save New' }).waitFor({ timeout: 0 }));
      await page.locator('[data-save] button', { hasText: 'Save New' }).click();
      await within(page, 'the address: /\\/shows\\/new$/', page.waitForURL(/\/shows\/new$/));
      await within(page, 'shows()?.shows?.some((x) => x.show === \'new\' && x.name === \'New\')', page.waitForFunction(() => window.glowstack.shows()?.shows?.some((x) => x.show === 'new' && x.name === 'New')));
      const saved = await page.evaluate(() => window.glowstack.shows().shows.find((x) => x.show === 'new'));
      assert.equal(saved.cues.length, 1, 'kept with its cue');
      const opensNew = async (how) => {
        await within(page, `${how}: the editor on the saved show called New (not the creation slot)`, page.waitForSelector('[data-show-editor][data-show="new"]', { timeout: 0 }));
        // Its cues as saved, by name (this screen's copy and the library's view key a cue each their own way).
        const want = saved.cues.map((c) => c.name).join();
        const drawn = () => page.evaluate(() => ({ cues: [...document.querySelectorAll('[data-timeline] [data-cue-box]')].map((e) => e.getAttribute('aria-label') ?? e.textContent), editor: document.querySelector('[data-show-editor]')?.getAttribute('data-show') }));
        await within(page, `${how}: its cues drawn`, page.waitForFunction((k) => document.querySelectorAll('[data-timeline] [data-cue-box]').length === k, saved.cues.length, { timeout: 0 }), 10000)
          .catch(async (e) => assert.fail(`${how}: the show New's ${saved.cues.length} cue(s) not drawn within 10 s: ${JSON.stringify(await drawn())} (${e.message})`));
        assert.equal((await page.evaluate(() => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'new') ?? window.glowstack.shows()?.shows?.find((x) => x.show === 'new'))).cues.map((c) => c.name).join(), want, `${how}: its cues`);
        assert.equal(await page.locator('[data-panel=show] [data-panel-title]').innerText(), 'New', `${how}: the show called New`);
      };
      await opensNew('saved');
      // FX4, T12: after the save the page's heading may have the focus; it stays hidden, drawing nothing over the chip.
      assert.equal(await page.evaluate(() => { const r = document.querySelector('[data-show-editor] [data-heading]')?.getBoundingClientRect(); return !!r && r.right <= 0; }), true, 'the heading, focused or not, out of sight');
      await goto(page, `${gs.url}/v2/shows/new`);
      await opensNew('opened by its address');
      await goto(page, `${gs.url}/v2/`);
      // FX4, T19: its row in the studio's Looks tries it on like any look. A show saved in this session has no look of
      // its own, so the row names it by its pattern (app/lookRef.ts); named by a look id it was refused ("There is no
      // look new.").
      {
        const row = page.locator('[data-panel=looks] [data-look="new"]');
        for (let k = 0; k < 60 && !(await row.count()); k++) await page.locator('[data-panel=looks] [data-look]').last().scrollIntoViewIfNeeded();
        from = sent.length;
        await row.locator('button, [role=button]').first().click();
        await within(page, 'New tried on from its row', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).some((l) => l.pattern === 'new'), null, { timeout: 0 }));
        assert.deepEqual([names(from), sent.at(-1).body.pattern, sent.at(-1).body.look], [['tryon.start'], 'new', undefined], 'one tryon.start, by its pattern');
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await within(page, 'the try-on discarded', page.waitForFunction(() => (window.glowstack.mine()?.tryon?.looks ?? []).length === 0, null, { timeout: 0 }));
        await goto(page, `${gs.url}/v2/`);
      }
      await page.getByRole('button', { name: 'Open New in the show editor' }).click();
      await within(page, 'the address: /\\/shows\\/new$/', page.waitForURL(/\/shows\/new$/));
      await opensNew('opened from Looks');
      // FX4, T35: opened from Looks, leaving by the top bar lands on Looks showing the shows, the one saved among them;
      // and the trail's "Shows" goes there too.
      {
        const onShows = async (how) => {
          await within(page, `${how}: the studio's Looks on the shows`, page.waitForURL((u) => u.pathname.endsWith('/looks') && u.searchParams.get('only') === 'shows', { timeout: 0 }));
          await within(page, `${how}: New among them`, page.locator('[data-panel=looks] [data-look="new"]').waitFor({ timeout: 0 }));
          assert.equal(await page.locator('[data-panel=looks] [role=radio][aria-checked=true], [data-panel=looks] [aria-pressed=true]').first().innerText(), 'Shows', `${how}: the Shows chip chosen`);
        };
        await page.getByRole('link', { name: 'The house' }).click();
        await onShows('left by the top bar');
        await page.getByRole('button', { name: 'Open New in the show editor' }).click();
        await within(page, 'the address: /\\/shows\\/new$/', page.waitForURL(/\/shows\/new$/));
        await page.locator('nav').getByRole('link', { name: 'Shows', exact: true }).click();
        await onShows('the trail\'s Shows');
        await page.getByRole('button', { name: 'Open New in the show editor' }).click();
        await opensNew('opened from the shows');
      }

      // FX4, T2 (decision 35): an editor offers only steps of the show it was opened for or of a show inside it. A
      // ("New") changed and saved; B, a show this session has no step of: Ctrl Z sends nothing and the line says
      // there is nothing to undo in B (FX11); B changed: its own step offered; A opened again: A's step offered again.
      {
        const editorSays = (re, what) => within(page, `the editor's line says ${what}`, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? ''), re.source, { timeout: 0 }));
        const offered = (show) => page.evaluate((r) => window.glowstack.mine()?.editing?.offers?.[r]?.undo ?? null, show);
        // A sure change of a show: its own speed, in its panel (a cue may already reach the end, so a nudge can do nothing).
        const nudge = async (show) => {
          const v0 = await versions();
          const speeds = page.locator('[data-panel=show]').getByRole('radio');
          await within(page, `${show}'s panel`, speeds.first().waitFor({ timeout: 0 }));
          const options = await speeds.evaluateAll((els) => els.map((e) => [e.getAttribute('aria-label') ?? e.textContent, e.getAttribute('aria-checked') === 'true' || e.checked]));
          const pick = options.findLastIndex(([label, on]) => /×$/.test(label ?? '') && !on);
          await speeds.nth(pick).click();
          await within(page, `${show} changed`, changedFrom(v0));
        };
        await nudge('A');
        await within(page, 'A\'s Save', page.locator('[data-save] button').waitFor({ timeout: 0 }));
        await page.locator('[data-save] button').click();
        await within(page, 'A saved', page.waitForFunction(() => !(window.glowstack.mine()?.editing?.shows ?? []).some((x) => x.show === 'new' && x.unsaved), null, { timeout: 0 }));
        // B: the new show, which this session has no step of (the earlier new shows were saved as shows of their own).
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'B drawn', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        assert.equal(await offered(':new'), null, 'B offers nothing of A');
        await live(page);
        from = sent.length;
        await page.locator('[data-scroller]').focus();
        await page.keyboard.press('Control+z');
        await editorSays(/^Nothing to undo in New show$/, 'so, of B');
        assert.deepEqual(names(from).filter((n) => n.startsWith('show.')), [], 'Ctrl Z sends nothing');
        const vb = await versions();
        await within(page, 'B\'s Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
        await within(page, 'B changed', changedFrom(vb));
        await within(page, 'B\'s own step offered', page.waitForFunction(() => { const o = window.glowstack.mine()?.editing?.offers?.[':new']?.undo; return !!o && o.show === ':new' && !o.refused; }, null, { timeout: 0 }));
        // B's change ended the line that said there was nothing (it stays until the next change).
        await within(page, 'the line gone with B\'s change', page.waitForFunction(() => document.querySelector('[data-editor-undo] [role="status"]')?.textContent === '', null, { timeout: 0 }));
        await goto(page, `${gs.url}/v2/shows/new`);
        await within(page, 'A drawn', page.waitForSelector('[data-show-editor][data-show="new"] [data-cue-box]', { timeout: 0 }));
        await within(page, 'A\'s step offered again, from before its last save', page.waitForFunction(() => { const o = window.glowstack.mine()?.editing?.offers?.new?.undo; return !!o && o.show === 'new' && o.saved === true; }, null, { timeout: 0 }));

        // The loop: in A, B added as a cue and taken out again; in B, A added (B now holds A). Back in A, putting B back
        // would put B inside itself: Ctrl Z sends nothing and the line says the server's reason (FX11: words only, no
        // Open beside it; the trail and Looks open B).
        const looks = async () => {
          if (!(await page.locator('[data-panel=looks]').count())) await page.getByRole('button', { name: 'Looks', exact: true }).click();
          await within(page, 'the editor\'s Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        };
        const addShow = async (id) => {
          await looks();
          const v0 = await versions();
          await page.locator(`[data-panel=looks] [data-look="${id}"] [data-try] button, [data-panel=looks] [data-look="${id}"] [data-try] [role=button]`).first().press('Enter');
          await within(page, `${id} added as a cue`, changedFrom(v0));
        };
        const b = { show: 'lantern-trial', name: 'Lantern trial' }; // a saved show of this case's own, for the loop
        const cuesOf = async (show) => (await view(show)).cues.filter((c) => c.pattern === b.show).map((c) => c.key);
        await addShow(b.show);
        const [held] = await cuesOf('new');
        let v0 = await versions();
        await page.locator(`[data-show-part=cue][data-cue="${held}"]`).focus();
        await page.keyboard.press('Delete');
        await within(page, 'B taken out of A', changedFrom(v0));
        await goto(page, `${gs.url}/v2/shows/${b.show}`);
        await within(page, 'B drawn again', page.waitForSelector(`[data-show-editor][data-show="${b.show}"] [data-cue-box]`, { timeout: 0 }));
        await addShow('new');
        await goto(page, `${gs.url}/v2/shows/new`);
        await within(page, 'A drawn again', page.waitForSelector('[data-show-editor][data-show="new"] [data-cue-box]', { timeout: 0 }));
        await within(page, 'the refused step offered', page.waitForFunction(() => window.glowstack.mine()?.editing?.offers?.new?.undo?.refused?.code === 'contains', null, { timeout: 0 }));
        await live(page);
        from = sent.length;
        await page.locator('[data-scroller]').focus();
        await page.keyboard.press('Control+z');
        await editorSays(/inside itself/, 'the server\'s reason for the loop');
        assert.deepEqual(names(from).filter((n) => n.startsWith('show.')), [], 'the loop is refused before it is sent');
      }
      // FX4, review 1, S2: a new show saved, its save undone from the studio (taken out of Looks, its cues kept here): the
      // line says what the Save beside it does, and that Save puts it back with its cue.
      {
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'a new show', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        // The creation slot may hold an earlier read's cue: Looks opened by its button, the new cue counted from there.
        const had = (await view(':new'))?.cues.length ?? 0;
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, 'its Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
        await within(page, 'its cue', page.waitForFunction((n) => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === ':new')?.cues.length === n + 1, had, { timeout: 0 }));
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await page.keyboard.press('Escape');
        await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Paper boats');
        await page.keyboard.press('Tab');
        await within(page, 'Save Paper boats', page.locator('[data-save] button', { hasText: 'Save Paper boats' }).waitFor({ timeout: 0 }));
        await page.locator('[data-save] button').click();
        await within(page, 'saved', page.waitForURL(/\/shows\/paper-boats$/, { timeout: 0 }));
        await page.getByRole('link', { name: 'The house' }).click();
        await within(page, 'the studio', page.waitForSelector('[data-studio]:not([data-loading])', { timeout: 0 }));
        // Ctrl Z in the studio (FX11: the keys, no Undo control) takes the save back.
        await within(page, 'the save offered', page.waitForFunction(() => window.glowstack.mine()?.undo_step));
        await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
        await page.keyboard.press('Control+z');
        await within(page, 'taken out of the shows', page.waitForFunction(() => !window.glowstack.shows()?.shows?.some((x) => x.show === 'paper-boats'), null, { timeout: 0 }));
        await goto(page, `${gs.url}/v2/shows/paper-boats`);
        const status = page.locator('[data-panel=show] [data-saved], [data-panel=show] [class*=status]').first();
        await within(page, 'the line', page.locator('[data-panel=show]', { hasText: 'No longer in Looks: Save Paper boats puts it back, as it is here' }).waitFor({ timeout: 0 }));
        assert.ok(await status.count() > 0);
        await page.locator('[data-save] button', { hasText: 'Save Paper boats' }).click();
        await within(page, 'put back by its Save, with its cues', page.waitForFunction((n) => window.glowstack.shows()?.shows?.find((x) => x.show === 'paper-boats')?.cues?.length === n + 1, had, { timeout: 0 }));
      }
      // FX4, review 1, S1: what is promised at 1440 x 900. A show whose cues sit in one lane a zone (night-market, read
      // above) has every row in view; one with more lanes, here twelve cues, two overlapping in each zone, scrolls its
      // rows, and the pictures keep at least 300 px.
      {
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        const chips = page.locator('[data-panel=looks] [role=group]').first().getByRole('button');
        const rowNames = (await chips.allInnerTexts()).map((t) => t.trim()).filter((t) => t && t !== 'Everything').slice(0, 6);
        for (const r of rowNames) {
          await chips.filter({ hasText: new RegExp(`^${r}$`) }).first().click();
          for (const n of [1, 2]) {
            const before = (await view('paper-boats')).cues.length;
            await page.locator('[data-panel=looks] [data-look]').nth(n).locator('button, [role=button]').first().press('Enter');
            await within(page, `a cue on ${r}`, page.waitForFunction((m) => (window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'paper-boats')?.cues.length ?? 0) > m, before, { timeout: 0 }));
          }
        }
        const got = await page.evaluate(() => {
          const sc = document.querySelector('[data-scroller]');
          return { cues: document.querySelectorAll('[data-cue-box]').length, scrolls: sc.scrollHeight > sc.clientHeight + 1, pictures: Math.round(document.querySelector('[data-rehearsal]').getBoundingClientRect().height) };
        });
        assert.ok(got.cues >= 12 && got.scrolls && got.pictures >= 300, `twelve cues: the rows scroll, the pictures keep 300 px: ${JSON.stringify(got)}`);
      }
      // (Each field's third value differs from what is saved, so Ctrl S has something to save.)
      // FX4, review 1, M1: every typed field, with a held answer (it says it is on its way until the draft has it), a
      // refusal and its retry (said, and the same value sent again), and Ctrl S in the field (the field's value applied,
      // then the save); an end before its start is said and not sent.
      {
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        const cueKey = await page.locator('[data-show-part=cue]').first().getAttribute('data-cue');
        const chooseCue = async () => {
          if (await page.locator(`[data-show-part=cue][data-cue="${cueKey}"][aria-pressed=true]`).count()) return;
          await page.locator(`[data-show-part=cue][data-cue="${cueKey}"]`).click();
        };
        await page.getByRole('button', { name: 'Add an act at the playhead' }).click();
        await within(page, 'an act', page.waitForFunction(() => (window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'paper-boats')?.acts ?? []).length === 1, null, { timeout: 0 }));
        const actKey = (await view('paper-boats')).acts[0].key;
        const chooseAct = async () => {
          if (await page.locator(`[data-show-part=act][aria-pressed=true]`).count()) return;
          await page.locator('[data-show-part=act]').first().click();
        };
        const cueOf = async () => (await view('paper-boats')).cues.find((c) => c.key === cueKey);
        const actOf = async () => (await view('paper-boats')).acts.find((a) => a.key === actKey);
        const fields = [
          { label: 'Starts at', choose: chooseCue, cmd: 'show.cue.change', typed: ['0:04', '0:05', '0:06'], read: async () => (await cueOf()).at, want: [4, 5, 6] },
          { label: 'Lasts', choose: chooseCue, cmd: 'show.cue.change', typed: ['0:08', '0:09', '0:07'], read: async () => (await cueOf()).end - (await cueOf()).at, want: [8, 9, 7] },
          { label: 'Ends at', choose: chooseCue, cmd: 'show.cue.change', typed: ['0:20', '0:21', '0:22'], read: async () => (await cueOf()).end, want: [20, 21, 22], before: '0:01' },
          { label: 'Fades, In', choose: chooseCue, cmd: 'show.cue.change', typed: ['1', '2', '3'], read: async () => (await cueOf()).fade_in, want: [1, 2, 3] },
          { label: 'Fades, Out', choose: chooseCue, cmd: 'show.cue.change', typed: ['1', '2', '3'], read: async () => (await cueOf()).fade_out, want: [1, 2, 3] },
          { label: 'Its name', choose: chooseAct, cmd: 'show.act.change', typed: ['Low water', 'High water', 'Slack water'], read: async () => (await actOf()).name, want: ['Low water', 'High water', 'Slack water'] },
          { label: 'Starts at', choose: chooseAct, cmd: 'show.act.change', typed: ['0:02', '0:03', '0:01'], read: async () => (await actOf()).at, want: [2, 3, 1] },
          { label: 'Lasts', choose: chooseAct, cmd: 'show.act.change', typed: ['0:10', '0:12', '0:11'], read: async () => (await actOf()).end - (await actOf()).at, want: [10, 12, 11] },
          { label: 'Name', choose: async () => { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); }, cmd: 'show.set', typed: ['Paper boats two', 'Paper boats three', 'Paper boats four'], read: async () => (await view('paper-boats')).name, want: ['Paper boats two', 'Paper boats three', 'Paper boats four'] },
        ];
        const close = (a, b) => (typeof b === 'number' ? Math.abs(a - b) < 0.05 : a === b);
        for (const f of fields) {
          const what = `${f.cmd} ${f.label}`;
          const field = () => page.locator('[data-panel=show]').getByRole('textbox', { name: f.label, exact: true });
          const box = () => page.locator('[data-panel=show] [data-typed-field]').filter({ has: page.getByRole('textbox', { name: f.label, exact: true }) });
          await f.choose();
          await within(page, `${what}: the field`, field().waitFor({ timeout: 0 }));
          // On its way, said, until the draft has it (held inside a live hold, as every held answer is). The request
          // itself waits (late), so nothing reaches the draft before release: a held answer alone lets the server's
          // change arrive by the socket first, and the field could settle before it is read (FX4b: seen twice).
          await paused(page, async () => {
            const held = await commandAnswer(page, f.cmd, { late: true });
            await field().fill(f.typed[0]);
            assert.equal(await box().getAttribute('data-state'), 'typing', `${what}: typing, marked`);
            assert.match(await box().innerText(), /Not applied yet/, `${what}: typing, said`);
            await field().press('Tab');
            await within(page, `${what}: on its way`, box().and(page.locator('[data-state=waiting]')).waitFor({ timeout: 0 }));
            assert.match(await box().innerText(), /Applying…/, `${what}: on its way, said`);
            await held.release();
          }, { live: true });
          await until(async () => close(await f.read(), f.want[0]), `${what}: the draft has the first value`);
          await f.choose();
          await within(page, `${what}: settled`, box().and(page.locator('[data-state=idle]')).waitFor({ timeout: 0 }));
          // A refusal, said; the same value sent again.
          await commandAnswer(page, f.cmd, { refuse: { code: 'bad_request', text: 'Refused for this read.' } });
          from = sent.length;
          await field().fill(f.typed[1]);
          await field().press('Enter');
          await within(page, `${what}: refused, said`, box().and(page.locator('[data-state=refused]')).waitFor({ timeout: 0 }));
          assert.match(await box().innerText(), /Refused for this read\./, `${what}: the server's words`);
          await field().press('Enter');
          await until(async () => close(await f.read(), f.want[1]), `${what}: the same value sent again, and the draft has it`);
          assert.equal(names(from).filter((n) => n === f.cmd).length, 2, `${what}: sent twice, the refused one and its retry`);
          // Ctrl S in the field: its value applied, then saved.
          await f.choose();
          from = sent.length;
          await field().fill(f.typed[2]);
          await field().press('Control+s');
          await until(async () => names(from).includes('show.save'), `${what}: Ctrl S saved`).catch(async (e) => assert.fail(`${e.message}; sent ${JSON.stringify(sent.slice(from).map((x) => [x.name, x.body?.fade_in, x.body?.fade_out]))}; the field ${await box().getAttribute('data-state')} "${await box().innerText()}" ${await field().inputValue()}`));
          assert.deepEqual(names(from).filter((n) => n === f.cmd || n === 'show.save'), [f.cmd, 'show.save'], `${what}: the field's change, then the save`);
          await until(async () => close(await f.read(), f.want[2]), `${what}: the third value kept`);
          await within(page, `${what}: saved`, page.waitForFunction(() => !(window.glowstack.mine()?.editing?.shows ?? []).some((x) => x.show === 'paper-boats' && x.unsaved), null, { timeout: 0 }));
          if (f.before) {
            // An end before its start: said, nothing sent.
            from = sent.length;
            await field().fill(f.before);
            await field().press('Tab');
            await within(page, `${what}: an end before its start, said`, box().and(page.locator('[data-state=refused]')).waitFor({ timeout: 0 }));
            assert.match(await box().innerText(), /It must end after it starts/, `${what}: why`);
            assert.deepEqual(names(from).filter((n) => n === f.cmd), [], `${what}: nothing sent`);
            await f.choose();
            await field().press('Escape');
          }
        }
        // Review 2, R2-M2: text typed while an earlier edit is arriving is kept. Lasts 0:10 and Enter, its command held
        // unsent (late: the value arrives after), 0:11 typed and not applied, then the first let go: the draft has 0:10,
        // the field still shows 0:11, as typing. Ctrl S then applies 0:11, waits for it, and saves.
        {
          await chooseCue();
          const lasts = () => page.locator('[data-panel=show]').getByRole('textbox', { name: 'Lasts', exact: true });
          const lastsBox = () => page.locator('[data-panel=show] [data-typed-field]').filter({ has: page.getByRole('textbox', { name: 'Lasts', exact: true }) });
          const len = async () => (await cueOf()).end - (await cueOf()).at;
          await paused(page, async () => {
            const held = await commandAnswer(page, 'show.cue.change', { late: true });
            await lasts().fill('0:10');
            await lasts().press('Enter');
            await within(page, 'the first length on its way', held.arrived);
            await lasts().fill('0:11');
            await within(page, 'the first length let go', held.release());
          }, { live: true });
          await until(async () => Math.abs((await len()) - 10) < 0.05, 'the draft has the first length');
          assert.deepEqual([await lasts().inputValue(), await lastsBox().getAttribute('data-state')], ['0:11', 'typing'], 'the newer typing kept, as typing');
          from = sent.length;
          await lasts().press('Control+s');
          await until(async () => names(from).includes('show.save'), 'Ctrl S on the newer typing saved');
          assert.deepEqual(names(from).filter((n) => n === 'show.cue.change' || n === 'show.save'), ['show.cue.change', 'show.save'], 'its change, then the save');
          await until(async () => Math.abs((await len()) - 11) < 0.05, 'the newer length kept');
        }
        // The save-as name: held (on its way, said), refused and sent again, and Ctrl S in it presses Save as a new show.
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Save as a new show…' }).click();
        const asName = page.getByRole('textbox', { name: 'The new show’s name', exact: true });
        const asBox = page.locator('[data-panel=show] [data-typed-field]').last();
        await commandAnswer(page, 'show.save', { refuse: { code: 'bad_request', text: 'Refused for this read.' } });
        await asName.fill('Paper kites');
        assert.equal(await asBox.getAttribute('data-state'), 'typing', 'save-as: typing, marked');
        await asName.press('Control+s');
        await within(page, 'save-as: refused, said', asBox.and(page.locator('[data-state=refused]')).waitFor({ timeout: 0 }));
        assert.match(await asBox.innerText(), /Refused for this read\./, "save-as: the server's words");
        await paused(page, async () => {
          const heldNew = await commandAnswer(page, 'show.save', { hold: true });
          await asName.press('Control+s');
          await within(page, 'save-as: on its way', asBox.and(page.locator('[data-state=waiting]')).waitFor({ timeout: 0 }));
          await heldNew.release();
        }, { live: true });
        await within(page, 'save-as: saved as Paper kites', page.waitForURL(/\/shows\/paper-kites$/, { timeout: 0 }));
      }
      // FX4b, section 1, reads 1 and 2 (TB1, TB2, TB9). One box across the states: the frame's box, the timeline
      // toolbar's top and its first row's top are a function of the window alone, the same on a new show as on the
      // show with the most lanes (almanac, its first row five lanes deep), and the same at every step a person meets in
      // order. What is whole in the panel's body at each step: the cue's six lines (every clipping box it is in, and
      // above the foot), Brightness with nothing waiting to be saved, and the looks whole with Looks open.
      {
        const layout = () => page.evaluate(() => {
          const r = (q) => document.querySelector(q)?.getBoundingClientRect() ?? null;
          const f = r('[data-rehearsal]');
          // The first row's place in the layout: where it is drawn, with what the timeline is scrolled by put back (a cue
          // chosen in a short window is scrolled into view; the rows have not moved).
          const sc = document.querySelector('[data-scroller]');
          return JSON.stringify({ frame: f && [f.left, f.top, f.width, f.height].map((x) => Math.round(x)), toolbar: Math.round(r('[data-timeline-head]')?.top ?? -1), row: Math.round((r('[data-row]')?.top ?? -1) + (sc?.scrollTop ?? 0)) });
        });
        const whole = () => page.evaluate(() => {
          const panel = document.querySelector('[data-panel=show]');
          const foot = panel.querySelector('[data-put-show]')?.getBoundingClientRect() ?? null;
          const isWhole = (el) => {
            const b = el.getBoundingClientRect();
            let top = -Infinity;
            let bottom = foot ? foot.top : Infinity;
            for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
              if (getComputedStyle(a).overflowY === 'visible') continue;
              const c = a.getBoundingClientRect();
              top = Math.max(top, c.top);
              bottom = Math.min(bottom, c.bottom);
            }
            return b.height > 0 && b.top >= top - 0.5 && b.bottom <= bottom + 0.5;
          };
          const lines = ['Where', 'Starts at', 'Lasts', 'Ends at', 'Fades', 'See-through'].map((n) => panel.querySelector(`[data-line="${n}"]`)).filter((e) => e && isWhole(e)).length;
          const bright = panel.querySelector('[data-cue-brightness]');
          // Read 3: a field's own message, whole in the body's visible box and above the foot.
          const said = [...panel.querySelectorAll('[data-typed-field] *')].find((e) => e.children.length === 0 && /It must end after it starts/.test(e.textContent ?? ''));
          const footText = panel.querySelector('[data-put-show]')?.innerText ?? '';
          // FX4b review 1, M1: every control of the foot whole inside the panel; whether a refusal is said; whether a
          // different version is on with Put on beside it; the field of a message whole with it.
          const pr = panel.getBoundingClientRect();
          const controls = [...panel.querySelectorAll('[data-put-show] button')].filter((b) => b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(); return r.top >= pr.top - 0.5 && r.bottom <= pr.bottom + 0.5 && r.height >= 24; });
          const refused = /Refused for this read\./.test(footText);
          const differentOn = !!panel.querySelector('[data-put-show] [data-on-house]') && [...panel.querySelectorAll('[data-put-show] button')].some((b) => /Put the show on the house/.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
          const endsLine = panel.querySelector('[data-line="Ends at"]');
          // Read 3 holds the field as drawn, its input and its name, with the message (WP21, the final round at
          // 4fcb5d55): the line's own box starts a pixel above its input, empty, so with the body's scroll a whole
          // pixel past flush (it snaps to whole pixels) the box reads cut while nothing drawn is (runs/read3-edge-probe.log:
          // scroll 94, the line's top 1 px over the clip, the input's top on it). An input cut by a pixel still fails.
          const endsDrawn = endsLine ? [endsLine.querySelector('input'), endsLine.querySelector(':scope > span')] : [];
          return { lines, bright: !!bright && isWhole(bright), looks: [...panel.querySelectorAll('[data-look]')].filter(isWhole).length, foot: foot && Math.round(foot.height), message: said ? isWhole(said) && endsDrawn.length === 2 && endsDrawn.every((e) => !!e && isWhole(e)) : null, onHouseSaid: (footText.match(/(is on|\bOn) the house/g) ?? []).length, controls: controls.every(Boolean), refused, differentOn };
        });
        const unsaved = async () => !!(await view('almanac'))?.unsaved;
        // Every alert drawn outside the panel's foot, by its words (TB11: a failed save says so once, at Save).
        const otherAlerts = () => page.evaluate(() => [...document.querySelectorAll('[role=alert]')].filter((e) => !e.closest('[data-put-show]') && e.getBoundingClientRect().height > 0 && (e.textContent ?? '').trim()).map((e) => e.textContent.trim()));
        const lastsField = () => page.locator('[data-panel=show]').getByRole('textbox', { name: 'Lasts', exact: true });
        const lengthen = async () => {
          const v = await versions();
          const now = await lastsField().inputValue();
          const [m, s] = now.split(':').map(Number);
          await lastsField().fill(`${m}:${String(Math.floor(s) + 1).padStart(2, '0')}`);
          await lastsField().press('Enter');
          await within(page, 'the length changed', changedFrom(v));
        };
        const withLooks = async (rows, what) => {
          await page.getByRole('button', { name: 'Looks', exact: true }).click();
          await within(page, 'Looks open, its rows', page.locator('[data-panel=show] [data-look]').first().waitFor({ timeout: 0 }));
          const w = await whole();
          rows.push({ what, n: w.looks, refused: w.refused, controls: w.controls });
          await page.getByRole('button', { name: 'Settings', exact: true }).click();
          return w;
        };
        // The house's measure of the show's own look has come: what it covers is said or known to be nothing (M3).
        const measuredOn = (what) => within(page, `${what}: the house's measure of it`, page.locator('[data-put-show][data-measured]').waitFor({ timeout: 0 }));
        // FX4b review 1, M1: what holds at each size, measured with the house's coverage arrived. The cue's lines whole
        // without a refusal and with one; the looks whole with Looks open without a refusal and with one; the foot's
        // bound. At 100% text the text's own figures; at 130% what this build holds, said in the report.
        // FX4b review 2, R2-S1: the Looks floor here is what is built, not TB9's figure. TB9 asks, in every state of the
        // foot, for at least three looks whole at 1440 x 900 and at least one at 1024 x 768. Built: three at 1440 at 100%,
        // two there with a refusal; at 1024 none whole with the house's line in the foot (a different version on, changes
        // waiting). Accepted for this landing by the orchestrator as a known cost of the bounded foot, and owed: the kit's
        // compact settings column is its first candidate, in the next round.
        // The foot's bound at 1440 at 100% is 170: a Put on refused with a different version on says the refusal and,
        // for the retry, what it goes on top of (review 2, R2-M4), 163 px measured.
        const SIZES = [
          { w: 1440, h: 900, t: 1, lines: 6, linesRefused: 5, looks: 3, looksRefused: 2, foot: 170 },
          { w: 1440, h: 900, t: 1.3, lines: 3, linesRefused: 3, looks: 1, looksRefused: 0, foot: 190 },
          { w: 1024, h: 768, t: 1, lines: 3, linesRefused: 3, looks: 0, looksRefused: 0, foot: 160 },
          { w: 1024, h: 768, t: 1.3, lines: 3, linesRefused: 1, looks: 0, looksRefused: 0, foot: 210 },
        ];
        const pressRects = [];
        for (const { w, h, t, lines: minLines, linesRefused, looks: minLooks, looksRefused, foot: footBound } of SIZES) {
          const textSize = () => page.evaluate((x) => { document.documentElement.style.fontSize = x === 1 ? '' : `${x * 100}%`; }, t);
          await page.setViewportSize({ width: w, height: h });
          await within(page, 'the window at its width', page.waitForFunction((width) => document.documentElement.clientWidth === width, w));
          await goto(page, `${gs.url}/v2/shows/:new`);
          await textSize();
          await within(page, 'the new show drawn', page.locator('[data-timeline] [data-row]').first().waitFor({ timeout: 0 }));
          // FX4b review 1, S1 (TB32): the new show's overlays, its key's entries whole on one line at 1440.
          const empty = await overlays(page, `the new show at ${w}×${h} at ${Math.round(t * 100)}%`);
          if (w === 1440) assert.equal(empty.rest, 0, `${w} at ${Math.round(t * 100)}%: every entry of the new show's key on its one line`);
          console.log(`FX4b S1, the new show at ${w}×${h} at ${Math.round(t * 100)}%: ${JSON.stringify(empty)}`);
          const fresh = await layout();
          await goto(page, `${gs.url}/v2/shows/almanac`);
          await textSize();
          await within(page, 'almanac drawn', page.locator('[data-timeline] [data-cue-box]').first().waitFor({ timeout: 0 }));
          const steps = [];
          const looksWhole = [];
          let endGeo = null;
          const at = async (what, { cue = true } = {}) => {
            if (cue) await chooseCue();
            steps.push({ what, layout: await layout(), cue, ...(await whole()), unsaved: await unsaved() });
          };
          await at('opened', { cue: false });
          // Read 5: each picture's drawn house (its ink: what is brighter than the frame's wash) against its picture's
          // box, read from a picture of the page. Recorded; the bound waits on the stage's fit (the report's ask to HS).
          const extents = [];
          for (const fig of await page.locator('[data-rehearsal] figure').all()) {
            const box = await fig.boundingBox();
            const png = (await fig.screenshot()).toString('base64');
            extents.push(await page.evaluate(async (src) => {
              const img = new Image();
              await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = 'data:image/png;base64,' + src; });
              const c = new OffscreenCanvas(img.width, img.height);
              const g = c.getContext('2d');
              g.drawImage(img, 0, 0);
              const d = g.getImageData(0, 0, img.width, img.height).data;
              let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
              for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
                const k = (y * img.width + x) * 4;
                if (0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2] < 60) continue;
                x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
              }
              return { w: img.width, h: img.height, across: x1 < 0 ? 0 : Math.round(((x1 - x0 + 1) / img.width) * 100), down: y1 < 0 ? 0 : Math.round(((y1 - y0 + 1) / img.height) * 100) };
            }, png).then((e) => ({ ...e, box: [Math.round(box.width), Math.round(box.height)] })));
          }
          console.log(`FX4b read 5 at ${w}×${h}: the house's extent in each picture (% across, % down): ${JSON.stringify(extents)}`);
          const cue = page.locator('[data-show-part=cue]').first();
          const chooseCue = async () => {
            if (!(await page.locator('[data-show-part=cue][aria-pressed=true]').count())) await cue.click();
            await within(page, 'the cue\'s panel', lastsField().waitFor({ timeout: 0 }));
          };
          await chooseCue();
          await at('a cue chosen');
          await withLooks(looksWhole, 'a cue chosen');
          await at('Looks opened and closed');
          await page.locator('[data-show-part=act]').first().click();
          await at('an act chosen', { cue: false });
          await chooseCue();
          await lengthen();
          await at('a field changed');
          await withLooks(looksWhole, 'a field changed');
          const ends = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Ends at', exact: true });
          await ends.fill('0:00');
          await ends.press('Tab');
          await within(page, 'an end before its start, said', page.locator('[data-panel=show] [data-typed-field][data-state=refused]').waitFor({ timeout: 0 }));
          // Read 3 waits for its state (WP21: failed twice in whole runs as a snapshot taken the moment the field turned
          // refused, with the same geometry as when it passes): the message and its field whole in the body, above the
          // foot. Never met, it fails below with its report (each part's clip and the ancestor that gives it).
          await until(async () => (await whole()).message === true, 'the end-before-start field and its message whole in the body').catch(() => {});
          await at('an end before its start');
          // What read 3 measured against, kept for its report (the final round at 4fcb5d55 failed it once at 1024 x 768
          // at 130% with nothing more than false): the body, its scroll, the field's line, the message and the foot.
          endGeo = await page.evaluate(() => {
            const panel = document.querySelector('[data-panel=show]');
            const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top * 10) / 10, Math.round(b.bottom * 10) / 10]; };
            const line = panel.querySelector('[data-line="Ends at"]');
            let body = line?.parentElement;
            while (body && !/(auto|scroll)/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
            const said = [...panel.querySelectorAll('[data-typed-field] *')].find((e) => e.children.length === 0 && /It must end after it starts/.test(e.textContent ?? ''));
            const nameEl = line?.querySelector(':scope > span'); const foot0 = panel.querySelector('[data-put-show]')?.getBoundingClientRect() ?? null; const clip = (el) => { if (!el) return null; let top = -Infinity, bottom = foot0 ? foot0.top : Infinity, by = []; for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { if (getComputedStyle(a).overflowY === 'visible') continue; const c = a.getBoundingClientRect(); if (c.top > top) { top = c.top; by[0] = (a.getAttribute('class') ?? a.tagName).slice(0, 40); } if (c.bottom < bottom) { bottom = c.bottom; by[1] = (a.getAttribute('class') ?? a.tagName).slice(0, 40); } } const b = el.getBoundingClientRect(); return { el: [Math.round(b.top * 10) / 10, Math.round(b.bottom * 10) / 10, Math.round(b.height * 10) / 10], clip: [Math.round(top * 10) / 10, Math.round(bottom * 10) / 10], by }; }; const clips = { line: clip(line), input: clip(line?.querySelector('input')), name: clip(nameEl), said: clip(said) }; return { clips, scroll: body?.scrollTop, body: r(body), ends: r(line), input: r(line?.querySelector('input')), name: r(nameEl), nameText: nameEl?.textContent ?? null, nameShown: nameEl ? getComputedStyle(nameEl).display + '/' + getComputedStyle(nameEl).visibility : null, said: r(said), foot: r(panel.querySelector('[data-put-show]')), focus: document.activeElement?.getAttribute('aria-label') ?? null, says: [...panel.querySelectorAll('[data-field-says]')].map((e) => e.textContent).filter(Boolean) };
          });
          await ends.focus();
          await ends.press('Escape');
          {
            const v = await versions();
            // Ctrl Z (FX11: the editor's Undo is its key), with the keyboard off the field.
            await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
            await page.keyboard.press('Control+z');
            await within(page, 'the change undone', changedFrom(v));
          }
          await at('a change undone');
          await lengthen();
          await paused(page, async () => {
            const held = await commandAnswer(page, 'show.save', { refuse: { code: 'bad_request', text: 'Refused for this read.' }, hold: true });
            await page.locator('[data-save] button').first().click();
            await within(page, 'the save on its way', held.arrived);
            await at('a save on its way');
            await held.release();
          }, { live: true });
          await within(page, 'the save refused, said', page.locator('[data-put-show]', { hasText: 'Refused for this read.' }).waitFor({ timeout: 0 }));
          // FX4b, TB11: said once, at Save; no other alert on the page.
          assert.deepEqual(await otherAlerts(), [], `${w}: a save refused, said at Save and nowhere else`);
          await at('a save refused');
          await withLooks(looksWhole, 'a save refused');
          await page.locator('[data-save] button').first().click();
          await within(page, 'saved', page.waitForFunction(() => !window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.unsaved, null, { timeout: 0 }));
          await at('saved');
          // FX4b, TB14; review 1, M1: before the press, what Put on goes on top of, from the house (the busy house has
          // looks on), as a count whose names are a tip away.
          assert.match(await page.locator('[data-put-show] [data-over]').innerText(), /^Goes on top of \d+ looks?\.$/, `${w}: what Put on goes on top of, said before the press`);
          await withLooks(looksWhole, 'saved');
          await page.getByRole('button', { name: 'Put the show on the house' }).click();
          await within(page, 'on the house', page.locator('[data-on-house]').waitFor({ timeout: 0 }));
          await measuredOn('put on');
          await at('put on');
          await withLooks(looksWhole, 'put on');
          // On the house, changes waiting; then a save refused while it is on (M1's table).
          await lengthen();
          await at('on the house, changes waiting');
          await withLooks(looksWhole, 'on the house, changes waiting');
          await commandAnswer(page, 'show.save', { refuse: { code: 'bad_request', text: 'Refused for this read.' } });
          await page.locator('[data-save] button').first().click();
          await within(page, 'the save refused while on the house, said', page.locator('[data-put-show]', { hasText: 'Refused for this read.' }).waitFor({ timeout: 0 }));
          await at('a save refused while on the house');
          await withLooks(looksWhole, 'a save refused while on the house');
          // Saved now: a newer saved version, the older one on the house (M4: Put on goes on top of it).
          await page.locator('[data-save] button').first().click();
          await within(page, 'saved, the older version on', page.waitForFunction(() => !window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.unsaved, null, { timeout: 0 }));
          await within(page, 'Put on beside the different version', page.getByRole('button', { name: 'Put the show on the house' }).waitFor({ timeout: 0 }));
          await at('saved, a different version on');
          assert.match(await page.locator('[data-put-show] [data-over]').innerText(), /^(Goes on top of it and \d+ looks?; taking this one off shows it again|Over it and \d+ looks?; taken off, it shows again)\.$/, `${w}: Put on says it goes on top of the version on, and that it shows again`);
          // FX4b review 2, R2-M1: the count's names, opened by focus and by hover, are all within what clips them: every
          // ancestor that clips and the window. The list's visible rectangle is read, not that a tip exists.
          for (const how of ['focus', 'hover']) {
            const count = page.locator('[data-put-show] [data-over-count]');
            if (how === 'focus') await count.focus();
            else await count.hover();
            const tip = await page.evaluate(() => {
              const t = document.querySelector('[data-put-show] [data-over-count] [role=tooltip]');
              const r = t.getBoundingClientRect();
              const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
              for (let a = t.parentElement; a; a = a.parentElement) {
                const cs = getComputedStyle(a);
                if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.contain.includes('paint')) {
                  const ar = a.getBoundingClientRect();
                  clip.left = Math.max(clip.left, ar.left); clip.top = Math.max(clip.top, ar.top);
                  clip.right = Math.min(clip.right, ar.right); clip.bottom = Math.min(clip.bottom, ar.bottom);
                }
              }
              const n = Number(/\d+/.exec(document.querySelector('[data-put-show] [data-over-count]').firstChild.textContent)?.[0] ?? NaN);
              return { shown: getComputedStyle(t).display !== 'none' && r.width > 0, rect: [r.left, r.top, r.right, r.bottom], clip: [clip.left, clip.top, clip.right, clip.bottom], inside: r.left >= clip.left - 0.5 && r.top >= clip.top - 0.5 && r.right <= clip.right + 0.5 && r.bottom <= clip.bottom + 0.5, scrolls: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1, names: t.innerText.split(', ').filter(Boolean).length, n };
            });
            const where = `${w}×${h} at ${Math.round(t * 100)}%, the count's names by ${how}`;
            assert.ok(tip.shown, `${where}: shown`);
            assert.ok(tip.inside, `${where}: whole inside what clips it ${JSON.stringify(tip)}`);
            assert.equal(tip.scrolls, false, `${where}: nothing of it hidden inside it`);
            assert.equal(tip.names, tip.n, `${where}: every name the count counts`);
            console.log(`FX4b R2-M1, ${where}: ${JSON.stringify(tip)}`);
            if (how === 'focus') await count.blur();
            else await page.mouse.move(0, 0);
          }
          await withLooks(looksWhole, 'saved, a different version on');
          // FX4b review 2, decision 3: Save, Take it off and Put on keep their rectangles from before the press through its
          // refusal; the foot grows away from them. Read before the press and after the refusal; a second press at the
          // same point lands on Put on.
          const buttons = () => page.evaluate(() => [...document.querySelectorAll('[data-put-show] button')].filter((b) => b.getClientRects().length).map((b) => {
            const r = b.getBoundingClientRect();
            return { name: b.getAttribute('aria-label') ?? b.textContent.trim(), rect: [r.left, r.top, r.width, r.height].map((x) => Math.round(x * 10) / 10) };
          }));
          const beforePress = await buttons();
          await commandAnswer(page, 'show.put_on', { refuse: { code: 'bad_request', text: 'Refused for this read.' } });
          await page.getByRole('button', { name: 'Put the show on the house' }).click();
          await within(page, 'Put on refused, said', page.locator('[data-put-show] [data-put-refused]').waitFor({ timeout: 0 }));
          const afterRefusal = await buttons();
          pressRects.push({ size: `${w}×${h} at ${Math.round(t * 100)}%`, before: beforePress, after: afterRefusal });
          console.log(`FX4b decision 3, the foot's buttons at ${w}×${h} at ${Math.round(t * 100)}% [before the press | after its refusal]: ${JSON.stringify(beforePress)} | ${JSON.stringify(afterRefusal)}`);
          assert.deepEqual(afterRefusal, beforePress, `${w}×${h} at ${Math.round(t * 100)}%: the foot's buttons where they were before the press, after its refusal`);
          const putAt = afterRefusal.find((b) => /Put the show on the house/.test(b.name));
          assert.ok(putAt, 'Put on there for a retry');
          assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ?? null, [putAt.rect[0] + putAt.rect[2] / 2, putAt.rect[1] + putAt.rect[3] / 2]), 'Put the show on the house', 'a second press at the same point lands on Put on');
          // R2-M4: the retry still says what it goes on top of, under the buttons, and the refusal is said once.
          assert.match(await page.locator('[data-put-show] [data-over]').innerText(), /^(Goes on top of it and \d+ looks?; taking this one off shows it again|Over it and \d+ looks?; taken off, it shows again)\.$/, `${w}: after a refusal, Put on still says it goes on top of the version on`);
          assert.equal((await page.locator('[data-put-show]').innerText()).split('Refused for this read.').length - 1, 1, 'the refusal said once');
          await at('Put on refused, a different version on');
          await withLooks(looksWhole, 'Put on refused, a different version on');
          // Put on, then both versions taken off.
          await page.getByRole('button', { name: 'Put the show on the house' }).click();
          await within(page, 'the new version on', page.getByRole('button', { name: 'Put the show on the house' }).waitFor({ state: 'detached', timeout: 0 }));
          while (await page.locator('[data-on-house]').count()) {
            // The count before the press: read after it, the house may already have answered.
            const before = await page.evaluate(() => window.glowstack.looksOn().length);
            await page.locator('[data-on-house]').getByRole('button', { name: 'Take it off' }).click();
            await within(page, 'one version taken off', page.waitForFunction((n) => (window.glowstack.looksOn() ?? []).length < n, before, { timeout: 0 }));
          }
          await at('taken off');
          // FX4b, TB11: a save that is never answered is said once too, at Save; Save again saves.
          if (w === 1440 && t === 1) {
            await lengthen();
            await commandAnswer(page, 'show.save', { unsent: true });
            await page.locator('[data-save] button').first().click();
            await within(page, 'the unanswered save, said at Save', page.locator('[data-save]', { hasText: 'The save didn’t go through' }).waitFor({ timeout: 0 }));
            assert.deepEqual(await otherAlerts(), [], `${w}: a save not answered, said at Save and nowhere else`);
            await page.locator('[data-save] button').first().click();
            await within(page, 'saved by Save again', page.waitForFunction(() => !window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.unsaved, null, { timeout: 0 }));
          }
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
          await at('nothing chosen', { cue: false });
          const size = `${w}×${h} at ${Math.round(t * 100)}%`;
          const first = steps[0].layout;
          console.log(`FX4b reads 1, 2, 4 at ${size} [state, lines whole, Brightness whole, foot px]: ${JSON.stringify(steps.map((s) => [s.what, s.lines, s.bright, s.foot]))}; looks whole ${JSON.stringify(looksWhole.map((l) => [l.what, l.n]))}`);
          for (const s of steps) assert.equal(s.layout, first, `${size}, ${s.what}: the frame's box, the toolbar's top and the first row's top as when opened`);
          assert.equal(fresh, first, `${size}: the frame, the toolbar and the first row on a new show as on the show with the most lanes`);
          for (const s of steps.filter((x) => x.cue)) {
            // A field's own message holds a line as a refusal's words do: the same figure (review 1, M1: what holds).
            const want = s.refused || s.message !== null ? linesRefused : minLines;
            assert.ok(s.lines >= want, `${size}, ${s.what}: ${s.lines} of the cue's six lines whole (at least ${want}; the foot ${s.foot} px)`);
            // TB1: nothing waiting to be saved, Brightness too, at 1440 at 100% (not where a different version is on with
            // Put on beside it: the report says it gives there).
            if (w === 1440 && t === 1 && !s.unsaved && !s.differentOn) assert.ok(s.bright, `${size}, ${s.what}: nothing waiting to be saved, Brightness whole too`);
          }
          // M1: Save, Put on and Take it off whole and pressable in every state; the foot within its bound.
          for (const s of steps) assert.ok(s.controls, `${size}, ${s.what}: every control of the foot whole in the panel`);
          for (const s of steps) assert.ok(s.foot <= footBound, `${size}, ${s.what}: the foot ${s.foot} px, within ${footBound}`);
          for (const l of looksWhole) assert.ok(l.controls, `${size}, Looks, ${l.what}: every control of the foot whole`);
          // Read 3: the message and its field whole, clear of the foot, in the state that shows it (the body scrolls to it).
          assert.equal(steps.find((x) => x.what === 'an end before its start').message, true, `${size}: the end-before-start field and its message whole in the body, above the foot: ${JSON.stringify(endGeo)}`);
          // Read 4: on the house, said once in the foot.
          assert.equal(steps.find((x) => x.what === 'put on').onHouseSaid, 1, `${size}: on the house, said once in the foot`);
          for (const l of looksWhole) {
            const want = l.refused ? looksRefused : minLooks;
            assert.ok(l.n >= want, `${size}, Looks, ${l.what}: ${l.n} looks whole (at least ${want}): ${JSON.stringify(looksWhole)}`);
          }
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      // FX4b, TB3; FX11: what the editor's keys did can be read. With a show's name of forty characters renamed and the
      // rename undone by Ctrl Z, the top bar's line says it: one line, its verb first, cut (if at all) to its box with
      // its words whole on its tip and in its live region. "Nothing to undo in …" is said for a key with nothing to
      // take back. At 1440 and 1024.
      {
        const long = 'The lanterns along the far orchard fence';
        const line = () => page.evaluate(() => { const e = document.querySelector('[data-editor-undo] [data-step-words]'); return { said: document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? '', shown: e?.textContent ?? '', h: Math.round(e?.getBoundingClientRect().height ?? 0), tip: document.querySelector('[data-editor-undo] [data-step-full]')?.textContent ?? null }; });
        const says = (re, what) => within(page, `the line says ${what}`, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? ''), re.source, { timeout: 0 }));
        const key = async (k) => {
          await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
          await page.keyboard.press(k);
        };
        // FX4b review 1, S5: at 1024 x 768 at 130% text too, and the line against its neighbor, the trail. Review 2,
        // R2-S5: at the four sizes, with the long name in the trail (renamed twice, the second undone), the trail keeps
        // "Shows" and the start of the name in view.
        const sizes = [[1440, 900, 1, '.'], [1440, 900, 1.3, ','], [1024, 768, 1, ';'], [1024, 768, 1.3, '!']];
        for (const [w, h, t, mark] of sizes) {
          const textSize = () => page.evaluate((x) => { document.documentElement.style.fontSize = x === 1 ? '' : `${x * 100}%`; }, t);
          await page.setViewportSize({ width: w, height: h });
          await goto(page, `${gs.url}/v2/shows/:new`);
          await textSize();
          await within(page, 'a new show', page.locator('[data-editor-undo]').waitFor({ timeout: 0 }));
          await live(page);
          await key('Control+z');
          await says(/^Nothing to undo in /, '"Nothing to undo"');
          await goto(page, `${gs.url}/v2/shows/almanac`);
          await textSize();
          await within(page, 'almanac', page.locator('[data-timeline] [data-cue-box]').first().waitFor({ timeout: 0 }));
          const name = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true });
          await within(page, 'the show\'s panel', name.waitFor({ timeout: 0 }));
          // FX4b, TB12: the show's panel says how long the show is and what decides it (the words: cue.test.ts).
          if (w === 1440) assert.match(await page.locator('[data-panel=show] [data-length-line]').innerText(), /^\d+:\d\d(\.\d)? long: (it ends when its last cue, .+, ends\.|its own length)/, 'the length, and what decides it');
          let v = await versions();
          const longer = `${long}${mark}`;
          await name.fill(longer);
          await name.press('Enter');
          await within(page, 'renamed', changedFrom(v));
          v = await versions();
          await name.fill(`${longer} again`);
          await name.press('Enter');
          await within(page, 'renamed again', changedFrom(v));
          v = await versions();
          await within(page, 'the rename offered', page.waitForFunction(() => / renamed /.test(window.glowstack.mine()?.editing?.offers?.almanac?.undo?.text ?? ''), null, { timeout: 0 }));
          await key('Control+z');
          await within(page, 'the rename undone', changedFrom(v));
          await says(/^Undone: .* renamed /, 'the rename undone');
          const got = await line();
          const at = `${w} at ${t * 100}%`;
          assert.ok(got.h <= 32 * t, `${at}: one line: ${JSON.stringify(got)}`);
          assert.match(got.shown, /^Undone/, `${at}: led by its verb: ${JSON.stringify(got)}`);
          if (got.shown !== got.said) assert.equal(got.tip, got.said, `${at}: cut, its tip says it whole`);
          // R2-S5: the trail's own width holds "Shows" and the start of the show's name, both in view.
          const trail = await page.evaluate((whole) => {
            const nav = document.querySelector('header nav');
            const r = (e) => e.getBoundingClientRect();
            const home = nav.querySelector('a');
            const cur = nav.querySelector('[aria-current=page]');
            const n = r(nav), hr = r(home), cr = r(cur);
            const text = cur.textContent ?? '';
            return { width: Math.round(n.width), home: hr.right <= n.right + 0.5 && hr.width > 0 && home.textContent === 'Shows', current: text, currentInView: cr.width > 0 && cr.left < n.right && cr.right <= n.right + 0.5, start: whole.startsWith(text.replace(/…$/, '').trimEnd()) && text.replace(/…$/, '').trim().length >= 3 };
          }, `${longer}`);
          assert.ok(trail.home, `${at}: "Shows" whole in the trail ${JSON.stringify(trail)}`);
          assert.ok(trail.currentInView && trail.start, `${at}: the show's name, at least its start, in view ${JSON.stringify(trail)}`);
          console.log(`FX4b R2-S5 at ${at}: the trail ${JSON.stringify(trail)}, the line ${JSON.stringify(got.shown)}`);
          // S5: the trail is never drawn under the line: its visible part ends before the line's box begins.
          const apart = await page.evaluate(() => ({ trailRight: Math.round(document.querySelector('header nav')?.getBoundingClientRect().right ?? 0), lineLeft: Math.round(document.querySelector('[data-editor-undo]')?.getBoundingClientRect().left ?? 0) }));
          assert.ok(apart.trailRight <= apart.lineLeft + 0.5, `${at}: the trail clear of the line: ${JSON.stringify(apart)}`);
          // The first rename taken back too: the show is Almanac again for what follows.
          v = await versions();
          await key('Control+z');
          await within(page, 'the first rename undone', changedFrom(v));
          await within(page, 'Almanac again', page.waitForFunction(() => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.name === 'Almanac', null, { timeout: 0 }));
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      // FX4b, TB5: one press on Save saves. A new show with a cue; its name typed and the keyboard left in the field;
      // then one real pointer press on Save (down and up on the button): on the wire the name's change, then one save;
      // the trail says saved; the address is the saved show's. Then with the name's request held: no save before it
      // goes. Then by Enter on the button, the keyboard brought to it from the field.
      {
        const newShowWithCue = async () => {
          await goto(page, `${gs.url}/v2/shows/%3Anew`);
          await within(page, 'a new show', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
          if (!(await view(':new'))?.cues?.length) {
            const had = (await view(':new'))?.cues.length ?? 0;
            await page.getByRole('button', { name: 'Looks', exact: true }).click();
            await within(page, 'its Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
            await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
            await within(page, 'its cue', page.waitForFunction((n) => window.glowstack.mine()?.editing?.shows?.find((x) => x.show === ':new')?.cues.length === n + 1, had, { timeout: 0 }));
            await page.getByRole('button', { name: 'Settings', exact: true }).click();
          }
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
        };
        const name = () => page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true });
        const pointerPress = async () => {
          const b = await page.locator('[data-save] button').first().boundingBox();
          await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
          await page.mouse.down();
          await page.mouse.up();
        };
        const savedAs = async (slug, what) => {
          await within(page, `${what}: saved, at its address`, page.waitForURL(new RegExp(`/shows/${slug}$`), { timeout: 0 }));
          await within(page, `${what}: the trail says saved`, page.locator('nav [class*=saved]', { hasText: /^Saved/ }).waitFor({ timeout: 0 }));
        };
        // One pointer press.
        await newShowWithCue();
        from = sent.length;
        await name().fill('Paper lanterns');
        await pointerPress();
        await savedAs('paper-lanterns', 'one pointer press');
        assert.deepEqual(names(from).filter((n) => n === 'show.set' || n === 'show.save'), ['show.set', 'show.save'], 'one press saved: the name\'s change, then one save');
        // The name's request held: nothing saved before it goes.
        await newShowWithCue();
        from = sent.length;
        await name().fill('Paper moths');
        await paused(page, async () => {
          const held = await commandAnswer(page, 'show.set', { late: true });
          await pointerPress();
          await within(page, 'the name on its way', held.arrived);
          assert.deepEqual(names(from).filter((n) => n === 'show.save'), [], 'no save before the name has gone');
          await held.release();
        }, { live: true });
        await savedAs('paper-moths', 'the name held, then let go');
        assert.deepEqual(names(from).filter((n) => n === 'show.set' || n === 'show.save'), ['show.set', 'show.save'], 'the name, then the save');
        // By Enter, the keyboard brought to Save from the field.
        await newShowWithCue();
        from = sent.length;
        await name().fill('Paper owls');
        await page.locator('[data-save] button').first().focus();
        await page.keyboard.press('Enter');
        await savedAs('paper-owls', 'Enter on Save');
        assert.deepEqual(names(from).filter((n) => n === 'show.set' || n === 'show.save'), ['show.set', 'show.save'], 'by Enter: the name, then the save');
      }
      // FX4b, TB22: a change to the timeline made from the keyboard is said in the editor's status region, once per
      // step: a cue moved by a key; moved by a held key (said once, however many repeats); taken out by Delete; a look
      // added from Looks by Enter. The words: said.test.ts. Put back by Ctrl Z and taken out again by Ctrl Shift Z,
      // each is said once, by the top bar's line, and the region stays silent (FX11, the orchestrator's answer 5).
      {
        await goto(page, `${gs.url}/v2/shows/almanac`);
        await within(page, 'almanac', page.locator('[data-timeline] [data-cue-box]').first().waitFor({ timeout: 0 }));
        const said = () => page.locator('[data-editor-said]').innerText();
        await page.evaluate(() => {
          window.__said = 0;
          new MutationObserver(() => { window.__said++; }).observe(document.querySelector('[data-editor-said]'), { childList: true, characterData: true, subtree: true });
        });
        const saysNow = (re, what) => within(page, what, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-editor-said]')?.textContent ?? ''), re.source, { timeout: 0 }));
        const cue = page.locator('[data-show-part=cue]').nth(3);
        const name = (await cue.getAttribute('aria-label'))?.split(',')[0] ?? '';
        let v = await versions();
        await cue.focus();
        await page.keyboard.press('ArrowRight');
        await within(page, 'moved by a key', changedFrom(v));
        await saysNow(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} moved to \\d+:\\d\\d(\\.\\d)?, on .+\\.$`), 'said: moved by a key');
        // Held: three downs, one up; said once.
        const before = await page.evaluate(() => window.__said);
        v = await versions();
        await page.keyboard.down('ArrowRight');
        await page.keyboard.down('ArrowRight');
        await page.keyboard.down('ArrowRight');
        await page.keyboard.up('ArrowRight');
        await within(page, 'moved by a held key', changedFrom(v));
        await within(page, 'said after the held key', page.waitForFunction((n) => window.__said > n, before, { timeout: 0 }));
        assert.equal(await page.evaluate((n) => window.__said - n, before), 1, 'a held key: said once');
        assert.match(await said(), / moved to /, 'and says the move');
        // FX4b review 1, S4: what it says is where the cue is once its steps have arrived.
        {
          const key = await cue.getAttribute('data-cue');
          const m = /moved to (\d+):(\d\d(?:\.\d)?), on /.exec(await said());
          const told = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
          await within(page, 'the cue where it was said to be', page.waitForFunction(([k, t]) => Math.abs((window.glowstack.mine()?.editing?.shows?.find((x) => x.show === 'almanac')?.cues.find((c) => c.key === k)?.at ?? -1) - t) < 0.05, [key, told], { timeout: 0 }));
        }
        v = await versions();
        await cue.focus();
        await page.keyboard.press('Delete');
        await within(page, 'taken out', changedFrom(v));
        // S4: a removal says the cue, its start and its row.
        await saysNow(/ taken out, from \d+:\d\d(\.\d)? on .+\.$/, 'said: taken out, its start and row');
        const line = (re, what) => within(page, what, page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-editor-undo] [role="status"]')?.textContent ?? ''), re.source, { timeout: 0 }));
        let quiet = await page.evaluate(() => window.__said);
        v = await versions();
        await page.keyboard.press('Control+z');
        await within(page, 'put back', changedFrom(v));
        await line(/^Undone/, 'said by the line: put back by Ctrl Z');
        assert.equal(await page.evaluate(() => window.__said), quiet, 'Ctrl Z: the region silent, the line says it');
        // S4: and taken out again by Redo, said so, by the line alone.
        quiet = await page.evaluate(() => window.__said);
        v = await versions();
        await page.keyboard.press('Control+Shift+z');
        await within(page, 'taken out again', changedFrom(v));
        await line(/^Redone/, 'said by the line: taken out again by Ctrl Shift Z');
        assert.equal(await page.evaluate(() => window.__said), quiet, 'Ctrl Shift Z: the region silent, the line says it');
        await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, 'Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        v = await versions();
        await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
        await within(page, 'a look added', changedFrom(v));
        await saysNow(/ added at \d+:\d\d(\.\d)?, on .+\.$/, 'said: added from Looks');
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
      }
      // FX4b, TB21: adding a cue never takes the start of the work off the screen. A new show with one short cue; the
      // playhead at 0:08; a show several times longer than the view added there: the first cue and the playhead stay in
      // the rows' visible box, the scale is the one before (the first cue as wide), and the fit control is there;
      // pressed, the note says the whole show is in view.
      {
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'a new show', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        for (const k of ((await view(':new'))?.cues ?? []).map((c) => c.key)) {
          const v0 = await versions();
          await page.locator(`[data-show-part=cue][data-cue="${k}"]`).focus();
          await page.keyboard.press('Delete');
          await within(page, 'an earlier cue taken out', changedFrom(v0));
        }
        if (!(await page.locator('[data-panel=looks]').count())) await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, 'Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        let v = await versions();
        await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
        await within(page, 'the short cue', changedFrom(v));
        const firstKey = (await view(':new')).cues[0].key;
        // FX4b, TB23: chosen at the timeline's start, its name begins right of its start handle (its plate clear of it).
        {
          await page.locator(`[data-show-part=cue][data-cue="${firstKey}"]`).click();
          const g = await page.evaluate((k) => {
            const c = document.querySelector(`[data-cue-box="${k}"]`);
            const plate = c?.querySelector('[data-plate]')?.getBoundingClientRect();
            const start = c?.querySelector('[class*=hStart]')?.getBoundingClientRect();
            return { atStart: c?.getAttribute('data-at-start') === 'true', plate: plate ? Math.round(plate.left) : null, handle: start ? Math.round(start.right) : null };
          }, firstKey);
          assert.ok(g.atStart && g.plate !== null && g.handle !== null, `a chosen cue at the start, with its name and its start handle: ${JSON.stringify(g)}`);
          assert.ok(g.plate >= g.handle - 0.5, `its name clear of the start handle: ${JSON.stringify(g)}`);
          await page.keyboard.press('Escape');
          await page.getByRole('button', { name: 'Looks', exact: true }).click();
          await within(page, 'Looks again', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        }
        const boxOf = () => page.evaluate((k) => {
          const sc = document.querySelector('[data-scroller]').getBoundingClientRect();
          const names = document.querySelector('[data-row-name]')?.getBoundingClientRect().right ?? sc.left;
          const c = document.querySelector(`[data-cue-box="${k}"]`)?.getBoundingClientRect();
          const p = document.querySelector('[data-playhead]')?.getBoundingClientRect();
          const inside = (r) => !!r && r.left >= names - 0.5 && r.left <= sc.right + 0.5;
          return { w: c ? Math.round(c.width) : null, cue: inside(c), playhead: inside(p) };
        }, firstKey);
        const before = await boxOf();
        await page.evaluate(() => window.glowstack.send('rehearse', { show: ':new', at: 8 }));
        await within(page, 'the playhead at 0:08', page.waitForFunction(() => Math.abs((window.glowstack.mine()?.rehearsal?.clock?.at ?? 0) - 8) < 0.5, null, { timeout: 0 }));
        const chips = page.locator('[data-panel=looks] [role=group]').last().getByRole('button');
        await chips.filter({ hasText: /^Shows/ }).first().click();
        await within(page, 'the shows in Looks', page.locator('[data-panel=looks] [data-look="almanac"]').waitFor({ timeout: 0 }));
        v = await versions();
        await page.locator('[data-panel=looks] [data-look="almanac"]').locator('button, [role=button]').first().press('Enter');
        await within(page, 'the long show added', changedFrom(v));
        await within(page, 'drawn', page.waitForFunction((n) => document.querySelectorAll('[data-cue-box]').length === n, 2, { timeout: 0 }));
        const after = await boxOf();
        assert.ok(after.cue, `the first cue in view: ${JSON.stringify(after)}`);
        assert.ok(after.playhead, `the playhead in view: ${JSON.stringify(after)}`);
        assert.equal(after.w, before.w, 'the scale as before');
        await within(page, 'the fit control', page.locator('[data-fit-show] button').waitFor({ timeout: 0 }));
        await page.locator('[data-fit-show] button').click();
        await within(page, 'the note: the whole show in view', page.locator('[data-zoom-why]', { hasText: 'The whole show is in view' }).waitFor({ timeout: 0 }));
        assert.equal(await page.locator('[data-fit-show]').count(), 0, 'and no fit control once it is');
      }
      // FX4b, TB20, TB15 (choices 4 and 5): a show never named is asked for a name by its first Save, once: nothing is
      // sent, the keyboard is in Name with its words chosen, a line says to name it; the next Save saves under what is
      // there. A name another show or look has is said at the field, with one press for the next free name.
      {
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'a new show', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        if (!(await view(':new'))?.cues?.length) {
          if (!(await page.locator('[data-panel=looks]').count())) await page.getByRole('button', { name: 'Looks', exact: true }).click();
          await within(page, 'Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
          const v0 = await versions();
          await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
          await within(page, 'a cue', changedFrom(v0));
        }
        assert.equal((await view(':new')).name, 'New show', 'never named');
        // FX4b review 1, S2: the keyboard in Name, nothing typed, Ctrl S: asked, nothing saved (decided after the
        // field's commit, not by whether a field was in use).
        from = sent.length;
        await page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true }).focus();
        await page.keyboard.press('Control+s');
        await within(page, 'Ctrl S in an unchanged Name: asked to name it', page.locator('[data-name-says]', { hasText: /^Give it a name, then press Save again\./ }).waitFor({ timeout: 0 }));
        assert.deepEqual(names(from).filter((n) => n === 'show.save'), [], 'Ctrl S in an unchanged Name saves nothing');
        // Opened again, asked afresh: the first press on Save.
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'the new show again', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        from = sent.length;
        await page.locator('[data-save] button').first().click();
        await within(page, 'asked to name it', page.locator('[data-name-says]', { hasText: /^Give it a name, then press Save again\./ }).waitFor({ timeout: 0 }));
        assert.deepEqual(names(from).filter((n) => n.startsWith('show.')), [], 'the first Save sends nothing');
        assert.deepEqual(await page.evaluate(() => { const f = document.activeElement; return [f?.closest('[data-name-field]') !== null, f?.selectionStart, f?.selectionEnd, f?.value?.length]; }), [true, 0, 'New show'.length, 'New show'.length], 'the keyboard in Name, its words chosen');
        // A name already in use, said, with the next free one in one press.
        const nameBox = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true });
        let v = await versions();
        await nameBox.fill('Almanac');
        await nameBox.press('Enter');
        await within(page, 'named', changedFrom(v));
        await within(page, 'said in use', page.locator('[data-name-says]', { hasText: /^Another show or look is already called Almanac\./ }).waitFor({ timeout: 0 }));
        v = await versions();
        await page.locator('[data-name-says]').getByRole('button', { name: /^Call it Almanac \d+$/ }).click();
        await within(page, 'the next free name taken', changedFrom(v));
        assert.match((await view(':new')).name, /^Almanac \d+$/, 'named with a number');
        assert.equal(await page.locator('[data-name-says]').count(), 0, 'and nothing more said');
        // The next Save saves under what is there.
        from = sent.length;
        await page.locator('[data-save] button').first().click();
        await within(page, 'saved', page.waitForURL(/\/shows\/almanac-\d+$/, { timeout: 0 }));
        assert.deepEqual(names(from).filter((n) => n === 'show.save'), ['show.save'], 'the next press saved');
      }
      // FX4b, TB25: saving does not change the timeline's scale or where it is scrolled. A new show opened empty (its
      // minute of ruler), one short cue added, named and saved: the editor moves to the show's own address, and the
      // ruler's marks and the scroll are as they were.
      {
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'a new show', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        for (const k of ((await view(':new'))?.cues ?? []).map((c) => c.key)) {
          const v0 = await versions();
          await page.locator(`[data-show-part=cue][data-cue="${k}"]`).focus();
          await page.keyboard.press('Delete');
          await within(page, 'an earlier cue taken out', changedFrom(v0));
        }
        await goto(page, `${gs.url}/v2/shows/%3Anew`);
        await within(page, 'the new show, empty', page.waitForSelector('[data-show-editor][data-show=":new"]', { timeout: 0 }));
        if (!(await page.locator('[data-panel=looks]').count())) await page.getByRole('button', { name: 'Looks', exact: true }).click();
        await within(page, 'Looks', page.locator('[data-panel=looks] [data-look]').first().waitFor({ timeout: 0 }));
        let v = await versions();
        await page.locator('[data-panel=looks] [data-look]').first().locator('button, [role=button]').first().press('Enter');
        await within(page, 'one short cue', changedFrom(v));
        await page.getByRole('button', { name: 'Settings', exact: true }).click();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        const nameBox = page.locator('[data-panel=show]').getByRole('textbox', { name: 'Name', exact: true });
        v = await versions();
        await nameBox.fill('Kite trail');
        await nameBox.press('Enter');
        await within(page, 'named', changedFrom(v));
        const ruler = () => page.evaluate(() => JSON.stringify({ ticks: [...document.querySelectorAll('[data-ruler] [class*=tick]')].map((e) => [e.textContent, Math.round(e.getBoundingClientRect().left)]), left: document.querySelector('[data-scroller]').scrollLeft }));
        const rulerBefore = await ruler();
        await page.locator('[data-save] button').first().click();
        await within(page, 'saved, at its address', page.waitForURL(/\/shows\/kite-trail$/, { timeout: 0 }));
        await within(page, 'the saved show drawn', page.waitForSelector('[data-show-editor][data-show="kite-trail"] [data-cue-box]', { timeout: 0 }));
        assert.equal(await ruler(), rulerBefore, 'saving kept the timeline\'s scale and scroll');
      }
      // FX4b, TB35: the playhead's Home and End (Page Up and Page Down: playhead.test.ts's table).
      {
        await goto(page, `${gs.url}/v2/shows/almanac`);
        await within(page, 'almanac', page.locator('[data-timeline] [data-cue-box]').first().waitFor({ timeout: 0 }));
        const len = (await view('almanac')).length;
        await page.locator('[data-playhead]').focus();
        await page.keyboard.press('End');
        await within(page, 'End: the end', page.waitForFunction((l) => Math.abs((window.glowstack.mine()?.rehearsal?.clock?.at ?? -1) - l) < 0.15, len, { timeout: 0 }));
        await page.keyboard.press('Home');
        await within(page, 'Home: the start', page.waitForFunction(() => (window.glowstack.mine()?.rehearsal?.clock?.at ?? -1) < 0.15 && (window.glowstack.mine()?.rehearsal?.clock?.at ?? -1) >= 0, null, { timeout: 0 }));
      }
    } finally {
      await ctx.close();
    }
  });

  // D6, job O5: try a look on at a desk, turn its travel with the handle on the house, see the try-on follow, save the
  // travel by name, put it on and find it on the phone. Each handle's rule is handles.test.ts's; this reads that the
  // studio draws and wires them: a grip where its point projects, still there when the camera turns; a key and a drag
  // each change the try-on (the one sender, decision 27); the path straight down's switch; Save this travel.
  d6.test('D6, job O5: a handle on the house turns the try-on, stays on its strips as the camera moves, and the travel saved by name is on the phone', { skip }, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const phoneCtx = await browser.newContext(VIEWPORTS[0]);
    try {
      await ctx.clock.install(); // this desk's clock, so a held answer's reads can stop it (paused)
      const page = await ctx.newPage();
      const seen = watch(page);
      await goto(page, `${gs.url}/v2/`, { waitUntil: 'load' });
      await live(page);
      await page.locator('[data-house="drawn"]').waitFor();
      await page.locator('[data-look]').first().click();
      await page.locator('[data-panel="settings"] [data-groups]').waitFor();
      await openGroup(page, 'Travels');
      await page.locator('[data-panel="settings"] [data-setting="mapping"]').waitFor();
      // Ripple: a pin, on the site's radial travel's center.
      await page.getByRole('radio', { name: /Ripple/ }).click();
      const pin = page.locator('[data-handle="pin"]');
      await pin.waitFor();
      // Where the grip is drawn is where its point projects through the renderer, in the canvas's pixels.
      const offBy = () =>
        page.evaluate(() => {
          const g = document.querySelector('[data-handle="pin"]');
          const at = g.getAttribute('data-at').split(',').map(Number);
          const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
          const r = g.getBoundingClientRect();
          const want = window.glowstack.house().project([at])[0];
          return { dx: r.left + r.width / 2 - o.left - want.x, dy: r.top + r.height / 2 - o.top - want.y, x: want.x, y: want.y };
        });
      const before = await offBy();
      assert.ok(Math.abs(before.dx) < 1 && Math.abs(before.dy) < 1, `the pin is drawn where its point is: ${JSON.stringify(before)}`);
      // The camera turned (Ctrl and an arrow, the picture's own): the pin is redrawn where its point now is. Waited
      // for as one reading of both, the drawn grip and its point's projection, which it returns (review 3, M1).
      await page.locator('section[data-house] canvas').focus();
      await page.keyboard.press('Control+ArrowRight');
      const turned = await (
        await page.waitForFunction((b) => {
          const g = document.querySelector('[data-handle="pin"]');
          const at = g?.getAttribute('data-at')?.split(',').map(Number);
          if (!at) return null;
          const w = window.glowstack.house().project([at])[0];
          const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
          const r = g.getBoundingClientRect();
          const dx = r.left + r.width / 2 - o.left - w.x;
          const dy = r.top + r.height / 2 - o.top - w.y;
          // The camera has moved the point, and the grip is drawn where the point now projects.
          return Math.hypot(w.x - b.x, w.y - b.y) > 2 && Math.abs(dx) < 1 && Math.abs(dy) < 1 ? { dx, dy, x: w.x, y: w.y } : null;
        }, before)
      ).jsonValue();
      assert.ok(turned, 'turned, the pin is still on its point');
      // S49 (FX2): moved until the pin is off the picture, a marker at the edge points to it; pressed, the picture's own
      // view comes back and the pin with it.
      await page.locator('section[data-house] canvas').focus();
      for (let i = 0; i < 40 && (await page.locator('[data-handle-off]').count()) === 0; i++) await page.keyboard.press('Shift+ArrowLeft');
      await within(page, 'the marker of the pin off the picture', page.locator('[data-handle-off]').waitFor());
      assert.equal(await page.locator('[data-handle="pin"]').count(), 0, 'the pin itself is off the picture');
      await page.locator('[data-handle-off]').click();
      await within(page, 'the pin back in view', page.locator('[data-handle="pin"]').waitFor());
      // A handle's change refused (review 3, M3): said under Travels, with its fix; the pin stays at the server's travel;
      // the next change that is done clears it.
      const startWords = await pin.getAttribute('aria-valuetext');
      await commandAnswer(page, 'tryon.change', { refuse: { code: 'busy', text: 'This travel can\'t be changed now.', fix: 'Choose another point.' } });
      await pin.focus();
      await page.keyboard.press('ArrowRight');
      const refusal = page.locator('[data-setting="mapping"] [data-travel-refused][role="alert"]');
      await refusal.waitFor();
      assert.equal(await refusal.innerText(), 'This travel can\'t be changed now. Choose another point.');
      await page.waitForFunction((w) => document.querySelector('[data-handle="pin"]')?.getAttribute('aria-valuetext') === w, startWords);
      // A key moves the pin, and the try-on follows: its travel is its own now, not saved, and the panel says so.
      const center = () => page.evaluate(() => JSON.stringify(window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping?.center ?? null));
      // The key held (review 3, S4; the kit's heldKey, which the studio's dispatcher asks first): its first keydown
      // moves the pin; with the keyboard taken to the picture and back, a repeat of the same held key sends nothing
      // (K2b: a held key's sequence ends on any change of focus, back to the same grip included; review 4, N2).
      const changes = [];
      const count = (r) => r.method() === 'POST' && r.url().includes('/do/tryon.change') && changes.push(r.url());
      page.on('request', count);
      await pin.focus();
      await page.keyboard.down('ArrowRight');
      await page.waitForFunction(() => Array.isArray(window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping?.center));
      const sentOnce = changes.length;
      await page.locator('section[data-house] canvas').focus();
      await pin.focus();
      await page.keyboard.down('ArrowRight'); // the same key, still held: a repeat
      const marker = page.waitForRequest((r) => r.url().endsWith('/api/ui/v1/site?d6-held'));
      await page.evaluate(() => fetch('/api/ui/v1/site?d6-held'));
      await marker;
      await page.keyboard.up('ArrowRight');
      page.off('request', count);
      assert.equal(changes.length, sentOnce, 'a repeat of a key held across the keyboard leaving the grip sends nothing');
      const byKey = await center();
      const k = JSON.parse(byKey);
      // The grip redrawn where the key put it, before a pointer starts from it.
      await page.waitForFunction((w) => (document.querySelector('[data-handle="pin"]')?.getAttribute('data-at') ?? '').split(',').slice(0, 2).join(',') === w, `${k[0].toFixed(3)},${k[1].toFixed(3)}`);
      await within(page, 'the travel said moved on this screen', page.locator('[data-travel-moved="screen"]').waitFor());
      assert.equal(await page.locator('[data-travel-name]').innerText(), 'Moved by hand');
      assert.equal(await page.locator('[data-travel-where]').innerText(), 'This screen only · Put on the house sends it');
      assert.equal(await refusal.count(), 0, 'a change that was done cleared the refusal');
      // A drag moves it too, through its press (claimed at the grip's own pointer-down). Its first change's answer is
      // held (review 3, M2): with it unanswered and the released value waiting behind it, Save this travel is disabled,
      // with its reason; answered, it is pressable once the released value is answered and shown.
      const saveTravel = page.getByRole('button', { name: 'Save this travel' });
      const box = await pin.boundingBox();
      const held = await commandAnswer(page, 'tryon.change', { hold: true });
      await paused(page, async () => {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x - 80, box.y + 50, { steps: 5 });
        await page.mouse.up();
        await held.arrived;
        assert.equal(await saveTravel.isDisabled(), true, 'Save this travel waits while the drag\'s changes are unanswered');
        await held.release();
        // Settled: nothing of the drag unanswered or waiting (Save pressable again, the panel's own mark), and the
        // grip shows the server's value.
        await page.waitForFunction(() => {
          const b = [...document.querySelectorAll('[data-travel-moved] button')].find((x) => x.textContent === 'Save this travel');
          return b && !b.disabled;
        });
      }, { live: true });
      // The point and the pin's words, read together: one settled value (review 3, M1). Let go near a node, the pin
      // snaps to it (handles.test.ts holds which); either way it says where it is.
      const settled = await page.evaluate(() => ({
        center: window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping?.center ?? null,
        said: document.querySelector('[data-handle="pin"]')?.getAttribute('aria-valuetext'),
      }));
      const moved = settled.center;
      assert.notEqual(JSON.stringify(moved), byKey, 'the drag moved it');
      // FX2b, SB42: in the owner's words: the nearest named place, and how far in feet (the home unit), never a node's
      // file name or meters.
      assert.match(settled.said, /^(At [^,]+|Near [^,]+, [\d.]+ ft away)$/, `the pin says where it is: ${settled.said}`);
      assert.doesNotMatch(settled.said, /\d m\b|[a-z]+-[a-z]+/, `not in meters or by a file name: ${settled.said}`);
      // Saved by name: the look travels along the saved travel, and the panel names it.
      await page.getByRole('button', { name: 'Save this travel' }).click();
      await page.getByLabel('Name for this travel').fill('Ripple from the yard');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[data-travel-name]')?.textContent === 'Ripple from the yard');
      const saved = await page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping);
      assert.equal(typeof saved, 'string', `the try-on travels along the saved travel: ${JSON.stringify(saved)}`);
      // What was kept is the released value, the one the look carried (review 3, M2).
      const kept = (await (await fetch(gs.url + '/api/ui/v1/site')).json()).travels.find((t) => t.id === saved);
      assert.deepEqual(kept?.def?.center, moved, 'the saved travel holds the released point');
      // The path straight down (the site's "falling", the Sweep tile's first): upright, its switch Down.
      await openGroup(page, 'Travels');
      await page.getByRole('radio', { name: /Sweep/ }).click();
      await page.locator('[data-handle="flip"]').waitFor();
      assert.equal(await page.locator('[data-arrow]').getAttribute('data-arrow'), 'upright');
      await page.waitForFunction(() => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping === 'falling');
      // FX2b, SB3 (SB27, SB35): a drag that starts on the sweep's arrow, on its line or at its far end, never turns the
      // picture (its view read, not a screenshot); the handle is drawn on the house; the up-and-down control is a switch
      // drawn as one, its line clear of it, its name what it sets and its value the way drawn; one drag of the grip
      // takes the sweep across the house, and a drag of the ground grip turns its heading in its label and in what Put
      // on sends. Holds: the large site's falling sweep, at 1440, from the picture's own view. Not: a route's line
      // (a tap on a strip under it adds the strip; it takes no press).
      {
        const view = () => page.evaluate(() => JSON.stringify(window.glowstack.house().project([[0, 0, 0], [5, 5, 3], [-5, 2, 1]]).map((q) => [Math.round(q.x), Math.round(q.y)])));
        const ends = () => page.evaluate(() => {
          const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
          const pts = document.querySelector('[data-arrow]').getAttribute('points').split(' ').map((q) => q.split(',').map(Number));
          return pts.map(([x, y]) => [o.left + x, o.top + y]);
        });
        const v0 = await view();
        const [[tx, ty], [hx, hy]] = await ends();
        for (const [what, x, y] of [['the middle of its line', (tx + hx) / 2, (ty + hy) / 2], ['its far end', tx, ty]]) {
          // Held from down to up at a stopped clock with the link live (FX2b, review 1, M7): a driver descheduled between
          // them never crosses the live gate's time.
          await paused(page, async () => {
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 120, y + 40, { steps: 6 });
            await page.mouse.up();
          }, { live: true });
          assert.equal(await view(), v0, `a drag from ${what} leaves the picture's view as it was`);
        }
        // On the house: the grip inside the box of the lights the picture draws (read by picking the picture).
        const on = await page.evaluate(() => {
          const h = window.glowstack.house();
          const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (let x = 0; x < o.width; x += 16) for (let y = 0; y < o.height; y += 16) {
            const q = h.pick(x, y);
            if (q && q.strip !== null) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
          }
          const g = document.querySelector('[data-handle="turn"]')?.getBoundingClientRect();
          const gx = g ? g.left + g.width / 2 - o.left : NaN;
          const gy = g ? g.top + g.height / 2 - o.top : NaN;
          return { box: [x0, y0, x1, y1], grip: [gx, gy], ok: gx >= x0 && gx <= x1 && gy >= y0 && gy <= y1 };
        });
        assert.ok(on.ok, `the sweep's grip is drawn on the house: ${JSON.stringify(on)}`);
        // The switch: a group of two, its name what it sets, the way checked the one drawn; its line clear of it.
        const sw = () => page.evaluate(() => {
          const f = document.querySelector('[data-handle="flip"]');
          const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
          const b = f.getBoundingClientRect();
          const pts = document.querySelector('[data-arrow]').getAttribute('points').split(' ').map((q) => q.split(',').map(Number)).map(([x, y]) => [o.left + x, o.top + y]);
          const [[ax, ay], [bx, by]] = pts;
          let crosses = false;
          for (let i = 0; i <= 50; i++) { const x = ax + ((bx - ax) * i) / 50; const y = ay + ((by - ay) * i) / 50; if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) crosses = true; }
          return { role: f.getAttribute('role'), name: f.getAttribute('aria-label'), checked: [...f.querySelectorAll('[role="radio"][aria-checked="true"]')].map((r) => r.textContent), crosses, headUp: by < ay };
        });
        const s1 = await sw();
        assert.deepEqual([s1.role, s1.name, s1.checked, s1.crosses, s1.headUp], ['radiogroup', 'Up or down the house', ['Down'], false, false], `the switch, down: ${JSON.stringify(s1)}`);
        await page.locator('[data-handle="flip"] [role="radio"]', { hasText: 'Up' }).click();
        await within(page, 'the sweep turned up', page.waitForFunction(() => document.querySelector('[data-handle="flip"]')?.getAttribute('data-way') === 'up'));
        const s2 = await sw();
        assert.deepEqual([s2.name, s2.checked, s2.crosses, s2.headUp], ['Up or down the house', ['Up'], false, true], `the switch, up: ${JSON.stringify(s2)}`);
        // One drag of the grip, out across the ground: the sweep runs across the house.
        const g = await page.locator('[data-handle="turn"]').boundingBox();
        await paused(page, async () => {
          await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
          await page.mouse.down();
          await page.mouse.move(g.x + 260, g.y + 120, { steps: 10 });
          await page.mouse.up();
        }, { live: true });
        await within(page, 'the sweep across the house', page.waitForFunction(() => document.querySelector('[data-arrow]')?.getAttribute('data-arrow') === 'ground'));
        const heading = async () => {
          await within(page, 'its heading settled', page.waitForFunction(() => {
            const m = window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping;
            const said = /^Heading (\d+)°/.exec(document.querySelector('[data-handle-label]')?.textContent ?? '');
            return said && m && typeof m === 'object' && m.angle === `${said[1]} deg`;
          }));
          return page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping?.angle);
        };
        const first = await heading();
        // The ground grip, dragged the other way round: the label and what Put on sends say the new heading.
        const g2 = await page.locator('[data-handle="turn"]').boundingBox();
        await paused(page, async () => {
          await page.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2);
          await page.mouse.down();
          await page.mouse.move(g2.x - 200, g2.y + 140, { steps: 10 });
          await page.mouse.up();
        }, { live: true });
        await within(page, 'the heading turned', page.waitForFunction((was) => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping?.angle !== was, first));
        await heading();
      }
      // A route (the site's fence walk): its points numbered; a tap on a strip adds it, Take the last strip off takes it back.
      await page.getByRole('radio', { name: /Route/ }).click();
      // Steps, not pills: points at one place share one pill that reads each step (review 3, S3).
      const points = () => page.evaluate(() => [...document.querySelectorAll('[data-route-steps]')].reduce((n, e) => n + e.getAttribute('data-route-steps').split(',').length, 0));
      await page.locator('[data-route-point="1"]').waitFor();
      const drawn = await points();
      const p1 = await page.locator('[data-route-point="1"]').boundingBox();
      await page.mouse.click(p1.x + p1.width / 2, p1.y + p1.height / 2); // the point is ink: the tap reaches the picture under it
      await page.waitForFunction((n) => [...document.querySelectorAll('[data-route-steps]')].reduce((m, e) => m + e.getAttribute('data-route-steps').split(',').length, 0) === n + 2, drawn);
      // The same strip again: added there and back, so its far end is a point twice, and its pill reads both steps.
      await page.mouse.click(p1.x + p1.width / 2, p1.y + p1.height / 2);
      await page.waitForFunction((n) => [...document.querySelectorAll('[data-route-steps]')].reduce((m, e) => m + e.getAttribute('data-route-steps').split(',').length, 0) === n + 4, drawn);
      assert.ok(await page.evaluate(() => [...document.querySelectorAll('[data-route-steps]')].some((e) => e.getAttribute('data-route-steps').includes(',') && e.textContent.includes(', '))), 'a place twice on the route reads both steps');
      await page.getByRole('button', { name: 'Take the last strip off' }).click();
      await page.waitForFunction((n) => [...document.querySelectorAll('[data-route-steps]')].reduce((m, e) => m + e.getAttribute('data-route-steps').split(',').length, 0) === n + 2, drawn);
      await page.getByRole('button', { name: 'Take the last strip off' }).click();
      await page.waitForFunction((n) => [...document.querySelectorAll('[data-route-steps]')].reduce((m, e) => m + e.getAttribute('data-route-steps').split(',').length, 0) === n, drawn);
      // The design's drawn cues (review 3, S1): a roofline's arrows along its path (its pieces from the server's solve),
      // a sweep's wave fronts with its heading in degrees, an Around's curved arrow.
      await page.getByRole('radio', { name: /Roofline/ }).click();
      await page.locator('[data-path-arrow]').first().waitFor();
      await page.locator('[data-travel-name]').click();
      await page.locator('[data-panel="settings"]').getByText('Across the yard', { exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-front]').length === 5);
      assert.match(await page.locator('[data-handle-label]').innerText(), /^Heading 0°/, 'a sweep along x is labeled with its heading');
      // S15 (FX2): its speed in the words its setting uses (FX1's units.speedWords, the home unit), never in lights.
      // FX2d: the label is drawn while Travels is open; the speed setting is in the look's own group.
      const labelSpeed = (await page.locator('[data-handle-label]').innerText()).split(' · ')[1] ?? null;
      await openGroup(page, 'Look');
      const speedRow = await page.locator('[data-panel="settings"] [data-setting="speed"]').innerText().catch(() => '');
      await openGroup(page, 'Travels');
      await page.waitForFunction(() => document.querySelectorAll('[data-front]').length === 5);
      assert.equal(labelSpeed, (speedRow.split('\n')[1] ?? '').replace(/ (forward|backward)$/, '') || null, 'the label and the speed setting say one speed');
      assert.doesNotMatch(await page.locator('[data-handle-label]').innerText(), /px|lights?\//, 'never in lights');
      // WP21: the label stays whole inside the picture when the picture moves its point near an edge (centred on its
      // point it ran past the edge, cut: the sweep on a real house at 900 px with 130% text).
      {
        // At 130% text the label is tall enough to reach the note at the picture's top (the note is drawn beside the
        // picture's section, over it): the walk goes up and down too, and counts the steps where it was hidden for it.
        // At 900 px (the sweep's edge, resized from a desk) the note takes two lines and reaches lower.
        const was = page.viewportSize();
        await page.setViewportSize({ width: 900, height: 700 });
        await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
        const pic = page.getByRole('img', { name: /^The house, drawn/ }).first();
        await pic.focus();
        let near = 0;
        let met = 0;
        // Each leg from where the last left it; '0' brings the picture back to its own view, and a leg 'over' steps to
        // the right only until the label is over the note's columns (as a state: how many steps that takes is the
        // picture's fit, FX10's one-line key made the picture taller at 900 px and 12 steps took the label out of it)
        // before it pans up and down.
        const overNote = () => page.evaluate(() => {
          const l = document.querySelector('[data-handle-label]')?.getBoundingClientRect();
          const n = document.querySelector('[data-house-label], [data-rehearsing]')?.getBoundingClientRect();
          return !l || !n || (l.left < n.right && l.right > n.left);
        });
        const legs = [['Shift+ArrowLeft', 40], ['Shift+ArrowRight', 80], ['0', 1], ['over', 12], ['Shift+ArrowDown', 40], ['0', 1], ['over', 12], ['Shift+ArrowUp', 40]];
        for (const [leg, n] of legs) {
          const key = leg === 'over' ? 'Shift+ArrowRight' : leg;
          for (let i = 0; i < n; i++) {
            if (leg === 'over' && (await overNote())) break;
            await page.keyboard.press(key);
            await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
            const r = await page.evaluate(() => {
              const l = document.querySelector('[data-handle-label]');
              if (!l) return null;
              if (l.hidden) return { hidden: true };
              const b = l.closest('section').getBoundingClientRect();
              const x = l.getBoundingClientRect();
              const point = parseFloat(getComputedStyle(l).left) + l.offsetParent.getBoundingClientRect().left;
              const n = document.querySelector('[data-house-label], [data-rehearsing]')?.getBoundingClientRect();
              const under = !!n && n.width > 0 && x.top < n.bottom && x.bottom > n.top && x.left < n.right && x.right > n.left;
              return { inside: x.left >= b.left - 0.5 && x.right <= b.right + 0.5, under, near: point - b.left < x.width / 2 || b.right - point < x.width / 2, x: [x.left, x.right], b: [b.left, b.right] };
            });
            if (!r) continue;
            if (r.hidden) { met++; continue; }
            assert.ok(r.inside, `the travel's label whole inside the picture: ${JSON.stringify(r)}`);
            assert.ok(!r.under, `the travel's label never under the picture's note: ${JSON.stringify(r)}`);
            if (r.near) near++;
          }
        }
        assert.ok(near > 0, 'the picture was moved until the label\'s point was near an edge');
        assert.ok(met > 0, 'the picture was moved until the label met the note, and it was hidden there');
        await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
        await page.setViewportSize(was);
        await pic.focus();
        await page.keyboard.press('0');
      }
      await page.getByRole('radio', { name: /Around/ }).click();
      await page.locator('[data-arc]').waitFor();
      // Back to the saved ripple, from the list of saved travels (the Ripple tile takes the site's first), then Put on.
      await page.locator('[data-travel-name]').click();
      await page.locator('[data-panel="settings"]').getByText('Ripple from the yard', { exact: true }).click();
      await page.waitForFunction((id) => window.glowstack.mine()?.tryon?.looks?.[0]?.values?.mapping === id, saved);
      const putting = page.waitForResponse((r) => r.url().includes('/do/tryon.put_on'));
      await page.getByRole('button', { name: /^Put on/ }).click();
      await (await putting).finished();
      const on = (await layers()).find((l) => l.params?.mapping === saved);
      assert.ok(on, `the look on the house travels along ${saved}`);
      // On the phone: the look's Travels names the saved travel.
      const phonePage = await phoneCtx.newPage();
      await goto(phonePage, `${gs.url}/v2/look/${on.id}`, { waitUntil: 'load' });
      await phonePage.locator('[data-setting="mapping"]', { hasText: 'Ripple from the yard' }).waitFor();
      // S2, S4 (all three reviewers): a travel moved on a look that is on, then put on the house, is said to be on the
      // house, in the neutral color, and Save this travel can be pressed: the panel no longer says "this screen only"
      // and no wait is left that cannot end. The row chosen, its pin stepped (the first change makes the edit), Put on.
      await page.locator(`[data-row-name="${on.id}"] button`).first().click();
      await within(page, 'the look on the house in the panel, its pin drawn', page.locator('[data-handle="pin"]').waitFor());
      await page.locator('[data-handle="pin"]').focus();
      await page.keyboard.press('ArrowRight');
      await within(page, 'the moved travel said to be this screen only', page.locator('[data-travel-moved="screen"]').waitFor());
      const putMoved = page.waitForResponse((r) => r.url().includes('/do/tryon.put_on'));
      await page.getByRole('button', { name: /^Put on/ }).click();
      await within(page, 'the Put on of the moved travel answered', putMoved.then((r) => r.finished()));
      await within(page, 'the moved travel said to be on the house', page.locator('[data-travel-moved="plain"]').waitFor());
      assert.equal(await page.locator('[data-travel-where]').innerText(), 'On the house now');
      assert.equal(await page.locator('[data-travel-name]').innerText(), 'Moved by hand');
      const colors = await page.locator('[data-travel-where]').evaluate((e) => {
        const cool = document.createElement('span');
        cool.style.color = 'var(--screen)';
        e.after(cool);
        const out = { line: getComputedStyle(e).color, cool: getComputedStyle(cool).color };
        cool.remove();
        return out;
      });
      assert.notEqual(colors.line, colors.cool, `not in the try-on color: ${JSON.stringify(colors)}`);
      const saveHere = page.locator('[data-travel-moved] button', { hasText: 'Save this travel' });
      await within(page, 'Save this travel pressable on the house', page.waitForFunction(() => [...document.querySelectorAll('[data-travel-moved] button')].some((b) => b.textContent === 'Save this travel' && !b.disabled)));
      assert.equal(await saveHere.count(), 1);
      // A narrower desk, as it loads (review 4, S1): a look chosen, then Sweep. The straight-down switch is on the
      // picture, whole with its focus ring, and stands by its arrow: on it, or moved in beside it no further than its
      // own inset. One reading, of the switch and its arrow's projection together.
      const narrow = await browser.newContext({ viewport: { width: 1024, height: 900 } });
      try {
        const np = await narrow.newPage();
        await goto(np, `${gs.url}/v2/`, { waitUntil: 'load' });
        await np.locator('[data-house="drawn"]').waitFor();
        await np.locator('[data-look]').first().click();
        await np.locator('[data-panel="settings"] [data-groups]').waitFor();
        await openGroup(np, 'Travels');
        await np.getByRole('radio', { name: /Sweep/ }).click();
        const sw = await (
          await np.waitForFunction(() => {
            const f = document.querySelector('[data-handle="flip"]');
            if (!f) return null;
            const o = document.querySelector('[data-house-overlay]').getBoundingClientRect();
            const b = f.getBoundingClientRect();
            const css = getComputedStyle(f.querySelector('[role="radio"]'));
            const ring = parseFloat(css.getPropertyValue('--focus-width')) + parseFloat(css.getPropertyValue('--focus-offset'));
            const at = f.getAttribute('data-at').split(',').map(Number);
            const arrow = window.glowstack.house().project([at])[0];
            return {
              ring,
              left: b.left - ring - o.left,
              top: b.top - ring - o.top,
              right: o.right - (b.right + ring),
              bottom: o.bottom - (b.bottom + ring),
              // Beside its arrow (FX2b, SB35): its near edge by the arrow's point, never across its line.
              dx: Math.min(Math.abs(b.left - o.left - arrow.x), Math.abs(b.right - o.left - arrow.x)),
              dy: b.top + b.height / 2 - o.top - arrow.y,
              arrow,
              frame: { w: o.width, h: o.height },
            };
          })
        ).jsonValue();
        const r = JSON.stringify(sw);
        assert.ok(sw.ring > 0, `the focus ring is read: ${r}`);
        assert.ok(sw.left >= 0 && sw.top >= 0 && sw.right >= 0 && sw.bottom >= 0, `the switch is whole inside the picture: ${r}`);
        assert.ok(sw.dx <= 30 && Math.abs(sw.dy) <= 24.5, `the switch stands by its arrow: ${r}`);
        assert.equal(await np.locator('[data-handle="flip"] [role="radio"][aria-checked="true"]').innerText(), 'Down');
      } finally {
        await narrow.close();
      }
      assert.deepEqual(seen.errors.filter((e) => !/^(http 409: .*\/do\/tryon\.change|console: Failed to load resource: the server responded with a status of 409 \(Conflict\))$/.test(e)), [], 'no error on the desk but the planted refusal');
    } finally {
      await ctx.close();
      await phoneCtx.close();
    }
  });
});
