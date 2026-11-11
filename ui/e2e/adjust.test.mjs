// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Adjust and Eyes up (WP6, slices P6a and P6b), on a phone against the
// large fictional site's fakes:
//
//   - jobs E3 (change a look that is on) and E6 (move a look to a bigger
//     place), end to end: brightness, a main control, the travel, the
//     place from the title, Stays on; then leave and one Undo on Tonight
//     restores everything changed in the visit;
//   - Adjust opened from Tonight and from a pasted link, closed both ways;
//     an id not on the house, and a look taken off while it is open;
//   - someone else's change: the notice, and Put mine back;
//   - More settings leaves out what Adjust shows; a show adjusts like a look;
//   - Eyes up: up is brighter; a speed dragged through zero moves in small
//     steps with no jump; Sparkle's decay goes only when the finger lifts;
//     the keys step; with the link down a drag sends nothing.
//
// What the house holds is read from /api/v1, never from the page.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, socketSwitch, startGlowstack } from './harness.mjs';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let gs, browser;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
});
after(async () => {
  await browser?.close();
  await gs?.stop();
});

const api = async (method, path, body) => {
  const r = await fetch(gs.url + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  const j = t ? JSON.parse(t) : {};
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(j)}`);
  return j;
};
const put = (layer) => api('POST', '/api/v1/layers', layer);
const layers = async () => (await api('GET', '/api/v1/layers')).layers;
const layer = async (id) => (await layers()).find((l) => l.id === id);
const clear = async () => {
  for (const l of await layers()) await api('DELETE', `/api/v1/layers/${l.id}`);
};

/** until polls fn until it returns something truthy, or fails with what it last saw. */
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: never true (last ${JSON.stringify(last)})`);
}

/** changes lists the settings of each look.change a page sends, as it sends them. */
function changes(page) {
  const out = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/do/look.change')) out.push(JSON.parse(r.postData() ?? '{}'));
  });
  return out;
}

/** onAdjust waits for Adjust itself: its URL and the Eyes up pill only it has (Tonight's cards have brightness strips too). */
async function onAdjust(page, id) {
  await page.waitForURL(new RegExp(`/v2/look/${id}$`));
  await page.getByRole('button', { name: /^Eyes up:/ }).waitFor();
}

/** openFromTonight taps a card's arrow once Tonight has drawn that card's controls. */
async function openFromTonight(page, id) {
  await page.getByRole('slider', { name: /^Brightness of/ }).first().waitFor();
  await page.locator(`a[href$="look/${id}"]`).first().tap();
  await onAdjust(page, id);
}

const heading = (page, name) => page.locator('main h1', { hasText: name }).waitFor();
const placeOf = (l) => [...(l.targets ?? [l.target])].join(',');

test('E3 and E6: a visit to Adjust changes the look on the house, and one Undo takes all of it back', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch-rail', params: { speed: '0.6 m/s', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/`);
    // The card's arrow, "Adjust {look}".
    await openFromTonight(page, id);
    await page.getByText('Changes show on the house as you make them').waitFor();

    // Brightness, by keyboard: 50% to 55%. Each key is a gesture: once it ends the strip shows the
    // house's value (WP5.11), so each step waits for the one before to land.
    const strip = page.getByRole('slider', { name: /^Brightness of/ });
    await strip.focus();
    for (let i = 1; i <= 5; i++) {
      await page.keyboard.press('ArrowRight');
      await until(async () => Math.round((await layer(id)).params.brightness * 100) === 50 + i, `brightness ${50 + i}%`);
      await until(async () => Number(await strip.inputValue()) === 50 + i, `the strip shows ${50 + i}%`);
    }

    // A main control: Speed, one key.
    await page.getByRole('slider', { name: 'Speed' }).focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await layer(id)).params.speed !== '0.6 m/s', 'speed changed');

    // The travel: Ripple (from the tower).
    await page.getByRole('radio', { name: 'Ripple' }).tap();
    await until(async () => (await layer(id)).params.mapping === 'from-the-tower', 'travel from the tower');

    // E6: the place in the title opens the list in its second form (warm, no cool frame); Porch is bigger.
    await page.getByRole('button', { name: /Change where it is/ }).tap();
    await page.getByText('Changes show on the house as you make them').waitFor();
    assert.equal(await page.getByText('Trying on · this screen only').count(), 0, 'never the cool line where one tap moves real light');
    await page.getByRole('textbox', { name: /Search places/ }).fill('Porch');
    await page.getByRole('button', { name: /^Porch\b/ }).first().tap();
    await until(async () => placeOf(await layer(id)) === 'porch', 'moved to Porch');
    await page.getByRole('button', { name: 'Close' }).first().tap();
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();

    // Stays on: one hour.
    await page.getByRole('button', { name: /^Stays on/ }).tap();
    await page.getByRole('radio', { name: 'For 1 hour from now' }).tap();
    await until(async () => (await layer(id)).lifetime, 'a lifetime');
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();

    // Leave Adjust; Tonight's Undo takes back the whole visit in one step.
    await page.getByRole('button', { name: 'Close' }).first().tap();
    await page.locator('main h1', { hasText: 'Tonight' }).waitFor();
    await page.getByRole('button', { name: /^Undo/ }).tap();
    const back = await until(async () => {
      const l = await layer(id);
      return l && l.params.brightness === 0.5 && l.params.speed === '0.6 m/s' && !l.params.mapping && placeOf(l) === 'porch-rail' && !l.lifetime && l;
    }, 'everything as it was before the visit');
    assert.equal(back.id, id);
  } finally {
    await page.close();
  }
});

test('Adjust opens from Tonight and from a pasted link, and closes both ways', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const page = await browser.newPage(PHONE);
  try {
    // From Tonight: the down arrow goes Back.
    await page.goto(`${gs.url}/v2/`);
    await openFromTonight(page, id);
    await page.getByRole('button', { name: 'Close' }).first().tap();
    await heading(page, 'Tonight');
    assert.ok(page.url().endsWith('/v2/'), page.url());
    // From a pasted link: the down arrow goes to Tonight and stays in the app.
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
    await page.getByRole('button', { name: 'Close' }).first().tap();
    await heading(page, 'Tonight');
    // Escape-free keyboard way in: the card's menu has Adjust.
    await page.getByRole('button', { name: /^More for/ }).first().tap();
    await page.getByRole('menuitem', { name: /^Adjust/ }).tap();
    await onAdjust(page, id);
  } finally {
    await page.close();
  }
});

test('an id not on the house, and a look taken off while Adjust is open, say it is no longer on', { skip }, async () => {
  await clear();
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/no-such-look`);
    await heading(page, 'That look is no longer on');
    const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#00ff00' } });
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
    await api('DELETE', `/api/v1/layers/${id}`);
    await heading(page, 'That look is no longer on');
  } finally {
    await page.close();
  }
});

test('someone else changes the look: the notice, and Put mine back', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('radio', { name: 'Green' }).tap();
    await until(async () => (await layer(id)).params.color === '#00ff40', 'green');
    await api('PATCH', `/api/v1/layers/${id}`, { params: { color: '#0000ff' } });
    await page.getByText(/^Changed on/).waitFor();
    await page.getByRole('button', { name: 'Put mine back' }).tap();
    await until(async () => (await layer(id)).params.color === '#00ff40', 'mine back');
  } finally {
    await page.close();
  }
});

test('More settings leaves out what Adjust shows; a show adjusts like any look', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch', params: { speed: '1 m/s' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('button', { name: /^More settings/ }).tap();
    await heading(page, 'More settings');
    const keys = await page.locator('[data-setting]').evaluateAll((els) => els.map((e) => e.getAttribute('data-setting')));
    for (const k of ['brightness', 'mapping', 'see-through', 'speed']) assert.ok(!keys.includes(k), `${k} is Adjust's, not More settings'`);
    assert.ok(keys.includes('spacing') || keys.includes('tail'), keys.join(' '));

    const site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
    const show = site.patterns.find((p) => p.show);
    assert.ok(show, 'the site has a show');
    await clear();
    const s = await put({ effect: show.id, target: 'everything' });
    await page.goto(`${gs.url}/v2/look/${s.id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).focus();
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await layer(s.id)).params.brightness === 0.99, 'the show at 99%');
    assert.equal(await page.getByRole('radio', { name: 'Ripple' }).count(), 0, 'a show plays its cues along their own: no travels');
  } finally {
    await page.close();
  }
});

/** drag moves the mouse from (x0, y0) to (x1, y1) in steps, each a pointer move; it returns the release. */
async function drag(page, x0, y0, x1, y1, steps = 20) {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    await page.waitForTimeout(16);
  }
  return () => page.mouse.up();
}

test('Eyes up: up is brighter, a speed goes through zero with no jump, the keys step', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch', params: { speed: '0.6 m/s', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  const sent = changes(page);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Drag anywhere on the screen.').waitFor();
    // Up a fifth of the screen: about 20 points brighter.
    const up = await drag(page, 200, 600, 200, 600 - 844 * 0.2);
    await up();
    await until(async () => Math.abs((await layer(id)).params.brightness - 0.7) <= 0.02, 'about 70%');
    assert.ok(sent.every((c) => !('speed' in (c.settings ?? {}))), 'an up-and-down drag changes brightness only');

    // The up drag's last value is on the house, and its request has been seen, before the next drag is counted.
    const lastBright = () => sent.filter((c) => 'brightness' in (c.settings ?? {})).at(-1)?.settings.brightness;
    await until(async () => (await layer(id)).params.brightness === lastBright(), 'the up drag settled');
    await page.waitForTimeout(300);
    // Left across most of the screen: 0.6 m/s down through zero, in small steps, never a jump.
    sent.length = 0;
    const left = await drag(page, 330, 500, 30, 520, 30);
    await left();
    await until(async () => (await layer(id)).params.speed?.startsWith('-'), 'backward');
    const speeds = sent.map((c) => c.settings?.speed).filter(Boolean).map((v) => parseFloat(v));
    assert.ok(speeds.length >= 3, `several changes while it moved: ${speeds}`);
    for (let i = 1; i < speeds.length; i++) {
      assert.ok(speeds[i] <= speeds[i - 1] + 1e-9, `only ever slower: ${speeds}`);
      assert.ok(speeds[i - 1] - speeds[i] <= 0.5, `no jump: ${speeds}`);
    }
    assert.ok(speeds[0] > 0 && speeds.at(-1) < 0, `through zero: ${speeds}`);
    assert.ok(sent.every((c) => !('brightness' in (c.settings ?? {}))), 'a sideways drag changes speed only');

    // The keys: up is 5 points brighter.
    const b = (await layer(id)).params.brightness;
    await page.locator('[data-eyes-surface]').focus();
    await page.keyboard.press('ArrowUp');
    await until(async () => Math.abs((await layer(id)).params.brightness - (b + 0.05)) < 0.001, '5 points brighter');

    // A drag that begins on an arrow is a drag: nothing needs aiming. Begun on Dimmer, up is brighter.
    const was = (await layer(id)).params.brightness;
    const box = await page.getByRole('button', { name: 'Dimmer' }).boundingBox();
    const fromArrow = await drag(page, box.x + box.width / 2, box.y + box.height / 2, box.x + box.width / 2, box.y + box.height / 2 - 844 * 0.1);
    await fromArrow();
    await until(async () => (await layer(id)).params.brightness > was + 0.05, 'brighter, from a drag begun on Dimmer');
    // A tap on an arrow steps.
    const now = (await layer(id)).params.brightness;
    await page.getByRole('button', { name: 'Dimmer' }).tap();
    await until(async () => Math.abs((await layer(id)).params.brightness - (now - 0.05)) < 0.001, 'Dimmer, tapped: 5 points');

    // Done goes back to Adjust.
    await page.getByRole('button', { name: 'Done' }).tap();
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
  } finally {
    await page.close();
  }
});

test('Eyes up: Sparkle\'s decay goes only when the finger lifts', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'sparkle', target: 'porch', params: { decay: '0.6 s' } });
  const page = await browser.newPage(PHONE);
  const sent = changes(page);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText(/Right is faster/).waitFor();
    // From the column in the middle (no button there) to the right.
    const release = await drag(page, 195, 450, 380, 460);
    await page.waitForTimeout(300);
    assert.equal(sent.filter((c) => 'decay' in (c.settings ?? {})).length, 0, 'nothing while it moves');
    await release();
    await until(async () => sent.some((c) => 'decay' in (c.settings ?? {})), 'decay sent on release');
    assert.equal(sent.filter((c) => 'decay' in (c.settings ?? {})).length, 1, `one change, at the end: ${JSON.stringify(sent)}`);
    const decay = sent.find((c) => 'decay' in (c.settings ?? {})).settings.decay;
    assert.ok(/ms$/.test(decay) || parseFloat(decay) < 0.6, `right is faster: a shorter decay (${decay})`);
    await until(async () => (await layer(id)).params.decay === decay, 'the house has it');
  } finally {
    await page.close();
  }
});

test('Eyes up with the link down takes no drag and sends nothing', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch', params: { speed: '0.6 m/s', brightness: 0.5 } });
  const ctx = await browser.newContext(PHONE);
  const sock = await socketSwitch(ctx);
  const page = await ctx.newPage();
  const sent = changes(page);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Drag anywhere on the screen.').waitFor();
    sock.down();
    await page.getByText(/Reconnecting/).first().waitFor({ timeout: 10000 });
    const up = await drag(page, 200, 600, 200, 300);
    await up();
    const left = await drag(page, 330, 500, 30, 500);
    await left();
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(500);
    assert.equal(sent.length, 0, `sent ${JSON.stringify(sent)}`);
    assert.equal((await layer(id)).params.brightness, 0.5);
  } finally {
    sock.up();
    await ctx.close();
  }
});

test('"Try it on this screen first" makes the look this screen\'s try-on, an edit of the look on the house', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
    await page.getByRole('button', { name: /^More for/ }).tap();
    await page.getByRole('menuitem', { name: /^Try it on this screen first/ }).tap();
    await page.waitForURL('**/v2/try');
    const edit = await until(() => page.evaluate(() => window.glowstack.mine()?.tryon?.looks?.[0]?.edit), 'a try-on that edits the look');
    assert.equal(edit, id);
    assert.equal((await layer(id)).params.color, '#ff0000', 'the house is as it was');
  } finally {
    await page.evaluate(() => window.glowstack.send('tryon.clear', {})).catch(() => undefined);
    await page.close();
  }
});

/** touch moves one finger from (x0, y0) to (x1, y1) in steps, as a phone's touch screen does (CDP), and lifts it. */
async function touchDrag(page, x0, y0, x1, y1, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const at = (x, y) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x0, y0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('Eyes up, review 1, R1: Undo\'s question takes no drag, and its confirm waits for a fresh press away from the finger', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'sparkle', target: 'porch', params: { decay: '0.6 s', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  const sent = changes(page);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Drag anywhere on the screen.').waitFor();
    await page.locator('[data-eyes-surface]').focus();
    await page.keyboard.press('ArrowUp');
    await until(async () => (await layer(id)).params.brightness === 0.55, '55%');
    // Someone else changes it: Undo will ask.
    await api('PATCH', `/api/v1/layers/${id}`, { params: { brightness: 0.3 } });
    await until(async () => (await page.locator('#eyes-now').innerText()).startsWith('30'), 'the screen shows 30%');
    const undo = page.getByRole('button', { name: /^Undo/ });
    const undoBox = await undo.boundingBox();
    await undo.tap();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const confirm = dialog.getByRole('button').last();
    // Its confirm is away from where the finger was.
    const c = await confirm.boundingBox();
    const apart = c.x + c.width < undoBox.x || undoBox.x + undoBox.width < c.x || c.y + c.height < undoBox.y || undoBox.y + undoBox.height < c.y;
    assert.ok(apart, `the confirm (${JSON.stringify(c)}) is away from Undo (${JSON.stringify(undoBox)})`);
    // A tap on it at once does nothing: it waits to be read.
    await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
    // Reading it: a finger dragged over the question, up and down.
    const body = await dialog.boundingBox();
    sent.length = 0;
    await touchDrag(page, body.x + body.width / 2, body.y + 20, body.x + body.width / 2, body.y + body.height - 20);
    await touchDrag(page, body.x + body.width / 2, body.y + body.height - 20, body.x + 10, body.y + 20);
    await page.waitForTimeout(400);
    assert.deepEqual(sent, [], 'nothing changes the lights while the question is open');
    assert.equal((await layer(id)).params.brightness, 0.3, 'the house is as the other phone left it');
    assert.equal(await dialog.count(), 1, 'the question is still open');
    // A fresh, whole press, once it can be pressed, is the answer.
    await until(async () => await confirm.isEnabled(), 'the confirm can be pressed');
    await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
    await until(async () => (await layer(id)).params.brightness === 0.5, 'undone, as confirmed');
  } finally {
    await page.close();
  }
});

test('Eyes up, review 1, S1: a change the house refused is said in the mode\'s own line', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch', params: { speed: '0.6 m/s', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Drag anywhere on the screen.').waitFor();
    await page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'stale', text: 'That change arrived too late.', fix: 'Please try it again.' } }) }));
    await page.locator('[data-eyes-surface]').focus();
    await page.keyboard.press('ArrowUp');
    const line = page.getByRole('alert').filter({ hasText: 'That change arrived too late. Please try it again.' });
    await line.waitFor();
    assert.equal((await layer(id)).params.brightness, 0.5);
    assert.ok((await page.locator('#eyes-now').innerText()).startsWith('50'), 'the number is the house\'s');
    await page.unroute('**/do/look.change');
    // The next change that takes clears it.
    await page.keyboard.press('ArrowUp');
    await until(async () => (await layer(id)).params.brightness === 0.55, '55%');
    await until(async () => (await line.count()) === 0, 'the line clears');
  } finally {
    await page.close();
  }
});

test('review 1, S2: the house\'s settings not read are said, with Try again, on Adjust and Eyes up', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByText("The house's settings could not be read").waitFor();
    assert.equal(await page.getByRole('radio', { name: 'Ripple' }).count(), 0);
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Speed could not be read').waitFor();
    assert.equal(await page.getByText('This look has no speed to change.').count(), 0, 'not read is not "no speed"');
    await page.unroute('**/api/ui/v1/site*');
    await page.getByRole('button', { name: 'Try again' }).tap();
    await until(async () => (await page.getByText('Speed could not be read').count()) === 0, 'read on Try again');
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('radio', { name: 'Ripple' }).waitFor();
  } finally {
    await page.close();
  }
});

test('Eyes up, review 1, S3: the column has the mockup\'s 420 px where the screen has the room', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'chase', target: 'porch', params: { speed: '0.6 m/s' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/eyes-up`);
    await page.getByText('Drag anywhere on the screen.').waitFor();
    const h = await page.locator('[data-eyes-column]').evaluate((e) => e.getBoundingClientRect().height);
    assert.ok(h >= 400, `the column is ${h} px tall at 390 by 844`);
  } finally {
    await page.close();
  }
});
