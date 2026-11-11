// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// Every kind of setting (WP5): the generated settings screen has a control
// for every setting of every pattern and look in the catalog; a five-band
// look is edited from end to end on a phone; See-through writes what the
// build's decision 3 says, and the house topic, the row that reads it and
// the frame agree.
//
// The large fictional site, started fresh: nothing on the house until a
// test puts it there through /api/v1.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chrome, playwright, socketSwitch, startGlowstack, watch } from './harness.mjs';
import { covered, read, sections } from '../src/kit/settings.ts';

const pw = playwright();
const skip = pw ? false : 'PLAYWRIGHT is not set';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

let gs, browser, site;
before(async () => {
  if (skip) return;
  gs = await startGlowstack();
  browser = await chrome(pw);
  site = await (await fetch(gs.url + '/api/ui/v1/site')).json();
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
const layer = async (id) => (await api('GET', '/api/v1/layers')).layers.find((l) => l.id === id);
const clear = async () => {
  for (const l of (await api('GET', '/api/v1/layers')).layers) await api('DELETE', `/api/v1/layers/${l.id}`);
};

/** until polls fn until it returns something truthy, or fails with what it last saw. */
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}: never true (last ${JSON.stringify(last)})`);
}

test('the catalog: every setting of every pattern and every look has one control', { skip }, async (t) => {
  const common = site.common_settings ?? [];
  const presets = (await api('GET', '/api/v1/presets')).presets;
  await t.test('every pattern, by its schema', () => {
    for (const p of site.patterns) {
      const names = [...(p.settings ?? []), ...common].map((s) => s.name).sort();
      assert.deepEqual(covered(sections(p.name, p.settings ?? [], common)).sort(), names, p.id);
    }
  });
  await t.test('every saved look, by its own values', () => {
    let looks = 0;
    for (const l of presets) {
      const p = site.patterns.find((x) => x.id === l.effect);
      assert.ok(p, `${l.id}: no pattern ${l.effect}`);
      const schema = [...(p.settings ?? []), ...common];
      for (const k of Object.keys(l.params ?? {})) assert.ok(schema.some((s) => s.name === k), `${l.id}: ${k} has no control`);
      for (const row of sections(l.name ?? l.id, p.settings ?? [], common).flatMap((s) => s.rows)) {
        const v = read(row, l.params ?? {}, schema, 60);
        assert.notEqual(v.kind, 'unreadable', `${l.id}: ${row.key} = ${JSON.stringify(l.params?.[row.key])}`);
      }
      looks++;
    }
    assert.ok(looks >= 200, `${looks} looks`);
  });
  await t.test('the generated screen draws them, for every pattern', async () => {
    const page = await browser.newPage(PHONE);
    const seen = watch(page);
    try {
      await page.goto(`${gs.url}/v2/kit`);
      const gen = page.locator('[data-generated]');
      await gen.waitFor();
      for (const p of site.patterns) {
        await gen.getByRole('button', { name: /^Pattern/ }).click();
        await page.locator('dialog[open]').getByRole('radio', { name: p.name, exact: true }).click();
        await page.waitForSelector(`[data-generated][data-pattern="${p.id}"]`);
        const keys = await gen.locator('[data-setting]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-setting'), !!e.querySelector('button, input, [role="slider"]')]));
        const want = sections(p.name, p.settings ?? [], common).flatMap((s) => s.rows.map((r) => r.key));
        assert.deepEqual(keys.map((k) => k[0]).sort(), [...want].sort(), p.id);
        for (const [k, control] of keys) assert.ok(control, `${p.id}: ${k} has nothing to press`);
      }
      assert.deepEqual(seen.errors, []);
    } finally {
      await page.close();
    }
  });
});

const FIVE = [
  { color: '#ff6000', width: '24 px' },
  { color: '#000000', width: '6 px' },
  { color: '#ffb000', width: '18 px' },
  { color: '#000000', width: '6 px' },
  { color: '#7000ff', width: '12 px' },
];

test('a five-band look is edited from end to end on a phone', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: FIVE, speed: '0.1 m/s' } });
  const bands = async () => (await layer(id)).params.bands;
  const page = await browser.newPage(PHONE);
  const seen = watch(page);
  try {
    // Bands is one of this look's main settings: its row is on Adjust (WP6), not More settings.
    await page.goto(`${gs.url}/v2/look/${id}`);
    // The setting's own row (the look is called Bands too, and its title opens the places).
    await page.locator('[data-setting="bands"]').getByRole('button', { name: /^Bands/ }).click();
    await page.getByText('5 bands, left to right').waitFor();
    assert.match(new URL(page.url()).search, /name=bands/);
    assert.equal(await page.locator('main h1').innerText(), 'Bands');

    // A tap on the strip chooses a band and opens its row.
    await page.locator('[data-band="2"]').tap();
    await page.getByText('Band 3 of 5').waitFor();

    // The stepper: this band only, so the repeat grows.
    await page.getByRole('button', { name: /^One more/ }).tap();
    await until(async () => (await bands())[2].width === '19 px', 'band 3 is 19 lights');
    await page.getByText('67 lights', { exact: false }).first().waitFor();

    // A handle, by its keys: the edge moves, the repeat stays.
    const right = page.getByRole('slider', { name: 'Right edge of band 3' });
    await right.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => {
      const b = await bands();
      return b[2].width === '20 px' && b[3].width === '5 px';
    }, 'the edge moved one light');

    // Move right: the band trades places with its neighbor.
    await page.getByRole('button', { name: /Move .* right/ }).tap();
    await until(async () => (await bands()).map((b) => b.color).join() === '#ff6000,#000000,#000000,#ffb000,#7000ff', 'moved right');

    // Change color opens Color for that band; a swatch recolors it on the house.
    await page.getByRole('button', { name: 'Change color' }).tap();
    await page.locator('main h1', { hasText: 'Color' }).waitFor();
    await page.getByRole('radio', { name: 'Green' }).tap();
    await until(async () => (await bands())[3].color === '#00ff40', 'recolored green');
    await page.getByRole('button', { name: 'Close' }).tap();
    await page.getByText('5 bands, left to right').waitFor();

    // Remove, then Add a band: after the open one, like it.
    await page.locator('[data-band="0"]').tap();
    await page.getByText('Band 1 of 5').waitFor();
    await page.getByRole('button', { name: 'Remove' }).tap();
    await until(async () => (await bands()).length === 4, 'four bands');
    await page.getByRole('button', { name: 'Add a band' }).tap();
    await until(async () => (await bands()).length === 5, 'five bands again');
    assert.deepEqual(seen.errors, []);
  } finally {
    await page.close();
  }
});

/** watchSocket opens a socket as a screen does and keeps the newest state and frames over a place. */
async function watchSocket(place) {
  const s = await api('POST', '/api/ui/v1/sessions', { device: 'test', name: 'Reader' });
  const ws = new WebSocket(`${gs.url.replace('http', 'ws')}/api/ui/v1/ws?session=${s.session}`);
  ws.binaryType = 'arraybuffer';
  const got = { house: null, frames: 0, rgb: null };
  ws.onmessage = (m) => {
    if (typeof m.data === 'string') {
      const msg = JSON.parse(m.data);
      if (msg.type === 'state' && msg.topics?.house) got.house = msg.topics.house;
      return;
    }
    ws.send(JSON.stringify({ type: 'ack', frame: new DataView(m.data).getUint32(4, true) }));
    got.frames++;
    got.rgb = new Uint8Array(m.data, 16);
  };
  await new Promise((ok, fail) => {
    ws.onopen = ok;
    ws.onerror = fail;
  });
  ws.send(JSON.stringify({ type: 'watch', topics: ['house'], frames: { fps: 20, show: 'house', areas: [place] } }));
  return {
    got,
    /** red is the mean red of the first frame a new socket is sent (an identical frame is never resent, so a still look sends one). */
    async red() {
      const fresh = await watchSocket(place);
      try {
        await until(() => fresh.got.frames >= 1, 'a frame arrives');
        let sum = 0;
        for (let i = 0; i < fresh.got.rgb.length; i += 3) sum += fresh.got.rgb[i];
        return sum / (fresh.got.rgb.length / 3);
      } finally {
        fresh.close();
      }
    },
    close: () => ws.close(),
  };
}

const ROW = { off: 'Off', over: 'Mixes with it', add: 'Adds its light', max: 'Keeps the brighter', multiply: 'Tints it' };
const MODE = { off: 'off', over: 'mixes', add: 'adds', max: 'brighter', multiply: 'tints' };

test('See-through: each row writes what it says, and the house, its row and the frame agree', { skip }, async (t) => {
  for (const [kind, top] of [
    ['a solid pattern', { effect: 'solid', params: { color: '#00ff00' } }],
    ['Sparkle', { effect: 'sparkle', params: { color: '#00ff00', density: '20 /m/s', lifetime: '100 ms', decay: '0 ms' } }],
  ]) {
    await t.test(kind, async () => {
      await clear();
      await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
      const { id } = await put({ ...top, target: 'porch' });
      const params = async () => (await layer(id)).params;
      const sock = await watchSocket('porch');
      const list = await browser.newPage(PHONE);
      const more = await browser.newPage(PHONE);
      const seen = [watch(list), watch(more)];
      try {
        // See-through's row is Adjust's (WP6): More settings leaves out what Adjust shows.
        await more.goto(`${gs.url}/v2/look/${id}`);
        const row = more.getByRole('button', { name: /^See-through/ });
        await row.waitFor();
        await list.goto(`${gs.url}/v2/look/${id}/setting?name=see-through`);
        // As put on (over, full strength): a solid paints every light, so it reads Off; Sparkle leaves gaps, so it mixes.
        const first = kind === 'Sparkle' ? 'over' : 'off';
        await list.getByRole('radio', { name: new RegExp('^' + ROW[first]), checked: true }).waitFor();
        let from = first;
        for (const r of ['over', 'add', 'max', 'multiply', 'off']) {
          if (r === from) continue;
          await list.getByRole('radio', { name: new RegExp('^' + ROW[r]) }).tap();
          const want = r === 'off' ? { blend: 'replace', opacity: 1 } : { blend: r, opacity: from === 'off' ? (r === 'over' ? 0.5 : 1) : (await params()).opacity };
          await until(async () => {
            const p = await params();
            return p.blend === want.blend && Math.abs(p.opacity - want.opacity) < 0.01;
          }, `${ROW[r]} writes ${JSON.stringify(want)}`);
          // The house topic reads it as the row chosen, and so does More settings' row.
          await until(() => sock.got.house?.looks?.find((l) => l.id === id)?.see_through?.mode === MODE[r], `the house reads ${MODE[r]}`);
          await until(async () => /Off$/.test((await row.innerText()).trim()) === (r === 'off'), `More settings reads ${r === 'off' ? 'Off' : 'On'}`);
          // The frame: after Off nothing underneath shows; mixing, adding or keeping the brighter shows the red.
          // The change reaches the frames a frame or two after the house has it, so the check waits for it.
          if (r === 'off') await until(async () => (await sock.red()) < 8, `${kind}, Off: nothing underneath shows`, 3000);
          else if (r !== 'multiply') await until(async () => (await sock.red()) > 20, `${kind}, ${ROW[r]}: the red underneath shows`, 3000);
          from = r;
        }
        for (const s of seen) assert.deepEqual(s.errors, []);
      } finally {
        sock.close();
        await list.close();
        await more.close();
      }
    });
  }
});

test('/kit: the wheel, the dial, a band handle, the palette list and See-through, by keyboard alone', { skip }, async () => {
  const page = await browser.newPage(PHONE);
  const seen = watch(page);
  try {
    await page.goto(`${gs.url}/v2/kit`);
    const color = page.locator('section[aria-labelledby="kit-color"]');
    // The wheel is one stop: left and right go around, up and down go out and in, spoken as the color's name.
    const wheel = color.getByRole('slider', { name: 'Color wheel' }).first();
    await wheel.focus();
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Red');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Orange');
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
    assert.equal(await wheel.getAttribute('aria-valuetext'), 'Orange, a little pale');
    await color.getByText('Orange, a little pale + 10% warm white').waitFor();
    // The palette list: the arrows move among the rows; a star is its own stop after them.
    const rows = color.getByRole('radiogroup', { name: 'Palette', exact: true });
    await rows.getByRole('radio', { name: 'Rainbow' }).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    assert.equal(await rows.getByRole('radio', { name: 'Autumn' }).getAttribute('aria-checked'), 'true');
    const star = color.getByRole('button', { name: 'Favorite: Autumn' }).first();
    await star.focus();
    await page.keyboard.press('Enter');
    assert.equal(await star.getAttribute('aria-pressed'), 'true');
    // The dial: the arrows step by a degree.
    const dial = page.getByRole('slider', { name: 'Direction', exact: true });
    await dial.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await dial.getAttribute('aria-valuenow'), '41');
    // A band handle: the arrows move its edge a light at a time.
    const bands = page.locator('section[aria-labelledby="kit-bands"]');
    await bands.getByRole('button', { name: /^Orange/ }).first().focus();
    await page.keyboard.press('Enter');
    const right = bands.getByRole('slider', { name: 'Right edge of band 1' }).first();
    await right.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await right.getAttribute('aria-valuenow'), '25');
    // See-through: the arrows choose; Off hides the slider.
    const see = page.locator('section[aria-labelledby="kit-see-through"]');
    await see.getByRole('radio', { name: /^Mixes with it/ }).first().focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Space');
    await see.getByTestId('see-through-written').getByText('Writes blend replace, opacity 1').waitFor();
    assert.deepEqual(seen.errors, []);
  } finally {
    await page.close();
  }
});

test('lights are the renderer\'s: 60 lights typed on Porch, of mixed pitches, is what the engine reads as 60 (review 1, M6)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ffffff' } });
  const sock = await watchSocket('porch');
  const pitch = await until(() => sock.got.house?.looks?.find((l) => l.id === id)?.pitch, 'the house says its pitch');
  sock.close();
  assert.equal(pitch, 1 / 96, "Porch's longest strips are 96 a meter");
  const page = await browser.newPage(PHONE);
  try {
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    const offset = page.locator('[data-setting="offset"]');
    await offset.getByRole('radio', { name: /lights$/ }).tap();
    await offset.getByRole('button', { name: 'Type it in lights' }).tap();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('60');
    await page.keyboard.press('Enter');
    await until(async () => (await layer(id)).params.offset !== undefined, 'the offset is written');
    const written = (await layer(id)).params.offset;
    const m = /^([\d.]+) (m|px)/.exec(written);
    const meters = m[2] === 'px' ? Number(m[1]) * pitch : Number(m[1]);
    assert.ok(Math.abs(meters - 60 * pitch) < 1e-3, `wrote ${written}: ${meters} m, want ${60 * pitch} m (60 lights at the engine's pitch)`);
    await offset.getByText('60 lights', { exact: false }).first().waitFor();
  } finally {
    await page.close();
  }
});

test('a site document that cannot be read says so, with Try again, and the screen comes when it is back (review 1, S2)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ffffff' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.route('**/api/ui/v1/site*', (r) => r.fulfill({ status: 503, body: 'down' }));
    await page.goto(`${gs.url}/v2/look/${id}/more`);
    await page.getByText("The house's settings could not be read").waitFor({ timeout: 5000 });
    await page.unroute('**/api/ui/v1/site*');
    await page.getByRole('button', { name: 'Try again' }).tap();
    await page.locator('[data-setting="offset"]').waitFor({ timeout: 5000 });
  } finally {
    await page.close();
  }
});

test('one undo takes back the whole settings visit, across More settings and the screens it opens (review 1, M3)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000', brightness: 0.5 } });
  const page = await browser.newPage(PHONE);
  // Undo names the step the screen was showing (F5a, decision 19): the newest reply's undo_step.
  let step = null;
  page.on('response', async (r) => {
    if (!r.url().includes('/do/look.change')) return;
    const j = await r.json().catch(() => null);
    if (j?.undo_step) step = j.undo_step;
  });
  try {
    // Brightness and the color are Adjust's (WP6); the wheel behind the last swatch opens Color's own screen.
    await page.goto(`${gs.url}/v2/look/${id}`);
    const strip = page.getByRole('slider', { name: /^Brightness of/ });
    await strip.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => (await layer(id)).params.brightness === 0.51, 'brightness 51%');
    await page.getByRole('button', { name: 'Any color: the wheel' }).tap();
    await page.locator('main h1', { hasText: 'Color' }).waitFor();
    await page.getByRole('radio', { name: 'Green' }).tap();
    await until(async () => (await layer(id)).params.color === '#00ff40', 'green');
    await page.getByRole('button', { name: 'Close' }).tap();
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
    await page.waitForTimeout(300);
    const undo = await page.evaluate((s) => window.glowstack.send('undo', { step: s }), step);
    assert.equal(undo.kind, 'done', JSON.stringify(undo));
    const p = await until(async () => {
      const q = (await layer(id)).params;
      return q.color === '#ff0000' && q.brightness === 0.5 && q;
    }, 'one undo restores the color and the brightness');
    assert.deepEqual([p.color, p.brightness], ['#ff0000', 0.5]);
    // A new visit is a new step: leave, come back, change, undo: only that.
    await page.goto(`${gs.url}/v2/`);
    const sent = changes(page);
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).focus();
    await page.keyboard.press('ArrowLeft');
    await until(async () => (await layer(id)).params.brightness === 0.49, 'brightness 49%');
    await page.waitForTimeout(300);
    assert.equal(sent.length, 1, 'one key, one change: its end is the same value and is not sent again (it could land after an undo)');
    const second = await page.evaluate((s) => window.glowstack.send('undo', { step: s }), step);
    assert.equal(second.kind, 'done', JSON.stringify(second));
    await until(async () => (await layer(id)).params.brightness === 0.5, `back to 50% (undo said ${JSON.stringify(second)})`);
  } finally {
    await page.close();
  }
});

/** changes lists the settings each look.change a page sends, as it sends them. */
function changes(page) {
  const out = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/do/look.change')) out.push(JSON.parse(r.postData() ?? '{}').settings ?? {});
  });
  return out;
}

/** dragTo presses a slider's track at `from` of its width, moves to `to`, then makes `wiggles` tiny moves there; it returns the release. */
async function dragTo(page, slider, from, to, wiggles = 0) {
  const b = await slider.boundingBox();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width * from, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * to, y, { steps: 6 });
  for (let i = 0; i < wiggles; i++) {
    await page.mouse.move(b.x + b.width * to + (i % 2 ? 0.15 : -0.15), y);
    await page.waitForTimeout(50);
  }
  return () => page.mouse.up();
}

test('a slider held near its end does not run away: its scale is the gesture\'s own (review 1, M1)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: FIVE, speed: '0.1 m/s' } });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    // Speed is one of this look's main settings: on Adjust (WP6).
    await page.goto(`${gs.url}/v2/look/${id}`);
    const speed = page.getByRole('slider', { name: 'Speed' });
    await speed.waitFor();
    const release = await dragTo(page, speed, 0.5, 0.85, 12);
    await release();
    await page.waitForTimeout(400);
    const v = /^(-?[\d.]+) m\/s$/.exec((await layer(id)).params.speed);
    assert.ok(v && Math.abs(Number(v[1])) <= 1, `speed ${(await layer(id)).params.speed}: within the slider's 1 m/s`);
  } finally {
    await page.close();
  }
});

test('Bursts go to the house only when the drag ends; another setting goes as it moves and its last value on release (review 1, M7)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'burst', target: 'porch', params: { rate: '0.5 /s' } });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    const sent = changes(page);
    // Bursts and Speed are wherever this look's main settings put them: Adjust, or More settings.
    await page.goto(`${gs.url}/v2/look/${id}`);
    await page.getByRole('slider', { name: /^Brightness of/ }).waitFor();
    await page.waitForTimeout(300);
    if ((await page.getByRole('slider', { name: 'Bursts' }).count()) === 0) await page.goto(`${gs.url}/v2/look/${id}/more`);
    const bursts = page.getByRole('slider', { name: 'Bursts' });
    await bursts.scrollIntoViewIfNeeded();
    const release = await dragTo(page, bursts, 0.1, 0.6, 4);
    await page.waitForTimeout(300);
    assert.deepEqual(sent.filter((s) => 'rate' in s), [], 'nothing before the release');
    await release();
    await until(() => sent.filter((s) => 'rate' in s).length === 1, 'one change, on release');
    await until(async () => (await layer(id)).params.rate === sent.find((s) => 'rate' in s).rate, 'and the house has it');
    // An anchored setting (Speed) goes as it moves, and its last value on release. It may be on the other screen.
    const speed = page.getByRole('slider', { name: 'Speed' });
    if ((await speed.count()) === 0) await page.goto(page.url().endsWith('/more') ? `${gs.url}/v2/look/${id}` : `${gs.url}/v2/look/${id}/more`);
    await speed.scrollIntoViewIfNeeded();
    const r2 = await dragTo(page, speed, 0.5, 0.7, 0);
    await page.waitForTimeout(300);
    const during = sent.filter((s) => 'speed' in s).length;
    assert.ok(during >= 1, 'speed goes as it moves');
    await r2();
    await page.waitForTimeout(300);
    const last = sent.filter((s) => 'speed' in s).at(-1);
    await until(async () => (await layer(id)).params.speed === last.speed, 'the last speed is on the house');
  } finally {
    await page.close();
  }
});

test('a scroll begun on the wheel, the dial, a band handle or a band changes nothing, with a little sideways drift; a tap and a sideways drag still do (review 1, M2)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: FIVE, speed: '0.1 m/s' } });
  const solid = (await put({ effect: 'solid', target: 'porch', params: { color: '#00ff40/1c' } })).id;
  // A short phone, so each screen has room to scroll.
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 390, height: 640 } });
  const page = await ctx.newPage();
  try {
    const sent = changes(page);
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    /** swipe: a finger down at (x, y), moved by dx sideways and |dy| up or down, whichever way the page has room; it gives how far the page scrolled. */
    const swipe = async (x, y, dx, dy) => {
      const top = await page.evaluate(() => scrollY);
      const room = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight - scrollY);
      dy = room >= top ? -Math.abs(dy) : Math.abs(dy);
      await touch('touchStart', x, y);
      for (let i = 1; i <= 6; i++) {
        await touch('touchMove', x + (dx * i) / 6, y + (dy * i) / 6);
        await page.waitForTimeout(16);
      }
      await touch('touchEnd');
      await page.waitForTimeout(200);
      return (await page.evaluate(() => scrollY)) - top;
    };
    const center = async (loc) => {
      const b = await loc.boundingBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };

    // The wheel, on a look's Color: a scroll scrolls, and sends nothing.
    await page.goto(`${gs.url}/v2/look/${solid}/setting?name=color`);
    const wheel = page.getByRole('slider', { name: 'Color wheel' });
    await wheel.waitFor();
    await wheel.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    let [x, y] = await center(wheel);
    assert.notEqual(await swipe(x, y + 60, 8, -96), 0, 'the page scrolled');
    assert.deepEqual(sent, [], 'a scroll across the wheel sent nothing');
    // a tap picks the color under it: the middle of the disc, white
    const disc = page.locator('canvas').first();
    await disc.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    [x, y] = await center(disc);
    await touch('touchStart', x, y);
    await touch('touchEnd');
    await until(() => sent.length >= 1, 'a tap on the wheel sends its color');
    await page.waitForTimeout(400); // its end, the same value, follows its change

    // A band handle and a band, on the bands screen.
    sent.length = 0;
    await page.goto(`${gs.url}/v2/look/${id}/setting?name=bands`);
    await page.locator('[data-band="2"]').tap();
    const handle = page.getByRole('slider', { name: 'Right edge of band 3' });
    [x, y] = await center(handle);
    await swipe(x, y, 12, 100);
    assert.deepEqual(sent, [], 'a scroll from a handle, drifting 12 px, sent nothing');
    [x, y] = await center(page.locator('[data-band="2"]'));
    await swipe(x, y, 12, 100);
    assert.deepEqual(sent, [], 'nor from the chosen band');
    // a sideways drag on the handle still resizes
    [x, y] = await center(handle);
    await swipe(x, y, 40, 2);
    await until(() => sent.length >= 1, 'a sideways drag on a handle resizes');
  } finally {
    await ctx.close();
  }
  // The dial, on /kit: a scroll from it leaves it where it was.
  const kit = await browser.newContext(PHONE);
  const p2 = await kit.newPage();
  try {
    await p2.goto(`${gs.url}/v2/kit`);
    const dial = p2.getByRole('slider', { name: 'Direction', exact: true });
    await dial.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const cdp = await kit.newCDPSession(p2);
    const t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const b = await dial.boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2 + 40];
    await t('touchStart', x, y);
    for (let i = 1; i <= 6; i++) await t('touchMove', x + i, y - i * 16);
    await t('touchEnd');
    await p2.waitForTimeout(200);
    assert.equal(await dial.getAttribute('aria-valuenow'), '40', 'the dial did not turn');
  } finally {
    await kit.close();
  }
});

test('See-through follows the house: a blend changed elsewhere moves the row, and the amount then keeps it; a choice refused goes back (review 1, M5)', { skip }, async () => {
  await clear();
  await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000' } });
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#00ff00', blend: 'over', opacity: 0.5 } });
  const page = await browser.newPage(PHONE);
  try {
    const sent = changes(page);
    await page.goto(`${gs.url}/v2/look/${id}/setting?name=see-through`);
    await page.getByRole('radio', { name: /^Mixes with it/, checked: true }).waitFor();
    // Another source changes the blend.
    await api('PATCH', `/api/v1/layers/${id}`, { params: { blend: 'add', opacity: 0.7 } });
    await page.getByRole('radio', { name: /^Adds its light/, checked: true }).waitFor({ timeout: 5000 });
    // The amount, nudged: it writes the house's blend, never the stale one.
    await page.getByRole('slider', { name: 'This look' }).focus();
    await page.keyboard.press('ArrowLeft');
    await until(() => sent.some((s) => 'opacity' in s), 'the amount is sent');
    assert.deepEqual(sent.filter((s) => 'opacity' in s).map((s) => s.blend), ['add'], 'with the blend the house has');
    await until(async () => (await layer(id)).params.blend === 'add' && (await layer(id)).params.opacity === 0.69, 'add at 69%');
    // A choice the house refuses: the row goes back to what the house has.
    await page.route('**/do/look.change', (r) => r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', text: 'Another change to this look is still being made.' } }) }));
    await page.getByRole('radio', { name: /^Keeps the brighter/ }).tap();
    await page.getByRole('radio', { name: /^Adds its light/, checked: true }).waitFor({ timeout: 5000 });
    await page.getByText('Another change to this look is still being made.').waitFor();
    assert.equal((await layer(id)).params.blend, 'add');
  } finally {
    await page.close();
  }
});

test("warm white's strip takes the width of its row, its percentage at the end (review 1, S1)", { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'solid', target: 'porch', params: { color: '#ff0000/1a' } });
  for (const scale of [1, 1.3]) {
    const page = await browser.newPage(PHONE);
    try {
      await page.addInitScript((s) => document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = `${s * 100}%`)), scale);
      await page.goto(`${gs.url}/v2/look/${id}/setting?name=color`);
      const strip = page.getByRole('slider', { name: 'Warm white' });
      await strip.waitFor();
      const [s, main] = [await strip.boundingBox(), await page.locator('main').boundingBox()];
      assert.ok(s.width >= main.width * 0.55, `at ${scale * 100}% the strip is ${Math.round(s.width)} px of ${Math.round(main.width)}`);
      const pct = await page.getByText(/^\d+%$/).last().boundingBox();
      assert.ok(pct.x + pct.width >= main.x + main.width - 40, 'the percentage is at the end of the row');
    } finally {
      await page.close();
    }
  }
});

test('a release and at once away: the last value is on the house; a drag cut by a lost link sends nothing, then or after (review 1, M7)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: FIVE, speed: '0.1 m/s' } });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  try {
    const sent = changes(page);
    // Speed is one of this look's main settings: on Adjust (WP6).
    await page.goto(`${gs.url}/v2/look/${id}`);
    const speed = page.getByRole('slider', { name: 'Speed' });
    await speed.waitFor();
    let release = await dragTo(page, speed, 0.5, 0.9, 0);
    await release();
    await page.goto(`${gs.url}/v2/`); // away at once
    const last = sent.filter((s) => 'speed' in s).at(-1);
    await until(async () => (await layer(id)).params.speed === last.speed, `the last value, ${last.speed}, is on the house`);

    // A drag under way when the link goes: nothing more is sent, not when it is back, not on the release.
    await page.goto(`${gs.url}/v2/look/${id}`);
    await speed.waitFor();
    release = await dragTo(page, speed, 0.5, 0.6, 0);
    await page.waitForTimeout(200);
    const before = sent.length;
    await link.down();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    const b = await speed.boundingBox();
    await page.mouse.move(b.x + b.width * 0.3, b.y + b.height / 2, { steps: 4 });
    link.up();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    await page.mouse.move(b.x + b.width * 0.2, b.y + b.height / 2, { steps: 4 });
    await release();
    await page.waitForTimeout(500);
    assert.equal(sent.length, before, 'nothing sent from the moment the link went');
  } finally {
    await ctx.close();
  }
});

test('a mouse click on a band chooses it, or opens its color; it never reorders; a real drag does (review 2, R2)', { skip }, async () => {
  await clear();
  const THREE = [
    { color: '#ffd000', width: '24 px' },
    { color: '#0080ff', width: '12 px' },
    { color: '#00ff40', width: '44 px' },
  ];
  const { id } = await put({ effect: 'bands', target: 'porch', params: { bands: THREE } });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    const sent = changes(page);
    await page.goto(`${gs.url}/v2/look/${id}/setting?name=bands`);
    const band = (i) => page.locator(`[data-band="${i}"]`);
    // An unchosen band: a click chooses it.
    await band(0).click();
    await page.getByText('Band 1 of 3').waitFor();
    // A click on the chosen band, with a tremble of three pixels, is still a click: it opens its color, and writes nothing.
    const b = await band(0).boundingBox();
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3, y);
    await page.mouse.up();
    await page.locator('main h1', { hasText: 'Color' }).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(sent, [], 'no click wrote an order');
    assert.deepEqual((await layer(id)).params.bands, THREE);
    await page.goBack();
    await page.getByText('3 bands, left to right').waitFor();
    // A real drag, past the next band's middle: it moves.
    await band(0).click();
    await page.getByText('Band 1 of 3').waitFor();
    const c = await band(0).boundingBox();
    const n = await band(1).boundingBox();
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(n.x + n.width / 2 + (c.width / 2) + 4, c.y + c.height / 2, { steps: 8 });
    await page.mouse.up();
    await until(async () => (await layer(id)).params.bands.map((x) => x.color).join() === '#0080ff,#ffd000,#00ff40', 'dragged past its neighbor');
  } finally {
    await page.close();
  }
});

test("/kit: the band's color dialog waits for the link like the bands it edits, and the walks can open it (review 2, S1)", { skip }, async () => {
  const ctx = await browser.newContext(PHONE);
  const link = await socketSwitch(ctx);
  const page = await ctx.newPage();
  try {
    await page.goto(`${gs.url}/v2/kit`);
    await page.evaluate(() => {
      window.__heard = 0;
      document.addEventListener('kit-heard', () => window.__heard++);
    });
    const bands = page.locator('section[aria-labelledby="kit-bands"]');
    await bands.getByRole('button', { name: /^Orange/ }).first().click();
    const recolor = bands.getByRole('button', { name: 'Change color' }).first();
    assert.equal(await recolor.getAttribute('aria-haspopup'), 'dialog', 'its opener says it opens a dialog, which is how the walks find it');
    await recolor.click();
    const dialog = page.locator('dialog[open]');
    await dialog.waitFor();
    await link.down();
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'false');
    await page.evaluate(() => (window.__heard = 0)); // from the moment the link is lost
    const green = dialog.getByRole('radio', { name: 'Green' });
    assert.equal(await green.isDisabled(), true, 'disabled while the link is lost');
    await green.click({ force: true }).catch(() => {});
    link.up();
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForFunction(() => document.querySelector('[data-gate]')?.getAttribute('data-live') === 'true');
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__heard), 0, 'nothing reached its handler');
  } finally {
    await ctx.close();
  }
});

test('palette names end before their stars, at 390 px and the largest text (review 2, S2)', { skip }, async () => {
  await clear();
  const { id } = await put({ effect: 'gradient', target: 'porch', params: { palette: 'Rainbow' } });
  const page = await browser.newPage(PHONE);
  try {
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = '130%')));
    await page.goto(`${gs.url}/v2/look/${id}/setting?name=palette`);
    await page.getByRole('radio', { name: 'Rainbow', exact: true }).waitFor();
    const touching = await page.evaluate(() => {
      const out = [];
      const rows = [...document.querySelectorAll('[role=radiogroup] [role=radio]')];
      const stars = [...document.querySelectorAll('button[aria-label^="Favorite: "]')];
      for (const r of rows) {
        const name = r.lastElementChild;
        const label = name.textContent.trim();
        const star = stars.find((s) => s.getAttribute('aria-label') === `Favorite: ${label}`);
        if (!star) continue;
        const range = document.createRange();
        range.selectNodeContents(name);
        const words = [...range.getClientRects()].reduce((m, x) => Math.max(m, x.right), 0);
        const s = star.getBoundingClientRect();
        if (words > s.left - 4) out.push(`${label}: its words end at ${Math.round(words)}, its star begins at ${Math.round(s.left)}`);
      }
      return out;
    });
    assert.deepEqual(touching, []);
  } finally {
    await page.close();
  }
});
